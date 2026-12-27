// Package judge turns one submission into a saved result: it reads the submission and the
// question, compiles once, runs every test and saves.
//
// A problem in the student's code is a result. A problem in the question ends the
// submission as a system error. Anything else is an internal error: the submission is
// given back and the caller must send the job again. job.go has the rules for that.
package judge

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
	"uuid"

	"zap-judge/internal/harness"
	"zap-judge/internal/language"
	"zap-judge/internal/store"
	"zap-judge/internal/teststore"
)

// Database is the part of store.Store that the judge uses.
type Database interface {
	Claim(ctx context.Context, environment, id string) (*store.Submission, store.State, error)
	Renew(ctx context.Context, sub *store.Submission) (store.State, error)
	Question(ctx context.Context, environment, id, language string, publicOnly bool) (*store.Question, error)
	Save(ctx context.Context, sub *store.Submission, result *store.Result) (store.State, error)
	Release(ctx context.Context, sub *store.Submission, uncount bool, message string) (store.State, error)
	RecordActivity(ctx context.Context, sub *store.Submission, result *store.Result) error
}

// Judge handles one job at a time; others wait.
type Judge struct {
	db         Database
	storage    teststore.Reader // nil if there is none
	prepare    prepareFunc
	warm       func(language string)
	renewEvery time.Duration
	busy       chan struct{}
}

type program interface {
	Run(ctx context.Context, stdin []byte, limits language.Limits) (language.Result, error)
	Close() error
}

type prepareFunc func(ctx context.Context, name, source string) (program, error)

// New returns a judge that renews its submission every renewEvery. That must be much
// shorter than the lease.
func New(db Database, storage teststore.Reader, runner *language.Runner, renewEvery time.Duration) *Judge {
	return &Judge{
		db:      db,
		storage: storage,
		prepare: func(ctx context.Context, name, source string) (program, error) {
			return runner.Prepare(ctx, name, source)
		},
		warm:       language.Warm,
		renewEvery: renewEvery,
		busy:       make(chan struct{}, 1),
	}
}

// questionError means that no try can succeed until the question or the submission is
// changed. The student sees the text.
type questionError struct{ text string }

func (e *questionError) Error() string { return e.text }

// lostError means that the submission is no longer ours, for example because the student
// pressed cancel.
type lostError struct{ state store.State }

func (e *lostError) Error() string { return "submission is " + string(e.state) }

// aliases are the names of the languages that the first executor accepted.
var aliases = map[string]string{
	"python": "python", "py": "python", "python3": "python",
	"node": "node", "js": "node", "javascript": "node",
	"java": "java", "cpp": "cpp", "c++": "cpp", "c": "c",
}

// judge finds the result of a submission. It saves nothing.
func (j *Judge) judge(ctx context.Context, sub *store.Submission, log *record) (*store.Result, error) {
	name := aliases[strings.ToLower(strings.TrimSpace(sub.Language))]
	if name != "" {
		go j.warm(name)
	}
	question, err := timed(&log.fetch, func() (question *store.Question, err error) {
		err = keepTrying(ctx, questionTime, 0, func(ctx context.Context) error {
			question, err = j.db.Question(ctx, sub.Environment, sub.QuestionID, name, sub.IsRun())
			return err
		})
		return question, err
	})
	if err != nil {
		if store.Unavailable(err) {
			err = &notStartedError{err}
		}
		return nil, fmt.Errorf("read question: %w", err)
	}
	if err := usable(question, sub, name); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeoutCause(ctx, judgingTime, &questionError{fmt.Sprintf(
		"Question '%s' has too many slow tests: judging was stopped after %.0f minutes", question.Slug, judgingTime.Minutes())})
	defer cancel()
	tests := testsFor(question, sub)
	refs := make([]*teststore.Ref, len(tests))
	for i, test := range tests {
		refs[i] = test.Stored
	}
	stored := teststore.Start(ctx, j.storage, refs)
	defer stored.Close()

	var code *harness.Code
	if err = checkTypes(question.IOSchema); err == nil {
		code, err = harness.Wrap(name, sub.SourceCode, wrapperSchema(question.IOSchema, copyIgnoredSettings))
	}
	if err != nil {
		return nil, &questionError{fmt.Sprintf("Question '%s' cannot be judged in %s: %v", question.Slug, name, err)}
	}
	program, err := timed(&log.compile, func() (program, error) { return j.prepare(ctx, name, code.Source) })
	var compileError *language.CompileError
	if errors.As(err, &compileError) {
		return &store.Result{
			Status:       store.Completed,
			Verdict:      compileFailed,
			ErrorMessage: "Compilation failed.",
			Judged:       &store.Judged{CompileOutput: cut(code.StudentLines(compileError.Text), maxText)},
		}, nil
	}
	if err != nil {
		return nil, tooSlow(ctx, err)
	}
	defer program.Close()

	limits, err := limitsFor(question, name)
	if err != nil {
		return nil, err
	}
	run := testRun{
		code: code, program: program, limits: limits,
		mode: compareMode(question.IOSchema), tests: tests, stored: stored,
	}
	results, err := timed(&log.tests, func() ([]store.TestResult, error) { return run.all(ctx, log) })
	if err != nil {
		return nil, tooSlow(ctx, err)
	}
	verdict, counts, slowest := summarize(results)
	return &store.Result{Status: store.Completed, Verdict: verdict, Judged: &store.Judged{
		ExecutionTimeMs: slowest, MemoryUsedBytes: run.peakMemory, Tests: counts, TestResults: results,
	}}, nil
}

