package judge

import (
	"log/slog"
	"net/http"
	"time"

	"zap-judge/internal/store"
)

// record collects what the log line of one job says. It must never hold source code, test
// data or anything else a student wrote.
type record struct {
	job    Job
	start  time.Time
	sub    *store.Submission
	result *store.Result
	err    error

	claim, fetch, compile, tests, wait, save, activity time.Duration
}

// timed adds the time that f takes to one of the steps.
func timed[T any](step *time.Duration, f func() (T, error)) (T, error) {
	start := time.Now()
	defer func() { *step += time.Since(start) }()
	return f()
}

func (r *record) write(reply Reply) {
	ms := func(name string, d time.Duration) slog.Attr {
		return slog.Float64(name, float64(d.Microseconds())/1000)
	}
	fields := []any{
		"submissionId", r.job.SubmissionID, "environment", r.job.Environment,
		"taskName", r.job.TaskName, "retry", r.job.Retry,
		"code", reply.Code, "status", reply.Status, "reason", reply.Reason,
		slog.Group("ms",
			ms("claim", r.claim), ms("fetch", r.fetch), ms("compile", r.compile), ms("tests", r.tests),
			ms("waitForStoredTests", r.wait), ms("save", r.save), ms("activity", r.activity), ms("total", time.Since(r.start))),
	}
	if r.sub != nil {
		fields = append(fields, "try", r.sub.Judge.Tries)
		fields = append(fields, "language", r.sub.Language, "mode", r.sub.Mode, "questionId", r.sub.QuestionID)
	}
	if r.result != nil {
		fields = append(fields, "verdict", r.result.Verdict)
		if j := r.result.Judged; j != nil {
			fields = append(fields, "testsPassed", j.Tests.Passed, "testsTotal", j.Tests.Total,
				"slowestTestMs", j.ExecutionTimeMs, "peakMemoryBytes", j.MemoryUsedBytes)
		}
	}
	if r.err != nil {
		fields = append(fields, "error", cut(r.err.Error(), 500))
	}
	switch {
	case r.err != nil && reply.Code == http.StatusOK:
		slog.Warn("submission", fields...)
	case r.err != nil:
		slog.Error("submission", fields...)
	default:
		slog.Info("submission", fields...)
	}
}
