// Package game is the course of a quiz: what the host can do, how the finished quiz is saved,
// and what each page is shown. It joins Redis (live) and MongoDB (library).
package game

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"sync"
	"time"

	"zap-quiz/internal/library"
	"zap-quiz/internal/live"
	"zap-quiz/internal/rules"
)

// Library is what the course of a quiz needs from MongoDB.
type Library interface {
	Get(ctx context.Context, id string) (*library.Quiz, error)
	Outline(ctx context.Context, id string) (*library.Quiz, error)
	Edit(ctx context.Context, id string, version int64, content rules.Content, now time.Time) error
	SetLive(ctx context.Context, seen *library.Quiz, run string, now time.Time) error
	Reopen(ctx context.Context, seen *library.Quiz, now time.Time) error
	Delete(ctx context.Context, id string) error
	SaveResults(ctx context.Context, id, run string, players []library.PlayerResult) error
	Complete(ctx context.Context, id, run string, content rules.Content, result library.Result, now time.Time) error
}

// ErrNotNow is a button that does not fit the state. The text is for the host.
type ErrNotNow string

func (e ErrNotNow) Error() string { return string(e) }

type Game struct {
	Live    *live.Store
	Library Library
	Now     func() time.Time
	Pause   time.Duration // before saving is tried again

	mu     sync.Mutex
	saving map[string]bool
	work   sync.WaitGroup
}

func New(store *live.Store, lib Library) *Game {
	return &Game{Live: store, Library: lib, Now: time.Now, Pause: 500 * time.Millisecond, saving: map[string]bool{}}
}

// Wait ends when nothing is being saved any more.
func (g *Game) Wait() { g.work.Wait() }

// The run in Redis is "<runId>-<number of resets>", so that a reset needs no MongoDB.
func runID(run string) string {
	id, _, _ := strings.Cut(run, "-")
	return id
}

// Act does what a button of the host says. version is the one that the host saw: that of the
// running quiz, or that of the content if it does not run. An old one gives ErrConflict of
// live or library.
func (g *Game) Act(ctx context.Context, id, action string, version int64) error {
	state, err := g.Live.State(ctx, id)
	if errors.Is(err, live.ErrGone) {
		return g.actOnStored(ctx, id, action, version)
	}
	if err != nil {
		return err
	}
	if action == "finish" && state.Status == live.Finished {
		return g.Save(ctx, id) // "Save again"
	}
	if state.Version != version {
		return live.ErrConflict
	}
	now := g.Now()
	switch action {
	case "open":
		return live.ErrConflict // somebody else has opened it
	case "start":
		if state.Status != live.Lobby {
			return ErrNotNow("The quiz has started already.")
		}
		return g.openQuestion(ctx, id, state, 0, now)
	case "next":
		if state.Status != live.Question && state.Status != live.Leaderboard {
			return ErrNotNow("There is no next question now.")
		}
		return g.openQuestion(ctx, id, state, state.Question+1, now)
	case "close":
		if state.Status != live.Question {
			return ErrNotNow("No question is open.")
		}
		return g.Live.CloseQuestion(ctx, id, state)
	case "finish":
		if err := g.Live.Finish(ctx, id, state, now); err != nil {
			return err
		}
		g.saveLater(ctx, id)
		return nil
	case "reset":
		if g.isSaving(id) {
			return ErrNotNow("The results are being saved. Please wait a moment.")
		}
		return g.Live.Reset(ctx, id, state, runID(state.Run)+"-"+live.NewRun())
	}
	return ErrNotNow("Unknown action.")
}

func (g *Game) openQuestion(ctx context.Context, id string, state live.State, q int, now time.Time) error {
	quiz, err := g.Live.Quiz(ctx, id)
	if err != nil {
		return err
	}
	if q >= len(quiz.Questions) {
		return ErrNotNow("That was the last question.")
	}
	return g.Live.OpenQuestion(ctx, id, state, q, quiz.Questions[q].Limit(), now)
}

func (g *Game) actOnStored(ctx context.Context, id, action string, version int64) error {
	quiz, err := g.Library.Get(ctx, id)
	if err != nil {
		return err
	}
	if quiz.Version != version && quiz.Status != library.Live {
		return library.ErrConflict
	}
	switch {
	case action == "open" && quiz.Status != library.Completed:
		// First MongoDB. If Redis fails then, the quiz counts as interrupted, and the host
		// can open it again.
		run := live.NewRun()
		if err := g.Library.SetLive(ctx, quiz, run, g.Now()); err != nil {
			return err
		}
		created, err := g.Live.Start(ctx, id, run, live.Quiz{Version: quiz.Version, Content: quiz.Content()})
		if err == nil && !created {
			return live.ErrConflict
		}
		return err
	case action == "reset" && quiz.Status == library.Completed:
		return g.Library.Reopen(ctx, quiz, g.Now())
	case quiz.Status == library.Live:
		return ErrNotNow("The quiz was interrupted. Open the lobby again.")
	}
	return library.ErrConflict // it was running a moment ago, or runs no more
}

// Edit changes a draft, or a quiz whose lobby is open. version is that of the content.
func (g *Game) Edit(ctx context.Context, id string, version int64, content rules.Content) error {
	state, err := g.Live.State(ctx, id)
	running := err == nil
	if err != nil && !errors.Is(err, live.ErrGone) {
		return err
	}
	if running && state.Status != live.Lobby {
		return ErrNotNow("The quiz has started. It cannot be changed any more.")
	}
	quiz, err := g.Library.Outline(ctx, id)
	if err != nil {
		return err
	}
	if quiz.Status == library.Completed {
		return ErrNotNow("The quiz is completed. Reset it to change it.")
	}
	if err := g.Library.Edit(ctx, id, version, content, g.Now()); err != nil || !running {
		return err
	}
	// If the host has started in this moment, the old questions are played. Complete then
	// saves those.
	return g.Live.Edit(ctx, id, state, live.Quiz{Version: version + 1, Content: content})
}

