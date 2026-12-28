package game

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"zap-quiz/internal/live"
	"zap-quiz/internal/rules"
)

// View is a running quiz at one version, with the parts of the messages that are the same for
// everybody. It does not change after it was made, so all connections can use it.
type View struct {
	ID    string
	State live.State
	Quiz  *live.Quiz

	board    *rules.Board // after the last closed question; nil before
	boardQ   int
	places   map[string]int          // user to the index in the board
	answers  map[string]rules.Answer // of the open question, when the view was made
	students []byte                  // the common part, without the last brace
	hosts    []byte
}

// Load reads the present state from Redis. If the time of the question is over, it closes it
// first. before is the view of an older version or nil; what did not change is taken from it.
func (g *Game) Load(ctx context.Context, id string, before *View) (*View, error) {
	state, err := g.Live.State(ctx, id)
	if err != nil {
		return nil, err
	}
	if state.Over(g.Now()) {
		if err := g.Live.CloseQuestion(ctx, id, state); err != nil && !errors.Is(err, live.ErrConflict) {
			return nil, err
		}
		if state, err = g.Live.State(ctx, id); err != nil {
			return nil, err
		}
	}
	if before != nil && before.State == state {
		return before, nil
	}
	v := &View{ID: id, State: state, boardQ: state.Question}
	if before != nil && before.State.Run == state.Run && before.Quiz.Version == state.QuizVersion {
		v.Quiz = before.Quiz
	} else if v.Quiz, err = g.Live.Quiz(ctx, id); err != nil {
		return nil, err
	}
	if state.Status == live.Question {
		v.boardQ--
		if v.answers, err = g.Live.Answers(ctx, id, state, state.Question); err != nil {
			return nil, err
		}
	}
	if before != nil && before.State.Run == state.Run && before.boardQ == v.boardQ && state.Status != live.Finished {
		v.board = before.board
	} else if v.board, err = g.Live.Board(ctx, id, state, v.Quiz, v.boardQ); err != nil {
		return nil, err
	}
	if state.Status == live.Finished {
		players, err := g.Live.Players(ctx, id)
		if err != nil {
			return nil, err
		}
		v.board = rules.WithLate(v.board, players)
	}
	v.places = map[string]int{}
	if v.board != nil {
		for i, row := range v.board.Rows {
			v.places[row.ID] = i
		}
	}
	return v, v.build()
}

// ── Messages ────────────────────────────────────────────────────────────────
// Every type that a student gets is made here. A student may see the right option, the
// explanation and other questions only after the question has closed.

type shared struct {
	Type          string       `json:"type"`
	Version       int64        `json:"version"`
	Run           string       `json:"run"`
	Quiz          about        `json:"quiz"`
	Status        live.Status  `json:"status"`
	QuestionIndex int          `json:"questionIndex"`
	StartedAt     int64        `json:"startedAt"`
	EndsAt        int64        `json:"endsAt"`
	Question      *asked       `json:"question"`
	Reveal        *reveal      `json:"reveal"`
	Leaderboard   []place      `json:"leaderboard"`
	Stats         *rules.Stats `json:"stats,omitempty"`     // host
	Questions     any          `json:"questions,omitempty"` // host
	QuizVersion   int64        `json:"quizVersion,omitempty"`
}

type about struct {
	ID            string `json:"id"`
	Title         string `json:"title"`
	Description   string `json:"description"`
	QuestionCount int    `json:"questionCount"`
}

type asked struct {
	Text    string   `json:"text"`
	Options []string `json:"options"`
	Seconds int      `json:"seconds"`
}

type reveal struct {
	Correct     int    `json:"correct"`
	Explanation string `json:"explanation"`
}

type place struct {
	Rank    int          `json:"rank"`
	Name    string       `json:"name"`
	College string       `json:"college"`
	Points  rules.Points `json:"points"`
	Right   int          `json:"right"`
	TimeMS  int64        `json:"timeMs"`
	Last    *last        `json:"last"` // in this question; null without an answer
}

type last struct {
	Right  bool         `json:"right"`
	Points rules.Points `json:"points"`
	TimeMS int64        `json:"timeMs"`
}

type me struct {
	Rank     *int         `json:"rank"`     // null before the first question has closed
	Position *int         `json:"position"` // in the shown leaderboard
	Points   rules.Points `json:"points"`
	Right    int          `json:"right"`
	Answer   *ownAnswer   `json:"answer"`
}

