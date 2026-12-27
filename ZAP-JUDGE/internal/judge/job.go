package judge

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"zap-judge/internal/store"
	"zap-judge/internal/teststore"
)

// What happens when something goes wrong. Cloud Tasks calls again after every code but 200,
// with growing waits, for much longer than the database is ever down.
//
//   - A call that takes the submission counts as a try, before any code runs. So a try also
//     counts if the machine dies. The count is in the submission.
//   - After maxTries, the next call runs nothing and only marks the submission as failed.
//   - These do not count: the database or the file storage is down, another machine has the
//     submission, or this machine is being shut down. If the submission was already taken,
//     the count is taken back.
//   - A result that cannot be saved is kept, and saving is tried again for saveTime.
//
// store/claim.go has the rules of who may judge a submission.
const maxTries = 3

// One call must end within the 30 minutes that Cloud Tasks allows. These add up to less.
const (
	claimTime    = 15 * time.Second
	undoTime     = 5 * time.Second // to undo a claim that got no answer
	questionTime = 3 * time.Minute // reading it, also while the database is down
	judgingTime  = 15 * time.Minute
	saveTime     = 10 * time.Minute // also while the database is down
	shortTime    = 15 * time.Second // for the activity record, and to give the submission back
)

const (
	oneAnswer = 15 * time.Second // the longest wait for one answer of the database
	pause     = time.Second      // before asking again
	// After SIGTERM and the time to finish (see main.go), only this is left to save.
	lastChance = 4 * time.Second
)

const (
	tryAgainMessage = "Internal judge error. Trying again."
	failedMessage   = "System error, please submit again."
)

// ErrShutdown is the cause with which main cancels a job when the machine is shut down.
var ErrShutdown = errors.New("the machine is being shut down")

// notStartedError means that the database went away before the code was compiled.
type notStartedError struct{ error }

func (e *notStartedError) Unwrap() error { return e.error }

// Job is one call from Cloud Tasks.
type Job struct {
	SubmissionID string
	Environment  string
	TaskName     string
	Retry        int // 0 for the first call. Only for the log: it also counts calls that never got here
}

// Reply is the answer to Cloud Tasks. Any code but 200 makes it call again.
type Reply struct {
	Code    int    `json:"-"`
	Status  string `json:"status"`
	Reason  string `json:"reason,omitempty"`
	Verdict string `json:"verdict,omitempty"`
}

// Cloud Tasks slows down the whole queue after a 503. That is right only when the database
// is down.
func retry(code int, reason string) Reply { return Reply{Code: code, Status: "retry", Reason: reason} }

// Handle does the whole job and logs one line about it.
func (j *Judge) Handle(ctx context.Context, job Job) Reply {
	log := &record{job: job, start: time.Now()}
	reply := retry(http.StatusInternalServerError, "shutting_down")
	select {
	case j.busy <- struct{}{}:
		defer func() { <-j.busy }()
		reply = j.handle(ctx, job, log)
	case <-ctx.Done():
	}
	log.write(reply)
	return reply
}

func (j *Judge) handle(ctx context.Context, job Job, log *record) Reply {
	var state store.State
	sub, err := timed(&log.claim, func() (sub *store.Submission, err error) {
		ctx, cancel := context.WithTimeout(ctx, claimTime)
		defer cancel()
		sub, state, err = j.db.Claim(ctx, job.Environment, job.SubmissionID)
		return sub, err
	})
	if errors.Is(err, store.ErrUnreadable) {
		return j.finish(ctx, sub, systemFailure(failedMessage), "unreadable_submission", fmt.Errorf("claim: %w", err), log)
	}
	if err != nil {
		log.err = fmt.Errorf("claim: %w", err)
		j.release(ctx, sub, true, undoTime) // it may have been taken
		if errors.Is(context.Cause(ctx), ErrShutdown) {
			return retry(http.StatusInternalServerError, "shutting_down")
		}
		return retry(http.StatusServiceUnavailable, "database_error")
	}
	if state == store.Finished && sub.Uncounted() {
		return j.count(ctx, sub, &store.Result{Status: sub.Status, Verdict: sub.Verdict}, notOurs(state), log)
	}
	if state != store.Ours {
		return notOurs(state)
	}
	log.sub = sub
	if sub.Judge.Tries > maxTries {
		return j.finish(ctx, sub, systemFailure(failedMessage), "tries_used_up", nil, log)
	}

	working, stop := j.keep(ctx, sub)
	result, err := j.judge(working, sub, log)
	stop()
	var lost *lostError
	var broken *questionError
	switch cause := context.Cause(working); {
	case err == nil:
		return j.finish(ctx, sub, result, "", nil, log)
	case errors.As(cause, &lost):
		return notOurs(lost.state)
	case errors.As(err, &broken):
		return j.finish(ctx, sub, systemFailure(broken.text), "permanent_execution_error", err, log)
	}
	return j.giveBack(ctx, sub, err, log)
}

