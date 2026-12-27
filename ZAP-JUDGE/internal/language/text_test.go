package language

import (
	"strings"
	"syscall"
	"testing"
	"unicode/utf8"

	"zap-judge/internal/sandbox"
)

func TestShortPaths(t *testing.T) {
	for in, want := range map[string]string{
		"/program/solution.cpp:3:5: error: x":                               "solution.cpp:3:5: error: x",
		"In file included from /usr/include/c++/13/bits/stdc++.h:33,":       "In file included from stdc++.h:33,",
		"/usr/bin/ld: /tmp/ccA1.o: in function `main':":                     "ld: ccA1.o: in function `main':",
		"/usr/lib/gcc/x86_64-linux-gnu/13/../../../x86_64-linux-gnu/crt1.o": "crt1.o",
		"int x = a/b; // 1/2":  "int x = a/b; // 1/2",
		"#include </dev/zero>": "#include </dev/zero>",
	} {
		if got := string(shortPaths([]byte(in))); got != want {
			t.Errorf("%q: got %q", in, got)
		}
	}
}

func TestShorten(t *testing.T) {
	if got := shorten("abc", 3); got != "abc" {
		t.Error(got)
	}
	got := shorten(strings.Repeat("é", 10), 5)
	if got != "éé"+cutNote || !utf8.ValidString(got) {
		t.Errorf("%q", got)
	}
	if got := shorten("a\xffb", 9); got != "a\uFFFDb" {
		t.Errorf("%q", got)
	}
}

func TestCompileErrorText(t *testing.T) {
	for _, c := range []struct {
		result sandbox.Result
		want   string
	}{
		{sandbox.Result{}, "Compilation failed."},
		{sandbox.Result{Stdout: []byte("only here")}, "only here"},
		{sandbox.Result{Exceeded: sandbox.Time}, "took too long"},
		{sandbox.Result{Exceeded: sandbox.Memory}, "too much memory"},
	} {
		if got := compileErrorText(c.result); !strings.Contains(got, c.want) {
			t.Errorf("got %q, want %q", got, c.want)
		}
	}
}

const javaReport = "#\n# java.lang.OutOfMemoryError: Java heap space\n# -XX:OnOutOfMemoryError=\": MARK\"\n#   Executing /bin/sh -c \": MARK\"...\n"

func TestOutcome(t *testing.T) {
	traceback := "Traceback (most recent call last):\n  File \"solution.py\", line 1, in <module>\n"
	for _, c := range []struct {
		language string
		result   sandbox.Result
		want     Outcome
	}{
		{"python", sandbox.Result{}, OK},
		{"python", sandbox.Result{ExitCode: 1, Stderr: []byte(traceback + "MemoryError\n")}, MemoryLimit},
		{"python", sandbox.Result{ExitCode: 1, Stderr: []byte(traceback + "ValueError: MemoryError\n")}, RuntimeError},
		{"python", sandbox.Result{ExitCode: 1, Stderr: []byte("MemoryError\n")}, RuntimeError},
		{"java", sandbox.Result{ExitCode: 1, Stderr: []byte(javaReport)}, MemoryLimit},
		{"java", sandbox.Result{ExitCode: 0, Stderr: []byte(javaReport)}, OK},
		{"java", sandbox.Result{ExitCode: 1, Stderr: []byte("java.lang.OutOfMemoryError: Java heap space\n")}, RuntimeError},
		{"cpp", sandbox.Result{ExitCode: -1, Signal: syscall.SIGSEGV}, RuntimeError},
		{"cpp", sandbox.Result{ExitCode: 0, Exceeded: sandbox.Output}, OutputLimit},
		{"cpp", sandbox.Result{ExitCode: -1, Exceeded: sandbox.Time}, TimeLimit},
		{"cpp", sandbox.Result{ExitCode: -1, Exceeded: sandbox.Memory}, MemoryLimit},
	} {
		if got := outcomeOf(languages[c.language], c.result, "MARK"); got != c.want {
			t.Errorf("%s %+v: got %s", c.language, c.result, got)
		}
	}
	if got := cleanStderr([]byte("a\n"+javaReport+"at /program/Solution.java\n"), "MARK"); string(got) != "a\nat Solution.java\n" {
		t.Errorf("%q", got)
	}
}
