// Package library keeps the quizzes and their results in MongoDB. While a quiz runs, nothing
// here is used.
package library

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"zap-quiz/internal/rules"
)

type Status string

const (
	Draft     Status = "DRAFT"
	Live      Status = "LIVE"
	Completed Status = "COMPLETED"
)

var (
	ErrMissing  = errors.New("no such quiz")
	ErrConflict = errors.New("the quiz has changed in between")
)

type Quiz struct {
	ID             string           `bson:"_id" json:"id"`
	Title          string           `bson:"title" json:"title"`
	Description    string           `bson:"description" json:"description"`
	Status         Status           `bson:"status" json:"status"`
	DefaultSeconds int              `bson:"defaultSeconds" json:"defaultSeconds"`
	Questions      []rules.Question `bson:"questions" json:"questions,omitempty"`
	QuestionCount  int              `bson:"questionCount" json:"questionCount"`
	CreatedBy      string           `bson:"createdBy" json:"-"`
	CreatedByName  string           `bson:"createdByName" json:"createdByName"`
	CreatedAt      time.Time        `bson:"createdAt" json:"createdAt"`
	UpdatedAt      time.Time        `bson:"updatedAt" json:"updatedAt"`
	Version        int64            `bson:"version" json:"version"`
	RunID          string           `bson:"runId" json:"-"`
	Result         *Result          `bson:"result" json:"result"`
}

func (q *Quiz) Content() rules.Content {
	return rules.Content{Title: q.Title, Description: q.Description, DefaultSeconds: q.DefaultSeconds, Questions: q.Questions}
}

// Result is what the quiz itself remembers of its last run.
type Result struct {
	StartedAt   time.Time     `bson:"startedAt" json:"startedAt"`
	FinishedAt  time.Time     `bson:"finishedAt" json:"finishedAt"`
	PlayerCount int           `bson:"playerCount" json:"playerCount"`
	Questions   []rules.Stats `bson:"questions" json:"questions"`
	Top         []Place       `bson:"top" json:"top"`
}

// Place is what everybody may see of a player.
type Place struct {
	Rank    int     `bson:"rank" json:"rank"`
	Name    string  `bson:"name" json:"name"`
	College string  `bson:"college" json:"college"`
	Points  float64 `bson:"points" json:"points"`
	Right   int     `bson:"right" json:"right"`
	TimeMS  int64   `bson:"timeMs" json:"timeMs"`
}

// PlayerResult is one player in one quiz, with all answers.
type PlayerResult struct {
	ID        string    `bson:"_id" json:"-"` // <quiz>:<user>, so saving twice makes no double
	QuizID    string    `bson:"quizId" json:"-"`
	RunID     string    `bson:"runId" json:"-"`
	UserID    string    `bson:"userId" json:"-"`
	Name      string    `bson:"name" json:"name"`
	Email     string    `bson:"email" json:"email,omitempty"`
	StudentID string    `bson:"studentId" json:"studentId,omitempty"`
	College   string    `bson:"college" json:"college"`
	Rank      int       `bson:"rank" json:"rank"`
	Points    float64   `bson:"points" json:"points"`
	Right     int       `bson:"right" json:"right"`
	TimeMS    int64     `bson:"timeMs" json:"timeMs"`
	JoinedAt  time.Time `bson:"joinedAt" json:"joinedAt"`
	Answers   []Answer  `bson:"answers" json:"answers,omitempty"`
}

type Answer struct {
	Question int     `bson:"q" json:"q"`
	Option   int     `bson:"option" json:"option"`
	MS       int64   `bson:"ms" json:"ms"`
	Right    bool    `bson:"right" json:"right"`
	Points   float64 `bson:"points" json:"points"`
}

// Store is safe for concurrent use.
type Store struct {
	client           *mongo.Client
	Database         *mongo.Database
	quizzes, results *mongo.Collection
}

