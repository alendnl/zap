package judge

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"zap-judge/internal/store"
)

// Job is one call from Cloud Tasks.
type Job struct {
	SubmissionID string
	Environment  string
	TaskName     string
	Retry        int // 0 for the first call
}

// Reply is the answer to Cloud Tasks. A code of 500 or more makes it call again.
type Reply struct {
	Code    int    `json:"-"`
	Status  string `json:"status"`
	Reason  string `json:"reason,omitempty"`
	Verdict string `json:"verdict,omitempty"`
}

const (
	saveTime    = 15 * time.Second // for saving, also after the caller has given up
	releaseTime = 5 * time.Second
)

// lastTry says whether Cloud Tasks will not call again. It must match TASKS_MAX_ATTEMPTS
// in infra/profiles. Task 5 of the plan replaces this rule.
func (job Job) lastTry() bool { return job.Retry >= maxTries-1 }

const maxTries = 3

// Handle does the whole job and logs one line about it.
func (j *Judge) Handle(ctx context.Context, job Job) Reply {
	select {
	case j.busy <- struct{}{}:
		defer func() { <-j.busy }()
	case <-ctx.Done():
		return Reply{Code: http.StatusServiceUnavailable, Status: "retry", Reason: "shutting_down"}
	}
	log := &record{job: job, start: time.Now()}
	reply := j.handle(ctx, job, log)
	log.write(reply)
	return reply
}

func (j *Judge) handle(ctx context.Context, job Job, log *record) Reply {
	var state store.State
	sub, err := timed(&log.claim, func() (sub *store.Submission, err error) {
		sub, state, err = j.db.Claim(ctx, job.Environment, job.SubmissionID)
		return sub, err
	})
	if err != nil {
		log.err = fmt.Errorf("claim: %w", err)
		return Reply{Code: http.StatusInternalServerError, Status: "retry", Reason: "database_error"}
	}
	if state != store.Ours {
		return notOurs(state)
	}
	log.sub = sub

	result, err := j.judge(ctx, sub, log)
	var lost *lostError
	var broken *questionError
	switch {
	case errors.As(err, &lost):
		return notOurs(lost.state)
	case errors.As(err, &broken):
		log.err = err
		return j.finish(ctx, sub, &store.Result{Status: store.Failed, Verdict: systemError, ErrorMessage: broken.text},
			Reply{Status: "failed", Reason: "permanent_execution_error"}, log)
	case err != nil:
		return j.giveBack(ctx, job, sub, err, log)
	}
	return j.finish(ctx, sub, result, Reply{Status: "completed"}, log)
}

// finish saves the result. Task 5 of the plan adds more tries here, so that the code does
// not have to run again if the database fails.
func (j *Judge) finish(ctx context.Context, sub *store.Submission, result *store.Result, reply Reply, log *record) Reply {
	state, err := j.save(ctx, sub, result, log)
	if err != nil {
		return j.giveBack(ctx, log.job, sub, fmt.Errorf("save: %w", err), log)
	}
	if state != store.Ours {
		return notOurs(state)
	}
	reply.Code, reply.Verdict = http.StatusOK, result.Verdict
	return reply
}

// save also updates the activity record. As before, a problem with that record does not
// harm the result.
func (j *Judge) save(ctx context.Context, sub *store.Submission, result *store.Result, log *record) (store.State, error) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), saveTime)
	defer cancel()
	state, err := timed(&log.save, func() (store.State, error) { return j.db.Save(ctx, sub, result) })
	if err != nil || state != store.Ours {
		return state, err
	}
	log.result = result
	_, err = timed(&log.activity, func() (any, error) { return nil, j.db.RecordActivity(ctx, sub, result) })
	if err != nil {
		slog.Error("activity record not updated", "submissionId", sub.ID, "error", err.Error())
	}
	return state, nil
}

// giveBack ends a try that failed through no fault of the student or the question. The
// student sees only that it failed; the cause is in the log.
func (j *Judge) giveBack(ctx context.Context, job Job, sub *store.Submission, cause error, log *record) Reply {
	log.err = cause
	if job.lastTry() {
		state, err := j.save(ctx, sub, &store.Result{Status: store.Failed, Verdict: systemError,
			ErrorMessage: fmt.Sprintf("Execution failed after %d attempts: internal judge error", maxTries)}, log)
		if err == nil && state == store.Ours {
			return Reply{Code: http.StatusOK, Status: "failed", Reason: "retry_limit_exceeded", Verdict: systemError}
		}
		if err == nil {
			return notOurs(state)
		}
		slog.Error("could not mark the submission as failed", "submissionId", sub.ID, "error", err.Error())
		return Reply{Code: http.StatusInternalServerError, Status: "retry", Reason: "internal_error"}
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), releaseTime)
	defer cancel()
	if _, err := j.db.Release(ctx, sub, "Internal judge error. Trying again."); err != nil {
		// The lease runs out later, and then the next try can take it.
		slog.Error("could not give the submission back", "submissionId", sub.ID, "error", err.Error())
	}
	return Reply{Code: http.StatusInternalServerError, Status: "retry", Reason: "internal_error"}
}

// notOurs answers when there is nothing to judge or to save. A busy submission is not
// acknowledged, because the machine that has it may have died.
func notOurs(state store.State) Reply {
	switch state {
	case store.Missing:
		return Reply{Code: http.StatusOK, Status: "acknowledged", Reason: "submission_not_found"}
	case store.Finished:
		return Reply{Code: http.StatusOK, Status: "acknowledged", Reason: "already_terminal"}
	}
	return Reply{Code: http.StatusServiceUnavailable, Status: "retry", Reason: "already_being_processed"}
}
