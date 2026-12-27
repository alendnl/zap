// Package language compiles student code once and then runs it many times, each run
// in a fresh process. Both happen inside the sandbox.
//
//	program, err := runner.Prepare(ctx, "cpp", source)
//	defer program.Close()
//	result, err := program.Run(ctx, stdin, language.Limits{})
//
// Prepare returns a *CompileError when the student's code is at fault. Any other
// error, from either call, is an internal error: it says nothing about the code.
package language

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"zap-judge/internal/sandbox"
)

type Outcome string

const (
	OK           Outcome = "ok" // exit code 0; the answer may still be wrong
	RuntimeError Outcome = "runtime error"
	TimeLimit    Outcome = "time limit"
	MemoryLimit  Outcome = "memory limit"
	OutputLimit  Outcome = "output limit"
)

// CompileError is a problem in the student's code. Text can be shown to the student.
type CompileError struct{ Text string }

func (e *CompileError) Error() string { return "compile error: " + e.Text }

// Limits of one run. Zero fields take the value from DefaultLimits.
type Limits struct {
	Time   time.Duration
	Memory int64
	Output int64 // for stdout and for stderr separately, at most 1 MB if not set
}

// Result of one run. Stderr can be shown to the student.
type Result struct {
	Outcome Outcome
	sandbox.Result
}

// Code is the exit code. It is negative for a signal, as in Python.
func (r Result) Code() int {
	if r.Signal != 0 {
		return -int(r.Signal)
	}
	return r.ExitCode
}

// compileLimits are for the compiler, not for the student's program. A compile that
// hits one is reported as a compile error.
var compileLimits = sandbox.Limits{
	Time:     20 * time.Second,
	Memory:   1 << 30,
	Output:   4 << 20,
	FileSize: 64 << 20,
	Disk:     128 << 20,
}

// Runner is safe for concurrent use.
type Runner struct{ box *sandbox.Sandbox }

func NewRunner(box *sandbox.Sandbox) *Runner { return &Runner{box: box} }

// Program is ready to run. Close removes its files.
type Program struct {
	box  *sandbox.Sandbox
	lang language
	dir  string
}

// DefaultLimits returns the limits for a question that sets none.
func DefaultLimits(name string) (Limits, error) {
	lang, ok := languages[name]
	if !ok {
		return Limits{}, fmt.Errorf("unknown language %q", name)
	}
	return Limits{Time: time.Second, Memory: lang.memory}, nil
}

// Prepare compiles the source, or checks its syntax when the language is not compiled.
func (r *Runner) Prepare(ctx context.Context, name, source string) (*Program, error) {
	lang, ok := languages[name]
	if !ok {
		return nil, fmt.Errorf("unknown language %q", name)
	}
	if strings.TrimSpace(source) == "" {
		return nil, &CompileError{"Source code cannot be empty."}
	}
	sourceDir, err := r.box.TempDir()
	if err != nil {
		return nil, err
	}
	program := &Program{box: r.box, lang: lang, dir: sourceDir}
	spec := sandbox.Spec{Args: lang.compile, ProgramDir: sourceDir, Limits: compileLimits}
	if lang.compiled {
		defer os.RemoveAll(sourceDir)
		if program.dir, err = r.box.TempDir(); err != nil {
			return nil, err
		}
		spec.OutputDir = program.dir
	}
	err = os.WriteFile(filepath.Join(sourceDir, lang.file), []byte(source), 0o644)
	if err == nil {
		err = r.compile(ctx, spec)
	}
	if err != nil {
		program.Close()
		return nil, err
	}
	return program, nil
}

func (r *Runner) compile(ctx context.Context, spec sandbox.Spec) error {
	result, err := r.box.Run(ctx, spec)
	if err != nil {
		return fmt.Errorf("compile: %w", err)
	}
	if result.Exceeded == sandbox.None && result.ExitCode == 0 {
		return nil
	}
	return &CompileError{compileErrorText(result)}
}

// Run runs the program once. Nothing of an earlier run is visible to it.
func (p *Program) Run(ctx context.Context, stdin []byte, limits Limits) (Result, error) {
	if limits.Time == 0 {
		limits.Time = time.Second
	}
	if limits.Memory == 0 {
		limits.Memory = p.lang.memory
	}
	marker := rand.Text()
	result, err := p.box.Run(ctx, sandbox.Spec{
		Args:       p.lang.run(limits.Memory>>20, marker),
		Env:        p.lang.env,
		Stdin:      stdin,
		ProgramDir: p.dir,
		Limits:     sandbox.Limits{Time: limits.Time, Memory: limits.Memory, Output: limits.Output},
	})
	if p.lang.native && errors.Is(err, sandbox.ErrStart) {
		// The compiler made a program that the system refuses, such as one with
		// gigabytes of global arrays.
		result = sandbox.Result{ExitCode: -1, Stderr: []byte("The program could not be started.\n")}
		return Result{RuntimeError, result}, nil
	}
	if err != nil {
		return Result{}, fmt.Errorf("run: %w", err)
	}
	outcome := outcomeOf(p.lang, result, marker)
	result.Stderr = cleanStderr(result.Stderr, marker)
	return Result{outcome, result}, nil
}

func (p *Program) Close() error { return os.RemoveAll(p.dir) }