// Open returns at once. A database that cannot be reached shows up as an error of the first
// operation.
func Open(uri, database string) (*Store, error) {
	client, err := mongo.Connect(options.Client().ApplyURI(uri).
		SetAppName("zap-quiz").
		SetServerSelectionTimeout(5 * time.Second).
		SetTimeout(15 * time.Second).
		// The free plan allows 500 connections, shared by all services.
		SetMaxPoolSize(5).
		SetServerMonitoringMode(options.ServerMonitoringModePoll))
	if err != nil {
		return nil, errors.New("MONGODB_URI cannot be used, or its host name cannot be found") // not the error, which can quote the password
	}
	db := client.Database(database)
	return &Store{client, db, db.Collection("quizzes"), db.Collection("quiz_results")}, nil
}

func (s *Store) Ping(ctx context.Context) error  { return s.client.Ping(ctx, nil) }
func (s *Store) Close(ctx context.Context) error { return s.client.Disconnect(ctx) }

// MakeIndexes is only for zap-quiz-tool, never for a normal request.
func (s *Store) MakeIndexes(ctx context.Context) error {
	_, err1 := s.quizzes.Indexes().CreateOne(ctx, mongo.IndexModel{Keys: bson.D{{Key: "status", Value: 1}, {Key: "updatedAt", Value: -1}}})
	_, err2 := s.results.Indexes().CreateOne(ctx, mongo.IndexModel{Keys: bson.D{{Key: "quizId", Value: 1}, {Key: "rank", Value: 1}}})
	return errors.Join(err1, err2)
}

func NewID() string {
	raw := make([]byte, 5)
	rand.Read(raw)
	return "quiz-" + hex.EncodeToString(raw)
}

// List returns the newest quizzes without their questions.
func (s *Store) List(ctx context.Context, limit int, statuses ...Status) ([]Quiz, error) {
	cursor, err := s.quizzes.Find(ctx, bson.M{"status": bson.M{"$in": statuses}}, options.Find().
		SetSort(bson.D{{Key: "updatedAt", Value: -1}}).SetLimit(int64(limit)).
		SetProjection(bson.M{"questions": 0, "result.questions": 0, "result.top": 0}))
	if err != nil {
		return nil, err
	}
	quizzes := []Quiz{}
	return quizzes, cursor.All(ctx, &quizzes)
}

func (s *Store) Get(ctx context.Context, id string) (*Quiz, error) {
	quiz := &Quiz{}
	err := s.quizzes.FindOne(ctx, bson.M{"_id": id}).Decode(quiz)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil, ErrMissing
	}
	return quiz, err
}

// Outline is Get without the questions.
func (s *Store) Outline(ctx context.Context, id string) (*Quiz, error) {
	quiz := &Quiz{}
	err := s.quizzes.FindOne(ctx, bson.M{"_id": id}, options.FindOne().SetProjection(bson.M{"questions": 0})).Decode(quiz)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil, ErrMissing
	}
	return quiz, err
}

func (s *Store) Create(ctx context.Context, content rules.Content, userID, userName string, now time.Time) (*Quiz, error) {
	quiz := &Quiz{
		ID: NewID(), Status: Draft, Version: 1,
		Title: content.Title, Description: content.Description, DefaultSeconds: content.DefaultSeconds,
		Questions: content.Questions, QuestionCount: len(content.Questions),
		CreatedBy: userID, CreatedByName: userName, CreatedAt: now.UTC().Truncate(time.Millisecond), UpdatedAt: now.UTC().Truncate(time.Millisecond),
	}
	_, err := s.quizzes.InsertOne(ctx, quiz)
	return quiz, err
}

// update changes a quiz only if it is still as the caller saw it.
func (s *Store) update(ctx context.Context, filter bson.M, set bson.M, now time.Time) error {
	set["updatedAt"] = now
	done, err := s.quizzes.UpdateOne(ctx, filter, bson.M{"$set": set})
	if err == nil && done.MatchedCount == 0 {
		return ErrConflict
	}
	return err
}

// Edit replaces the content of a quiz that is not completed and raises its version.
func (s *Store) Edit(ctx context.Context, id string, version int64, content rules.Content, now time.Time) error {
	return s.update(ctx, bson.M{"_id": id, "version": version, "status": bson.M{"$in": []Status{Draft, Live}}}, bson.M{
		"title": content.Title, "description": content.Description, "defaultSeconds": content.DefaultSeconds,
		"questions": content.Questions, "questionCount": len(content.Questions), "version": version + 1,
	}, now)
}

