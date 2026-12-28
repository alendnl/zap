package main

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"io"
	"math"
	"slices"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	"zap-quiz/internal/library"
	"zap-quiz/internal/rules"
)

// The records of the first version, which was a part of the API. They are only read.

type oldQuiz struct {
	ID             string `bson:"id"`
	Title          string
	Description    string
	DefaultSeconds int `bson:"defaultTimeLimitSeconds"`
	Status         string
	Questions      []struct {
		Question    string
		Options     []string
		Correct     int `bson:"correctIndex"`
		Seconds     int `bson:"timeLimitSeconds"`
		Explanation string
	}
	CreatedBy string    `bson:"createdBy"` // an email address
	CreatedAt time.Time `bson:"createdAt"`
	UpdatedAt time.Time `bson:"updatedAt"`
}

type oldPlayer struct {
	UserID   string    `bson:"studentId"` // the id of the user, in spite of its name
	Name     string    `bson:"studentName"`
	Email    string    `bson:"studentEmail"`
	College  string    `bson:"collegeName"`
	Points   float64   `bson:"totalScore"`
	Right    int       `bson:"correctCount"`
	TimeMS   int64     `bson:"totalResponseMs"`
	JoinedAt time.Time `bson:"joinedAt"`
}

type oldAnswer struct {
	UserID    string    `bson:"studentId"`
	Question  int       `bson:"questionIndex"`
	Option    int       `bson:"selectedIndex"`
	MS        int64     `bson:"responseTimeMs"`
	Right     bool      `bson:"isCorrect"`
	Points    float64   `bson:"pointsEarned"`
	Submitted time.Time `bson:"submittedAt"`
}

const migratedRun = "migrated"

func readAll[T any](ctx context.Context, from *mongo.Collection, filter any) ([]T, error) {
	cursor, err := from.Find(ctx, filter, options.Find().SetSort(bson.D{{Key: "_id", Value: 1}}))
	if err != nil {
		return nil, err
	}
	var all []T
	return all, cursor.All(ctx, &all)
}

func readOld(ctx context.Context, db *mongo.Database, quiz oldQuiz) ([]oldPlayer, []oldAnswer, error) {
	players, err1 := readAll[oldPlayer](ctx, db.Collection("live_quiz_participants"), bson.M{"quizId": quiz.ID})
	answers, err2 := readAll[oldAnswer](ctx, db.Collection("live_quiz_responses"), bson.M{"quizId": quiz.ID})
	return players, answers, errors.Join(err1, err2)
}

// newStatus: a quiz without answers is a draft again, except one that was finished.
func newStatus(quiz oldQuiz, answers int) (library.Status, error) {
	switch quiz.Status {
	case "FINAL_LEADERBOARD":
		return library.Completed, nil
	case "DRAFT", "WAITING":
		return library.Draft, nil
	case "ARCHIVED":
		if answers > 0 {
			return library.Completed, nil
		}
		return library.Draft, nil
	}
	return "", fmt.Errorf("quiz %s is running (%s). Finish it first", quiz.ID, quiz.Status)
}

type user struct {
	ID        string `bson:"id"`
	Name      string `bson:"name"`
	StudentID string `bson:"studentId"`
}

func findUser(ctx context.Context, db *mongo.Database, filter bson.M) (user, error) {
	var found user
	err := db.Collection("users").FindOne(ctx, filter, options.FindOne().SetProjection(bson.M{"_id": 0, "id": 1, "name": 1, "studentId": 1})).Decode(&found)
	if errors.Is(err, mongo.ErrNoDocuments) {
		err = nil
	}
	return found, err
}

// migrate reads everything first, so that a problem stops it before anything is written.
func migrate(ctx context.Context, db *mongo.Database, apply bool, out io.Writer) error {
	old, err := readAll[oldQuiz](ctx, db.Collection("live_quizzes"), bson.M{})
	if err != nil {
		return err
	}
	type pair struct {
		quiz    library.Quiz
		results []library.PlayerResult
	}
	var all []pair
	for _, quiz := range old {
		players, answers, err := readOld(ctx, db, quiz)
		if err != nil {
			return err
		}
		converted, results, err := convert(ctx, db, quiz, players, answers)
		if err != nil {
			return err
		}
		var there library.Quiz
		err = db.Collection("quizzes").FindOne(ctx, bson.M{"_id": quiz.ID}).Decode(&there)
		if err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
			return err
		}
		if err == nil && (there.Version != 1 || !there.UpdatedAt.Equal(quiz.UpdatedAt)) {
			fmt.Fprintf(out, "%s: was used in the new service since, not touched\n", quiz.ID)
			continue
		}
		fmt.Fprintf(out, "%s: %s -> %s, %d questions, %d players, %d answers\n", quiz.ID, quiz.Status, converted.Status, converted.QuestionCount, len(results), len(answers))
		all = append(all, pair{converted, results})
	}
	if !apply {
		fmt.Fprintln(out, "Dry run: nothing was written.")
		return nil
	}
	for _, p := range all {
		// The results first: a quiz is only shown as completed when they are all there.
		if len(p.results) > 0 {
			writes := make([]mongo.WriteModel, len(p.results))
			for i, r := range p.results {
				writes[i] = mongo.NewReplaceOneModel().SetFilter(bson.M{"_id": r.ID}).SetReplacement(r).SetUpsert(true)
			}
			if _, err := db.Collection("quiz_results").BulkWrite(ctx, writes); err != nil {
				return err
			}
		}
		if _, err := db.Collection("quizzes").ReplaceOne(ctx, bson.M{"_id": p.quiz.ID}, p.quiz, options.Replace().SetUpsert(true)); err != nil {
			return err
		}
	}
	return nil
}

