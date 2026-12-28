// Package rules has the rules of the live quiz: limits, points and the standings. Only plain
// functions, no database and no network.
package rules

import (
	"cmp"
	"errors"
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

// Grace is how long after the end an answer still counts, for slow networks. Then the
// question closes by itself.
const Grace = 1500 * time.Millisecond

// Top is how many players a leaderboard shows.
const Top = 10

// Points are hundredths of a point: 750 is 7.5. In JSON they are normal numbers.
type Points int

func (p Points) Float() float64 { return float64(p) / 100 }

func PointsOf(value float64) Points { return Points(math.Round(value * 100)) }

func (p Points) MarshalJSON() ([]byte, error) {
	return strconv.AppendFloat(nil, p.Float(), 'f', -1, 64), nil
}

func (p *Points) UnmarshalJSON(data []byte) error {
	value, err := strconv.ParseFloat(string(data), 64)
	*p = PointsOf(value)
	return err
}

type Question struct {
	Text        string   `json:"text" bson:"text"`
	Options     []string `json:"options" bson:"options"`
	Correct     int      `json:"correct" bson:"correct"`
	Seconds     int      `json:"seconds" bson:"seconds"`
	Explanation string   `json:"explanation" bson:"explanation"`
}

// Limit is the time limit in milliseconds.
func (q Question) Limit() int64 { return int64(q.Seconds) * 1000 }

// Content is what a host writes.
type Content struct {
	Title          string     `json:"title" bson:"title"`
	Description    string     `json:"description" bson:"description"`
	DefaultSeconds int        `json:"defaultSeconds" bson:"defaultSeconds"`
	Questions      []Question `json:"questions" bson:"questions"`
}

// Clean removes spaces around the texts, fills in the default time and checks every limit.
// The error can be shown to the host.
func (c *Content) Clean() error {
	c.Title, c.Description = strings.TrimSpace(c.Title), strings.TrimSpace(c.Description)
	if c.DefaultSeconds == 0 {
		c.DefaultSeconds = 60
	}
	if err := errors.Join(
		length("The title", c.Title, 2, 200),
		length("The description", c.Description, 0, 1000),
		seconds("The default time", c.DefaultSeconds),
	); err != nil {
		return err
	}
	if len(c.Questions) < 1 || len(c.Questions) > 200 {
		return errors.New("A quiz has 1 to 200 questions.")
	}
	for i := range c.Questions {
		q := &c.Questions[i]
		if err := q.clean(c.DefaultSeconds); err != nil {
			return fmt.Errorf("Question %d: %w", i+1, err)
		}
	}
	return nil
}

func (q *Question) clean(defaultSeconds int) error {
	q.Text, q.Explanation = strings.TrimSpace(q.Text), strings.TrimSpace(q.Explanation)
	if q.Seconds == 0 {
		q.Seconds = defaultSeconds
	}
	if err := errors.Join(
		length("The text", q.Text, 1, 2000),
		length("The explanation", q.Explanation, 0, 2000),
		seconds("The time", q.Seconds),
	); err != nil {
		return err
	}
	if len(q.Options) < 2 || len(q.Options) > 6 {
		return errors.New("It needs 2 to 6 options.")
	}
	for i := range q.Options {
		if q.Options[i] = strings.TrimSpace(q.Options[i]); q.Options[i] == "" {
			return errors.New("An option is empty.")
		}
	}
	if q.Correct < 0 || q.Correct >= len(q.Options) {
		return errors.New("The right option does not exist.")
	}
	return nil
}

func length(what, text string, low, high int) error {
	if n := utf8.RuneCountInString(text); n < low || n > high {
		return fmt.Errorf("%s must have %d to %d characters.", what, low, high)
	}
	return nil
}

func seconds(what string, value int) error {
	if value < 5 || value > 600 {
		return fmt.Errorf("%s must be 5 to 600 seconds.", what)
	}
	return nil
}

// Score gives 5 points for a right answer and up to 5 more for speed.
func Score(right bool, ms, limit int64) Points {
	if !right {
		return 0
	}
	if limit <= 0 {
		return 500
	}
	left := limit - min(max(ms, 0), limit)
	return Points(500 + (1000*left+limit)/(2*limit)) // rounded
}

type Player struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Email     string `json:"email"`
	StudentID string `json:"studentId"`
	College   string `json:"college"`
	JoinedAt  int64  `json:"joinedAt"` // milliseconds
}

