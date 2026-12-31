// Package server has the HTTP routes of the judge.
package server

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strconv"

	"zap-judge/internal/judge"
	"zap-judge/internal/play"
)

// Handler returns the routes for submissions. caller may be nil: then nobody is checked,
// which is only for development and tests. handle judges one submission.
func Handler(memoryLimit string, caller *Caller, handle func(context.Context, judge.Job) judge.Reply) http.Handler {
	// The same path and body as the first executor, so that only the host differs.
	return routes(memoryLimit, caller, map[string]http.HandlerFunc{"POST /internal/tasks/execute": func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			SubmissionID string `json:"submissionId"`
			Environment  string `json:"environment"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&body); err != nil || body.SubmissionID == "" {
			slog.Error("job refused: no submissionId")
			answer(w, http.StatusBadRequest, map[string]string{"status": "refused", "reason": "missing_submission_id"})
			return
		}
		if body.Environment == "" {
			body.Environment = "production"
		}
		retry, _ := strconv.Atoi(r.Header.Get("X-CloudTasks-TaskRetryCount"))
		reply := handle(r.Context(), judge.Job{
			SubmissionID: body.SubmissionID,
			Environment:  body.Environment,
			TaskName:     r.Header.Get("X-CloudTasks-TaskName"),
			Retry:        retry,
		})
		answer(w, reply.Code, reply)
	}})
}

const maxPlayBody = 32 << 20 // Cloud Run lets no larger request through

// PlayHandler returns the routes for the plain compiler: one run, and one program with several
// inputs. An error is {"detail": "..."}, as in the first executor.
func PlayHandler(memoryLimit string, caller *Caller, run func(context.Context, play.Request) (play.Response, error),
	batch func(context.Context, play.Batch) (play.BatchResponse, error)) http.Handler {
	return routes(memoryLimit, caller, map[string]http.HandlerFunc{
		"POST /internal/compiler/run":   playRoute(run),
		"POST /internal/compiler/batch": playRoute(batch),
	})
}

func playRoute[Q, A any](run func(context.Context, Q) (A, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var request Q
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxPlayBody)).Decode(&request); err != nil {
			slog.Error("run refused: the request cannot be read")
			answer(w, http.StatusBadRequest, map[string]string{"detail": "The request cannot be read."})
			return
		}
		response, err := run(r.Context(), request)
		var refused *play.RequestError
		switch {
		case err == nil:
			answer(w, http.StatusOK, response)
		case errors.As(err, &refused):
			answer(w, http.StatusBadRequest, map[string]string{"detail": refused.Text})
		case r.Context().Err() != nil: // shutting down, or the caller is gone
			answer(w, http.StatusServiceUnavailable, map[string]string{"detail": "The run was stopped."})
		default:
			answer(w, http.StatusInternalServerError, map[string]string{"detail": "Internal judge error."})
		}
	}
}

// routes are /health, for everybody, and the routes that only the caller may use.
func routes(memoryLimit string, caller *Caller, guarded map[string]http.HandlerFunc) http.Handler {
	mux := http.NewServeMux()
	// Cloud Run keeps /healthz for itself, so the route is /health.
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) {
		answer(w, http.StatusOK, map[string]string{"status": "ok", "memoryLimit": memoryLimit})
	})
	check := func(w http.ResponseWriter, r *http.Request) bool {
		if caller != nil {
			if err := caller.Check(r.Context(), r.Header.Get("Authorization")); err != nil {
				code := http.StatusServiceUnavailable
				if errors.Is(err, errCaller) {
					code = http.StatusUnauthorized
				}
				slog.Error("caller refused", "code", code, "error", err.Error())
				answer(w, code, map[string]string{"status": "refused"})
				return false
			}
		}
		return true
	}
	for pattern, work := range guarded {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			if check(w, r) {
				work(w, r)
			}
		})
	}
	return mux
}

func answer(w http.ResponseWriter, code int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(body)
}