type ownAnswer struct {
	Option int           `json:"option"`
	TimeMS int64         `json:"timeMs"`
	Right  *bool         `json:"right,omitempty"`
	Points *rules.Points `json:"points,omitempty"`
}

func (v *View) build() error {
	s := shared{
		Type: "state", Version: v.State.Version, Run: v.State.Run, Status: v.State.Status,
		Quiz:          about{v.ID, v.Quiz.Title, v.Quiz.Description, len(v.Quiz.Questions)},
		QuestionIndex: v.State.Question, StartedAt: v.State.StartedAt, EndsAt: v.State.EndsAt,
	}
	open := v.State.Status == live.Question
	if q := v.State.Question; q >= 0 && v.State.Status != live.Finished {
		question := v.Quiz.Questions[q]
		s.Question = &asked{question.Text, question.Options, question.Seconds}
		if !open {
			s.Reveal = &reveal{question.Correct, question.Explanation}
		}
	}
	if v.board != nil && !open {
		for _, row := range v.board.Rows[:min(rules.Top, len(v.board.Rows))] {
			p := place{Rank: row.Rank, Name: row.Name, College: row.College, Points: row.Points, Right: row.Right, TimeMS: row.MS}
			if a := row.Last; a != nil && v.State.Status == live.Leaderboard {
				p.Last = &last{a.Right, a.Points, a.MS}
			}
			s.Leaderboard = append(s.Leaderboard, p)
		}
	}
	data, err := json.Marshal(s)
	if err != nil {
		return err
	}
	v.students = data[:len(data)-1]

	s.Questions, s.QuizVersion = v.Quiz.Questions, v.Quiz.Version
	if v.board != nil && !open {
		s.Stats = &v.board.Stats
	}
	if data, err = json.Marshal(s); err != nil {
		return err
	}
	v.hosts = data[:len(data)-1]
	return nil
}

// Answers are those to the open question that were there when the view was made.
func (v *View) Answers() map[string]rules.Answer { return v.answers }

// Has says whether this user is in the standings of the view.
func (v *View) Has(user string) bool {
	_, ok := v.places[user]
	return ok
}

// ForStudent is the complete message for one student. answer is the own answer to the open
// question, if there is one.
func (v *View) ForStudent(user string, answer *rules.Answer, counts live.Counts, now time.Time) []byte {
	m := me{}
	if i, ok := v.places[user]; ok {
		row := v.board.Rows[i]
		m.Rank, m.Points, m.Right = &row.Rank, row.Points, row.Right
		if i < rules.Top && v.State.Status != live.Question {
			m.Position = &i
		}
		if row.Last != nil && v.State.Status == live.Leaderboard {
			m.Answer = &ownAnswer{row.Last.Option, row.Last.MS, &row.Last.Right, &row.Last.Points}
		}
	}
	if answer != nil && v.State.Status == live.Question {
		m.Answer = &ownAnswer{Option: answer.Option, TimeMS: answer.MS}
	}
	return join(v.students, struct {
		live.Counts
		Now int64 `json:"now"`
		Me  me    `json:"me"`
	}{counts, now.UnixMilli(), m})
}

// ForHost: saved is "", "saving", "failed" or "saved".
func (v *View) ForHost(counts live.Counts, saved string, now time.Time) []byte {
	return join(v.hosts, struct {
		live.Counts
		Connected int    `json:"connected"`
		Saved     string `json:"saved"`
		Now       int64  `json:"now"`
	}{counts, counts.Connected, saved, now.UnixMilli()})
}

// join puts the fields of the second object into the first one, which lacks its last brace.
func join(first []byte, second any) []byte {
	data, _ := json.Marshal(second) // plain numbers and texts, cannot fail
	message := make([]byte, 0, len(first)+len(data))
	message = append(append(message, first...), ',')
	return append(message, data[1:]...)
}

// SavingTime is how long a finished quiz counts as "being saved" if nobody says otherwise.
const SavingTime = 20 * time.Second

// Saved is what the host sees about a quiz that is still in Redis.
func (v *View) Saved(now time.Time) string {
	switch {
	case v.State.Status != live.Finished:
		return ""
	case now.UnixMilli()-v.State.FinishedAt < SavingTime.Milliseconds():
		return "saving"
	}
	return "failed"
}