// tooSlow returns the reason instead of the error if judgingTime ran out.
func tooSlow(ctx context.Context, err error) error {
	var reason *questionError
	if errors.As(context.Cause(ctx), &reason) {
		return reason
	}
	return err
}

// usable checks in the order of the first executor, with its messages.
func usable(question *store.Question, sub *store.Submission, name string) error {
	switch {
	case question == nil:
		return &questionError{fmt.Sprintf("Question '%s' not found", sub.QuestionID)}
	case name == "":
		return &questionError{fmt.Sprintf("Unsupported language: '%s'", sub.Language)}
	case question.SupportedLanguages != nil && !slices.Contains(question.SupportedLanguages, name):
		return &questionError{fmt.Sprintf("Language '%s' is not enabled for question '%s'", name, question.Slug)}
	case len(question.Tests) == 0:
		return &questionError{fmt.Sprintf("Question '%s' has no enabled test cases", question.Slug)}
	}
	return nil
}

// testsFor adds the student's own input to the tests of the question.
func testsFor(question *store.Question, sub *store.Submission) []store.Test {
	tests := question.Tests
	for i := range tests {
		tests[i].ID = or(tests[i].ID, uuid.NewV4().String())
		tests[i].Visibility = or(tests[i].Visibility, store.Public)
	}
	if sub.IsRun() && sub.CustomInput != nil {
		tests = append(tests, store.Test{ID: "custom-input", Visibility: store.Custom, Input: *sub.CustomInput})
	}
	return tests
}

// The machine has 2 GB for the judge and the program together.
const (
	maxMemoryMB = 1536
	minMemoryMB = 16
	maxOutputKB = 16 << 10
)

// limitsFor takes each limit from the first place that sets it: languageLimits,
// executionLimits, the defaults of the language.
func limitsFor(question *store.Question, name string) (language.Limits, error) {
	limits, err := language.DefaultLimits(name)
	if err != nil {
		return limits, err
	}
	first, second := question.LanguageLimits[name], question.ExecutionLimits
	if ms := positive(first.TimeMs, second.TimeMs); ms > 0 {
		limits.Time = time.Duration(ms) * time.Millisecond
	}
	if mb := positive(first.MemoryMB, second.MemoryMB); mb > 0 {
		limits.Memory = min(max(mb, minMemoryMB), maxMemoryMB) << 20
	}
	limits.Output = 1024 << 10
	if kb := positive(first.OutputKB, second.OutputKB); kb > 0 {
		limits.Output = min(kb, maxOutputKB) << 10
	}
	return limits, nil
}

func positive(first, second int64) int64 {
	if first > 0 {
		return first
	}
	return second
}

// testRun runs the tests of one submission, one after another.
type testRun struct {
	code       *harness.Code
	program    program
	limits     language.Limits
	mode       string
	tests      []store.Test
	stored     *teststore.Loader
	peakMemory int64
}

// all runs every test, also after one failed.
func (t *testRun) all(ctx context.Context, log *record) ([]store.TestResult, error) {
	results := make([]store.TestResult, 0, len(t.tests))
	var texts shortener
	for i := range t.tests {
		result, err := t.one(ctx, i, log)
		if err != nil {
			return nil, fmt.Errorf("test %d: %w", i+1, err)
		}
		texts.shorten(&result)
		results = append(results, result)
	}
	return results, nil
}

func (t *testRun) one(ctx context.Context, i int, log *record) (store.TestResult, error) {
	test := t.tests[i]
	t.tests[i].Input, t.tests[i].ExpectedOutput = "", "" // frees the memory
	if test.Stored != nil {
		texts, err := timed(&log.wait, func() (teststore.Texts, error) { return t.stored.Get(ctx, i) })
		if err != nil {
			return store.TestResult{}, err
		}
		defer t.stored.Done(i)
		test.Input, test.ExpectedOutput = texts.Input, texts.ExpectedOutput
	}
	r, err := t.program.Run(ctx, []byte(test.Input), t.limits)
	if err != nil {
		return store.TestResult{}, err
	}
	t.peakMemory = max(t.peakMemory, r.PeakMemory)
	r.Stderr = []byte(t.code.StudentLines(string(r.Stderr)))
	return testResult(test, test.Input, test.ExpectedOutput, t.mode, r), nil
}
