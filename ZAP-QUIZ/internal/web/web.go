// Package web has the addresses of the service.
package web

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"

	"zap-quiz/internal/game"
	"zap-quiz/internal/hub"
	"zap-quiz/internal/library"
	"zap-quiz/internal/live"
	"zap-quiz/internal/login"
	"zap-quiz/internal/rules"
)

type Server struct {
	Game    *game.Game
	Hub     *hub.Hub
	Library *library.Store
	Login   *login.Checker
	Origins []string
	Pattern *regexp.Regexp // more origins; nil for none

	limit  limiter
	list   kept[[]byte]
	health kept[error]
}

const (
	smallBody   = 4 << 10
	bigBody     = 1 << 20
	requestTime = 25 * time.Second
	helloTime   = 5 * time.Second
	listLimit   = 30
	hostLimit   = 50
)

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", s.getHealth)
	mux.HandleFunc("GET /v1/live", s.getLive)
	mux.HandleFunc("GET /v1/quizzes", s.student(s.getQuizzes))
	mux.HandleFunc("POST /v1/quizzes/{id}/join", s.student(s.postJoin))
	mux.HandleFunc("POST /v1/quizzes/{id}/answers", s.student(s.postAnswer))
	mux.HandleFunc("GET /v1/quizzes/{id}/state", s.student(s.getState))
	mux.HandleFunc("GET /v1/quizzes/{id}/results", s.student(s.getResults))
	mux.HandleFunc("GET /v1/admin/quizzes", s.host(s.getHostQuizzes))
	mux.HandleFunc("POST /v1/admin/quizzes", s.host(s.postQuiz))
	mux.HandleFunc("GET /v1/admin/quizzes/{id}", s.host(s.getHostQuiz))
	mux.HandleFunc("PUT /v1/admin/quizzes/{id}", s.host(s.putQuiz))
	mux.HandleFunc("DELETE /v1/admin/quizzes/{id}", s.host(s.deleteQuiz))
	mux.HandleFunc("POST /v1/admin/quizzes/{id}/actions", s.host(s.postAction))
	mux.HandleFunc("GET /v1/admin/quizzes/{id}/results", s.host(s.getHostResults))
	return s.cors(mux)
}

// ── Around every request ────────────────────────────────────────────────────

func (s *Server) allowed(origin string) bool {
	return slices.Contains(s.Origins, origin) || s.Pattern != nil && s.Pattern.MatchString(origin)
}

func (s *Server) cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Vary", "Origin")
		if origin := r.Header.Get("Origin"); origin != "" && s.allowed(origin) {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			if r.Method == http.MethodOptions {
				w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE")
				w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
				w.Header().Set("Access-Control-Max-Age", "7200")
			}
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// handler returns what is sent as JSON.
type handler func(r *http.Request, user *login.User) (any, error)

// problem is an error with a text for the person.
type problem struct {
	status int
	detail string
	more   map[string]any
}

func (p problem) Error() string { return p.detail }

func (s *Server) student(do handler) http.HandlerFunc { return s.answer(do, false) }
func (s *Server) host(do handler) http.HandlerFunc    { return s.answer(do, true) }

type arrivedKey struct{}

func arrived(r *http.Request) time.Time { return r.Context().Value(arrivedKey{}).(time.Time) }

func (s *Server) answer(do handler, host bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx := context.WithValue(r.Context(), arrivedKey{}, s.Game.Now()) // first of all: the time of an answer
		ctx, cancel := context.WithTimeout(ctx, requestTime)
		defer cancel()
		r = r.WithContext(ctx)
		limit := int64(smallBody)
		if host && (r.Method == http.MethodPut || r.URL.Path == "/v1/admin/quizzes") {
			limit = bigBody
		}
		r.Body = http.MaxBytesReader(w, r.Body, limit)

		user, err := s.who(r, host)
		var result any
		if err == nil {
			result, err = do(r, user)
		}
		if err != nil {
			p := explain(err)
			if p.status >= 500 && r.Context().Err() == nil { // not when the page has left
				slog.Error("request failed", "route", r.Pattern, "status", p.status, "error", err.Error())
			}
			if p.status == http.StatusUnauthorized {
				w.Header().Set("WWW-Authenticate", "Bearer")
			}
			body := map[string]any{"detail": p.detail}
			for k, v := range p.more {
				body[k] = v
			}
			write(w, p.status, body)
			return
		}
		write(w, http.StatusOK, result)
	}
}

