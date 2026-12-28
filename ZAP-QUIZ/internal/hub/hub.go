// Package hub holds the open connections of this copy of the service. Every quiz that
// somebody here looks at has a room. A room follows the quiz in Redis and sends each change
// to its connections. Nothing in it is lost if the copy stops: it is all read again.
package hub

import (
	"context"
	"errors"
	"log/slog"
	"maps"
	"math/rand/v2"
	"sync"
	"time"

	"github.com/coder/websocket"

	"zap-quiz/internal/game"
	"zap-quiz/internal/library"
	"zap-quiz/internal/live"
	"zap-quiz/internal/rules"
)

// Codes that close a connection. After those of 44xx the page does not try again.
const (
	CodeSignIn    websocket.StatusCode = 4401
	CodeNotJoined websocket.StatusCode = 4403
	CodeNoQuiz    websocket.StatusCode = 4404
	CodeTooMany   websocket.StatusCode = 4409
)

// Reasons that come with CodeNoQuiz.
const (
	Interrupted = "interrupted" // Redis has lost the quiz, the host can open it again
	Deleted     = "deleted"
	NotRunning  = "not running"
)

var ErrFull = errors.New("too many connections, or stopping")

const (
	maxConnections = 2000
	maxForUser     = 5
	writeTime      = 5 * time.Second
	pingEvery      = 20 * time.Second
	checkEvery     = 5 * time.Second  // looks for a lost event
	keepEmpty      = 15 * time.Second // a room without connections
	keepSaved      = time.Minute      // connections of a quiz that is saved
	tick           = time.Second      // the counts are sent at most this often
	tellAfter      = 400 * time.Millisecond
)

type Hub struct {
	game *game.Game
	copy string // the name of this copy
	Life time.Duration

	mu          sync.Mutex
	rooms       map[string]*room
	connections int
	stopping    bool
	open        sync.WaitGroup
}

func New(g *game.Game) *Hub {
	// Cloud Run ends a connection after 60 minutes, so it ends before, see life.
	return &Hub{game: g, copy: live.NewRun(), Life: 50 * time.Minute, rooms: map[string]*room{}}
}

// life is a bit different for each connection, so that they do not all come back at once.
func (h *Hub) life() time.Duration { return h.Life + rand.N(h.Life/10) }

type room struct {
	hub   *Hub
	id    string
	stop  context.CancelFunc
	ready chan struct{} // closed when view or err is there
	err   error
	used  time.Time // guarded by hub.mu

	refreshing sync.Mutex
	changed    chan struct{} // a new view: set the timer

	mu        sync.Mutex
	view      *game.View
	counts    live.Counts
	told      live.Counts             // what the pages were told last
	answers   map[string]rules.Answer // to the open question, as far as this copy knows
	joined    map[string]bool         // as far as this copy knows
	users     map[string][]*conn      // oldest first; hosts under "host:<id>"
	saved     string                  // what Redis said last: "saved", "failed" or ""
	shown     string                  // what the hosts were told
	newCounts bool
	telling   bool
	present   int // the last number told to Redis, -1 for none
	presentAt time.Time
	endCode   websocket.StatusCode // set when the room has ended
	endReason string
}

