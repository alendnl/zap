package judge

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"syscall"
	"testing"
	"testing/synctest"
	"time"
	"unicode/utf8"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"

	"zap-judge/internal/harness"
	"zap-judge/internal/language"
	"zap-judge/internal/store"
)

func init() { slog.SetDefault(slog.New(slog.DiscardHandler)) }

// scripted is a program whose input says how it ends.
type scripted struct {
	ran     []string
	limits  language.Limits
	during  func()
	stopped context.Context // of the test that runs
	closed  bool
}

func (p *scripted) Run(ctx context.Context, stdin []byte, limits language.Limits) (language.Result, error) {
	in := string(stdin)
	p.ran, p.limits = append(p.ran, in), limits
	p.stopped = ctx
	if p.during != nil {
		p.during()
	}
	if ctx.Err() != nil {
		return language.Result{}, ctx.Err()
	}
	r := language.Result{Outcome: language.OK}
	r.WallTime, r.PeakMemory = time.Duration(len(p.ran))*1900*time.Microsecond, int64(len(p.ran))
	r.Stdout = []byte(in + "  \n\n")
	switch in {
	case "time":
		r.Outcome = language.TimeLimit
	case "memory":
		r.Outcome = language.MemoryLimit
	case "output":
		r.Outcome = language.OutputLimit
	case "crash":
		r.Outcome, r.Stderr = language.RuntimeError, []byte("bad\r\nluck\r")
	case "signal":
		r.Outcome, r.Signal, r.ExitCode = language.RuntimeError, syscall.SIGSEGV, -1
	case "exit":
		r.Outcome, r.ExitCode = language.RuntimeError, 3
	case "bytes":
		r.Stdout = []byte{0xff}
	case "broken":
		return language.Result{}, errors.New("sandbox broke")
	}
	return r, nil
}

func (p *scripted) Close() error { p.closed = true; return nil }

func test(id, visibility, input, expected string) store.Test {
	return store.Test{ID: id, Visibility: visibility, Input: input, ExpectedOutput: expected}
}

func setUp(tests ...store.Test) (*Judge, *fakeDatabase, *scripted) {
	db := &fakeDatabase{
		state:    store.Ours,
		sub:      store.Submission{ID: "s", QuestionID: "q", Language: "python", Mode: "SUBMIT", SourceCode: "print(input())"},
		question: &store.Question{Slug: "slug", Tests: tests},
	}
	p := &scripted{}
	return &Judge{
		db: db, storage: fakeStorage{}, warm: func(string) {}, renewEvery: time.Hour, busy: make(chan struct{}, 1),
		prepare: func(context.Context, string, string) (program, error) { return p, nil },
	}, db, p
}

func show(r store.TestResult) string {
	text := func(s *string) string {
		if s == nil {
			return "-"
		}
		return fmt.Sprintf("%q", *s)
	}
	return fmt.Sprintf("%s %s %v %s in=%s want=%s got=%s error=%s", r.ID, r.Visibility, r.Passed, r.Status,
		text(r.Input), text(r.ExpectedOutput), text(r.ActualOutput), text(r.Error))
}

