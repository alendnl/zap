package language

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"zap-judge/internal/sandbox"
)

// These tests need Linux, root and the languages: run them in the "suite" image (see
// README). The student programs are in programs_linux_test.go.

var (
	base   string
	runner *Runner
	names  = []string{"python", "node", "c", "cpp", "java"}
)

func TestMain(m *testing.M) {
	sandbox.RunChild()
	code := 1
	if err := setUp(); err != nil {
		fmt.Println("set up:", err)
	} else {
		code = m.Run()
	}
	os.RemoveAll(base)
	os.Exit(code)
}

func setUp() (err error) {
	if base, err = os.MkdirTemp("", "language-test-"); err != nil {
		return err
	}
	if err = os.Chmod(base, 0o755); err != nil {
		return err
	}
	box, err := sandbox.New(base)
	if err != nil {
		return err
	}
	fmt.Println("memory limit:", box.MemoryMethod())
	runner = NewRunner(box)
	return nil
}

func prepare(t *testing.T, name, source string) *Program {
	t.Helper()
	start := time.Now()
	p, err := runner.Prepare(context.Background(), name, source)
	if err != nil {
		t.Fatalf("%s: %v", name, err)
	}
	t.Logf("%s: prepared in %v", name, time.Since(start).Round(time.Millisecond))
	t.Cleanup(func() { p.Close() })
	return p
}

func compileError(t *testing.T, name, source string) string {
	t.Helper()
	start := time.Now()
	p, err := runner.Prepare(context.Background(), name, source)
	if err == nil {
		p.Close()
	}
	var ce *CompileError
	if !errors.As(err, &ce) {
		t.Fatalf("%s: wanted a compile error, got %v", name, err)
	}
	took := time.Since(start)
	t.Logf("%s: %v, %d bytes: %.400s", name, took.Round(time.Millisecond), len(ce.Text), ce.Text)
	if took > compileLimits.Time+3*time.Second {
		t.Errorf("%s: took %v", name, took)
	}
	if len(ce.Text) > maxCompileText+200 {
		t.Errorf("%s: the text has %d bytes", name, len(ce.Text))
	}
	for _, path := range []string{"/program", "/box", "/usr", "/tmp", base} {
		if strings.Contains(ce.Text, path) {
			t.Errorf("%s: the text shows %s: %s", name, path, ce.Text)
		}
	}
	return ce.Text
}

// roomy limits are for tests that are not about time.
func roomy(p *Program) Limits { return Limits{Time: 15 * time.Second, Memory: p.lang.memory} }

func run(t *testing.T, p *Program, stdin string, limits Limits) Result {
	t.Helper()
	r, err := p.Run(context.Background(), []byte(stdin), limits)
	if err != nil {
		t.Fatalf("%s: %v", p.lang.file, err)
	}
	t.Logf("%s: %s exit=%d signal=%d wall=%v cpu=%v peak=%.1fMB out=%.60q err=%.300q", p.lang.file, r.Outcome, r.ExitCode, r.Signal,
		r.WallTime.Round(time.Millisecond), r.CPUTime.Round(time.Millisecond), float64(r.PeakMemory)/mb, r.Stdout, r.Stderr)
	return r
}

func each(t *testing.T, sources map[string]string, test func(t *testing.T, name, source string)) {
	for _, name := range names {
		if source, ok := sources[name]; ok {
			t.Run(name, func(t *testing.T) { test(t, name, source) })
		}
	}
}

func TestCorrect(t *testing.T) {
	each(t, sumPrograms, func(t *testing.T, name, source string) {
		p := prepare(t, name, source)
		for range 3 {
			r := run(t, p, "4\n10 20 30 -18\n", Limits{})
			if r.Outcome != OK || string(r.Stdout) != "42\n" || len(r.Stderr) != 0 || r.WallTime <= 0 || r.PeakMemory <= 0 {
				t.Errorf("%+v", r)
			}
		}
		// The same program with other input: another answer, not an error.
		if r := run(t, p, "1\n7\n", Limits{}); r.Outcome != OK || string(r.Stdout) != "7\n" {
			t.Errorf("%+v", r)
		}
		// Some questions allow only 256 MB in every language.
		if r := run(t, p, "1\n7\n", Limits{Memory: 256 * mb}); r.Outcome != OK || string(r.Stdout) != "7\n" {
			t.Errorf("with 256 MB: %+v", r)
		}
	})
}

