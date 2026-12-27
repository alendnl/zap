package store

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"time"
	"uuid"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"
)

// The student's activity record: one document for each student, the same as
// ActivityService.record_submission in ZAP-BE makes.

const keepRecent = 20

type activity struct {
	DocumentID           any      `bson:"_id"`
	ID                   string   `bson:"id"`
	UserID               string   `bson:"userId"`
	TotalSolved          int      `bson:"totalSolved"`
	TotalAttempted       int      `bson:"totalAttempted"`
	SolvedQuestionIDs    []string `bson:"solvedQuestionIds"`
	AttemptedQuestionIDs []string `bson:"attemptedQuestionIds"`
	Problems             bson.D   `bson:"problems"` // question id to problem, in the order they came
	RecentSubmissions    []recent `bson:"recentSubmissions"`
	CreatedAt            string   `bson:"createdAt"`
	UpdatedAt            *string  `bson:"updatedAt"`
}

type problem struct {
	Status             string  `bson:"status"`
	AttemptsCount      int     `bson:"attemptsCount"`
	SubmitsCount       int     `bson:"submitsCount"`
	RunsCount          int     `bson:"runsCount"`
	BestVerdict        *string `bson:"bestVerdict"`
	LatestSubmissionID *string `bson:"latestSubmissionId"`
	LatestVerdict      *string `bson:"latestVerdict"`
	FirstAttemptedAt   string  `bson:"firstAttemptedAt"`
	LastAttemptedAt    string  `bson:"lastAttemptedAt"`
	SolvedAt           *string `bson:"solvedAt"`
}

type recent struct {
	SubmissionID     string  `bson:"submissionId"`
	QuestionID       string  `bson:"questionId"`
	Language         string  `bson:"language"`
	Mode             string  `bson:"mode"`
	Status           string  `bson:"status"`
	Verdict          *string `bson:"verdict"`
	CreatedAt        string  `bson:"createdAt"`
	SubmittedAt      *string `bson:"submittedAt"`
	TimeSpentSeconds *int    `bson:"timeSpentSeconds"`
}

// RecordActivity counts a finished submission in the student's record. Contests are left
// out. Doing it twice changes nothing, unless the student's next 20 submissions were counted
// in between: the record remembers the last 20. Costs three operations.
func (s *Store) RecordActivity(ctx context.Context, sub *Submission, result *Result) error {
	if sub.ContestID != "" || sub.UserID == "" {
		return nil
	}
	ids, err := s.userIDs(ctx, sub)
	if err != nil {
		return err
	}
	records := s.database(sub.Environment).Collection("user_activities")
	for range 5 {
		record := activity{}
		err := decode(records.FindOne(ctx, bson.D{{Key: "$or", Value: bson.A{
			bson.D{{Key: "userId", Value: bson.D{{Key: "$in", Value: ids}}}},
			bson.D{{Key: "_id", Value: bson.D{{Key: "$in", Value: ids}}}},
		}}}), &record)
		isNew := isMissing(err)
		if err != nil && !isNew {
			return err
		}
		before := record.UpdatedAt
		if isNew {
			record = newActivity(ids, sub.UserID, time.Now())
		}
		if changed, err := record.add(sub, result, time.Now()); err != nil || !changed {
			return err
		}
		// Two submissions of one student can end together. The first executor then lost
		// one of them; here the second one starts again from the new record.
		if isNew {
			if _, err = records.InsertOne(ctx, record); mongo.IsDuplicateKeyError(err) {
				continue
			}
			return err
		}
		done, err := records.ReplaceOne(ctx, bson.D{{Key: "_id", Value: record.DocumentID}, {Key: "updatedAt", Value: before}}, record)
		if err != nil || done.MatchedCount == 1 {
			return err
		}
	}
	return errKeptChanging
}

