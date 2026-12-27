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
)

// Handler returns the routes. caller may be nil: then nobody is checked, which is only
// for development and tests. handle judges one submission.
func Handler(memoryLimit string, caller *Caller, handle func(context.Context, judge.Job) judge.Reply) http.Handler {
	mux := http.NewServeMux()
	// Cloud Run keeps /healthz for itself, so the route is /health.
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) {
		answer(w, http.StatusOK, map[string]string{"status": "ok", "memoryLimit": memoryLimit})
	})
	// The same path and body as the first executor, so that only the host differs.
	mux.HandleFunc("POST /internal/tasks/execute", func(w http.ResponseWriter, r *http.Request) {
		if caller != nil {
			if err := caller.Check(r.Context(), r.Header.Get("Authorization")); err != nil {
				code := http.StatusServiceUnavailable
				if errors.Is(err, errCaller) {
					code = http.StatusUnauthorized
				}
				slog.Error("caller refused", "code", code, "error", err.Error())
				answer(w, code, map[string]string{"status": "refused"})
				return
			}
		}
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
	})
	return mux
}

func answer(w http.ResponseWriter, code int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(body)
}
