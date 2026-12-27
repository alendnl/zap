package harness

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"zap-judge/internal/language"
	"zap-judge/internal/sandbox"
)

// These tests need Linux, root and the languages: run them in the "suite" image (see
// README). They run whole programs and compare with what the first executor did.

var runner *language.Runner

func TestMain(m *testing.M) {
	sandbox.RunChild()
	base, err := os.MkdirTemp("", "harness-test-")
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

type runCase struct {
	Group    string  `json:"g"`
	Language string  `json:"l"`
	Source   string  `json:"s"`
	Schema   *Schema `json:"schema"`
	Error    string  `json:"error"` // "error" or "compile error"
	Tests    []struct {
		In     string `json:"in"`
		Want   string `json:"want"`
		Out    string `json:"out"`
		Status string `json:"status"`
	} `json:"tests"`
}

func TestRunsLikeReference(t *testing.T) {
	cases := readReference[runCase](t, "ZAP_RUN_CASES", "runs.jsonl.gz")
	for name := range files {
		t.Run(name, func(t *testing.T) {
			var runs, passed, failures atomic.Int64
			work := make(chan runCase)
			var workers sync.WaitGroup
			for range runtime.GOMAXPROCS(0) {
				workers.Go(func() {
					for c := range work {
						for _, problem := range compareRun(c, &runs, &passed) {
							if failures.Add(1) <= 25 {
								t.Errorf("%s\nschema %+v\n%s", problem, c.Schema, c.Source)
							}
						}
					}
				})
			}
			for _, c := range cases {
				if c.Language == name {
					work <- c
				}
			}
			close(work)
			workers.Wait()
			t.Logf("%d runs, %d with a passing answer, %d different", runs.Load(), passed.Load(), failures.Load())
		})
	}
}

func compareRun(c runCase, runs, passed *atomic.Int64) (problems []string) {
	fixed := c.Group == "fixed" // the first executor was wrong: the wanted answer counts
	if fixed {
		c.Error = ""
	}
	code, err := Wrap(c.Language, c.Source, c.Schema)
	if err != nil {
		if c.Error != "error" {
			return []string{fmt.Sprintf("wrap: %v", err)}
		}
		return nil
	}
	program, err := runner.Prepare(context.Background(), c.Language, code.Source)
	if err != nil {
		if !errors.As(err, new(*language.CompileError)) || c.Error != "compile error" {
			return []string{fmt.Sprintf("prepare: %.1500v; before: %q", err, c.Error)}
		}
		return nil
	}
	defer program.Close()
	if c.Error != "" {
		return []string{"compiles; before: " + c.Error}
	}
	mode := ""
	if c.Schema != nil {
		mode = c.Schema.CompareMode
	}
	for _, test := range c.Tests {
		runs.Add(1)
		r, err := program.Run(context.Background(), []byte(test.In), language.Limits{Time: 20 * time.Second})
		if err != nil {
			problems = append(problems, err.Error())
			continue
		}
		out, isText := Output(r.Stdout)
		status := "RUNTIME_ERROR"
		if r.Outcome == language.OK && isText {
			status = "WRONG_ANSWER"
			if Match(out, Normalize(test.Want), mode) {
				status = "PASSED"
				passed.Add(1)
			}
		}
		if fixed {
			if status != "PASSED" || test.Status == "PASSED" {
				problems = append(problems, fmt.Sprintf("in %q: now %s %q, before %s", test.In, status, out, test.Status))
			}
			continue
		}
		if len([]rune(out)) > 100 {
			out = "sha:" + digest(out)
		}
		if status != test.Status || out != test.Out {
			problems = append(problems, fmt.Sprintf("in %.200q, want %.200q\n now %s %q\n before %s %q\n stderr %.600s", test.In, test.Want, status, out, test.Status, test.Out, r.Stderr))
		}
	}
	return problems
}

// Every name that only the full C++ header has can still be a local name.
func TestFastHeaderLocalNames(t *testing.T) {
	var source strings.Builder
	source.WriteString("struct Node { int x; };\nclass Solution {\npublic:\n    int solve(int a) { return a; }\n")
	i := 0
	for name := range cppNewNames {
		if cppNewMacros[name] {
			continue
		}
		fmt.Fprintf(&source, "    int f%d(int %s) { %s++; return %s; }\n    int g%d(int a) { vector<int> %s(3); auto h = [](int %s) { return %s; }; return h(a) + %s.size(); }\n",
			i, name, name, name, i, name, name, name, name)
		i++
	}
	source.WriteString("};\n")
	code := wrap(t, "cpp", source.String(), addOne)
	if !strings.HasPrefix(code.Source, fastHeader) {
		t.Fatal("not fast")
	}
	program, err := runner.Prepare(context.Background(), "cpp", code.Source)
	if err != nil {
		t.Fatalf("%.3000v", err)
	}
	program.Close()
}

// The header compiled in advance must really be used, and save time.
func TestFastHeaderIsUsed(t *testing.T) {
	solution := "using namespace std;\nclass Solution {\npublic:\n    vector<int> solve(vector<int>& a) { sort(a.begin(), a.end()); return a; }\n};\n"
	var code *Code
	for _, headers := range []string{"#include <iostream>\n#include <vector>\n", "#include <bits/stdc++.h>\n"} {
		code = wrap(t, "cpp", headers+solution, &Schema{Params: []Param{{"a", "int[]"}}, ReturnType: "int[]"})
		slow, ok := strings.CutPrefix(code.Source, fastHeader)
		if !ok {
			t.Fatal("not fast")
		}
		var before, now []time.Duration
		for range 9 {
			for source, times := range map[string]*[]time.Duration{slow: &before, code.Source: &now} {
				start := time.Now()
				p, err := runner.Prepare(context.Background(), "cpp", source)
				if err != nil {
					t.Fatal(err)
				}
				p.Close()
				*times = append(*times, time.Since(start).Round(time.Millisecond))
			}
		}
		slices.Sort(before)
		slices.Sort(now)
		t.Logf("compile time of a C++ function, median of 9 (all): %v before, %v now\n%s%v\n%v", before[4], now[4], headers, before, now)
		if now[4] > before[4] {
			t.Error("not faster")
		}
	}
	// -H lists the headers; "!" marks one that was compiled in advance.
	file := filepath.Join(t.TempDir(), "solution.cpp")
	if err := os.WriteFile(file, []byte(code.Source), 0o644); err != nil {
		t.Fatal(err)
	}
	out, err := exec.Command("/usr/bin/g++", "-std=c++23", "-O3", "-H", "-fsyntax-only", file).CombinedOutput()
	if err != nil || !regexp.MustCompile(`(?m)^! \S*bits/stdc\+\+\.h\.gch$`).Match(out) {
		t.Errorf("%v %s", err, out)
	}
}

// Error messages must name the student's own line, 3 in all these sources.
func TestErrorLines(t *testing.T) {
	compile := map[string]string{
		"c":      "int solve(int a) {\n\n    return b;\n}\n",
		"cpp":    "class Solution { public: int solve(int a) {\n\n    return b;\n} };\n",
		"java":   "class Solution { int solve(int a) {\n\n    return b;\n} }\n",
		"node":   "function solve(a) {\n\n    return ];\n}\n",
		"python": "def solve(a: List[int]):\n\n    return ]\n",
	}
	for name, source := range compile {
		code := wrap(t, name, source, addOne)
		_, err := runner.Prepare(context.Background(), name, code.Source)
		var ce *language.CompileError
		if !errors.As(err, &ce) {
			t.Fatalf("%s: %v", name, err)
		}
		text := code.StudentLines(ce.Text)
		t.Logf("%s:\n%s", name, text)
		if place := files[name] + ":3"; !strings.Contains(text, place) && !strings.Contains(text, files[name]+`", line 3`) {
			t.Errorf("%s does not name line 3:\n%s", name, text)
		}
	}
	for name, source := range map[string]string{
		"java":   "class Solution { int solve(int a) {\n\n    return a / 0;\n} }\n",
		"node":   "function solve(a) {\n\n    return null.x;\n}\n",
		"python": "def solve(a: List[int]):\n\n    return a / 0\n",
	} {
		code := wrap(t, name, source, addOne)
		program, err := runner.Prepare(context.Background(), name, code.Source)
		if err != nil {
			t.Fatal(err)
		}
		r, err := program.Run(context.Background(), []byte("[1]"), language.Limits{Time: 10 * time.Second})
		program.Close()
		text := code.StudentLines(string(r.Stderr))
		t.Logf("%s:\n%s", name, text)
		if err != nil || !strings.Contains(text, files[name]+":3") && !strings.Contains(text, files[name]+`", line 3`) {
			t.Errorf("%s does not name line 3 (%v):\n%s", name, err, text)
		}
	}
}