// userIDs returns every name under which the student's record may be.
func (s *Store) userIDs(ctx context.Context, sub *Submission) ([]string, error) {
	raw := strings.TrimSpace(sub.UserID)
	ids := []string{raw}
	var user struct {
		DocumentID any    `bson:"_id"`
		ID         string `bson:"id"`
		Email      string `bson:"email"`
		StudentID  string `bson:"studentId"`
	}
	err := decode(s.database(sub.Environment).Collection("users").FindOne(ctx, bson.D{{Key: "$or", Value: bson.A{
		bson.D{{Key: "_id", Value: raw}}, bson.D{{Key: "id", Value: raw}},
		bson.D{{Key: "email", Value: strings.ToLower(raw)}}, bson.D{{Key: "studentId", Value: raw}},
	}}}, options.FindOne().SetProjection(bson.D{{Key: "id", Value: 1}, {Key: "email", Value: 1}, {Key: "studentId", Value: 1}})), &user)
	if isMissing(err) {
		return ids, nil
	}
	if err != nil {
		return nil, err
	}
	id := user.ID
	if id == "" {
		switch v := user.DocumentID.(type) {
		case string:
			id = v
		case bson.ObjectID:
			id = v.Hex()
		}
	}
	for _, other := range []string{id, user.Email, user.StudentID} {
		if other != "" && !slices.Contains(ids, other) {
			ids = append(ids, other)
		}
	}
	return ids, nil
}

// A new record gets the student's second name, which is usually the email address. That is
// an accident in ZAP-BE, but the records are there and are found under every name.
func newActivity(ids []string, userID string, now time.Time) activity {
	if len(ids) > 1 {
		userID = ids[1]
	}
	return activity{DocumentID: userID, ID: uuid.NewV4().String(), UserID: userID, CreatedAt: timestamp(now)}
}

// add counts the submission. It returns false if that was done before.
func (a *activity) add(sub *Submission, result *Result, at time.Time) (bool, error) {
	if slices.ContainsFunc(a.RecentSubmissions, func(r recent) bool { return r.SubmissionID == sub.ID }) {
		return false, nil
	}
	now, verdict := timestamp(at), &result.Verdict
	accepted := result.Verdict == "ACCEPTED"

	p := problem{Status: "ATTEMPTED", FirstAttemptedAt: now}
	place := slices.IndexFunc(a.Problems, func(e bson.E) bool { return e.Key == sub.QuestionID })
	if place >= 0 {
		data, err := bson.Marshal(a.Problems[place].Value)
		if err == nil {
			err = bson.Unmarshal(data, &p)
		}
		if err != nil {
			return false, fmt.Errorf("%w: %w", ErrUnreadable, err)
		}
	}
	p.AttemptsCount++
	if sub.IsRun() {
		p.RunsCount++
	} else {
		p.SubmitsCount++
	}
	p.LatestSubmissionID, p.LatestVerdict, p.LastAttemptedAt = &sub.ID, verdict, now
	if accepted {
		p.Status = "SOLVED"
		if p.SolvedAt == nil || *p.SolvedAt == "" {
			p.SolvedAt = &now
		}
	}
	if accepted || p.BestVerdict == nil || *p.BestVerdict != "ACCEPTED" {
		p.BestVerdict = verdict
	}
	if place >= 0 {
		a.Problems[place].Value = p
	} else {
		a.Problems = append(a.Problems, bson.E{Key: sub.QuestionID, Value: p})
	}

	if accepted {
		a.SolvedQuestionIDs = append(a.SolvedQuestionIDs, sub.QuestionID)
	}
	a.SolvedQuestionIDs = sortedSet(a.SolvedQuestionIDs)
	a.AttemptedQuestionIDs = sortedSet(append(a.AttemptedQuestionIDs, sub.QuestionID))
	a.TotalSolved, a.TotalAttempted = len(a.SolvedQuestionIDs), len(a.AttemptedQuestionIDs)
	a.UpdatedAt = &now

	entry := recent{
		SubmissionID: sub.ID, QuestionID: sub.QuestionID, Language: sub.Language, Mode: sub.Mode,
		Status: result.Status, Verdict: verdict, CreatedAt: sub.CreatedAt, SubmittedAt: &sub.SubmittedAt,
		TimeSpentSeconds: sub.TimeSpentSeconds,
	}
	if entry.CreatedAt == "" {
		entry.CreatedAt = now
	}
	if sub.SubmittedAt == "" {
		entry.SubmittedAt = &entry.CreatedAt
	}
	a.RecentSubmissions = append([]recent{entry}, a.RecentSubmissions...)
	a.RecentSubmissions = a.RecentSubmissions[:min(len(a.RecentSubmissions), keepRecent)]
	return true, nil
}

func sortedSet(items []string) []string {
	if items == nil {
		return []string{}
	}
	slices.Sort(items)
	return slices.Compact(items)
}
