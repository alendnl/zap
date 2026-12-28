package live

import (
	"context"
	"errors"
	"fmt"
	"os"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"

	"zap-quiz/internal/rules"
)

// With QUIZ_TEST_REDIS_URL the tests use a real Redis, otherwise one in memory.
func store(t *testing.T) (*Store, string) {
	t.Helper()
	var client *redis.Client
	if address := os.Getenv("QUIZ_TEST_REDIS_URL"); address != "" {
		options, err := redis.ParseURL(address)
		if err != nil {
			t.Fatal(err)
		}
		options.PoolSize = 50
		client = redis.NewClient(options)
	} else {
		client = redis.NewClient(&redis.Options{Addr: miniredis.RunT(t).Addr()})
	}
	t.Cleanup(func() { client.Close() })
	return New(client), "quiz-" + NewRun()
}

var quiz = Quiz{Version: 1, Content: rules.Content{Title: "T", DefaultSeconds: 10, Questions: []rules.Question{
	{Text: "1", Options: []string{"a", "b"}, Correct: 1, Seconds: 10},
	{Text: "2", Options: []string{"a", "b"}, Correct: 0, Seconds: 10},
}}}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func (s *Store) state(t *testing.T, id string) State {
	t.Helper()
	state, err := s.State(context.Background(), id)
	must(t, err)
	return state
}

func running(t *testing.T, players int) (*Store, string) {
	s, id := store(t)
	ctx := context.Background()
	if created, err := s.Start(ctx, id, NewRun(), quiz); !created || err != nil {
		t.Fatal(created, err)
	}
	for i := range players {
		isNew, err := s.Join(ctx, id, rules.Player{ID: fmt.Sprint("u", i), Name: fmt.Sprint("N", i), JoinedAt: int64(i)})
		must(t, err)
		if !isNew {
			t.Fatal("not new")
		}
	}
	return s, id
}

func TestAWholeQuiz(t *testing.T) {
	s, id := running(t, 3)
	ctx := context.Background()
	now := time.Now()
	state := s.state(t, id)
	if state.Status != Lobby || state.Question != -1 || state.Version != 1 {
		t.Fatalf("%+v", state)
	}
	if isNew, err := s.Join(ctx, id, rules.Player{ID: "u0", Name: "other"}); isNew || err != nil {
		t.Error("joining twice", isNew, err)
	}
	if _, _, err := s.Answer(ctx, id, state.Run, -1, "u0", 0, now); !errors.Is(err, ErrClosed) {
		t.Error("answer in the lobby:", err)
	}
	must(t, s.OpenQuestion(ctx, id, state, 0, 10000, now))
	if err := s.OpenQuestion(ctx, id, state, 0, 10000, now); !errors.Is(err, ErrConflict) {
		t.Error("a second click:", err)
	}
	state = s.state(t, id)
	if state.Status != Question || state.EndsAt-state.StartedAt != 10000 || state.FirstAt == 0 || state.Version != 2 {
		t.Fatalf("%+v", state)
	}
	for _, c := range []struct {
		user   string
		q, opt int
		after  time.Duration
		err    error
		ms     int64
		isNew  bool
	}{
		{"u0", 0, 1, 2 * time.Second, nil, 2000, true},
		{"u0", 0, 1, 3 * time.Second, nil, 2000, false},       // a repeat
		{"u0", 0, 0, 3 * time.Second, ErrLocked, 2000, false}, // another option
		{"u1", 0, 0, 11400 * time.Millisecond, nil, 10000, true},
		{"u2", 0, 0, 11600 * time.Millisecond, ErrClosed, 0, false},
		{"u2", 1, 0, time.Second, ErrClosed, 0, false},
		{"xx", 0, 0, time.Second, ErrNotJoined, 0, false},
	} {
		a, isNew, err := s.Answer(ctx, id, state.Run, c.q, c.user, c.opt, now.Add(c.after))
		if !errors.Is(err, c.err) || a.MS != c.ms || isNew != c.isNew {
			t.Errorf("%+v: %+v %v %v", c, a, isNew, err)
		}
	}
	counts, err := s.Counts(ctx, id, state, now)
	if err != nil || counts.Players != 3 || counts.Answered != 2 {
		t.Error(counts, err)
	}
	must(t, s.CloseQuestion(ctx, id, state))
	state = s.state(t, id)
	if _, _, err := s.Answer(ctx, id, state.Run, 0, "u2", 1, now.Add(time.Second)); !errors.Is(err, ErrClosed) {
		t.Error("answer after the close:", err)
	}
	if a, _, err := s.Answer(ctx, id, state.Run, 0, "u0", 1, now.Add(time.Second)); err != nil || a.MS != 2000 {
		t.Error("a repeat after the close must be told that it is saved:", err)
	}
	board, err := s.Board(ctx, id, state, &quiz, 0)
	must(t, err)
	if board.Rows[0].ID != "u0" || board.Rows[0].Points != 900 || board.Stats.Answered != 2 {
		t.Errorf("%+v", board)
	}
	must(t, s.OpenQuestion(ctx, id, state, 1, 10000, now))
	state = s.state(t, id)
	must(t, s.Finish(ctx, id, state, now)) // with an open question
	state = s.state(t, id)
	board, err = s.Board(ctx, id, state, &quiz, 1)
	must(t, err)
	if board.Rows[0].Points != 900 || board.Rows[0].Last != nil {
		t.Errorf("%+v", board)
	}
	if _, err := s.Join(ctx, id, rules.Player{ID: "late"}); !errors.Is(err, ErrClosed) {
		t.Error("joining a finished quiz:", err)
	}
	all, err := s.AllAnswers(ctx, id, state)
	if err != nil || len(all) != 2 || len(all[0]) != 2 || len(all[1]) != 0 {
		t.Error(all, err)
	}
	must(t, s.Remove(ctx, id, State{Run: "other"}, Deleted))
	s.state(t, id) // still there
	must(t, s.Remove(ctx, id, state, Saved))
	must(t, s.SetPresent(ctx, id, "copy", 3, now)) // a moment too late
	if keys, _ := s.redis.Keys(ctx, "quiz:{"+id+"}*").Result(); len(keys) != 0 {
		t.Error("left:", keys)
	}
	if _, err := s.State(ctx, id); !errors.Is(err, ErrGone) {
		t.Error(err)
	}
	if err := s.CloseQuestion(ctx, id, state); !errors.Is(err, ErrGone) {
		t.Error(err)
	}
	if _, _, err := s.Answer(ctx, id, state.Run, 0, "u0", 0, now); !errors.Is(err, ErrGone) {
		t.Error(err)
	}
}

