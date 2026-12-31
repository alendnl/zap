package play

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"zap-judge/internal/language"
)

// A batch keeps the machine for all its runs, and Cloud Run ends a request after 60 s:
// compiling takes up to 20 s, so the runs have to stay well under 40 s together.
const (
	maxBatch     = 10
	maxBatchTime = 3 * time.Second // of one run
)

// Batch is one program and several inputs. TimeoutMs and MemoryMB hold for each run.
type Batch struct {
	Language   string   `json:"language"`
	SourceCode string   `json:"sourceCode"`
	Stdins     []string `json:"stdins"`
	TimeoutMs  int64    `json:"timeoutMs"` // 0: maxBatchTime
	MemoryMB   int64    `json:"memoryMb"`  // 0: the default of the language
}

// BatchResponse has one result for each input, in the same order.
type BatchResponse struct {
	Results []Response `json:"results"`
}

// RunBatch compiles the program once and runs it for each input, every time as a new process.
// Its errors are those of Run.
func (p *Player) RunBatch(ctx context.Context, b Batch) (response BatchResponse, err error) {
	start := time.Now()
	name := language.Name(b.Language)
	defer func() {
		// Never the code, the inputs or the outputs.
		fields := []any{"language", name, "runs", len(response.Results), "inputs", len(b.Stdins),
			"sourceBytes", len(b.SourceCode), "ms", time.Since(start).Milliseconds()}
		var refused *RequestError
		switch {
		case err == nil:
			slog.Info("play batch", fields...)
		case errors.As(err, &refused):
			slog.Warn("play batch", append(fields, "reason", "bad_request")...)
		case ctx.Err() != nil:
			slog.Warn("play batch", append(fields, "reason", "stopped", "error", context.Cause(ctx).Error())...)
		default:
			slog.Error("play batch", append(fields, "error", err.Error())...)
		}
	}()

	limits, err := batchLimits(name, b)
	if err != nil {
		return BatchResponse{}, err
	}
	select {
	case p.busy <- struct{}{}:
		defer func() { <-p.busy }()
	case <-ctx.Done():
		return BatchResponse{}, ctx.Err()
	}
	go language.Warm(name)
	program, err := p.runner.Prepare(ctx, name, b.SourceCode)
	var wrong *language.CompileError
	if errors.As(err, &wrong) {
		failed := Response{Status: compileError, Stderr: plain(wrong.Text), ExitCode: 1}
		results := make([]Response, len(b.Stdins))
		for i := range results {
			results[i] = failed
		}
		return BatchResponse{results}, nil
	}
	if err != nil {
		return BatchResponse{}, err
	}
	defer program.Close()

	results := make([]Response, 0, len(b.Stdins))
	for _, stdin := range b.Stdins {
		result, err := program.Run(ctx, []byte(stdin), limits)
		if err != nil {
			return BatchResponse{}, err
		}
		results = append(results, responseTo(result, limits))
	}
	return BatchResponse{results}, nil
}

// batchLimits checks every input before anything is compiled, and gives the limits of one run.
func batchLimits(name string, b Batch) (language.Limits, error) {
	if len(b.Stdins) == 0 || len(b.Stdins) > maxBatch {
		return language.Limits{}, &RequestError{fmt.Sprintf("Give 1 to %d inputs.", maxBatch)}
	}
	one := Request{Language: b.Language, SourceCode: b.SourceCode, TimeoutMs: b.TimeoutMs, MemoryMB: b.MemoryMB}
	for _, stdin := range b.Stdins {
		one.Stdin = stdin
		if err := check(name, one); err != nil {
			return language.Limits{}, err
		}
	}
	limits := limitsOf(name, one)
	limits.Time = min(limits.Time, maxBatchTime)
	return limits, nil
}