func TestResults(t *testing.T) {
	j, db, p := setUp()
	var want []string
	add := func(input, expected, result string) {
		db.question.Tests = append(db.question.Tests, test(input, "PUBLIC", input, expected))
		want = append(want, input+" PUBLIC "+result)
	}
	add("yes", "yes \n", `true PASSED in="yes" want="yes" got="yes" error=-`)
	add("no", "yes", `false WRONG_ANSWER in="no" want="yes" got="no" error=-`)
	add("time", "x", `false TIME_LIMIT_EXCEEDED in="time" want="x" got="" error="Execution timed out."`)
	add("memory", "x", `false MEMORY_LIMIT_EXCEEDED in="memory" want="x" got="memory" error="Memory limit exceeded."`)
	add("output", "x", `false OUTPUT_LIMIT_EXCEEDED in="output" want="x" got="output\n\n\n[OUTPUT TRUNCATED: Limit Exceeded]" error="Output size limit exceeded."`)
	add("crash", "x", `false RUNTIME_ERROR in="crash" want="x" got="crash" error="bad\nluck\n"`)
	add("signal", "x", `false RUNTIME_ERROR in="signal" want="x" got="signal" error="Non-zero exit code: -11"`)
	add("exit", "x", `false RUNTIME_ERROR in="exit" want="x" got="exit" error="Non-zero exit code: 3"`)
	add("bytes", "x", `false RUNTIME_ERROR in="bytes" want="x" got="" error="The program printed bytes that are not UTF-8 text."`)
	for _, input := range []string{"yes", "no", "crash", "time", "output", "memory", "bytes"} {
		db.question.Tests = append(db.question.Tests, test("h-"+input, "HIDDEN", input, "yes"))
	}
	want = append(want,
		"h-yes HIDDEN true PASSED in=- want=- got=- error=-",
		"h-no HIDDEN false WRONG_ANSWER in=- want=- got=- error=-",
		"h-crash HIDDEN false RUNTIME_ERROR in=- want=- got=- error=-",
		"h-time HIDDEN false TIME_LIMIT_EXCEEDED in=- want=- got=- error=-",
		"h-output HIDDEN false OUTPUT_LIMIT_EXCEEDED in=- want=- got=- error=-",
		"h-memory HIDDEN false MEMORY_LIMIT_EXCEEDED in=- want=- got=- error=-",
		"h-bytes HIDDEN false RUNTIME_ERROR in=- want=- got=- error=-")

	reply := j.Handle(t.Context(), Job{SubmissionID: "s"})
	if reply != (Reply{200, "completed", "", "RUNTIME_ERROR"}) || db.activities != 1 || !p.closed {
		t.Errorf("reply %+v, %d activities, closed %v", reply, db.activities, p.closed)
	}
	r := db.result
	for i, w := range want {
		if got := show(r.Judged.TestResults[i]); got != w {
			t.Errorf("got  %s\nwant %s", got, w)
		}
	}
	if r.Status != "COMPLETED" || r.ErrorMessage != "" || r.Judged.Tests != (store.Tests{Total: 16, Passed: 2, Failed: 14}) ||
		r.Judged.ExecutionTimeMs != 30 || r.Judged.MemoryUsedBytes != 16 || r.Judged.TestResults[0].ExecutionTimeMs != 1 {
		t.Errorf("%+v %+v", r, r.Judged.Tests)
	}
}

func TestVerdictOrder(t *testing.T) {
	order := []string{"yes", "no", "output", "time", "memory", "crash"}
	verdicts := []string{accepted, wrongAnswer, outputLimit, timeLimit, memoryLimit, runtimeError}
	for a := range order {
		for b := range order {
			j, db, _ := setUp(test("1", "PUBLIC", order[a], "yes"), test("2", "HIDDEN", order[b], "yes"))
			if j.Handle(t.Context(), Job{}); db.result.Verdict != verdicts[max(a, b)] {
				t.Errorf("%s and %s: %s", order[a], order[b], db.result.Verdict)
			}
		}
	}
}

