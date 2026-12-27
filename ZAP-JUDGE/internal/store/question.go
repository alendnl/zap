package store

import (
	"context"
	"fmt"

	"go.mongodb.org/mongo-driver/v2/bson"

	"zap-judge/internal/harness"
	"zap-judge/internal/teststore"
)

// Question has the fields that the judge needs.
type Question struct {
	Slug string `bson:"slug"`
	// SupportedLanguages is nil if the question does not say.
	SupportedLanguages []string          `bson:"supportedLanguages"`
	IOSchema           *harness.Schema   `bson:"ioSchema"`
	ExecutionLimits    Limits            `bson:"executionLimits"`
	LanguageLimits     map[string]Limits `bson:"languageLimits"` // only the language asked for
	Tests              []Test            `bson:"testCases"`
}

// Limits are zero where the question sets none.
type Limits struct {
	TimeMs   int64 `bson:"timeMs"`
	MemoryMB int64 `bson:"memoryMb"`
	OutputKB int64 `bson:"outputKb"`
}

type Test struct {
	ID             string         `bson:"id"`
	Visibility     string         `bson:"visibility"`
	Input          string         `bson:"input"`
	ExpectedOutput string         `bson:"expectedOutput"`
	Stored         *teststore.Ref `bson:"stored"` // set if the two texts are in file storage
}

const (
	Public = "PUBLIC"
	Hidden = "HIDDEN"
	Custom = "CUSTOM" // the student's own input
)

// Question reads a question with its enabled tests, in their order, and without the
// hidden ones if publicOnly is set. It is read again for every submission, so an edited
// test counts at once. Returns nil if there is none. Costs one operation.
func (s *Store) Question(ctx context.Context, environment, id, language string, publicOnly bool) (*Question, error) {
	ids := bson.A{bson.D{{Key: "_id", Value: id}}, bson.D{{Key: "id", Value: id}}, bson.D{{Key: "slug", Value: id}}}
	if objectID, err := bson.ObjectIDFromHex(id); err == nil {
		ids = append(ids, bson.D{{Key: "_id", Value: objectID}})
	}
	wanted := bson.A{bson.D{{Key: "$ne", Value: bson.A{"$$test.enabled", false}}}}
	if publicOnly {
		wanted = append(wanted, bson.D{{Key: "$ne", Value: bson.A{"$$test.visibility", Hidden}}})
	}
	fields := bson.D{
		{Key: "_id", Value: 0}, {Key: "slug", Value: 1}, {Key: "supportedLanguages", Value: 1},
		{Key: "ioSchema", Value: 1}, {Key: "executionLimits", Value: 1},
		{Key: "testCases", Value: bson.D{{Key: "$filter", Value: bson.D{
			{Key: "input", Value: bson.D{{Key: "$ifNull", Value: bson.A{"$testCases", bson.A{}}}}},
			{Key: "as", Value: "test"},
			{Key: "cond", Value: bson.D{{Key: "$and", Value: wanted}}},
		}}}},
	}
	if language != "" {
		fields = append(fields, bson.E{Key: "languageLimits." + language, Value: 1})
	}
	cursor, err := s.database(environment).Collection("questions").Aggregate(ctx, bson.A{
		bson.D{{Key: "$match", Value: bson.D{{Key: "$or", Value: ids}}}},
		bson.D{{Key: "$limit", Value: 1}},
		bson.D{{Key: "$project", Value: fields}},
	})
	if err != nil {
		return nil, err
	}
	defer cursor.Close(ctx)
	if !cursor.Next(ctx) {
		return nil, cursor.Err()
	}
	question := &Question{}
	if err := cursor.Decode(question); err != nil {
		return nil, fmt.Errorf("%w: %w", ErrUnreadable, err)
	}
	return question, nil
}