// SetLive marks a quiz as running. seen is how the caller read it.
func (s *Store) SetLive(ctx context.Context, seen *Quiz, run string, now time.Time) error {
	return s.update(ctx, bson.M{"_id": seen.ID, "version": seen.Version, "status": seen.Status, "runId": seen.RunID},
		bson.M{"status": Live, "runId": run, "result": nil}, now)
}

// Reopen makes a completed quiz a draft again and deletes its results.
func (s *Store) Reopen(ctx context.Context, seen *Quiz, now time.Time) error {
	err := s.update(ctx, bson.M{"_id": seen.ID, "version": seen.Version, "status": Completed, "runId": seen.RunID},
		bson.M{"status": Draft, "result": nil}, now)
	if err != nil {
		return err
	}
	return s.deleteResults(ctx, seen.ID)
}

func (s *Store) Delete(ctx context.Context, id string) error {
	done, err := s.quizzes.DeleteOne(ctx, bson.M{"_id": id})
	if err != nil {
		return err
	}
	if err := s.deleteResults(ctx, id); err != nil {
		return err
	}
	if done.DeletedCount == 0 {
		return ErrMissing
	}
	return nil
}

func (s *Store) deleteResults(ctx context.Context, id string) error {
	_, err := s.results.DeleteMany(ctx, bson.M{"quizId": id})
	return err
}

const saveGroup = 500

// SaveResults writes the players of a run. Doing it again changes nothing. What an earlier
// run left behind goes away.
func (s *Store) SaveResults(ctx context.Context, id, run string, players []PlayerResult) error {
	for len(players) > 0 {
		group := players[:min(saveGroup, len(players))]
		players = players[len(group):]
		writes := make([]mongo.WriteModel, len(group))
		for i, p := range group {
			p.ID, p.QuizID, p.RunID = id+":"+p.UserID, id, run
			writes[i] = mongo.NewReplaceOneModel().SetFilter(bson.M{"_id": p.ID}).SetReplacement(p).SetUpsert(true)
		}
		if _, err := s.results.BulkWrite(ctx, writes, options.BulkWrite().SetOrdered(false)); err != nil {
			return err
		}
	}
	_, err := s.results.DeleteMany(ctx, bson.M{"quizId": id, "runId": bson.M{"$ne": run}})
	return err
}

// Complete closes a run. The content is saved again, because it is what was really played.
// If the run has been completed already, nothing happens. ErrConflict: it is another run.
func (s *Store) Complete(ctx context.Context, id, run string, content rules.Content, result Result, now time.Time) error {
	err := s.update(ctx, bson.M{"_id": id, "runId": run, "status": Live}, bson.M{
		"status": Completed, "result": result, "questions": content.Questions, "questionCount": len(content.Questions),
		"title": content.Title, "description": content.Description,
	}, now)
	if !errors.Is(err, ErrConflict) {
		return err
	}
	done, err := s.quizzes.CountDocuments(ctx, bson.M{"_id": id, "runId": run, "status": Completed})
	if err == nil && done == 0 {
		return ErrConflict
	}
	return err
}

// PageSize is the number of players on a page of the results.
const PageSize = 100

// Results returns one page, counted from 1, and the number of all players.
func (s *Store) Results(ctx context.Context, id string, page int) ([]PlayerResult, int64, error) {
	total, err := s.results.CountDocuments(ctx, bson.M{"quizId": id})
	if err != nil {
		return nil, 0, err
	}
	cursor, err := s.results.Find(ctx, bson.M{"quizId": id}, options.Find().
		SetSort(bson.D{{Key: "rank", Value: 1}, {Key: "joinedAt", Value: 1}, {Key: "_id", Value: 1}}).
		SetSkip(int64(page-1)*PageSize).SetLimit(PageSize).SetProjection(bson.M{"answers": 0}))
	if err != nil {
		return nil, 0, err
	}
	players := []PlayerResult{}
	return players, total, cursor.All(ctx, &players)
}

// ResultOf returns nil if the user did not play.
func (s *Store) ResultOf(ctx context.Context, id, user string) (*PlayerResult, error) {
	result := &PlayerResult{}
	err := s.results.FindOne(ctx, bson.M{"_id": id + ":" + user}).Decode(result)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil, nil
	}
	return result, err
}