func TestCrash(t *testing.T) {
	each(t, crashPrograms, func(t *testing.T, name, source string) {
		r := run(t, prepare(t, name, source), "", Limits{})
		if r.Outcome != RuntimeError || string(r.Stdout) != "before\n" {
			t.Errorf("%+v", r)
		}
		if name != "c" && len(r.Stderr) == 0 {
			t.Error("no error text")
		}
		if bytes.Contains(r.Stderr, []byte("/program/")) {
			t.Errorf("shows the sandbox's path: %s", r.Stderr)
		}
	})
}

func TestExitCode(t *testing.T) {
	each(t, exitPrograms, func(t *testing.T, name, source string) {
		if r := run(t, prepare(t, name, source), "", Limits{}); r.Outcome != RuntimeError || r.ExitCode != 3 {
			t.Errorf("%+v", r)
		}
	})
}

func TestEndlessLoop(t *testing.T) {
	each(t, loopPrograms, func(t *testing.T, name, source string) {
		r := run(t, prepare(t, name, source), "", Limits{})
		if r.Outcome != TimeLimit || r.WallTime < time.Second || r.WallTime > 1500*time.Millisecond {
			t.Errorf("%+v", r)
		}
	})
}

func TestEndlessRecursion(t *testing.T) {
	each(t, endlessRecursionPrograms, func(t *testing.T, name, source string) {
		if r := run(t, prepare(t, name, source), "", Limits{}); r.Outcome != RuntimeError {
			t.Errorf("%s %+v", r.Outcome, r.Result)
		}
	})
}

func TestMemoryHog(t *testing.T) {
	each(t, hogPrograms, func(t *testing.T, name, source string) {
		p := prepare(t, name, source)
		for _, memory := range []int64{256 * mb, 512 * mb} {
			if r := run(t, p, "", Limits{Time: 15 * time.Second, Memory: memory}); r.Outcome != MemoryLimit {
				t.Errorf("%d MB: %s", memory/mb, r.Outcome)
			}
		}
		// With the normal time limit both limits are near, so only log which one wins.
		run(t, p, "", Limits{})
	})
}

func TestHugeRequest(t *testing.T) {
	each(t, hugeRequestPrograms, func(t *testing.T, name, source string) {
		p := prepare(t, name, source)
		if r := run(t, p, "", roomy(p)); r.Outcome != MemoryLimit {
			t.Errorf("%s", r.Outcome)
		}
	})
}

// Judge wrappers catch every error, print it and exit with 1.
func TestMemoryErrorCaughtByWrapper(t *testing.T) {
	each(t, wrappedHogPrograms, func(t *testing.T, name, source string) {
		p := prepare(t, name, source)
		if r := run(t, p, "", roomy(p)); r.Outcome != MemoryLimit || bytes.Contains(r.Stderr, []byte("OnOutOfMemoryError")) {
			t.Errorf("%+v", r)
		}
	})
}

func TestRecoversFromMemoryError(t *testing.T) {
	each(t, recoverPrograms, func(t *testing.T, name, source string) {
		p := prepare(t, name, source)
		if r := run(t, p, "", roomy(p)); r.Outcome != OK || string(r.Stdout) != "recovered\n" || len(r.Stderr) != 0 {
			t.Errorf("%s %+v", r.Outcome, r)
		}
	})
}

func TestMemoryWordsAreNotEnough(t *testing.T) {
	each(t, wordPrograms, func(t *testing.T, name, source string) {
		if r := run(t, prepare(t, name, source), "", Limits{}); r.Outcome != RuntimeError {
			t.Errorf("%s: %s", r.Outcome, r.Stderr)
		}
	})
}

// A program that needs most of a small limit must not be stopped early.
func TestFitsInMemory(t *testing.T) {
	each(t, fitPrograms, func(t *testing.T, name, source string) {
		p := prepare(t, name, source)
		if r := run(t, p, "", Limits{Time: 15 * time.Second, Memory: 256 * mb}); r.Outcome != OK || string(r.Stdout) != "fits\n" {
			t.Errorf("%s %+v", r.Outcome, r)
		}
	})
}

func TestOutputLimit(t *testing.T) {
	each(t, floodPrograms, func(t *testing.T, name, source string) {
		p := prepare(t, name, source)
		if r := run(t, p, "", roomy(p)); r.Outcome != OutputLimit {
			t.Errorf("%+v", r.Outcome)
		}
	})
}

func TestBigInputAndOutput(t *testing.T) {
	var in strings.Builder
	for i := range 140_000 {
		fmt.Fprintln(&in, i)
	}
	each(t, echoPrograms, func(t *testing.T, name, source string) {
		p := prepare(t, name, source)
		if r := run(t, p, in.String(), roomy(p)); r.Outcome != OK || string(r.Stdout) != in.String() {
			t.Errorf("%s, %d of %d bytes", r.Outcome, len(r.Stdout), in.Len())
		}
	})
}