func convert(ctx context.Context, db *mongo.Database, quiz oldQuiz, players []oldPlayer, answers []oldAnswer) (library.Quiz, []library.PlayerResult, error) {
	status, err := newStatus(quiz, len(answers))
	if err != nil {
		return library.Quiz{}, nil, err
	}
	host, err := findUser(ctx, db, bson.M{"email": quiz.CreatedBy})
	if err != nil {
		return library.Quiz{}, nil, err
	}
	result := library.Quiz{
		ID: quiz.ID, Title: quiz.Title, Description: quiz.Description, Status: status, DefaultSeconds: quiz.DefaultSeconds,
		CreatedBy: host.ID, CreatedByName: host.Name, CreatedAt: quiz.CreatedAt, UpdatedAt: quiz.UpdatedAt, Version: 1, RunID: migratedRun,
	}
	for _, q := range quiz.Questions {
		seconds := cmp.Or(q.Seconds, quiz.DefaultSeconds, 60)
		result.Questions = append(result.Questions, rules.Question{Text: q.Question, Options: q.Options, Correct: q.Correct, Seconds: seconds, Explanation: q.Explanation})
	}
	result.QuestionCount = len(result.Questions)
	if status != library.Completed {
		return result, nil, nil
	}

	given := map[string][]oldAnswer{}
	stats := make([]rules.Stats, len(result.Questions))
	for i, q := range result.Questions {
		stats[i].PerOption = make([]int, len(q.Options))
	}
	summary := library.Result{StartedAt: quiz.UpdatedAt, FinishedAt: quiz.UpdatedAt, PlayerCount: len(players), Questions: stats, Top: []library.Place{}}
	for _, a := range answers {
		if a.Question < 0 || a.Question >= len(stats) || a.Option < 0 || a.Option >= len(stats[a.Question].PerOption) {
			return result, nil, fmt.Errorf("quiz %s has an answer to a question or option that does not exist", quiz.ID)
		}
		if slices.ContainsFunc(given[a.UserID], func(b oldAnswer) bool { return b.Question == a.Question }) {
			return result, nil, fmt.Errorf("quiz %s has two answers of one player to question %d", quiz.ID, a.Question)
		}
		given[a.UserID] = append(given[a.UserID], a)
		s := &stats[a.Question]
		s.Answered++
		s.AverageMS += a.MS // the sum for now
		s.PerOption[a.Option]++
		if a.Right {
			s.Right++
		}
		if begun := a.Submitted.Add(-time.Duration(a.MS) * time.Millisecond); begun.Before(summary.StartedAt) {
			summary.StartedAt = begun
		}
	}
	for i := range stats {
		if stats[i].Answered > 0 {
			stats[i].AverageMS /= int64(stats[i].Answered)
		}
	}

	var results []library.PlayerResult
	for _, p := range players {
		student, err := findUser(ctx, db, bson.M{"$or": bson.A{bson.M{"id": p.UserID}, bson.M{"_id": p.UserID}}})
		if err != nil {
			return result, nil, err
		}
		r := library.PlayerResult{
			ID: quiz.ID + ":" + p.UserID, QuizID: quiz.ID, RunID: migratedRun, UserID: p.UserID, Name: p.Name, Email: p.Email,
			StudentID: student.StudentID, College: p.College, JoinedAt: p.JoinedAt, Answers: []library.Answer{},
		}
		var points rules.Points
		own := given[p.UserID]
		delete(given, p.UserID)
		slices.SortFunc(own, func(a, b oldAnswer) int { return cmp.Compare(a.Question, b.Question) })
		for _, a := range own {
			// The saved points, not calculated again.
			r.Answers = append(r.Answers, library.Answer{Question: a.Question, Option: a.Option, MS: a.MS, Right: a.Right, Points: rules.PointsOf(a.Points).Float()})
			points += rules.PointsOf(a.Points)
			r.TimeMS += a.MS
			if a.Right {
				r.Right++
			}
		}
		r.Points = points.Float()
		results = append(results, r)
	}
	if len(given) > 0 {
		return result, nil, fmt.Errorf("quiz %s has answers of %d people who are not players", quiz.ID, len(given))
	}
	slices.SortFunc(results, func(a, b library.PlayerResult) int {
		return cmp.Or(cmp.Compare(b.Points, a.Points), cmp.Compare(a.TimeMS, b.TimeMS), a.JoinedAt.Compare(b.JoinedAt), cmp.Compare(a.UserID, b.UserID))
	})
	for i := range results {
		results[i].Rank = i + 1
		if i > 0 && results[i].Points == results[i-1].Points && results[i].TimeMS == results[i-1].TimeMS {
			results[i].Rank = results[i-1].Rank
		}
		if r := results[i]; i < rules.Top {
			summary.Top = append(summary.Top, library.Place{Rank: r.Rank, Name: r.Name, College: r.College, Points: r.Points, Right: r.Right, TimeMS: r.TimeMS})
		}
	}
	result.Result = &summary
	return result, results, nil
}

