package play

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"strings"
	"syscall"
	"testing"
	"time"

	"zap-judge/internal/language"
	"zap-judge/internal/sandbox"
)

func TestLimits(t *testing.T) {
	const day = 24 * 3600 * 1000
	for _, c := range []struct {
		language      string
		timeMs, askMB int64
		want          time.Duration
		wantMB        int64
	}{
		{"python", 0, 0, 5 * time.Second, 256},
		{"java", 0, 0, 5 * time.Second, 512},
		{"javascript", -1, -1, 5 * time.Second, 512},
		{"c", 700, 300, 700 * time.Millisecond, 300},
		{"c", day, 100_000, 5 * time.Second, 512},
		{"java", 5000, 1, 5 * time.Second, 128},
		{"c", 1 << 62, 1 << 62, 5 * time.Second, 512},
	} {
		got := limitsOf(language.Name(c.language), Request{TimeoutMs: c.timeMs, MemoryMB: c.askMB})
		if got.Time != c.want || got.Memory != c.wantMB<<20 || got.Output != 1<<20 {
			t.Errorf("%+v: %+v", c, got)
		}
	}
}

// Refused before anything runs, and the log says nothing that the caller wrote.
func TestRefused(t *testing.T) {
	var log bytes.Buffer
	old := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&log, nil)))
	defer slog.SetDefault(old)
	for want, r := range map[string]Request{
		"Unsupported language: 'secret'":                          {Language: "secret"},
		"Unsupported language: ''":                                {},
		"Your code is too long. The limit is 256 KB.":             {Language: "py", SourceCode: strings.Repeat("secret", 50_000)},
		"Your input is too long. The limit is 1 MB.":              {Language: "C++", Stdin: strings.Repeat("secret", 200_000)},
		"Unsupported language: '" + strings.Repeat("é", 40) + "'": {Language: strings.Repeat("é", 1000)},
	} {
		_, err := New(nil).Run(context.Background(), r)
		var refused *RequestError
		if !errors.As(err, &refused) || refused.Text != want {
			t.Errorf("%q: %v", want, err)
		}
	}
	if s := log.String(); strings.Count(s, "\n") != 5 || strings.Contains(s, "secret") {
		t.Error(s)
	}
}

func TestResponse(t *testing.T) {
	limits := language.Limits{Time: 5 * time.Second, Memory: 256 << 20}
	result := func(outcome language.Outcome, r sandbox.Result) language.Result {
		r.WallTime = 1500 * time.Microsecond
		return language.Result{Outcome: outcome, Result: r}
	}
	killed := sandbox.Result{Stdout: []byte("a"), Stderr: []byte("b"), ExitCode: -1, Signal: syscall.SIGKILL}
	for _, c := range []struct {
		result language.Result
		want   Response
	}{
		{result(language.OK, sandbox.Result{Stdout: []byte(" a\r\nb\rc \xff"), Stderr: []byte("w")}),
			Response{"SUCCESS", " a\nb\nc \uFFFD", "w", 0, 1, false}},
		{result(language.RuntimeError, sandbox.Result{ExitCode: 3}), Response{"RUNTIME_ERROR", "", "", 3, 1, false}},
		{result(language.RuntimeError, sandbox.Result{ExitCode: -1, Signal: syscall.SIGSEGV}), Response{"RUNTIME_ERROR", "", "", -11, 1, false}},
		{result(language.TimeLimit, killed), Response{"TIME_LIMIT_EXCEEDED", "a", "Execution timed out. The limit is 5s.\nb", -1, 1, true}},
		{result(language.MemoryLimit, killed), Response{"RUNTIME_ERROR", "a", "Memory limit exceeded. The limit is 256 MB.\nb", -9, 1, false}},
	} {
		if got := responseTo(c.result, limits); got != c.want {
			t.Errorf("got  %+v\nwant %+v", got, c.want)
		}
	}
	killed.Stdout = bytes.Repeat([]byte("x"), 1<<20)
	got := responseTo(result(language.OutputLimit, killed), limits)
	if got.Status != "RUNTIME_ERROR" || len(got.Stdout) != 4<<10 || !strings.HasPrefix(got.Stderr, "Output limit exceeded.") {
		t.Errorf("too much output: %s, %d bytes, %s", got.Status, len(got.Stdout), got.Stderr)
	}
}

func TestBatchLimits(t *testing.T) {
	inputs := func(n int) []string { return make([]string, n) }
	for _, b := range []Batch{
		{Language: "python"},
		{Language: "python", Stdins: inputs(maxBatch + 1)},
		{Language: "cobol", Stdins: inputs(1)},
		{Language: "python", SourceCode: strings.Repeat("a", maxSource+1), Stdins: inputs(1)},
		{Language: "python", Stdins: []string{"", strings.Repeat("a", maxInput+1)}},
	} {
		_, err := batchLimits(language.Name(b.Language), b)
		var refused *RequestError
		if !errors.As(err, &refused) {
			t.Errorf("%s with %d inputs was not refused: %v", b.Language, len(b.Stdins), err)
		}
	}
	for asked, want := range map[int64]time.Duration{0: maxBatchTime, 500: 500 * time.Millisecond, 60_000: maxBatchTime} {
		limits, err := batchLimits("java", Batch{Language: "java", Stdins: inputs(maxBatch), TimeoutMs: asked})
		if err != nil || limits.Time != want || limits.Memory != 512<<20 {
			t.Errorf("asked %d: %+v %v", asked, limits, err)
		}
	}
}
