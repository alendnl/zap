package rules

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"testing"
)

// The table was made with calculate_question_score of the first version, in Python.
func TestPointsAreThoseOfThePythonVersion(t *testing.T) {
	data, err := os.ReadFile("testdata/points-of-the-python-version.json")
	if err != nil {
		t.Fatal(err)
	}
	var rows [][3]float64
	if err := json.Unmarshal(data, &rows); err != nil || len(rows) < 50 {
		t.Fatal(err, len(rows))
	}
	for _, row := range rows {
		got := Score(true, int64(row[0]), int64(row[1]))
		if d := got - PointsOf(row[2]); d < -1 || d > 1 { // the two round a half differently
			t.Errorf("%v ms of %v: %v, Python %v", row[0], row[1], got.Float(), row[2])
		}
	}
	if Score(false, 0, 60000) != 0 || Score(true, -5, 60000) != 1000 || Score(true, 99999, 60000) != 500 {
		t.Error("wrong at the edges")
	}
}

func TestPointsInJSON(t *testing.T) {
	for p, want := range map[Points]string{0: "0", 750: "7.5", 957: "9.57", 1000: "10", 21235: "212.35"} {
		data, _ := json.Marshal(p)
		var back Points
		if err := json.Unmarshal(data, &back); string(data) != want || back != p || err != nil {
			t.Errorf("%d: %s, back %d", p, data, back)
		}
	}
}

var question = Question{Text: "?", Options: []string{"a", "b", "c"}, Correct: 1, Seconds: 10}

func player(id string, joined int64) Player { return Player{ID: id, Name: "N" + id, JoinedAt: joined} }

func order(b *Board) string {
	var parts []string
	for _, r := range b.Rows {
		parts = append(parts, fmt.Sprintf("%d%s", r.Rank, r.ID))
	}
	return strings.Join(parts, " ")
}

func TestStandings(t *testing.T) {
	players := []Player{player("a", 1), player("b", 2), player("c", 3), player("d", 4), player("e", 5)}
	first := Next(nil, players, question, map[string]Answer{
		"a": {0, 1000}, // wrong
		"b": {1, 5000},
		"c": {1, 1000},
		"d": {1, 5000}, // the same as b, joined later
	})
	// e gave no answer: 0 points in 0 ms is before the wrong one, as in the first version.
	if got := order(first); got != "1c 2b 2d 4e 5a" {
		t.Error(got)
	}
	s := first.Stats
	if s.Answered != 4 || s.Right != 3 || s.AverageMS != 3000 || fmt.Sprint(s.PerOption) != "[1 3 0]" {
		t.Errorf("%+v", s)
	}
	if first.Rows[3].Last != nil || first.Rows[0].Last.Points != 950 {
		t.Error("results of the question")
	}

	// f joins late, c does not answer.
	second := Next(first, append(players, player("f", 6)), question, map[string]Answer{"f": {1, 0}, "b": {1, 0}})
	if got := order(second); got != "1b 2f 3c 4d 5e 6a" {
		t.Error(got)
	}
	if r := second.Rows[0]; r.Points != 1750 || r.Right != 2 || r.MS != 5000 {
		t.Errorf("%+v", r)
	}
	if second.Rows[2].Last != nil {
		t.Error("the result of the question before is still there")
	}
}

func TestStandingsAtTheEdges(t *testing.T) {
	if b := Next(nil, nil, question, nil); len(b.Rows) != 0 || b.Stats.AverageMS != 0 {
		t.Error("nobody there")
	}
	if b := Next(nil, []Player{player("a", 1)}, question, nil); order(b) != "1a" {
		t.Error("one player without an answer")
	}
	if b := WithLate(nil, []Player{player("b", 2), player("a", 1)}); order(b) != "1a 1b" {
		t.Error(order(b))
	}
	board := Next(nil, []Player{player("a", 1)}, question, map[string]Answer{"a": {1, 0}})
	if b := WithLate(board, []Player{player("a", 1), player("b", 2)}); order(b) != "1a 2b" || len(board.Rows) != 1 {
		t.Error(order(b))
	}
	var many *Board
	for range 200 {
		many = Next(many, []Player{player("a", 1)}, question, map[string]Answer{"a": {1, 0}})
	}
	if many.Rows[0].Points != 200000 || many.Rows[0].Right != 200 {
		t.Error("200 questions")
	}
}

func TestContent(t *testing.T) {
	good := func() Content {
		return Content{Title: "  Quiz ", Questions: []Question{{Text: " x ", Options: []string{" a", "b"}, Correct: 1}}}
	}
	c := good()
	if err := c.Clean(); err != nil || c.Title != "Quiz" || c.DefaultSeconds != 60 || c.Questions[0].Seconds != 60 || c.Questions[0].Options[0] != "a" {
		t.Error(err, c)
	}
	for name, change := range map[string]func(*Content){
		"short title":     func(c *Content) { c.Title = "x" },
		"long title":      func(c *Content) { c.Title = strings.Repeat("ä", 201) },
		"description":     func(c *Content) { c.Description = strings.Repeat("x", 1001) },
		"no questions":    func(c *Content) { c.Questions = nil },
		"many questions":  func(c *Content) { c.Questions = make([]Question, 201) },
		"empty text":      func(c *Content) { c.Questions[0].Text = " " },
		"one option":      func(c *Content) { c.Questions[0].Options = []string{"a"} },
		"seven options":   func(c *Content) { c.Questions[0].Options = strings.Split("a,b,c,d,e,f,g", ",") },
		"empty option":    func(c *Content) { c.Questions[0].Options[0] = " " },
		"no such option":  func(c *Content) { c.Questions[0].Correct = 2 },
		"negative option": func(c *Content) { c.Questions[0].Correct = -1 },
		"too fast":        func(c *Content) { c.Questions[0].Seconds = 4 },
		"too slow":        func(c *Content) { c.DefaultSeconds = 601 },
	} {
		c := good()
		change(&c)
		if c.Clean() == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}