// enter returns the room of a quiz and makes it if needed. The error is live.ErrGone if the
// quiz does not run.
func (h *Hub) enter(ctx context.Context, id string) (*room, error) {
	h.mu.Lock()
	r := h.rooms[id]
	if r == nil {
		roomCtx, stop := context.WithCancel(context.Background())
		r = &room{
			hub: h, id: id, stop: stop, ready: make(chan struct{}), changed: make(chan struct{}, 1),
			joined: map[string]bool{}, users: map[string][]*conn{}, present: -1,
		}
		h.rooms[id] = r
		go r.run(roomCtx)
	}
	r.used = time.Now()
	h.mu.Unlock()
	select {
	case <-r.ready:
		return r, r.err
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

// leave removes the room, so that the next one who enters gets a new one.
func (h *Hub) leave(r *room) {
	h.mu.Lock()
	if h.rooms[r.id] == r {
		delete(h.rooms, r.id)
	}
	h.mu.Unlock()
	r.stop()
}

func (h *Hub) leaveIfUnused(r *room) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	r.mu.Lock()
	defer r.mu.Unlock()
	if len(r.users) > 0 || time.Since(r.used) <= keepEmpty {
		return false
	}
	delete(h.rooms, r.id)
	r.stop()
	return true
}

// ── The room ────────────────────────────────────────────────────────────────

func (r *room) run(ctx context.Context) {
	defer r.leavePresence()
	if err := r.refresh(ctx); err != nil {
		r.err = err
		r.hub.leave(r)
		close(r.ready)
		return
	}
	close(r.ready)

	events := r.hub.game.Live.Listen(ctx, r.id)
	ticker := time.NewTicker(tick)
	defer ticker.Stop()
	end := time.NewTimer(time.Hour) // of the question
	defer end.Stop()
	r.setEnd(end)
	checked, pinged, savedAt := time.Now(), time.Now(), time.Time{}
	for {
		check := false
		select {
		case <-ctx.Done():
			return
		case message, ok := <-events:
			if !ok {
				return
			}
			switch message {
			case live.CountsChanged:
				r.mu.Lock()
				r.newCounts = true
				r.mu.Unlock()
			case live.Saved:
				r.setSaved("saved")
			case live.NotSaved:
				r.setSaved("failed")
			case live.Deleted:
				r.close(CodeNoQuiz, Deleted)
				return
			default: // live.Ready or a new version
				check = true
			}
		case <-r.changed:
			r.setEnd(end)
		case <-end.C:
			check = true
		case <-ticker.C:
			if r.hub.leaveIfUnused(r) {
				return
			}
			r.everySecond(ctx)
			if time.Since(pinged) >= pingEvery {
				pinged = time.Now()
				r.each(func(c *conn) { c.want(wantPing) })
			}
			check = time.Since(checked) >= checkEvery
		}
		if check {
			checked = time.Now()
			if err := r.check(ctx); err != nil {
				if errors.Is(err, live.ErrGone) {
					if r.gone(ctx) {
						return
					}
				} else if ctx.Err() == nil {
					slog.Error("quiz cannot be read", "quiz", r.id, "error", err.Error())
				}
			}
			r.setEnd(end) // also after an error: a question must close
		}
		r.mu.Lock()
		saved := r.saved == "saved"
		r.mu.Unlock()
		switch {
		case !saved:
			savedAt = time.Time{}
		case savedAt.IsZero():
			savedAt = time.Now()
		case time.Since(savedAt) > keepSaved:
			r.close(websocket.StatusNormalClosure, "finished")
			return
		}
	}
}

// setEnd sets the timer to the moment when the open question must close.
func (r *room) setEnd(end *time.Timer) {
	state := r.now().State
	if state.Status != live.Question {
		end.Reset(time.Hour)
		return
	}
	wait := time.Duration(state.EndsAt-r.hub.game.Now().UnixMilli())*time.Millisecond + rules.Grace
	if wait <= 0 {
		wait = 500 * time.Millisecond // it should be closed already, so Redis did not answer
	}
	end.Reset(wait + time.Millisecond)
}

// check reads the quiz only if Redis has another version, or if the question is over.
func (r *room) check(ctx context.Context) error {
	state := r.now().State
	run, version, err := r.hub.game.Live.Version(ctx, r.id)
	if err != nil {
		return err
	}
	if run == state.Run && version == state.Version && !state.Over(r.hub.game.Now()) {
		return nil
	}
	return r.refresh(ctx)
}

// gone looks why a quiz is not in Redis any more. true: the room has ended.
func (r *room) gone(ctx context.Context) bool {
	r.mu.Lock()
	saved := r.saved == "saved"
	r.mu.Unlock()
	if saved {
		return false
	}
	quiz, err := r.hub.game.Library.Outline(ctx, r.id)
	switch {
	case errors.Is(err, library.ErrMissing):
		r.close(CodeNoQuiz, Deleted)
	case err != nil:
		return false // looks again in a few seconds
	case quiz.Status == library.Completed:
		r.setSaved("saved") // the message was lost
		return false
	case quiz.Status == library.Live:
		slog.Error("quiz lost by Redis", "quiz", r.id)
		r.close(CodeNoQuiz, Interrupted)
	default:
		r.close(CodeNoQuiz, NotRunning)
	}
	return true
}

func (r *room) now() *game.View {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.view
}

// refresh reads the quiz and tells everybody if something is new.
func (r *room) refresh(ctx context.Context) error {
	r.refreshing.Lock()
	defer r.refreshing.Unlock()
	before := r.now()
	view, err := r.hub.game.Load(ctx, r.id, before)
	if err != nil || view == before {
		return err
	}
	counts, err := r.hub.game.Live.Counts(ctx, r.id, view.State, r.hub.game.Now())
	if err != nil {
		return err
	}
	r.mu.Lock()
	r.view, r.counts, r.told, r.newCounts = view, counts, counts, false
	r.answers = maps.Clone(view.Answers())
	if view.State.Status != live.Finished || before != nil && before.State.Run != view.State.Run {
		r.saved = ""
	}
	r.mu.Unlock()
	r.each(func(c *conn) { c.want(wantState) })
	select {
	case r.changed <- struct{}{}:
	default:
	}
	return nil
}

func (r *room) setSaved(saved string) {
	r.mu.Lock()
	r.saved = saved
	r.mu.Unlock()
	r.tellHosts()
}

// savedNow is what the hosts see.
func (r *room) savedNow() string {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.saved != "" {
		return r.saved
	}
	return r.view.Saved(r.hub.game.Now())
}

func (r *room) tellHosts() {
	saved := r.savedNow()
	r.mu.Lock()
	changed := saved != r.shown
	r.shown = saved
	r.mu.Unlock()
	if changed {
		r.each(func(c *conn) {
			if c.host {
				c.want(wantState)
			}
		})
	}
}

func (r *room) everySecond(ctx context.Context) {
	r.tellHosts()
	r.mu.Lock()
	students := 0
	for _, list := range r.users {
		if !list[0].host {
			students++
		}
	}
	tellPresent := r.saved != "saved" &&
		(students != r.present && time.Since(r.presentAt) >= 2*tick || time.Since(r.presentAt) >= live.PresentEvery)
	if tellPresent {
		r.present, r.presentAt = students, time.Now()
	}
	readCounts := r.newCounts
	r.newCounts = false
	state := r.view.State
	r.mu.Unlock()

	now := r.hub.game.Now()
	if tellPresent && r.hub.game.Live.SetPresent(ctx, r.id, r.hub.copy, students, now) == nil {
		r.tell()
	}
	if !readCounts {
		return
	}
	counts, err := r.hub.game.Live.Counts(ctx, r.id, state, now)
	r.mu.Lock()
	if err != nil {
		r.newCounts = true
	}
	changed := err == nil && r.view.State == state && counts != r.told
	forAll := changed && (counts.Players != r.told.Players || counts.Answered != r.told.Answered)
	if changed {
		r.counts, r.told = counts, counts
	}
	r.mu.Unlock()
	if changed {
		r.each(func(c *conn) {
			if forAll || c.host {
				c.want(wantCounts)
			}
		})
	}
}

func (r *room) leavePresence() {
	r.mu.Lock()
	told := r.present > 0 && r.saved != "saved"
	r.mu.Unlock()
	if told {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		r.hub.game.Live.SetPresent(ctx, r.id, r.hub.copy, 0, r.hub.game.Now())
	}
}

// tell says to all copies that the counts have changed, but not for every single answer.
func (r *room) tell() {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.telling {
		return
	}
	r.telling = true
	time.AfterFunc(tellAfter, func() {
		r.mu.Lock()
		r.telling = false
		r.mu.Unlock()
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		r.hub.game.Live.Publish(ctx, r.id, live.CountsChanged)
	})
}

func (r *room) each(do func(*conn)) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, list := range r.users {
		for _, c := range list {
			do(c)
		}
	}
}