func TestNonASCII(t *testing.T) {
	const text = "héllo ß 你好 🎉 தமிழ்"
	each(t, echoPrograms, func(t *testing.T, name, source string) {
		if r := run(t, prepare(t, name, source), text+"\n", Limits{}); string(r.Stdout) != text+"\n" {
			t.Errorf("echo: %q", r.Stdout)
		}
	})
	each(t, literalPrograms, func(t *testing.T, name, source string) {
		r := run(t, prepare(t, name, strings.ReplaceAll(source, "TEXT", text)), "", Limits{})
		if string(r.Stdout) != text+"\n" {
			t.Errorf("in the source: %q", r.Stdout)
		}
	})
}

func TestWaysToReadStdin(t *testing.T) {
	for _, name := range names {
		for way, source := range stdinPrograms[name] {
			t.Run(name+"/"+way, func(t *testing.T) {
				if r := run(t, prepare(t, name, source), "3 4\nlast line", Limits{}); string(r.Stdout) != "3|4|last line\n" {
					t.Errorf("%q %s", r.Stdout, r.Stderr)
				}
			})
		}
	}
}

// These depths work with the first executor. One run proves little, because how deep
// Java gets depends on when it compiles the method.
func TestDeepRecursion(t *testing.T) {
	each(t, deepPrograms, func(t *testing.T, name, source string) {
		p := prepare(t, name, source)
		for range 15 {
			if r := run(t, p, "", Limits{Time: 5 * time.Second}); r.Outcome != OK || string(r.Stdout) != "deep\n" {
				t.Fatalf("%s %+v", r.Outcome, r)
			}
		}
	})
}

// --- compile errors ---

func TestSyntaxError(t *testing.T) {
	each(t, syntaxErrorPrograms, func(t *testing.T, name, source string) {
		text := compileError(t, name, source)
		if want := languages[name].file; !strings.Contains(text, want) {
			t.Errorf("does not name %s", want)
		}
		if name != "python" && !strings.Contains(text, languages[name].file+":2") || name == "python" && !strings.Contains(text, "line 2") {
			t.Error("does not name line 2")
		}
	})
	for _, name := range names {
		if text := compileError(t, name, " \n"); text != "Source code cannot be empty." {
			t.Error(text)
		}
	}
	if _, err := runner.Prepare(context.Background(), "cobol", "x"); err == nil || errors.As(err, new(*CompileError)) {
		t.Errorf("unknown language: %v", err)
	}
}

func TestCompileBombs(t *testing.T) {
	for _, b := range compileBombs {
		t.Run(b.name, func(t *testing.T) { compileError(t, b.language, b.source) })
	}
	// Nothing is left that would break the next compile.
	if r := run(t, prepare(t, "cpp", sumPrograms["cpp"]), "1 5", Limits{}); string(r.Stdout) != "5\n" {
		t.Errorf("%+v", r)
	}
}

func TestCompileTimeLimit(t *testing.T) {
	limits := compileLimits
	limits.Time = 300 * time.Millisecond
	err := runner.compile(context.Background(), sandbox.Spec{Args: []string{"/usr/bin/sleep", "60"}, Limits: limits})
	var ce *CompileError
	if !errors.As(err, &ce) || !strings.Contains(ce.Text, "took too long") {
		t.Errorf("%v", err)
	}
}

// A compiled program that the system refuses to start. The student is told, and the
// judge does not take it for a fault of its own.
func TestUnstartableProgram(t *testing.T) {
	p := prepare(t, "c", "int main(void) { return 0; }")
	if err := os.WriteFile(p.dir+"/solution", []byte("not a program"), 0o755); err != nil {
		t.Fatal(err)
	}
	r := run(t, p, "", Limits{})
	if r.Outcome != RuntimeError || !strings.Contains(string(r.Stderr), "could not be started") {
		t.Errorf("%+v", r)
	}
	r = run(t, prepare(t, "c", hugeGlobalProgram), "", Limits{})
	if r.Outcome == TimeLimit || r.Outcome == OutputLimit {
		t.Errorf("%+v", r)
	}
}