// Answer is what a student chose, and after how many milliseconds.
type Answer struct {
	Option int   `json:"option"`
	MS     int64 `json:"ms"`
}

// Row is one player in the standings after a question.
type Row struct {
	ID       string  `json:"id"`
	Name     string  `json:"name"`
	College  string  `json:"college"`
	JoinedAt int64   `json:"joinedAt"`
	Rank     int     `json:"rank"`
	Points   Points  `json:"points"`
	Right    int     `json:"right"`
	MS       int64   `json:"ms"`
	Last     *Result `json:"last,omitempty"` // this question; nil without an answer
}

// Result is one answer with its points.
type Result struct {
	Answer
	Right  bool   `json:"right"`
	Points Points `json:"points"`
}

func Check(q Question, a Answer) Result {
	right := a.Option == q.Correct
	return Result{Answer: a, Right: right, Points: Score(right, a.MS, q.Limit())}
}

// Stats are the numbers of one question.
type Stats struct {
	Answered  int   `json:"answered" bson:"answered"`
	Right     int   `json:"right" bson:"right"`
	AverageMS int64 `json:"averageMs" bson:"averageMs"`
	PerOption []int `json:"perOption" bson:"perOption"`
}

// Board is the standings of all players after a question, best first.
type Board struct {
	Rows  []Row `json:"rows"`
	Stats Stats `json:"stats"`
}

// Next works out the standings after a question from those before it (nil before the first
// one). The same input always gives the same result, whoever does it.
func Next(before *Board, players []Player, q Question, answers map[string]Answer) *Board {
	old := map[string]Row{}
	if before != nil {
		for _, row := range before.Rows {
			old[row.ID] = row
		}
	}
	board := &Board{Rows: make([]Row, 0, len(players)), Stats: Stats{PerOption: make([]int, len(q.Options))}}
	var total int64
	for _, p := range players {
		row := Row{ID: p.ID, Name: p.Name, College: p.College, JoinedAt: p.JoinedAt}
		if was, ok := old[p.ID]; ok {
			row.Points, row.Right, row.MS = was.Points, was.Right, was.MS
		}
		if a, ok := answers[p.ID]; ok {
			result := Check(q, a)
			row.Last = &result
			row.Points += result.Points
			row.MS += a.MS
			board.Stats.Answered++
			total += a.MS
			if a.Option >= 0 && a.Option < len(q.Options) {
				board.Stats.PerOption[a.Option]++
			}
			if result.Right {
				row.Right++
				board.Stats.Right++
			}
		}
		board.Rows = append(board.Rows, row)
	}
	if board.Stats.Answered > 0 {
		board.Stats.AverageMS = total / int64(board.Stats.Answered)
	}
	sortRows(board.Rows)
	return board
}

// WithLate adds players who joined after the board was made, with no points.
func WithLate(board *Board, players []Player) *Board {
	result := &Board{}
	there := map[string]bool{}
	if board != nil {
		result.Stats = board.Stats
		result.Rows = slices.Clone(board.Rows)
		for _, row := range board.Rows {
			there[row.ID] = true
		}
	}
	for _, p := range players {
		if !there[p.ID] {
			result.Rows = append(result.Rows, Row{ID: p.ID, Name: p.Name, College: p.College, JoinedAt: p.JoinedAt})
		}
	}
	sortRows(result.Rows)
	return result
}

// sortRows: more points, less time, joined earlier. Equal points and time share the rank.
func sortRows(rows []Row) {
	slices.SortFunc(rows, func(a, b Row) int {
		return cmp.Or(cmp.Compare(b.Points, a.Points), cmp.Compare(a.MS, b.MS),
			cmp.Compare(a.JoinedAt, b.JoinedAt), cmp.Compare(a.ID, b.ID))
	})
	for i := range rows {
		rows[i].Rank = i + 1
		if i > 0 && rows[i].Points == rows[i-1].Points && rows[i].MS == rows[i-1].MS {
			rows[i].Rank = rows[i-1].Rank
		}
	}
}
