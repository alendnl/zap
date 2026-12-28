package main

import (
	"bytes"
	"context"
	"fmt"
	"math/rand/v2"
	"os"
	"strings"
	"testing"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"

	"zap-quiz/internal/library"
	"zap-quiz/internal/live"
	"zap-quiz/internal/rules"
)

func database(t *testing.T) *mongo.Database {
	uri := os.Getenv("QUIZ_TEST_MONGODB_URI")
	if uri == "" {
		t.Skip("needs QUIZ_TEST_MONGODB_URI")
	}
	t.Parallel()
	store, err := library.Open(uri, "quiz_migrate_"+live.NewRun())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		store.Database.Drop(context.Background())
		store.Close(context.Background())
	})
	return store.Database
}

func insert(t *testing.T, db *mongo.Database, name string, documents ...any) {
	t.Helper()
	if _, err := db.Collection(name).InsertMany(t.Context(), documents); err != nil {
		t.Fatal(err)
	}
}

var day = time.Date(2026, 11, 2, 10, 0, 0, 0, time.UTC)

// oldData writes a quiz as the first version did, with its running totals.
func oldData(t *testing.T, db *mongo.Database, id, status string, players, questions int) {
	var list []any
	for i := range questions {
		explanation := any(fmt.Sprint("Because ", i))
		if i == 1 {
			explanation = nil
		}
		list = append(list, bson.M{"index": i, "question": fmt.Sprint("Q", i), "options": []string{"a", "b", "c", "d"}, "correctIndex": i % 4, "timeLimitSeconds": 60, "explanation": explanation})
	}
	insert(t, db, "live_quizzes", bson.M{"id": id, "title": "Old " + id, "description": "", "defaultTimeLimitSeconds": 60, "status": status, "currentQuestionIndex": -1,
		"questionStartedAt": nil, "questionEndsAt": nil, "questions": list, "createdBy": "host@mail.test", "createdAt": day, "updatedAt": day.Add(2 * time.Hour)})
	for p := range players {
		user, total, right, ms := fmt.Sprint(id, "-u", p), 0.0, 0, 0
		for q := range questions {
			if rand.IntN(5) == 0 {
				continue
			}
			option, took := rand.IntN(4), rand.IntN(60000)
			points := rules.Score(option == q%4, int64(took), 60000).Float()
			total += points // floating point, with its small errors, as Mongo's $inc has them
			ms += took
			if option == q%4 {
				right++
			}
			insert(t, db, "live_quiz_responses", bson.M{"quizId": id, "questionIndex": q, "studentId": user, "selectedIndex": option, "submittedAt": day.Add(time.Hour), "responseTimeMs": took, "isCorrect": option == q%4, "pointsEarned": points})
		}
		var score any = total
		if total == 0 {
			score = 0 // whole numbers there
		}
		insert(t, db, "live_quiz_participants", bson.M{"quizId": id, "studentId": user, "studentName": "N", "studentEmail": user + "@mail.test", "collegeName": nil,
			"totalScore": score, "correctCount": right, "totalResponseMs": ms, "joinedAt": day.Add(time.Duration(p) * time.Second), "lastSeenAt": day})
		insert(t, db, "users", bson.M{"id": user, "name": "N", "email": user + "@mail.test", "studentId": "SID-" + user})
	}
}

func TestMigrate(t *testing.T) {
	db := database(t)
	ctx := t.Context()
	insert(t, db, "users", bson.M{"id": "host-id", "name": "Host", "email": "host@mail.test"})
	oldData(t, db, "quiz-done", "FINAL_LEADERBOARD", 40, 6)
	oldData(t, db, "quiz-empty", "FINAL_LEADERBOARD", 0, 2)
	oldData(t, db, "quiz-draft", "DRAFT", 0, 3)
	oldData(t, db, "quiz-lobby", "WAITING", 2, 0)
	oldData(t, db, "quiz-archived", "ARCHIVED", 3, 4)
	count := func(name string) int64 {
		n, err := db.Collection(name).CountDocuments(ctx, bson.M{})
		if err != nil {
			t.Fatal(err)
		}
		return n
	}
	before := []int64{count("live_quizzes"), count("live_quiz_participants"), count("live_quiz_responses")}

	var out bytes.Buffer
	if err := migrate(ctx, db, false, &out); err != nil || count("quizzes") != 0 || count("quiz_results") != 0 {
		t.Fatal("the dry run", err, out.String())
	}
	if err := compare(ctx, db, &out); err == nil {
		t.Error("nothing is there, but check is happy")
	}
	for range 2 { // the second time changes nothing
		if err := migrate(ctx, db, true, &out); err != nil {
			t.Fatal(err)
		}
		out.Reset()
		if err := compare(ctx, db, &out); err != nil {
			t.Fatal(err, out.String())
		}
	}
	if count("quizzes") != 5 || count("quiz_results") != 43 {
		t.Error(count("quizzes"), count("quiz_results"))
	}
	if after := []int64{count("live_quizzes"), count("live_quiz_participants"), count("live_quiz_responses")}; fmt.Sprint(before) != fmt.Sprint(after) {
		t.Error("the old records have changed", before, after)
	}
	var quiz library.Quiz
	if err := db.Collection("quizzes").FindOne(ctx, bson.M{"_id": "quiz-done"}).Decode(&quiz); err != nil {
		t.Fatal(err)
	}
	if quiz.Status != library.Completed || quiz.CreatedBy != "host-id" || quiz.Result.PlayerCount != 40 || len(quiz.Result.Top) != 10 || quiz.Questions[1].Explanation != "" || !quiz.Result.StartedAt.Before(quiz.Result.FinishedAt) {
		t.Errorf("%+v %+v", quiz, quiz.Result)
	}
	if strings.Contains(out.String(), "@") {
		t.Error("check shows private data")
	}

	// check finds a wrong number, and migrate repairs it.
	db.Collection("quiz_results").UpdateOne(ctx, bson.M{"quizId": "quiz-done", "rank": 1}, bson.M{"$inc": bson.M{"points": 0.01}})
	if err := compare(ctx, db, &out); err == nil {
		t.Error("a wrong number was not found")
	}
	if err := migrate(ctx, db, true, &out); err != nil {
		t.Fatal(err)
	}
	if err := compare(ctx, db, &out); err != nil {
		t.Error(err)
	}
	// A quiz that was changed in the new service stays as it is.
	db.Collection("quizzes").UpdateOne(ctx, bson.M{"_id": "quiz-draft"}, bson.M{"$set": bson.M{"title": "New", "version": 2}})
	if err := migrate(ctx, db, true, &out); err != nil {
		t.Fatal(err)
	}
	if n, _ := db.Collection("quizzes").CountDocuments(ctx, bson.M{"title": "New"}); n != 1 {
		t.Error("new work was overwritten")
	}
}

func TestMigrateStops(t *testing.T) {
	db := database(t)
	oldData(t, db, "quiz-a", "DRAFT", 0, 1)
	oldData(t, db, "quiz-b", "QUESTION_ACTIVE", 1, 1)
	var out bytes.Buffer
	if err := migrate(t.Context(), db, true, &out); err == nil || !strings.Contains(err.Error(), "running") {
		t.Error(err)
	}
	if n, _ := db.Collection("quizzes").CountDocuments(t.Context(), bson.M{}); n != 0 {
		t.Error("something was written")
	}
}