func systemFailure(message string) *store.Result {
	return &store.Result{Status: store.Failed, Verdict: systemError, ErrorMessage: message}
}

// keep renews the lease in the background until stop is called. The context it returns
// ends when the submission is no longer ours, which stops a running program. If the
// database does not answer, the work goes on: saving checks again.
func (j *Judge) keep(ctx context.Context, sub *store.Submission) (working context.Context, stop func()) {
	working, cancel := context.WithCancelCause(ctx)
	done := make(chan struct{})
	go func() {
		defer close(done)
		tick := time.NewTicker(j.renewEvery)
		defer tick.Stop()
		for {
			select {
			case <-tick.C:
			case <-working.Done():
				return
			}
			ctx, cancelOne := context.WithTimeout(working, oneAnswer)
			state, err := j.db.Renew(ctx, sub)
			cancelOne()
			if err == nil && state != store.Ours {
				cancel(&lostError{state})
				return
			}
		}
	}()
	return working, func() { cancel(nil); <-done }
}

// keepTrying repeats f while the database does not answer, for at most limit. When ctx
// ends, f may go on for the time after.
func keepTrying(ctx context.Context, limit, after time.Duration, f func(context.Context) error) error {
	trying, cancel := context.WithTimeout(context.WithoutCancel(ctx), limit)
	defer cancel()
	defer context.AfterFunc(ctx, func() {
		if after > 0 {
			select {
			case <-time.After(after):
			case <-trying.Done():
			}
		}
		cancel()
	})()
	for {
		once, done := context.WithTimeout(trying, oneAnswer)
		err := f(once)
		done()
		if err == nil || !store.Unavailable(err) {
			return err
		}
		select {
		case <-time.After(pause):
		case <-trying.Done():
			return err
		}
	}
}

// finish saves the result. The reason and the cause are empty if the code was judged.
func (j *Judge) finish(ctx context.Context, sub *store.Submission, result *store.Result, reason string, cause error, log *record) Reply {
	log.err = cause
	state, err := timed(&log.save, func() (state store.State, err error) {
		err = keepTrying(ctx, saveTime, lastChance, func(ctx context.Context) error {
			state, err = j.db.Save(ctx, sub, result)
			return err
		})
		return state, err
	})
	if err != nil {
		return j.giveBack(ctx, sub, fmt.Errorf("save: %w", err), log)
	}
	if state != store.Ours {
		return notOurs(state)
	}
	log.result = result
	reply := Reply{Code: http.StatusOK, Status: "completed", Reason: reason, Verdict: result.Verdict}
	if reason != "" {
		reply.Status = "failed"
	}
	return j.count(ctx, sub, result, reply, log)
}

// count updates the activity record of a saved submission. If the database is down, the
// next call finds the submission finished and comes here again. Any other problem with the
// record does not harm the result.
func (j *Judge) count(ctx context.Context, sub *store.Submission, result *store.Result, reply Reply, log *record) Reply {
	_, err := timed(&log.activity, func() (any, error) {
		return nil, keepTrying(ctx, shortTime, lastChance, func(ctx context.Context) error {
			return j.db.RecordActivity(ctx, sub, result)
		})
	})
	if err != nil {
		log.err = errors.Join(log.err, fmt.Errorf("activity record: %w", err))
		if store.Unavailable(err) || errors.Is(err, context.Canceled) {
			return retry(http.StatusServiceUnavailable, "activity_not_saved")
		}
	}
	return reply
}

// giveBack ends a try that failed through no fault of the student or the question. The
// student sees only that it failed; the cause is in the log.
func (j *Judge) giveBack(ctx context.Context, sub *store.Submission, cause error, log *record) Reply {
	log.err = cause
	var notStarted *notStartedError
	switch {
	case errors.Is(context.Cause(ctx), ErrShutdown):
		j.release(ctx, sub, true, shortTime)
		return retry(http.StatusInternalServerError, "shutting_down")
	case errors.As(cause, &notStarted):
		j.release(ctx, sub, true, shortTime)
		return retry(http.StatusServiceUnavailable, "database_error")
	case errors.Is(cause, teststore.ErrUnavailable):
		j.release(ctx, sub, true, shortTime)
		return retry(http.StatusInternalServerError, "storage_error")
	}
	j.release(ctx, sub, false, shortTime)
	return retry(http.StatusInternalServerError, "internal_error")
}

func (j *Judge) release(ctx context.Context, sub *store.Submission, uncount bool, limit time.Duration) {
	err := keepTrying(ctx, limit, lastChance, func(ctx context.Context) error {
		_, err := j.db.Release(ctx, sub, uncount, tryAgainMessage)
		return err
	})
	if err != nil {
		// The lease runs out later, and then the next call can take it.
		slog.Warn("could not give the submission back", "submissionId", sub.ID, "error", err.Error())
	}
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
	return retry(http.StatusConflict, "already_being_processed")
}