// close ends the room and all its connections.
func (r *room) close(code websocket.StatusCode, reason string) {
	r.hub.leave(r)
	r.mu.Lock()
	r.endCode, r.endReason = code, reason
	r.mu.Unlock()
	r.each(func(c *conn) { c.end(code, reason) })
}

// ── What the addresses need ─────────────────────────────────────────────────

var ErrNotJoined = live.ErrNotJoined

// Join adds a player and returns the complete state.
func (h *Hub) Join(ctx context.Context, id string, player rules.Player) ([]byte, error) {
	isNew, err := h.game.Live.Join(ctx, id, player)
	if err != nil {
		return nil, err
	}
	r, err := h.enter(ctx, id)
	if err != nil {
		return nil, err
	}
	r.mu.Lock()
	r.joined[player.ID] = true
	if isNew {
		r.counts.Players++ // the page of this student must not wait for it
	}
	r.mu.Unlock()
	if isNew {
		r.tell()
	}
	return r.stateFor(ctx, player.ID)
}

// State is the complete state for a page that cannot open a connection.
func (h *Hub) State(ctx context.Context, id, user string) ([]byte, error) {
	r, err := h.enter(ctx, id)
	if err != nil {
		return nil, err
	}
	if err := r.mustHaveJoined(ctx, user); err != nil {
		return nil, err
	}
	return r.stateFor(ctx, user)
}