func TestCompileIsIsolated(t *testing.T) {
	const secret = "expected-answers-91c2"
	planted := []string{filepath.Join(base, "secret.txt"), "/secret.txt"}
	for _, path := range planted {
		if err := os.WriteFile(path, []byte(secret), 0o644); err != nil {
			t.Fatal(err)
		}
		defer os.Remove(path)
	}
	for _, path := range append(planted, fmt.Sprintf("/proc/%d/environ", os.Getpid()), "/etc/shadow") {
		for _, source := range []string{
			fmt.Sprintf("#include %q\nint main() {}", path),
			fmt.Sprintf("__asm__(\".incbin \\\"%s\\\"\");\nint main() {}", path),
		} {
			if text := compileError(t, "c", source); strings.Contains(text, secret) {
				t.Errorf("%s was read", path)
			}
		}
	}
	// The same rights as a compiler, but trying to break out.
	script := `import socket, os
for path in ("/usr/x", "/program/x", "/x", "/secret.txt"):
    try: open(path, "w"); print("WROTE", path)
    except OSError: pass
for family, address in ((socket.AF_INET, ("8.8.8.8", 53)), (socket.AF_INET, ("169.254.169.254", 80))):
    try: socket.create_connection(address, 2); print("CONNECTED", address)
    except OSError: pass
print("done", len(os.listdir("/program")), flush=True); os._exit(1)`
	dir, err := runner.box.TempDir()
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	err = runner.compile(context.Background(), sandbox.Spec{Args: []string{"/usr/bin/python3", "-c", script}, ProgramDir: dir, Limits: compileLimits})
	if err == nil || err.Error() != "compile error: done 0\n" {
		t.Errorf("%v", err)
	}
}

// --- faster compiling ---

func TestPreparedHeaderIsUsed(t *testing.T) {
	spec := func(source string) sandbox.Spec {
		dir, err := runner.box.TempDir()
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { os.RemoveAll(dir) })
		if err := os.WriteFile(dir+"/solution.cpp", []byte(source), 0o644); err != nil {
			t.Fatal(err)
		}
		// Exactly the real command, plus -H, which lists every header read.
		return sandbox.Spec{Args: append(slices.Clone(languages["cpp"].compile), "-H"), ProgramDir: dir, Limits: compileLimits}
	}
	for _, c := range []struct {
		first string
		used  bool
	}{{"#include <bits/stdc++.h>", true}, {"// a comment\n#include<bits/stdc++.h>", true}, {"#include <iostream>\n#include <bits/stdc++.h>", false}} {
		r, err := runner.box.Run(context.Background(), spec(c.first+"\nint main() { std::cout << 1; }"))
		if err != nil || r.ExitCode != 0 {
			t.Fatalf("%v %+v", err, r)
		}
		first, _, _ := strings.Cut(string(r.Stderr), "\n")
		used := strings.HasPrefix(first, "! ") && strings.HasSuffix(first, "/bits/stdc++.h.gch")
		t.Logf("%q: used %v, %d headers, %v", c.first, used, bytes.Count(r.Stderr, []byte("\n")), r.WallTime)
		if used != c.used {
			t.Errorf("%q: used %v: %s", c.first, used, first)
		}
	}
}

func TestJavacArchiveIsUsed(t *testing.T) {
	args := slices.DeleteFunc(slices.Clone(languages["java"].compile), func(a string) bool { return a == "-J-Xlog:disable" })
	args = slices.Insert(args, 1, "-J-Xlog:class+load")
	dir, err := runner.box.TempDir()
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	os.WriteFile(dir+"/Solution.java", []byte(sumPrograms["java"]), 0o644)
	r, err := runner.box.Run(context.Background(), sandbox.Spec{Args: args, ProgramDir: dir, Limits: compileLimits})
	if err != nil || r.ExitCode != 0 {
		t.Fatalf("%v %+v", err, r)
	}
	ahead, onDemand := bytes.Count(r.Stdout, []byte("shared objects file")), bytes.Count(r.Stdout, []byte("source: jrt:/"))
	t.Logf("classes loaded in advance: %d, on demand: %d", ahead, onDemand)
	if ahead < 5*onDemand {
		t.Error("the archive is not used")
	}
}

// --- nothing is left behind ---

func TestCleanUp(t *testing.T) {
	// The working directories of the sandbox: one for each open program, none after.
	files := func() int { m, _ := filepath.Glob(base + "/tmp/*"); return len(m) }
	processes := func() int { m, _ := filepath.Glob("/proc/[0-9]*"); return len(m) }
	filesBefore, processesBefore, goroutinesBefore := files(), processes(), runtime.NumGoroutine()
	for _, name := range names {
		p := prepare(t, name, sumPrograms[name])
		if n := files(); n != filesBefore+1 {
			t.Errorf("%s: %d directories for one program", name, n-filesBefore)
		}
		run(t, p, "1 1", Limits{})
		if err := p.Close(); err != nil {
			t.Error(err)
		}
		compileError(t, name, syntaxErrorPrograms[name])
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Millisecond)
		if p, err := runner.Prepare(ctx, name, sumPrograms[name]); err == nil {
			p.Close() // it was faster
		} else if !errors.Is(err, context.DeadlineExceeded) {
			t.Errorf("%s: cancelled while compiling: %v", name, err)
		}
		cancel()
		if n := files(); n != filesBefore {
			t.Errorf("%s: %d directories left", name, n-filesBefore)
		}
	}
	time.Sleep(200 * time.Millisecond)
	if n := processes(); n != processesBefore {
		t.Errorf("%d processes left", n-processesBefore)
	}
	if n := runtime.NumGoroutine(); n > goroutinesBefore {
		t.Errorf("%d goroutines left", n-goroutinesBefore)
	}
}