func (g *Game) Delete(ctx context.Context, id string) error {
	state, err := g.Live.State(ctx, id)
	if err != nil && !errors.Is(err, live.ErrGone) {
		return err
	}
	running := err == nil
	if running && (state.Status == live.Question || state.Status == live.Leaderboard) {
		return ErrNotNow("The quiz is running. Finish it first.")
	}
	if g.isSaving(id) {
		return ErrNotNow("The results are being saved. Please wait a moment.")
	}
	if err := g.Library.Delete(ctx, id); err != nil && !errors.Is(err, library.ErrMissing) {
		return err
	}
	if running {
		return g.Live.Remove(ctx, id, state, live.Deleted)
	}
	return nil
}

// ── Saving ──────────────────────────────────────────────────────────────────

func (g *Game) isSaving(id string) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.saving[id]
}

func (g *Game) saveLater(ctx context.Context, id string) {
	ctx = context.WithoutCancel(ctx)
	g.work.Go(func() { g.Save(ctx, id) })
}

// SaveFinished saves every quiz of the list that is finished in Redis, in the background.
func (g *Game) SaveFinished(ctx context.Context, ids []string, overviews []live.Overview) {
	for i, o := range overviews {
		if o.Running && o.State.Status == live.Finished && !g.isSaving(ids[i]) {
			g.saveLater(ctx, ids[i])
		}
	}
}

// Save brings a finished quiz into MongoDB and then empties Redis. It tries three times.
// Doing it again, also on two copies at once, changes nothing.
func (g *Game) Save(ctx context.Context, id string) error {
	g.mu.Lock()
	if g.saving[id] {
		g.mu.Unlock()
		return nil
	}
	g.saving[id] = true
	g.mu.Unlock()
	defer func() {
		g.mu.Lock()
		delete(g.saving, id)
		g.mu.Unlock()
	}()

	var err error
	for try := range 3 {
		if try > 0 {
			time.Sleep(g.Pause << try)
		}
		var players int
		if players, err = g.save(ctx, id); err == nil || errors.Is(err, live.ErrGone) {
			slog.Info("quiz saved", "quiz", id, "players", players)
			return nil // gone: another copy was faster
		}
		slog.Error("quiz not saved", "quiz", id, "try", try+1, "error", err.Error())
	}
	g.Live.Publish(ctx, id, live.NotSaved)
	return err
}

func (g *Game) save(ctx context.Context, id string) (int, error) {
	state, err := g.Live.State(ctx, id)
	if err != nil {
		return 0, err
	}
	if state.Status != live.Finished {
		return 0, live.ErrGone // it was reset
	}
	quiz, err := g.Live.Quiz(ctx, id)
	if err != nil {
		return 0, err
	}
	players, err := g.Live.Players(ctx, id)
	if err != nil {
		return 0, err
	}
	answers, err := g.Live.AllAnswers(ctx, id, state)
	if err != nil {
		return 0, err
	}
	results, summary := Results(quiz, state, players, answers)
	run := runID(state.Run)
	if err := g.Library.SaveResults(ctx, id, run, results); err != nil {
		return 0, err
	}
	if err := g.Library.Complete(ctx, id, run, quiz.Content, summary, g.Now()); err != nil {
		return 0, err
	}
	return len(players), g.Live.Remove(ctx, id, state, live.Saved)
}

// Results works out everything that is kept of a quiz, from the answers alone.
func Results(quiz *live.Quiz, state live.State, players []rules.Player, answers []map[string]rules.Answer) ([]library.PlayerResult, library.Result) {
	summary := library.Result{
		StartedAt: time.UnixMilli(state.FirstAt).UTC(), FinishedAt: time.UnixMilli(state.FinishedAt).UTC(),
		PlayerCount: len(players), Questions: []rules.Stats{}, Top: []library.Place{},
	}
	if state.FirstAt == 0 { // finished from the lobby
		summary.StartedAt = summary.FinishedAt
	}
	given := make(map[string][]library.Answer, len(players))
	var board *rules.Board
	for q, all := range answers {
		board = rules.Next(board, players, quiz.Questions[q], all)
		summary.Questions = append(summary.Questions, board.Stats)
		for _, row := range board.Rows {
			if a := row.Last; a != nil {
				given[row.ID] = append(given[row.ID], library.Answer{Question: q, Option: a.Option, MS: a.MS, Right: a.Right, Points: a.Points.Float()})
			}
		}
	}
	if board == nil {
		board = rules.WithLate(nil, players)
	}
	byID := make(map[string]rules.Player, len(players))
	for _, p := range players {
		byID[p.ID] = p
	}
	results := make([]library.PlayerResult, len(board.Rows))
	for i, row := range board.Rows {
		p := byID[row.ID]
		results[i] = library.PlayerResult{
			UserID: p.ID, Name: p.Name, Email: p.Email, StudentID: p.StudentID, College: p.College,
			Rank: row.Rank, Points: row.Points.Float(), Right: row.Right, TimeMS: row.MS,
			JoinedAt: time.UnixMilli(p.JoinedAt).UTC(), Answers: given[row.ID],
		}
		if results[i].Answers == nil {
			results[i].Answers = []library.Answer{}
		}
		if i < rules.Top {
			summary.Top = append(summary.Top, library.Place{Rank: row.Rank, Name: p.Name, College: p.College, Points: row.Points.Float(), Right: row.Right, TimeMS: row.MS})
		}
	}
	return results, summary
}