func TestRunAndSubmit(t *testing.T) {
	tests := []store.Test{test("a", "PUBLIC", "yes", "yes"), test("b", "HIDDEN", "no", "yes"), test("", "", "yes", "yes")}
	custom := "time"
	for _, c := range []struct {
		mode    string
		custom  *string
		ran     string
		verdict string
		total   int
	}{
		{"SUBMIT", nil, "yes no yes", wrongAnswer, 3},
		{"SUBMIT", &custom, "yes no yes", wrongAnswer, 3},
		{"RUN", nil, "yes yes", accepted, 2},
		{"RUN", &custom, "yes yes time", accepted, 2}, // the own input does not count
		{"RUN", new(string), "yes yes ", accepted, 2},
	} {
		j, db, p := setUp(tests...)
		db.sub.Mode, db.sub.CustomInput = c.mode, c.custom
		j.Handle(t.Context(), Job{})
		if ran := strings.Join(p.ran, " "); ran != c.ran || db.result.Verdict != c.verdict || db.result.Judged.Tests.Total != c.total {
			t.Errorf("%s: ran %q, %s, %+v", c.mode, ran, db.result.Verdict, db.result.Judged.Tests)
		}
		results := db.result.Judged.TestResults
		if last := results[c.total-1]; last.Visibility != "PUBLIC" || len(last.ID) != 36 {
			t.Errorf("a test without id and visibility: %s", show(last))
		}
		if len(results) > c.total {
			want := `custom-input CUSTOM false TIME_LIMIT_EXCEEDED in="time" want=- got="" error="Execution timed out."`
			if *c.custom == "" {
				want = `custom-input CUSTOM true CUSTOM in="" want=- got="" error=-`
			}
			if got := show(results[c.total]); got != want {
				t.Errorf("got  %s\nwant %s", got, want)
			}
		}
	}
}

func TestCompileError(t *testing.T) {
	j, db, _ := setUp(test("a", "PUBLIC", "", ""))
	j.prepare = func(context.Context, string, string) (program, error) {
		return nil, &language.CompileError{Text: `File "solution.py", line 1` + "\nwrong"}
	}
	reply := j.Handle(t.Context(), Job{})
	r := db.result
	if reply.Code != 200 || r.Status != "COMPLETED" || r.Verdict != compileFailed || r.ErrorMessage != "Compilation failed." ||
		r.Judged.CompileOutput != `File "solution.py", line 1`+"\nwrong" || r.Judged.Tests != (store.Tests{}) || db.activities != 1 {
		t.Errorf("%+v %+v", reply, r)
	}
}

func TestQuestionAtFault(t *testing.T) {
	for want, change := range map[string]func(*fakeDatabase){
		"Question 'q' not found":                    func(db *fakeDatabase) { db.question, db.sub.Language = nil, "cobol" },
		"Unsupported language: 'cobol'":             func(db *fakeDatabase) { db.sub.Language = "cobol" },
		"Question 'slug' has no enabled test cases": func(db *fakeDatabase) { db.question.Tests = nil },
		"Language 'node' is not enabled for question 'slug'": func(db *fakeDatabase) {
			db.sub.Language, db.question.SupportedLanguages = " JS", []string{"python"}
		},
		"Question 'slug' cannot be judged in python: unsupported parameter type 'Foo'": func(db *fakeDatabase) {
			db.question.IOSchema = &harness.Schema{Params: []harness.Param{{Name: "a", Type: "Foo"}}}
		},
		"Question 'slug' cannot be judged in python: unsupported return type 'Foo'": func(db *fakeDatabase) {
			db.question.IOSchema = &harness.Schema{ReturnType: "Foo"}
		},
		"Question 'slug' cannot be judged in c: type not supported in this language: \"Integer\"": func(db *fakeDatabase) {
			db.sub.Language, db.sub.SourceCode = "c", "int solve(int* a, int aSize) { return 1; }"
			db.question.IOSchema = &harness.Schema{Params: []harness.Param{{Name: "a", Type: "Integer[]"}}, ReturnType: "int"}
		},
	} {
		j, db, p := setUp(test("a", "PUBLIC", "", ""))
		change(db)
		reply := j.Handle(t.Context(), Job{})
		if reply != (Reply{200, "failed", "permanent_execution_error", systemError}) || len(p.ran) > 0 || db.activities != 1 ||
			db.result.Status != "FAILED" || db.result.ErrorMessage != want || db.result.Judged != nil {
			t.Errorf("want %q\n%+v %+v", want, reply, db.result)
		}
	}
}