func (s *Server) who(r *http.Request, host bool) (*login.User, error) {
	scheme, token, _ := strings.Cut(r.Header.Get("Authorization"), " ")
	if !strings.EqualFold(scheme, "Bearer") {
		return nil, login.ErrSignIn
	}
	token = strings.TrimSpace(token)
	user, err := s.Login.User(r.Context(), token)
	if err != nil || !host {
		return user, err
	}
	return user, s.mustBeHost(r.Context(), token)
}

func (s *Server) mustBeHost(ctx context.Context, token string) error {
	yes, err := s.Login.IsHost(ctx, token)
	if err == nil && !yes {
		return problem{status: http.StatusForbidden, detail: "Only admins can do this."}
	}
	return err
}

func explain(err error) problem {
	var p problem
	var notNow game.ErrNotNow
	var tooBig *http.MaxBytesError
	switch {
	case errors.As(err, &p):
		return p
	case errors.As(err, &notNow):
		return problem{status: http.StatusConflict, detail: notNow.Error()}
	case errors.As(err, &tooBig):
		return problem{status: http.StatusRequestEntityTooLarge, detail: "The request is too large."}
	case errors.Is(err, login.ErrSignIn):
		return problem{status: http.StatusUnauthorized, detail: "Please sign in again."}
	case errors.Is(err, login.ErrUnavailable):
		return problem{status: http.StatusServiceUnavailable, detail: "Your sign-in cannot be checked now. Please try again."}
	case errors.Is(err, library.ErrMissing):
		return problem{status: http.StatusNotFound, detail: "This quiz does not exist."}
	case errors.Is(err, live.ErrGone):
		return problem{status: http.StatusNotFound, detail: "This quiz is not running."}
	case errors.Is(err, live.ErrNotJoined):
		return problem{status: http.StatusForbidden, detail: "Join the quiz first."}
	case errors.Is(err, live.ErrClosed):
		return problem{status: http.StatusConflict, detail: "This question takes no more answers."}
	case errors.Is(err, live.ErrConflict), errors.Is(err, library.ErrConflict):
		return problem{status: http.StatusConflict, detail: "The quiz has changed in between."}
	}
	return problem{status: http.StatusServiceUnavailable, detail: "The quiz service has a problem. Please try again."}
}

func write(w http.ResponseWriter, status int, result any) {
	data, ok := result.([]byte)
	if !ok {
		var err error
		if data, err = json.Marshal(result); err != nil {
			slog.Error("answer cannot be written", "error", err.Error())
			status, data = http.StatusInternalServerError, []byte(`{"detail":"The quiz service has a problem."}`)
		}
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	w.Write(data)
}

func read(r *http.Request, into any) error {
	err := json.NewDecoder(r.Body).Decode(into)
	var tooBig *http.MaxBytesError
	if err != nil && !errors.As(err, &tooBig) {
		return problem{status: http.StatusUnprocessableEntity, detail: "The request cannot be read."}
	}
	return err
}

// kept remembers a value for a short time, so that many who ask at once cost one read.
type kept[T any] struct {
	mu    sync.Mutex
	value T
	until time.Time
}

func (k *kept[T]) get(keep time.Duration, read func() (T, error)) (T, error) {
	k.mu.Lock()
	defer k.mu.Unlock()
	if time.Now().Before(k.until) {
		return k.value, nil
	}
	value, err := read()
	if err == nil {
		k.value, k.until = value, time.Now().Add(keep)
	}
	return value, err
}

// limiter allows each student five answers a second.
type limiter struct {
	mu     sync.Mutex
	second int64
	counts map[string]int
}

func (l *limiter) allow(user string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.second != now.Unix() {
		l.second, l.counts = now.Unix(), map[string]int{}
	}
	l.counts[user]++
	return l.counts[user] <= 5
}

func (s *Server) getHealth(w http.ResponseWriter, r *http.Request) {
	broken, _ := s.health.get(5*time.Second, func() (error, error) {
		ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 5*time.Second)
		defer cancel()
		return errors.Join(named("Redis", s.Game.Live.Ping(ctx)), named("MongoDB", s.Library.Ping(ctx))), nil
	})
	if broken != nil {
		write(w, http.StatusServiceUnavailable, map[string]string{"status": "error", "detail": broken.Error()})
		return
	}
	write(w, http.StatusOK, map[string]string{"status": "ok"})
}

