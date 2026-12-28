package web

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strconv"

	"zap-quiz/internal/library"
	"zap-quiz/internal/live"
	"zap-quiz/internal/login"
	"zap-quiz/internal/rules"
)

// The addresses for the host.

type hostListed struct {
	library.Quiz
	LiveStatus    live.Status `json:"liveStatus"` // "" if it does not run
	QuestionIndex int         `json:"questionIndex"`
	Players       int         `json:"players"`
}

func (s *Server) getHostQuizzes(r *http.Request, _ *login.User) (any, error) {
	quizzes, err := s.Library.List(r.Context(), hostLimit, library.Draft, library.Live, library.Completed)
	if err != nil {
		return nil, err
	}
	running, err := s.overviews(r.Context(), quizzes)
	if err != nil {
		return nil, err
	}
	result := make([]hostListed, len(quizzes))
	for i, q := range quizzes {
		result[i] = hostListed{Quiz: q, QuestionIndex: -1}
		if q.Result != nil {
			result[i].Players = q.Result.PlayerCount
		}
		if o := running[q.ID]; o.Running {
			result[i].LiveStatus, result[i].QuestionIndex, result[i].Players = o.State.Status, o.State.Question, o.Players
		}
	}
	return result, nil
}

// hostQuiz is one quiz with everything. Live is null if it does not run.
type hostQuiz struct {
	*library.Quiz
	Live json.RawMessage `json:"live"`
}

func (s *Server) hostQuiz(ctx context.Context, id string) (*hostQuiz, error) {
	state, err := s.Hub.HostState(ctx, id)
	if err != nil && !errors.Is(err, live.ErrGone) {
		return nil, err
	}
	quiz, err := s.Library.Get(ctx, id)
	if err != nil {
		return nil, err
	}
	if quiz.Status != library.Live {
		state = nil // it was saved a moment ago
	}
	return &hostQuiz{quiz, state}, nil
}

func (s *Server) getHostQuiz(r *http.Request, _ *login.User) (any, error) {
	return s.hostQuiz(r.Context(), r.PathValue("id"))
}

func (s *Server) postQuiz(r *http.Request, user *login.User) (any, error) {
	var content rules.Content
	if err := read(r, &content); err != nil {
		return nil, err
	}
	if err := content.Clean(); err != nil {
		return nil, problem{status: http.StatusUnprocessableEntity, detail: err.Error()}
	}
	quiz, err := s.Library.Create(r.Context(), content, user.ID, user.Name, s.Game.Now())
	if err != nil {
		return nil, err
	}
	slog.Info("quiz created", "quiz", quiz.ID, "questions", quiz.QuestionCount)
	return hostQuiz{Quiz: quiz}, nil
}

func (s *Server) putQuiz(r *http.Request, _ *login.User) (any, error) {
	var body struct {
		rules.Content
		Version int64 `json:"version"`
	}
	if err := read(r, &body); err != nil {
		return nil, err
	}
	if err := body.Clean(); err != nil {
		return nil, problem{status: http.StatusUnprocessableEntity, detail: err.Error()}
	}
	id := r.PathValue("id")
	if err := s.Game.Edit(r.Context(), id, body.Version, body.Content); err != nil {
		return nil, s.withPresent(r.Context(), id, err)
	}
	slog.Info("quiz edited", "quiz", id, "questions", len(body.Questions))
	return s.hostQuiz(r.Context(), id)
}

// withPresent adds the present quiz to a conflict, so that the page can show it.
func (s *Server) withPresent(ctx context.Context, id string, err error) error {
	p := explain(err)
	if p.status != http.StatusConflict {
		return err
	}
	if quiz, err := s.hostQuiz(ctx, id); err == nil {
		p.more = map[string]any{"quiz": quiz}
	}
	return p
}

func (s *Server) postAction(r *http.Request, _ *login.User) (any, error) {
	var body struct {
		Action  string
		Version int64
	}
	if err := read(r, &body); err != nil {
		return nil, err
	}
	id := r.PathValue("id")
	if err := s.Game.Act(r.Context(), id, body.Action, body.Version); err != nil {
		return nil, s.withPresent(r.Context(), id, err)
	}
	slog.Info("host action", "quiz", id, "action", body.Action)
	return s.hostQuiz(r.Context(), id)
}

func (s *Server) deleteQuiz(r *http.Request, _ *login.User) (any, error) {
	id := r.PathValue("id")
	if err := s.Game.Delete(r.Context(), id); err != nil {
		return nil, err
	}
	slog.Info("quiz deleted", "quiz", id)
	return map[string]bool{"deleted": true}, nil
}

func (s *Server) getHostResults(r *http.Request, _ *login.User) (any, error) {
	page, err := strconv.Atoi(r.URL.Query().Get("page"))
	if err != nil || page < 1 || page > 10000 {
		page = 1
	}
	players, total, err := s.Library.Results(r.Context(), r.PathValue("id"), page)
	if err != nil {
		return nil, err
	}
	return map[string]any{"players": players, "total": total, "page": page, "pageSize": library.PageSize}, nil
}