func TestInternalErrors(t *testing.T) {
	broken := errors.New("secret address")
	for name, change := range map[string]func(*Judge, *fakeDatabase){
		"question": func(_ *Judge, db *fakeDatabase) { db.questionError = store.ErrUnreadable },
		"compile": func(j *Judge, _ *fakeDatabase) {
			j.prepare = func(context.Context, string, string) (program, error) { return nil, broken }
		},
		"run":         func(_ *Judge, db *fakeDatabase) { db.question.Tests[1].Input = "broken" },
		"stored test": func(_ *Judge, db *fakeDatabase) { db.question.Tests[1].Stored = fakeStorage{}.put("in", "out") },
		"no storage set": func(j *Judge, db *fakeDatabase) {
			db.question.Tests[1].Stored = fakeStorage{}.put("a", "b")
			j.storage = nil
		},
		"save": func(_ *Judge, db *fakeDatabase) { db.saveError = mongo.CommandError{Code: 2} },
	} {
		for before := range 5 {
			j, db, p := setUp(test("a", "PUBLIC", "yes", "yes"), test("b", "HIDDEN", "yes", "yes"))
			change(j, db)
			db.sub.Judge.Tries = before
			if before >= 3 {
				db.saveError = nil
			}
			reply := j.Handle(t.Context(), Job{Retry: 50})
			if before < 3 {
				if reply != (Reply{500, "retry", "internal_error", ""}) || db.result != nil || db.released != tryAgainMessage || db.uncounted || db.activities != 0 {
					t.Errorf("%s, try %d: %+v %+v %q", name, before+1, reply, db.result, db.released)
				}
			} else if reply != (Reply{200, "failed", "tries_used_up", systemError}) || db.result.Status != "FAILED" || len(p.ran) != 0 ||
				db.result.ErrorMessage != "System error, please submit again." || db.released != "" || db.activities != 1 {
				t.Errorf("%s, after all tries: %+v %+v", name, reply, db.result)
			}
		}
	}
}

// The database goes away at each step. The clock is not the real one.
func TestDatabaseDown(t *testing.T) {
	down := errors.New("no primary")
	run := func(name string, f func(t *testing.T, j *Judge, db *fakeDatabase, p *scripted)) {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				j, db, p := setUp(test("a", "PUBLIC", "yes", "yes"))
				f(t, j, db, p)
			})
		})
	}
	unavailable := Reply{503, "retry", "database_error", ""}
	run("claim", func(t *testing.T, j *Judge, db *fakeDatabase, _ *scripted) {
		db.claimError = down
		if reply := j.Handle(t.Context(), Job{}); reply != unavailable || !db.uncounted || db.result != nil {
			t.Errorf("%+v", reply)
		}
	})
	run("unreadable submission", func(t *testing.T, j *Judge, db *fakeDatabase, _ *scripted) {
		db.claimError = store.ErrUnreadable
		if reply := j.Handle(t.Context(), Job{}); reply.Code != 200 || db.result.Status != "FAILED" {
			t.Errorf("%+v", reply)
		}
	})
	run("question, short", func(t *testing.T, j *Judge, db *fakeDatabase, _ *scripted) {
		db.questionError = down
		db.questionBack = time.Now().Add(2 * time.Minute)
		if reply := j.Handle(t.Context(), Job{}); reply.Verdict != accepted {
			t.Errorf("%+v", reply)
		}
	})
	run("question, long", func(t *testing.T, j *Judge, db *fakeDatabase, p *scripted) {
		db.questionError = down
		if reply := j.Handle(t.Context(), Job{}); reply != unavailable || !db.uncounted || len(p.ran) != 0 {
			t.Errorf("%+v", reply)
		}
	})
	run("save, short", func(t *testing.T, j *Judge, db *fakeDatabase, p *scripted) {
		db.saveError = down
		db.saveBack = time.Now().Add(9 * time.Minute)
		if reply := j.Handle(t.Context(), Job{}); reply.Verdict != accepted || len(p.ran) != 1 || db.activities != 1 {
			t.Errorf("%+v, ran %d", reply, len(p.ran))
		}
	})
	run("save, long", func(t *testing.T, j *Judge, db *fakeDatabase, _ *scripted) {
		db.saveError = down
		start := time.Now()
		reply := j.Handle(t.Context(), Job{})
		if took := time.Since(start); reply.Reason != "internal_error" || db.uncounted || took < saveTime || took > saveTime+shortTime {
			t.Errorf("%+v after %v", reply, took)
		}
	})
	run("activity", func(t *testing.T, j *Judge, db *fakeDatabase, _ *scripted) {
		db.activityError = down
		if reply := j.Handle(t.Context(), Job{}); reply != (Reply{503, "retry", "activity_not_saved", ""}) || db.result == nil {
			t.Errorf("%+v", reply)
		}
		// The next call only does what is missing.
		db.sub.Judge.By, db.sub.Verdict, db.activityError, db.activities = "me", accepted, nil, 0
		if reply := j.Handle(t.Context(), Job{}); reply.Reason != "already_terminal" || reply.Code != 200 || db.activities != 1 || db.saves != 1 {
			t.Errorf("next call: %+v, %d activities, %d saves", reply, db.activities, db.saves)
		}
		db.activityError = store.ErrUnreadable
		if reply := j.Handle(t.Context(), Job{}); reply.Code != 200 {
			t.Errorf("unreadable record: %+v", reply)
		}
		db.sub.Verdict, db.activities = "CANCELLED", 0
		if j.Handle(t.Context(), Job{}); db.activities != 0 {
			t.Error("a cancelled submission was counted here too")
		}
	})
	run("longest call", func(t *testing.T, j *Judge, db *fakeDatabase, p *scripted) {
		db.questionError, db.saveError = down, down
		db.questionBack = time.Now().Add(questionTime - 2*time.Second)
		p.during = func() { time.Sleep(judgingTime - time.Second) }
		start := time.Now()
		if j.Handle(t.Context(), Job{}); time.Since(start) > 29*time.Minute || time.Since(start) < 27*time.Minute {
			t.Errorf("%v", time.Since(start))
		}
	})
}

