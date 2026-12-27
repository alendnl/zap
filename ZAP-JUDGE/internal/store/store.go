// Package store is everything the judge does with the database. The documents and the
// way they change are those of ZAP-BE, which reads the results.
//
// The database is a free one that allows 100 operations a second, so the comments count
// them: a practice submission costs 6, one of a contest 3, plus one for each Renew.
package store

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"
)

type Config struct {
	URI                string
	ProductionDatabase string
	QADatabase         string
	Lease              time.Duration // without a sign of life for this long, another machine may take a submission
}

// Store is safe for concurrent use.
type Store struct {
	client *mongo.Client
	config Config
}

// Open returns at once. A database that cannot be reached shows up as an error of the
// first operation.
func Open(config Config) (*Store, error) {
	client, err := mongo.Connect(clientOptions(config.URI))
	if err != nil {
		return nil, err
	}
	return &Store{client, config}, nil
}

func clientOptions(uri string) *options.ClientOptions {
	return options.Client().ApplyURI(uri).
		SetAppName("zap-judge").
		SetServerSelectionTimeout(10 * time.Second).
		// The free plan allows 500 connections, shared by all machines. One submission
		// at a time needs one, and polling saves a second one for watching each server.
		SetMaxPoolSize(2).
		SetServerMonitoringMode(options.ServerMonitoringModePoll).
		SetCompressors([]string{"zstd"}) // questions are large, and transfer is limited too
}

// Ping connects, so that the first submission does not have to wait for it.
func (s *Store) Ping(ctx context.Context) error { return s.client.Ping(ctx, nil) }

func (s *Store) Close(ctx context.Context) error { return s.client.Disconnect(ctx) }

// Any name other than "qa" means production, as in ZAP-BE.
func (s *Store) database(environment string) *mongo.Database {
	if environment == "qa" {
		return s.client.Database(s.config.QADatabase)
	}
	return s.client.Database(s.config.ProductionDatabase)
}

// timestamp is the text that Python's isoformat gives. Times are compared as text.
func timestamp(t time.Time) string { return t.UTC().Format("2006-01-02T15:04:05.000000-07:00") }

func (s *Store) submissions(environment string) *mongo.Collection {
	return s.database(environment).Collection("submissions")
}

// temporaryCodes are the errors of a database that is changing its primary, is overloaded or
// is shutting down. 8000 is what the free plan answers for its own limits.
var temporaryCodes = []int{6, 7, 50, 64, 79, 89, 91, 112, 134, 189, 262, 8000, 9001, 10058, 10107, 11600, 11602, 13435, 13436}

// Unavailable says whether an error means that the database did not really answer, so that
// the same operation can work later. The operation may still have happened.
func Unavailable(err error) bool {
	if err == nil || errors.Is(err, context.Canceled) || errors.Is(err, ErrUnreadable) {
		return false
	}
	if mongo.IsNetworkError(err) || mongo.IsTimeout(err) || errors.Is(err, errKeptChanging) {
		return true
	}
	var answer mongo.ServerError
	if !errors.As(err, &answer) {
		return true // such as no primary, or a connection that was closed
	}
	return answer.HasErrorLabel("RetryableWriteError") || answer.HasErrorLabel("TransientTransactionError") ||
		slices.ContainsFunc(temporaryCodes, answer.HasErrorCode)
}

var (
	ErrUnreadable   = errors.New("a document has an unexpected form")
	errKeptChanging = errors.New("the activity record kept changing")
)

func decode(result *mongo.SingleResult, into any) error {
	if err := result.Err(); err != nil {
		return err
	}
	if err := result.Decode(into); err != nil {
		return fmt.Errorf("%w: %w", ErrUnreadable, err)
	}
	return nil
}

func isMissing(err error) bool { return errors.Is(err, mongo.ErrNoDocuments) }

func set(fields bson.D) bson.E { return bson.E{Key: "$set", Value: fields} }