func named(name string, err error) error {
	if err == nil {
		return nil
	}
	slog.Error("not reachable", "part", name, "error", err.Error())
	return errors.New(name + " cannot be reached.") // the address stays in the log
}

// ── Students ────────────────────────────────────────────────────────────────

type listed struct {
	ID            string      `json:"id"`
	Title         string      `json:"title"`
	Description   string      `json:"description"`
	QuestionCount int         `json:"questionCount"`
	Status        string      `json:"status"`     // LIVE or COMPLETED
	LiveStatus    live.Status `json:"liveStatus"` // "" for a completed or interrupted one
	Players       int         `json:"players"`
	UpdatedAt     time.Time   `json:"updatedAt"`
}

// overviews reads what Redis knows about the quizzes that are LIVE.
func (s *Server) overviews(ctx context.Context, quizzes []library.Quiz) (map[string]live.Overview, error) {
	var ids []string
	for _, q := range quizzes {
		if q.Status == library.Live {
			ids = append(ids, q.ID)
		}
	}
	all, err := s.Game.Live.Overviews(ctx, ids)
	if err != nil {
		return nil, err
	}
	s.Game.SaveFinished(ctx, ids, all) // a quiz that could not be saved gets another chance
	result := map[string]live.Overview{}
	for i, id := range ids {
		result[id] = all[i]
	}
	return result, nil
}

func (s *Server) getQuizzes(r *http.Request, _ *login.User) (any, error) {
	return s.list.get(2*time.Second, func() ([]byte, error) {
		quizzes, err := s.Library.List(r.Context(), listLimit, library.Live, library.Completed)
		if err != nil {
			return nil, err
		}
		running, err := s.overviews(r.Context(), quizzes)
		if err != nil {
			return nil, err
		}
		result := make([]listed, len(quizzes))
		for i, q := range quizzes {
			result[i] = listed{ID: q.ID, Title: q.Title, Description: q.Description, QuestionCount: q.QuestionCount, Status: string(q.Status), UpdatedAt: q.UpdatedAt}
			if q.Result != nil {
				result[i].Players = q.Result.PlayerCount
			}
			if o := running[q.ID]; o.Running {
				result[i].LiveStatus, result[i].Players = o.State.Status, o.Players
			}
		}
		return json.Marshal(result)
	})
}

// notRunning explains to a student why there is nothing to play.
func (s *Server) notRunning(ctx context.Context, id string) error {
	quiz, err := s.Library.Outline(ctx, id)
	if err != nil {
		return err
	}
	switch quiz.Status {
	case library.Live:
		return problem{status: http.StatusConflict, detail: "This quiz was interrupted. Please wait for the host."}
	case library.Completed:
		return problem{status: http.StatusConflict, detail: "This quiz is over."}
	}
	return library.ErrMissing // a draft is not for students
}

func (s *Server) postJoin(r *http.Request, user *login.User) (any, error) {
	id := r.PathValue("id")
	state, err := s.Hub.Join(r.Context(), id, rules.Player{
		ID: user.ID, Name: user.Name, Email: user.Email, StudentID: user.StudentID, College: user.College,
		JoinedAt: arrived(r).UnixMilli(),
	})
	switch {
	case errors.Is(err, live.ErrGone):
		return nil, s.notRunning(r.Context(), id)
	case errors.Is(err, live.ErrClosed):
		return nil, problem{status: http.StatusConflict, detail: "This quiz is over."}
	}
	return state, err
}

func (s *Server) getState(r *http.Request, user *login.User) (any, error) {
	id := r.PathValue("id")
	state, err := s.Hub.State(r.Context(), id, user.ID)
	if errors.Is(err, live.ErrGone) {
		return nil, s.notRunning(r.Context(), id)
	}
	return state, err
}