func TestResetAndEdit(t *testing.T) {
	s, id := running(t, 2)
	ctx := context.Background()
	now := time.Now()
	first := s.state(t, id)
	must(t, s.OpenQuestion(ctx, id, first, 0, 10000, now))
	state := s.state(t, id)
	_, _, err := s.Answer(ctx, id, state.Run, 0, "u0", 1, now)
	must(t, err)
	must(t, s.Reset(ctx, id, state, NewRun()))
	state = s.state(t, id)
	counts, _ := s.Counts(ctx, id, state, now)
	if state.Status != Lobby || state.Run == first.Run || state.Question != -1 || counts.Players != 2 || counts.Answered != 0 {
		t.Errorf("%+v %+v", state, counts)
	}
	if _, _, err := s.Answer(ctx, id, first.Run, 0, "u0", 1, now); !errors.Is(err, ErrClosed) {
		t.Error("answer for the run before:", err)
	}
	changed := quiz
	changed.Version, changed.Title = 2, "New"
	must(t, s.Edit(ctx, id, state, changed))
	got, err := s.Quiz(ctx, id)
	if err != nil || got.Title != "New" || s.state(t, id).QuizVersion != 2 {
		t.Error(got, err)
	}
	if created, err := s.Start(ctx, id, "zzz", quiz); created || err != nil || s.state(t, id).Run == "zzz" {
		t.Error("a running quiz was started again")
	}
}

func TestEverythingExpires(t *testing.T) {
	s, id := running(t, 1)
	ctx := context.Background()
	must(t, s.OpenQuestion(ctx, id, s.state(t, id), 0, 10000, time.Now()))
	state := s.state(t, id)
	s.Answer(ctx, id, state.Run, 0, "u0", 1, time.Now())
	must(t, s.SetPresent(ctx, id, "copy", 3, time.Now()))
	must(t, s.CloseQuestion(ctx, id, state))
	s.Board(ctx, id, state, &quiz, 0)
	keys, _ := s.redis.Keys(ctx, "quiz:{"+id+"}*").Result()
	if len(keys) != 6 {
		t.Error(keys)
	}
	for _, k := range keys {
		if ttl := s.redis.TTL(ctx, k).Val(); ttl <= 0 {
			t.Error(k, "never expires")
		}
	}
	if c, _ := s.Counts(ctx, id, state, time.Now()); c.Connected != 3 {
		t.Error(c)
	}
	if c, _ := s.Counts(ctx, id, state, time.Now().Add(time.Minute)); c.Connected != 0 {
		t.Error("a copy that is gone still counts")
	}
}