func TestTooSlow(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		j, db, p := setUp(make([]store.Test, 100)...)
		p.during = func() { time.Sleep(10 * time.Second) }
		reply := j.Handle(t.Context(), Job{})
		if reply.Reason != "permanent_execution_error" || len(p.ran) > 91 || !strings.Contains(db.result.ErrorMessage, "15 minutes") {
			t.Errorf("%+v, ran %d, %+v", reply, len(p.ran), db.result)
		}
	})
}

func TestNotOurs(t *testing.T) {
	for state, want := range map[store.State]Reply{
		store.Missing:  {200, "acknowledged", "submission_not_found", ""},
		store.Finished: {200, "acknowledged", "already_terminal", ""},
		store.Busy:     {409, "retry", "already_being_processed", ""},
	} {
		j, db, p := setUp(test("a", "PUBLIC", "yes", "yes"))
		db.state = state
		if reply := j.Handle(t.Context(), Job{Retry: 2}); reply != want || len(p.ran) > 0 {
			t.Errorf("before: %+v", reply)
		}

		// It changes during the first of two tests, which is stopped.
		j, db, p = setUp(test("a", "PUBLIC", "yes", "yes"), test("b", "PUBLIC", "yes", "yes"))
		j.renewEvery = time.Millisecond
		p.during = func() {
			db.mu.Lock()
			db.state = state
			db.mu.Unlock()
			<-p.stopped.Done()
		}
		if reply := j.Handle(t.Context(), Job{Retry: 2}); reply != want || len(p.ran) != 1 || db.result != nil || db.activities != 0 || !p.closed {
			t.Errorf("between tests: %+v, ran %d", reply, len(p.ran))
		}

		// It changes during the last test, and is noticed when saving.
		j, db, p = setUp(test("a", "PUBLIC", "yes", "yes"))
		p.during = func() { db.state = state }
		if reply := j.Handle(t.Context(), Job{Retry: 2}); reply != want || db.result != nil || db.activities != 0 {
			t.Errorf("when saving: %+v", reply)
		}
	}
}

