package judge

import (
	"context"
	"embed"
	"fmt"
	"os"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"zap-judge/internal/harness"
	"zap-judge/internal/language"
	"zap-judge/internal/sandbox"
	"zap-judge/internal/store"
)

// These tests judge whole submissions in the real sandbox, with the database in memory.
// They need Linux, root and the languages: run them in the "suite" image (see README).

var runner *language.Runner

func TestMain(m *testing.M) {
	sandbox.RunChild()
	base, err := os.MkdirTemp("", "judge-test-")
	if err == nil {
		err = os.Chmod(base, 0o755)
	}
	if err == nil {
		var box *sandbox.Sandbox
		if box, err = sandbox.New(base); err == nil {
			fmt.Println("memory limit:", box.MemoryMethod())
			runner = language.NewRunner(box)
		}
	}
	code := 1
	if err != nil {
		fmt.Println("set up:", err)
	} else {
		code = m.Run()
	}
	os.RemoveAll(base)
	os.Exit(code)
}

//go:embed testdata/programs
var programs embed.FS

var extensions = map[string]string{"python": "py", "node": "js", "c": "c", "cpp": "cpp", "java": "java"}

func source(t *testing.T, name, language string) string {
	t.Helper()
	text, err := programs.ReadFile("testdata/programs/" + name + "." + extensions[language])
	if err != nil {
		t.Fatal(err)
	}
	return string(text)
}

// doubling asks for solve(n) = 2n, with 1 and 2 public, and 2 and 3 hidden.
func doubling(name, source string) *fakeDatabase {
	return &fakeDatabase{
		state: store.Ours,
		sub:   store.Submission{ID: "s", QuestionID: "q", Language: name, Mode: "SUBMIT", SourceCode: source},
		question: &store.Question{
			Slug: "double",
			IOSchema: &harness.Schema{Mode: "FUNCTION", MethodName: "solve", Params: []harness.Param{{Name: "n", Type: "int"}},
				ReturnType: "int", OutputFormat: "JSON", CompareMode: "EXACT"},
			Tests: []store.Test{test("a", "PUBLIC", "[1]", "2"), test("b", "PUBLIC", "[2]", "4"), test("c", "HIDDEN", "[2]", "4"), test("d", "HIDDEN", "[3]", "6")},
		},
	}
}

func (r *record) times() string {
	ms := func(d time.Duration) float64 { return float64(d.Microseconds()) / 1000 }
	return fmt.Sprintf("compile %6.0f ms, tests %6.0f ms, waiting %5.1f ms, total %6.0f ms",
		ms(r.compile), ms(r.tests), ms(r.wait), ms(time.Since(r.start)))
}

func TestPrograms(t *testing.T) {
	want := map[string]struct {
		verdict  string
		statuses string // of tests a, b, c and d
	}{
		"accepted": {accepted, "PASSED PASSED PASSED PASSED"},
		"wrong":    {wrongAnswer, "WRONG_ANSWER WRONG_ANSWER WRONG_ANSWER WRONG_ANSWER"},
		"partial":  {wrongAnswer, "PASSED PASSED PASSED WRONG_ANSWER"},
		"compile":  {compileFailed, ""},
		"crash":    {runtimeError, "PASSED RUNTIME_ERROR RUNTIME_ERROR PASSED"},
		"endless":  {timeLimit, "PASSED TIME_LIMIT_EXCEEDED TIME_LIMIT_EXCEEDED PASSED"},
		"memory":   {memoryLimit, "PASSED MEMORY_LIMIT_EXCEEDED MEMORY_LIMIT_EXCEEDED PASSED"},
		"output":   {outputLimit, "PASSED OUTPUT_LIMIT_EXCEEDED OUTPUT_LIMIT_EXCEEDED PASSED"},
	}
	for name := range extensions {
		for _, kind := range []string{"accepted", "wrong", "partial", "compile", "crash", "endless", "memory", "output"} {
			t.Run(name+"/"+kind, func(t *testing.T) {
				db := doubling(name, source(t, kind, name))
				j := New(db, nil, runner, 5*time.Second)
				log := &record{start: time.Now()}
				reply := j.handle(t.Context(), Job{}, log)
				t.Logf("%s", log.times())
				if db.result == nil {
					t.Fatalf("%+v %v", reply, log.err)
				}
				var statuses []string
				for _, r := range db.result.Judged.TestResults {
					statuses = append(statuses, r.Status)
				}
				if got := strings.Join(statuses, " "); reply.Code != 200 || reply.Verdict != want[kind].verdict || got != want[kind].statuses {
					t.Errorf("%+v %s, want %+v\n%s", reply, got, want[kind], db.result.Judged.CompileOutput)
					for _, r := range db.result.Judged.TestResults {
						t.Log(show(r))
					}
				}
			})
		}
	}
}