func TestRunsDoNotSeeEachOther(t *testing.T) {
	p := prepare(t, "python", `import os
print(sorted(os.listdir(".")), sorted(os.listdir("/tmp")))
open("left", "w"); open("/tmp/left", "w")`)
	for range 2 {
		if r := run(t, p, "", Limits{}); string(r.Stdout) != "[] []\n" {
			t.Errorf("%+v", r)
		}
	}
}

// --- speed ---

func median(d []time.Duration) time.Duration {
	slices.Sort(d)
	return d[len(d)/2].Round(time.Millisecond)
}

// TestCold and TestWarm measure the first submission in each language, before and after
// Warm. They tell something only on a new machine, each on its own.
func TestCold(t *testing.T) { firstSubmissions(t, func(string) {}) }
func TestWarm(t *testing.T) { firstSubmissions(t, Warm) }

func firstSubmissions(t *testing.T, before func(string)) {
	for _, name := range names {
		for range 2 {
			start := time.Now()
			before(name)
			warm := time.Since(start)
			start = time.Now()
			p, err := runner.Prepare(context.Background(), name, sumPrograms[name])
			if err != nil {
				t.Fatal(err)
			}
			prepared := time.Since(start)
			r, err := p.Run(context.Background(), []byte("2 40 2"), roomy(p))
			if err != nil || r.Outcome != OK {
				t.Fatalf("%v %+v", err, r)
			}
			p.Close()
			t.Logf("%-6s warming %v, prepare %v, first run %v", name, warm.Round(time.Millisecond), prepared.Round(time.Millisecond), r.WallTime.Round(time.Millisecond))
		}
	}
}

func TestWarmFindsItsFiles(t *testing.T) {
	for name, patterns := range largeFiles {
		for _, pattern := range patterns {
			if found, _ := filepath.Glob(pattern); len(found) == 0 {
				t.Errorf("%s: nothing matches %s", name, pattern)
			}
		}
	}
}

// TestManyPrints measures how much the judge slows programs that print line by line.
func TestManyPrints(t *testing.T) {
	for _, name := range names {
		p := prepare(t, name, echoPrograms[name])
		run(t, p, strings.Repeat("12345\n", 100_000), roomy(p))
	}
}

// TestSpeed only measures. The first figures come from a cold disk when this test
// runs first on a new machine.
func TestSpeed(t *testing.T) {
	for _, name := range names {
		var prepares, runs []time.Duration
		for range 7 {
			start := time.Now()
			p, err := runner.Prepare(context.Background(), name, sumPrograms[name])
			if err != nil {
				t.Fatal(err)
			}
			prepares = append(prepares, time.Since(start))
			for range 3 {
				r, err := p.Run(context.Background(), []byte("2 40 2"), roomy(p))
				if err != nil || r.Outcome != OK {
					t.Fatalf("%v %+v", err, r)
				}
				runs = append(runs, r.WallTime)
			}
			p.Close()
		}
		firstPrepare, firstRun := prepares[0].Round(time.Millisecond), runs[0].Round(time.Millisecond)
		t.Logf("%-6s prepare: first %v, median %v, worst %v; run: first %v, median %v, worst %v", name, firstPrepare, median(prepares), slices.Max(prepares).Round(time.Millisecond),
			firstRun, median(runs), slices.Max(runs).Round(time.Millisecond))
	}
	without := "#include <cassert>\n" + sumPrograms["cpp"] // any other header first turns the prepared one off
	for _, c := range []struct{ name, source string }{{"with", sumPrograms["cpp"]}, {"without", without}} {
		var d []time.Duration
		for range 5 {
			start := time.Now()
			p, err := runner.Prepare(context.Background(), "cpp", c.source)
			if err != nil {
				t.Fatal(err)
			}
			p.Close()
			d = append(d, time.Since(start))
		}
		t.Logf("C++ %s the prepared header: median %v, worst %v", c.name, median(d), slices.Max(d).Round(time.Millisecond))
	}
}