func TestRenew(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		j, db, p := setUp(make([]store.Test, 30)...)
		db.renewError = errors.New("no answer") // must not stop the tests
		j.renewEvery = 5 * time.Second
		p.during = func() { time.Sleep(time.Second) }
		j.Handle(t.Context(), Job{})
		if db.renewals < 5 || db.renewals > 6 || db.result == nil || len(p.ran) != 30 {
			t.Errorf("%d renewals, ran %d", db.renewals, len(p.ran))
		}
		time.Sleep(time.Minute)
		if db.renewals > 6 {
			t.Error("renewed after the end")
		}
	})
}

func TestStop(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		// The service stops during a test: the submission is given back, and the try does not count.
		j, db, p := setUp(test("a", "PUBLIC", "yes", "yes"))
		ctx, cancel := context.WithCancelCause(t.Context())
		p.during = func() { cancel(ErrShutdown) }
		if reply := j.Handle(ctx, Job{}); reply != (Reply{500, "retry", "shutting_down", ""}) || db.released == "" || !db.uncounted || db.result != nil {
			t.Errorf("%+v %+v", reply, db)
		}
		// The caller went away. That counts, or a limit that is too short would repeat it for hours.
		j, db, p = setUp(test("a", "PUBLIC", "yes", "yes"))
		ctx, gone := context.WithCancel(t.Context())
		p.during = gone
		if reply := j.Handle(ctx, Job{}); reply.Reason != "internal_error" || db.released == "" || db.uncounted {
			t.Errorf("%+v %+v", reply, db)
		}
		// It stops while the result is saved: that goes on for a moment. The fake refuses a
		// cancelled context.
		for wait, saved := range map[time.Duration]bool{0: true, 2 * time.Second: true, time.Minute: false} {
			j, db, _ = setUp(test("a", "PUBLIC", "yes", "yes"))
			ctx, cancel = context.WithCancelCause(t.Context())
			db.saveError = errors.New("down")
			db.onSave = func() {
				if db.saves == 1 {
					cancel(ErrShutdown)
					db.saveBack = time.Now().Add(wait)
				}
			}
			start := time.Now()
			reply := j.Handle(ctx, Job{})
			if (db.result != nil) != saved || (reply.Code == 200) != saved || time.Since(start) > 2*lastChance {
				t.Errorf("down for %v: %+v after %v", wait, reply, time.Since(start))
			}
		}
		j.busy <- struct{}{}
		if reply := j.Handle(ctx, Job{}); reply.Code != 500 {
			t.Errorf("while another one runs: %+v", reply)
		}
	})
}

func TestLimits(t *testing.T) {
	type limits = store.Limits
	for _, c := range []struct {
		own, all limits
		want     string
	}{
		{limits{}, limits{}, "1s 512 1024"},
		{limits{}, limits{TimeMs: 2000, MemoryMB: 256, OutputKB: 64}, "2s 256 64"},
		{limits{TimeMs: 1500, MemoryMB: 300}, limits{TimeMs: 2000, MemoryMB: 256, OutputKB: 64}, "1.5s 300 64"},
		{limits{TimeMs: 1500}, limits{MemoryMB: 256}, "1.5s 256 1024"},
		{limits{TimeMs: -1, MemoryMB: 1, OutputKB: 1 << 30}, limits{}, "1s 16 16384"},
		{limits{MemoryMB: 1 << 40}, limits{}, "1s 1536 1024"},
	} {
		q := &store.Question{ExecutionLimits: c.all, LanguageLimits: map[string]limits{"java": c.own}}
		l, err := limitsFor(q, "java")
		if got := fmt.Sprint(l.Time, l.Memory>>20, l.Output>>10); got != c.want || err != nil {
			t.Errorf("%+v %+v: %s, want %s", c.own, c.all, got, c.want)
		}
	}
	j, db, p := setUp(test("a", "PUBLIC", "", ""))
	db.question.LanguageLimits = map[string]limits{"python": {TimeMs: 700}}
	if j.Handle(t.Context(), Job{}); db.asked != "python" || p.limits.Time != 700*time.Millisecond {
		t.Errorf("asked %q, %+v", db.asked, p.limits)
	}
}