func TestOneAnswerForEachStudent(t *testing.T) {
	s, id := running(t, 1)
	ctx := context.Background()
	now := time.Now()
	must(t, s.OpenQuestion(ctx, id, s.state(t, id), 0, 10000, now))
	run := s.state(t, id).Run
	var isNew, locked atomic.Int32
	var wait sync.WaitGroup
	for i := range 50 {
		wait.Go(func() {
			_, first, err := s.Answer(ctx, id, run, 0, "u0", i%2, now.Add(time.Second))
			if first {
				isNew.Add(1)
			}
			if errors.Is(err, ErrLocked) {
				locked.Add(1)
			} else if err != nil {
				t.Error(err)
			}
		})
	}
	wait.Wait()
	if isNew.Load() != 1 || locked.Load() != 25 {
		t.Error(isNew.Load(), locked.Load())
	}
}

// Every confirmed answer is in the standings, every refused one is not.
func TestAnswersWhileTheQuestionCloses(t *testing.T) {
	s, id := running(t, 500)
	ctx := context.Background()
	now := time.Now()
	must(t, s.OpenQuestion(ctx, id, s.state(t, id), 0, 10000, now))
	state := s.state(t, id)
	var confirmed atomic.Int32
	var wait sync.WaitGroup
	for i := range 500 {
		wait.Go(func() {
			if i == 250 {
				must(t, s.CloseQuestion(ctx, id, state))
			}
			_, _, err := s.Answer(ctx, id, state.Run, 0, fmt.Sprint("u", i), 1, now.Add(time.Second))
			if err == nil {
				confirmed.Add(1)
			} else if !errors.Is(err, ErrClosed) {
				t.Error(err)
			}
		})
	}
	// Four copies want the standings at once.
	boards := make([]*rules.Board, 4)
	wait.Wait()
	for i := range boards {
		wait.Go(func() { boards[i], _ = s.Board(ctx, id, s.state(t, id), &quiz, 0) })
	}
	wait.Wait()
	for _, b := range boards {
		if b == nil || b.Stats.Answered != int(confirmed.Load()) || len(b.Rows) != 500 {
			t.Fatalf("confirmed %d, board %+v", confirmed.Load(), b)
		}
	}
	t.Log("confirmed", confirmed.Load(), "of 500")
}

func TestOnlyOneChangeWins(t *testing.T) {
	s, id := running(t, 0)
	ctx := context.Background()
	state := s.state(t, id)
	var won atomic.Int32
	var wait sync.WaitGroup
	for range 20 {
		wait.Go(func() {
			if err := s.OpenQuestion(ctx, id, state, 0, 10000, time.Now()); err == nil {
				won.Add(1)
			} else if !errors.Is(err, ErrConflict) {
				t.Error(err)
			}
		})
	}
	wait.Wait()
	if won.Load() != 1 || s.state(t, id).Version != 2 {
		t.Error(won.Load())
	}
}

func TestMessages(t *testing.T) {
	s, id := running(t, 0)
	ctx, stop := context.WithCancel(context.Background())
	messages := s.Listen(ctx, id)
	if m := <-messages; m != Ready {
		t.Fatal(m)
	}
	state := s.state(t, id)
	must(t, s.OpenQuestion(ctx, id, state, 0, 10000, time.Now()))
	if m := <-messages; m != "version "+state.Run+" 2" {
		t.Error(m)
	}
	must(t, s.Publish(ctx, id, CountsChanged))
	if m := <-messages; m != CountsChanged {
		t.Error(m)
	}
	stop()
	for range messages {
	}
}

func TestOpenDoesNotShowThePassword(t *testing.T) {
	if _, err := Open("redis://user:secret@host:port/x"); err == nil || err.Error() != "REDIS_URL cannot be read" {
		t.Error(err)
	}
}