// compare looks at both sides on its own: the totals and places that the first version kept
// for each player, against the new records. It prints numbers only.
func compare(ctx context.Context, db *mongo.Database, out io.Writer) error {
	old, err := readAll[oldQuiz](ctx, db.Collection("live_quizzes"), bson.M{})
	if err != nil {
		return err
	}
	differences := 0
	wrong := func(quiz, what string, before, after any) {
		differences++
		fmt.Fprintf(out, "%s: %s differ: %v before, %v now\n", quiz, what, before, after)
	}
	for _, quiz := range old {
		players, answers, err := readOld(ctx, db, quiz)
		if err != nil {
			return err
		}
		var now library.Quiz
		if err := db.Collection("quizzes").FindOne(ctx, bson.M{"_id": quiz.ID}).Decode(&now); errors.Is(err, mongo.ErrNoDocuments) {
			wrong(quiz.ID, "quizzes", 1, 0)
			continue
		} else if err != nil {
			return err
		}
		if len(now.Questions) != len(quiz.Questions) || now.QuestionCount != len(quiz.Questions) {
			wrong(quiz.ID, "questions", len(quiz.Questions), len(now.Questions))
		}
		status, err := newStatus(quiz, len(answers))
		if err != nil {
			return err
		}
		if status != now.Status {
			wrong(quiz.ID, "status", status, now.Status)
		}
		results, err := readAll[library.PlayerResult](ctx, db.Collection("quiz_results"), bson.M{"quizId": quiz.ID})
		if err != nil {
			return err
		}
		if status != library.Completed {
			if len(results) != 0 {
				wrong(quiz.ID, "players of a draft", 0, len(results))
			}
			fmt.Fprintf(out, "%s: draft, %d questions\n", quiz.ID, len(now.Questions))
			continue
		}
		if len(results) != len(players) {
			wrong(quiz.ID, "players", len(players), len(results))
		}
		byUser := map[string]library.PlayerResult{}
		count := 0
		for _, r := range results {
			byUser[r.UserID] = r
			count += len(r.Answers)
		}
		if count != len(answers) {
			wrong(quiz.ID, "answers", len(answers), count)
		}
		points, right, times, ranks := 0, 0, 0, 0
		for _, p := range players {
			r := byUser[p.UserID]
			// As the first version did it: one more than the number of better players.
			rank := 1
			for _, other := range players {
				if a, b := hundredths(other.Points), hundredths(p.Points); a > b || a == b && other.TimeMS < p.TimeMS {
					rank++
				}
			}
			for _, x := range []struct {
				same  bool
				count *int
			}{{hundredths(p.Points) == hundredths(r.Points), &points}, {p.Right == r.Right, &right}, {p.TimeMS == r.TimeMS, &times}, {rank == r.Rank, &ranks}} {
				if !x.same {
					*x.count++
				}
			}
		}
		if points+right+times+ranks > 0 {
			differences++
		}
		fmt.Fprintf(out, "%s: %d questions, %d players, %d answers; players with other points %d, right answers %d, time %d, rank %d\n",
			quiz.ID, len(now.Questions), len(results), count, points, right, times, ranks)
	}
	fmt.Fprintf(out, "%d quizzes compared, %d differences\n", len(old), differences)
	if differences > 0 {
		return errors.New("old and new are not the same")
	}
	return nil
}

func hundredths(points float64) int64 { return int64(math.Round(points * 100)) }