//go:embed testdata/limits.json
var sharedLimits []byte

// The API shows limits by the same rule and reads the same examples.
func TestSharedLimits(t *testing.T) {
	var file struct {
		Cases []struct {
			Name     string
			Question store.Question
			Want     map[string][3]int64
		}
	}
	if err := bson.UnmarshalExtJSON(sharedLimits, false, &file); err != nil || len(file.Cases) == 0 {
		t.Fatal(len(file.Cases), err)
	}
	for _, c := range file.Cases {
		for name, want := range c.Want {
			l, err := limitsFor(&c.Question, name)
			if got := [3]int64{l.Time.Milliseconds(), l.Memory >> 20, l.Output >> 10}; got != want || err != nil {
				t.Errorf("%s, %s: %v, want %v (%v)", c.Name, name, got, want, err)
			}
		}
	}
}

func TestIgnoredSettings(t *testing.T) {
	schema := &harness.Schema{Mode: "PROGRAM", OutputFormat: "LINES", CompareMode: "UNORDERED", ReturnType: "int[]"}
	const source = "class Solution:\n    def solve(self):\n        return [2, 1]\n"
	wrap := func(copyIgnored bool, mode string) string {
		schema.Mode = mode
		code, err := harness.Wrap("python", source, wrapperSchema(schema, copyIgnored))
		if err != nil {
			t.Fatal(err)
		}
		return code.Source
	}
	if !copyIgnoredSettings {
		t.Error("PROGRAM and LINES now work. That changes marks: is it decided?")
	}
	if wrap(true, "PROGRAM") == source || wrap(false, "PROGRAM") != source {
		t.Error("PROGRAM must be ignored exactly when the mistake is copied")
	}
	if live := wrap(true, "FUNCTION"); !strings.Contains(live, "OUTPUTFORMAT.LINES") || !strings.Contains(live, "COMPAREMODE.UNORDERED") {
		t.Error("LINES must not reach the wrapper when the mistake is copied")
	}
	if right := wrap(false, "FUNCTION"); !strings.Contains(right, `"LINES"`) {
		t.Error("LINES must reach the wrapper when the mistake is not copied")
	}
	if wrapperSchema(nil, true) != nil || wrapperSchema(&harness.Schema{}, true).MethodName != "solve" {
		t.Error("no schema stays no schema, an empty one gets the defaults")
	}
	// compareMode always works.
	j, db, _ := setUp(test("a", "PUBLIC", "[2, 1]", "[1, 2]"))
	if db.question.IOSchema = schema; j.Handle(t.Context(), Job{}).Verdict != accepted {
		t.Error("UNORDERED does not work")
	}
	if db.question.IOSchema, db.state = nil, store.Ours; j.Handle(t.Context(), Job{}).Verdict != wrongAnswer {
		t.Error("the default is not EXACT")
	}
}

func TestStoredTests(t *testing.T) {
	big := strings.Repeat("é", 100_000)
	storage := fakeStorage{}
	j, db, p := setUp(
		store.Test{ID: "a", Visibility: "PUBLIC", Stored: storage.put(big, big)},
		test("b", "PUBLIC", "x", "x"),
		store.Test{ID: "c", Visibility: "HIDDEN", Stored: storage.put("no", "yes")})
	j.storage = storage
	reply := j.Handle(t.Context(), Job{})
	results := db.result.Judged.TestResults
	if reply.Verdict != wrongAnswer || p.ran[0] != big || !results[0].Passed || !results[1].Passed || results[2].Passed {
		t.Errorf("%+v", reply)
	}
	if utf8.RuneCountInString(*results[0].Input) > maxText+100 || results[2].Input != nil {
		t.Error("saved text of a stored test")
	}
}