func (s *Server) postAnswer(r *http.Request, user *login.User) (any, error) {
	at := arrived(r)
	if !s.limit.allow(user.ID, at) {
		return nil, problem{status: http.StatusTooManyRequests, detail: "Too many answers. Please wait a second."}
	}
	var body struct{ QuestionIndex, Option *int }
	if err := read(r, &body); err != nil {
		return nil, err
	}
	if body.QuestionIndex == nil || body.Option == nil {
		return nil, problem{status: http.StatusUnprocessableEntity, detail: "The answer is not complete."}
	}
	id, q, option := r.PathValue("id"), *body.QuestionIndex, *body.Option
	options, err := s.Hub.OptionCount(r.Context(), id, q)
	if err == nil && (option < 0 || option >= options) {
		return nil, problem{status: http.StatusUnprocessableEntity, detail: "There is no such option."}
	}
	var saved rules.Answer
	if err == nil {
		saved, err = s.Hub.Answer(r.Context(), id, user.ID, q, option, at)
	}
	switch {
	case errors.Is(err, live.ErrGone):
		return nil, s.notRunning(r.Context(), id)
	case errors.Is(err, live.ErrLocked):
		return nil, problem{http.StatusConflict, "Your answer is already locked.",
			map[string]any{"answer": map[string]any{"option": saved.Option, "timeMs": saved.MS}}}
	case err != nil:
		return nil, err
	}
	return map[string]any{"questionIndex": q, "option": saved.Option, "timeMs": saved.MS}, nil
}

func (s *Server) getResults(r *http.Request, user *login.User) (any, error) {
	quiz, err := s.Library.Outline(r.Context(), r.PathValue("id"))
	if err != nil {
		return nil, err
	}
	if quiz.Status == library.Draft {
		return nil, library.ErrMissing
	}
	if quiz.Status != library.Completed || quiz.Result == nil {
		return nil, problem{status: http.StatusConflict, detail: "The results are not ready yet."}
	}
	own, err := s.Library.ResultOf(r.Context(), quiz.ID, user.ID)
	if err != nil {
		return nil, err
	}
	return map[string]any{
		"quiz":       map[string]any{"id": quiz.ID, "title": quiz.Title, "description": quiz.Description, "questionCount": quiz.QuestionCount},
		"finishedAt": quiz.Result.FinishedAt, "playerCount": quiz.Result.PlayerCount, "top": quiz.Result.Top, "me": own,
	}, nil
}

// ── The connection ──────────────────────────────────────────────────────────

func (s *Server) getLive(w http.ResponseWriter, r *http.Request) {
	// Browsers always send the origin. A program without one has no login of somebody else.
	if origin := r.Header.Get("Origin"); origin != "" && !s.allowed(origin) {
		write(w, http.StatusForbidden, map[string]string{"detail": "This website may not connect."})
		return
	}
	free, err := s.Hub.Reserve()
	if err != nil {
		write(w, http.StatusServiceUnavailable, map[string]string{"detail": "Too many connections. Please try again."})
		return
	}
	defer free()
	socket, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true}) // checked above
	if err != nil {
		return // Accept has answered
	}
	defer socket.CloseNow()
	socket.SetReadLimit(smallBody)

	ctx, cancel := context.WithTimeout(r.Context(), helloTime)
	var hello struct {
		Type, Token string
		Host        bool
	}
	_, data, err := socket.Read(ctx)
	cancel()
	if err != nil || json.Unmarshal(data, &hello) != nil || hello.Type != "hello" {
		socket.Close(hub.CodeSignIn, "no hello")
		return
	}
	ctx, cancel = context.WithTimeout(r.Context(), requestTime)
	user, err := s.Login.User(ctx, hello.Token)
	// The page says what it wants to be. Whether it may is decided here.
	if err == nil && hello.Host {
		err = s.mustBeHost(ctx, hello.Token)
	}
	cancel()
	switch {
	case errors.Is(err, login.ErrUnavailable):
		slog.Error("login cannot be checked", "error", err.Error())
		socket.Close(websocket.StatusTryAgainLater, "try again")
	case err != nil:
		socket.Close(hub.CodeSignIn, "sign in")
	default:
		s.Hub.Serve(r.Context(), socket, r.URL.Query().Get("quiz"), user.ID, hello.Host)
	}
}
