// Package play runs one program exactly as it was typed, for the plain compiler page.
// Nothing is added to the code, no answer is compared and nothing is saved.
package play

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"zap-judge/internal/language"
)

// What one run may use, whatever the caller asks for.
const (
	maxSource = 256 << 10 // bytes
	maxInput  = 1 << 20   // bytes
	maxOutput = 1 << 20   // bytes, for stdout and for stderr separately
	maxTime   = 5 * time.Second
	minMemory = 128 // MB; Java does not start with much less
	maxMemory = 512 // MB

	// A program that prints too much is usually stuck in a loop. Its first lines are
	// enough, and the message below them stays easy to find.
	shownOfTooMuch = 4 << 10
)

// Request and Response have the fields of the first executor (executor/compiler_runner.py).
type Request struct {
	Language   string `json:"language"`
	SourceCode string `json:"sourceCode"`
	Stdin      string `json:"stdin"`
	TimeoutMs  int64  `json:"timeoutMs"` // 0: maxTime
	MemoryMB   int64  `json:"memoryMb"`  // 0: the default of the language
}

type Response struct {
	Status          string `json:"status"`
	Stdout          string `json:"stdout"`
	Stderr          string `json:"stderr"`
	ExitCode        int    `json:"exitCode"`
	ExecutionTimeMs int64  `json:"executionTimeMs"`
	TimedOut        bool   `json:"timedOut"`
}

// The website knows only these. So going over the memory or output limit is a
// RUNTIME_ERROR, and stderr says which limit it was.
const (
	success      = "SUCCESS"
	compileError = "COMPILE_ERROR"
	runtimeError = "RUNTIME_ERROR"
	timeLimit    = "TIME_LIMIT_EXCEEDED"
)

// RequestError is a request that can never run. The person who typed it sees the text.
type RequestError struct{ Text string }

func (e *RequestError) Error() string { return e.Text }

type Player struct {
	runner *language.Runner
	busy   chan struct{} // one run at a time, also where Cloud Run does not see to it
}

func New(runner *language.Runner) *Player {
	return &Player{runner, make(chan struct{}, 1)}
}

// Run stops when ctx ends. Its error is a *RequestError or an internal one.
func (p *Player) Run(ctx context.Context, r Request) (response Response, err error) {
	start := time.Now()
	var compile time.Duration
	name := language.Name(r.Language)
	limits := limitsOf(name, r)
	defer func() {
		// Never the code, the input or the output.
		fields := []any{
			"language", name, "status", response.Status, "exitCode", response.ExitCode,
			"sourceBytes", len(r.SourceCode), "inputBytes", len(r.Stdin),
			"outputBytes", len(response.Stdout), "errorBytes", len(response.Stderr),
			"timeLimitMs", limits.Time.Milliseconds(), "memoryLimitMb", limits.Memory >> 20,
			slog.Group("ms", "compile", compile.Milliseconds(), "run", response.ExecutionTimeMs,
				"total", time.Since(start).Milliseconds()),
		}
		var refused *RequestError
		switch {
		case err == nil:
			slog.Info("play", fields...)
		case errors.As(err, &refused):
			slog.Warn("play", append(fields, "reason", "bad_request")...)
		case ctx.Err() != nil:
			slog.Warn("play", append(fields, "reason", "stopped", "error", context.Cause(ctx).Error())...)
		default:
			slog.Error("play", append(fields, "error", err.Error())...)
		}
	}()

	if err := check(name, r); err != nil {
		return Response{}, err
	}
	select {
	case p.busy <- struct{}{}:
		defer func() { <-p.busy }()
	case <-ctx.Done():
		return Response{}, ctx.Err()
	}
	go language.Warm(name)
	compiling := time.Now()
	program, err := p.runner.Prepare(ctx, name, r.SourceCode)
	compile = time.Since(compiling)
	var wrong *language.CompileError
	if errors.As(err, &wrong) {
		return Response{Status: compileError, Stderr: plain(wrong.Text), ExitCode: 1}, nil
	}
	if err != nil {
		return Response{}, err
	}
	defer program.Close()
	result, err := program.Run(ctx, []byte(r.Stdin), limits)
	if err != nil {
		return Response{}, err
	}
	return responseTo(result, limits), nil
}

func check(name string, r Request) error {
	switch {
	case name == "":
		return &RequestError{fmt.Sprintf("Unsupported language: '%.40s'", r.Language)}
	case len(r.SourceCode) > maxSource:
		return &RequestError{fmt.Sprintf("Your code is too long. The limit is %d KB.", maxSource>>10)}
	case len(r.Stdin) > maxInput:
		return &RequestError{fmt.Sprintf("Your input is too long. The limit is %d MB.", maxInput>>20)}
	}
	return nil
}

func limitsOf(name string, r Request) language.Limits {
	limits, _ := language.DefaultLimits(name) // check refuses an unknown name
	limits.Time, limits.Output = maxTime, maxOutput
	if r.TimeoutMs > 0 && r.TimeoutMs < maxTime.Milliseconds() {
		limits.Time = time.Duration(r.TimeoutMs) * time.Millisecond
	}
	if r.MemoryMB > 0 {
		limits.Memory = min(max(r.MemoryMB, minMemory), maxMemory) << 20
	}
	return limits
}

func responseTo(r language.Result, limits language.Limits) Response {
	response := Response{
		Status:          runtimeError,
		ExitCode:        r.Code(),
		ExecutionTimeMs: r.WallTime.Milliseconds(),
	}
	stdout, note := r.Stdout, ""
	switch r.Outcome {
	case language.OK:
		response.Status = success
	case language.TimeLimit:
		response.Status, response.TimedOut, response.ExitCode = timeLimit, true, -1
		note = fmt.Sprintf("Execution timed out. The limit is %v.\n", limits.Time)
	case language.MemoryLimit:
		note = fmt.Sprintf("Memory limit exceeded. The limit is %d MB.\n", limits.Memory>>20)
	case language.OutputLimit:
		note = fmt.Sprintf("Output limit exceeded. The program printed more than %d MB and was stopped. Only the start is shown.\n", maxOutput>>20)
		stdout = stdout[:min(len(stdout), shownOfTooMuch)]
	}
	response.Stdout, response.Stderr = plain(string(stdout)), note+plain(string(r.Stderr))
	return response
}

// plain makes a text valid UTF-8 with plain line ends, as in the first executor.
func plain(text string) string {
	text = strings.ToValidUTF8(text, "\uFFFD")
	return strings.ReplaceAll(strings.ReplaceAll(text, "\r\n", "\n"), "\r", "\n")
}