func (r *room) mustHaveJoined(ctx context.Context, user string) error {
	r.mu.Lock()
	joined := r.joined[user] || r.view.Has(user)
	r.mu.Unlock()
	if joined {
		return nil
	}
	joined, err := r.hub.game.Live.HasJoined(ctx, r.id, user)
	if err != nil {
		return err
	}
	if !joined {
		return ErrNotJoined
	}
	r.mu.Lock()
	r.joined[user] = true
	r.mu.Unlock()
	return nil
}

// findAnswer asks Redis for an answer that was given through another copy.
func (r *room) findAnswer(ctx context.Context, user string) error {
	r.mu.Lock()
	view := r.view
	_, known := r.answers[user]
	r.mu.Unlock()
	if known || view.State.Status != live.Question {
		return nil
	}
	answer, err := r.hub.game.Live.AnswerOf(ctx, r.id, view.State, user)
	if err == nil && answer != nil {
		r.remember(view.State, user, *answer)
	}
	return err
}

func (r *room) remember(state live.State, user string, answer rules.Answer) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if now := r.view.State; now.Status != live.Question || now.Run != state.Run || now.Question != state.Question {
		return
	}
	if r.answers == nil {
		r.answers = map[string]rules.Answer{}
	}
	r.answers[user] = answer
}

func (r *room) stateFor(ctx context.Context, user string) ([]byte, error) {
	if err := r.findAnswer(ctx, user); err != nil {
		return nil, err
	}
	return r.message(user), nil
}

func (r *room) message(user string) []byte {
	r.mu.Lock()
	view, counts := r.view, r.counts
	var answer *rules.Answer
	if a, ok := r.answers[user]; ok {
		answer = &a
	}
	r.mu.Unlock()
	return view.ForStudent(user, answer, counts, r.hub.game.Now())
}

func (r *room) hostMessage() []byte {
	saved := r.savedNow()
	r.mu.Lock()
	view, counts := r.view, r.counts
	r.mu.Unlock()
	return view.ForHost(counts, saved, r.hub.game.Now())
}

// HostState is the newest state for the host, also right after an action.
func (h *Hub) HostState(ctx context.Context, id string) ([]byte, error) {
	r, err := h.enter(ctx, id)
	if err != nil {
		return nil, err
	}
	if err := r.check(ctx); err != nil {
		return nil, err
	}
	return r.hostMessage(), nil
}

// Answer saves an answer. See live.Store.Answer for what it returns.
func (h *Hub) Answer(ctx context.Context, id, user string, q, option int, arrived time.Time) (rules.Answer, error) {
	r, err := h.enter(ctx, id)
	if err != nil {
		return rules.Answer{}, err
	}
	state := r.now().State
	saved, isNew, err := h.game.Live.Answer(ctx, id, state.Run, q, user, option, arrived)
	if errors.Is(err, live.ErrClosed) && r.check(ctx) == nil {
		// This copy may not have heard yet that the quiz was reset.
		if now := r.now().State; now.Run != state.Run {
			state = now
			saved, isNew, err = h.game.Live.Answer(ctx, id, state.Run, q, user, option, arrived)
		}
	}
	if err != nil {
		return saved, err
	}
	state.Question = q
	r.remember(state, user, saved)
	if isNew {
		r.tell()
		r.mu.Lock()
		if list := r.users[user]; len(list) > 1 { // the other tabs of this student
			for _, c := range list {
				c.want(wantState)
			}
		}
		r.mu.Unlock()
	}
	return saved, nil
}

// OptionCount is the number of options of the question, for a check before Redis is asked.
func (h *Hub) OptionCount(ctx context.Context, id string, q int) (int, error) {
	r, err := h.enter(ctx, id)
	if err != nil {
		return 0, err
	}
	questions := r.now().Quiz.Questions
	if q < 0 || q >= len(questions) {
		return 0, live.ErrClosed
	}
	return len(questions[q].Options), nil
}
