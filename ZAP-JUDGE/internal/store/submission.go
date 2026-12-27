package store

import (
	"context"
	"slices"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
)

// Values of status. A submission in one of the last two never changes again.
const (
	Queued    = "QUEUED"
	Running   = "RUNNING"
	Completed = "COMPLETED" // also when cancelled
	Failed    = "FAILED"
)

// Submission has the fields that the judge needs.
type Submission struct {
	ID               string  `bson:"_id"`
	Environment      string  `bson:"-"`
	UserID           string  `bson:"userId"`
	ContestID        string  `bson:"contestId"`
	QuestionID       string  `bson:"questionId"`
	Language         string  `bson:"language"`
	Mode             string  `bson:"mode"`
	SourceCode       string  `bson:"sourceCode"`
	CustomInput      *string `bson:"customInput"`
	CreatedAt        string  `bson:"createdAt"`
	SubmittedAt      string  `bson:"submittedAt"`
	TimeSpentSeconds *int    `bson:"timeSpentSeconds"`
	StartedAt        string  `bson:"startedAt"`
	Judge            Holder  `bson:"judge"` // see claim.go

	// Only set if it is Finished.
	Status      string `bson:"status"`
	Verdict     string `bson:"verdict"`
	CompletedAt string `bson:"completedAt"`

	savedAt string // completedAt of our own Save
}

var (
	commonFields = bson.D{
		{Key: "userId", Value: 1}, {Key: "contestId", Value: 1}, {Key: "questionId", Value: 1}, {Key: "language", Value: 1},
		{Key: "mode", Value: 1}, {Key: "createdAt", Value: 1}, {Key: "submittedAt", Value: 1},
		{Key: "timeSpentSeconds", Value: 1}, {Key: "startedAt", Value: 1}, {Key: "judge", Value: 1},
	}
	submissionFields = append(slices.Clip(commonFields), bson.E{Key: "sourceCode", Value: 1}, bson.E{Key: "customInput", Value: 1})
	stateFields      = append(slices.Clip(commonFields), bson.E{Key: "status", Value: 1}, bson.E{Key: "verdict", Value: 1},
		bson.E{Key: "completedAt", Value: 1})
)

func (s *Submission) complete(environment string) {
	s.Environment = environment
	if s.Mode == "" {
		s.Mode = "SUBMIT"
	}
}

func (s *Submission) IsRun() bool { return s.Mode == "RUN" }

// TestResult is one entry of testResults. A nil text is saved as null.
type TestResult struct {
	ID              string  `bson:"id"`
	Visibility      string  `bson:"visibility"`
	Passed          bool    `bson:"passed"`
	Status          string  `bson:"status"`
	ExecutionTimeMs int     `bson:"executionTimeMs"`
	Input           *string `bson:"input"`
	ExpectedOutput  *string `bson:"expectedOutput"`
	ActualOutput    *string `bson:"actualOutput"`
	Error           *string `bson:"error"`
}

type Tests struct {
	Total  int `bson:"total"`
	Passed int `bson:"passed"`
	Failed int `bson:"failed"`
}

// Result ends a submission.
type Result struct {
	Status       string // Completed or Failed
	Verdict      string
	ErrorMessage string // "" is saved as null

	// Judged is nil if the judge never got as far as compiling.
	Judged *Judged
}

type Judged struct {
	ExecutionTimeMs int
	MemoryUsedBytes int64
	Tests           Tests
	TestResults     []TestResult
	CompileOutput   string // "" leaves the field alone
}

func (r *Result) fields(completedAt string) bson.D {
	d := bson.D{
		{Key: "status", Value: r.Status},
		{Key: "completedAt", Value: completedAt},
		{Key: "verdict", Value: r.Verdict},
		// Always written, because an earlier try may have left a message.
		{Key: "errorMessage", Value: orNull(r.ErrorMessage)},
	}
	if j := r.Judged; j != nil {
		results := j.TestResults
		if results == nil {
			results = []TestResult{}
		}
		d = append(d,
			bson.E{Key: "executionTimeMs", Value: j.ExecutionTimeMs},
			bson.E{Key: "memoryUsedBytes", Value: int(j.MemoryUsedBytes)},
			bson.E{Key: "tests", Value: j.Tests},
			bson.E{Key: "testResults", Value: results})
		if j.CompileOutput != "" {
			d = append(d, bson.E{Key: "compileOutput", Value: j.CompileOutput})
		}
	}
	return d
}

func orNull(text string) any {
	if text == "" {
		return nil
	}
	return text
}

// Save ends the submission, but only if it is still Ours. Otherwise nothing is written
// and the state says why. After an error it may have been saved or not; calling it again
// finds out. Costs one operation, or two if it was not saved.
func (s *Store) Save(ctx context.Context, sub *Submission, result *Result) (State, error) {
	if sub.savedAt == "" {
		sub.savedAt = timestamp(time.Now())
	}
	return s.change(ctx, sub, bson.D{set(result.fields(sub.savedAt))})
}

// Uncounted says whether a submission that is Finished may be missing in the student's
// activity record, because the machine that judged it died before it was written there.
// The API writes the record itself when it cancels.
func (s *Submission) Uncounted() bool {
	return s.Judge.By != "" && s.Verdict != "CANCELLED"
}