// A pressed cancel button ends the tests early.
func TestCancelStops(t *testing.T) {
	db := doubling("python", source(t, "endless", "python"))
	db.question.Tests = slices.Repeat([]store.Test{test("x", "HIDDEN", "[2]", "4")}, 20)
	db.onRenew = func() { db.state = store.Finished }
	start := time.Now()
	reply := New(db, nil, runner, 5*time.Second).Handle(t.Context(), Job{})
	if took := time.Since(start); reply.Reason != "already_terminal" || took > 7*time.Second || db.renewals != 1 || db.result != nil {
		t.Errorf("%+v after %v and %d renewals", reply, took, db.renewals)
	}
}

// A program that uses the whole processor, which the judge shares, must not delay the
// renewals much.
func TestRenewsInTime(t *testing.T) {
	db := doubling("c", source(t, "endless", "c"))
	db.question.ExecutionLimits.TimeMs = 5000
	last, longest := time.Now(), time.Duration(0)
	db.onRenew = func() {
		longest = max(longest, time.Since(last))
		last = time.Now()
	}
	reply := New(db, nil, runner, time.Second).Handle(t.Context(), Job{})
	t.Logf("%d renewals, at most %v apart", db.renewals, longest)
	if reply.Verdict != timeLimit || db.renewals < 9 || longest > 2*time.Second {
		t.Errorf("%+v", reply)
	}
}

// The service stops while a test runs: the submission is given back at once.
func TestStopGivesBack(t *testing.T) {
	db := doubling("c", source(t, "endless", "c"))
	db.question.ExecutionLimits.TimeMs = 60_000
	ctx, cancel := context.WithTimeoutCause(t.Context(), 2*time.Second, ErrShutdown)
	defer cancel()
	start := time.Now()
	reply := New(db, nil, runner, 5*time.Second).Handle(ctx, Job{})
	if took := time.Since(start); reply.Code != 500 || db.released == "" || !db.uncounted || took > 4*time.Second {
		t.Errorf("%+v after %v", reply, took)
	}
}

// slowStorage takes as long as a real bucket might.
type slowStorage struct{ fakeStorage }

func (s slowStorage) Read(ctx context.Context, object string, limit int64) ([]byte, error) {
	time.Sleep(100 * time.Millisecond)
	return s.fakeStorage.Read(ctx, object, limit)
}

// The judge's own memory stays small with 20 big tests, and they arrive while the code
// compiles. The program itself is not part of this number.
func TestBigTests(t *testing.T) {
	storage := slowStorage{fakeStorage{}}
	db := doubling("cpp", "#include <bits/stdc++.h>\nint main() { std::string s; size_t n = 0; while (std::cin >> s) n += s.size(); std::cout << n; }")
	db.question.IOSchema, db.question.Tests = nil, nil
	db.question.ExecutionLimits.TimeMs = 5000
	for i := range 20 {
		line := strings.Repeat(fmt.Sprint(i%10), 999) + "\n"
		db.question.Tests = append(db.question.Tests, store.Test{
			ID: fmt.Sprint(i), Visibility: "HIDDEN", Stored: storage.put(strings.Repeat(line, 5000+i), fmt.Sprint(999*(5000+i)))})
	}
	runtime.GC()
	var before runtime.MemStats
	runtime.ReadMemStats(&before)
	most, stop, done := uint64(0), make(chan struct{}), make(chan struct{})
	go func() {
		defer close(done)
		for {
			var now runtime.MemStats
			runtime.ReadMemStats(&now)
			most = max(most, now.HeapInuse-min(now.HeapInuse, before.HeapInuse))
			select {
			case <-stop:
				return
			case <-time.After(10 * time.Millisecond):
			}
		}
	}()
	log := &record{start: time.Now()}
	reply := New(db, storage, runner, 5*time.Second).handle(t.Context(), Job{}, log)
	close(stop)
	<-done
	t.Logf("20 tests of 5 MB: %s, heap grew by at most %d MB", log.times(), most>>20)
	if reply.Verdict != accepted || most > 300<<20 {
		t.Errorf("%+v %v", reply, log.err)
	}
}