// An outage never counts as a try. A missing object does, see TestInternalErrors.
func TestStorageDown(t *testing.T) {
	j, db, _ := setUp(test("a", "PUBLIC", "yes", "yes"))
	storage := fakeStorage{}
	db.question.Tests = append(db.question.Tests, store.Test{ID: "b", Visibility: "HIDDEN", Stored: storage.put("yes", "yes")})
	j.storage = storageDown{}
	db.sub.Judge.Tries = 2
	if reply := j.Handle(t.Context(), Job{}); reply != (Reply{500, "retry", "storage_error", ""}) || !db.uncounted || db.released != tryAgainMessage || db.result != nil {
		t.Errorf("%+v %+v", reply, db.result)
	}
	j.storage = storage
	if reply := j.Handle(t.Context(), Job{}); reply.Verdict != accepted {
		t.Errorf("storage is back: %+v", reply)
	}
}

func TestShorten(t *testing.T) {
	if got := cut("éééé", 3); got != "ééé\n[cut here: only the first 3 of 4 characters are kept]" {
		t.Errorf("%q", got)
	}
	if text := strings.Repeat("é", maxText); cut(text, maxText) != text || cut("ab", 2) != "ab" {
		t.Error("cut a text that fits")
	}

	// 200 tests with four long texts each must fit into a document, and still pass.
	long := strings.Repeat("x", 100_000)
	tests := make([]store.Test, 200)
	for i := range tests {
		tests[i] = test(fmt.Sprint(i), "PUBLIC", long, long)
	}
	j, db, _ := setUp(tests...)
	db.sub.Mode, db.sub.CustomInput = "RUN", &long
	j.Handle(t.Context(), Job{})
	size := 0
	for i, r := range db.result.Judged.TestResults {
		n := len(*r.Input)
		size += n + len(*r.ActualOutput)
		if !r.Passed || (i == 0 || r.Visibility == "CUSTOM") && n < maxText || i == 150 && n > 300 {
			t.Errorf("test %d: %v %d", i, r.Passed, n)
		}
	}
	if db.result.Verdict != accepted || size > 3*maxTexts {
		t.Errorf("%s, %d bytes", db.result.Verdict, size)
	}
}

// The log says what happened, and nothing that a student or a teacher wrote.
func TestLog(t *testing.T) {
	var out bytes.Buffer
	defer slog.SetDefault(slog.Default())
	slog.SetDefault(slog.New(slog.NewJSONHandler(&out, nil)))
	j, db, _ := setUp(test("a", "PUBLIC", "SECRET-in", "SECRET-out"), test("b", "PUBLIC", "crash", "SECRET"))
	db.sub.SourceCode = "SECRET-code"
	j.Handle(t.Context(), Job{SubmissionID: "s1", Environment: "qa", TaskName: "t1", Retry: 1})
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	var line struct {
		SubmissionID, Environment, TaskName, Language, Verdict, Status string
		Retry, Try, Code, TestsTotal                                   int
		Ms                                                             map[string]float64
	}
	if err := json.Unmarshal([]byte(lines[len(lines)-1]), &line); err != nil {
		t.Fatal(err)
	}
	if line.SubmissionID != "s1" || line.Environment != "qa" || line.TaskName != "t1" || line.Language != "python" ||
		line.Verdict != runtimeError || line.Status != "completed" || line.Retry != 1 || line.Try != 1 || line.Code != 200 || line.TestsTotal != 2 {
		t.Errorf("%+v", line)
	}
	for _, step := range []string{"claim", "fetch", "compile", "tests", "waitForStoredTests", "save", "activity", "total"} {
		if _, ok := line.Ms[step]; !ok {
			t.Errorf("no time for %s", step)
		}
	}
	if strings.Contains(out.String(), "SECRET") {
		t.Error(out.String())
	}
}
