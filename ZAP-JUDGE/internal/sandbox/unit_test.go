package sandbox

import (
	"bytes"
	"strings"
	"testing"
	"time"
)

func TestCapture(t *testing.T) {
	for _, c := range []struct {
		name              string
		size, keep, limit int64
		wantKept          int64
		wantCalls         int
	}{
		{"empty", 0, 10, 10, 0, 0},
		{"at the limit", 100, 100, 100, 100, 0},
		{"one over", 101, 100, 100, 100, 1},
		{"far over", 1 << 20, 100, 100, 100, 1},
		{"keep less than allowed", 1000, 10, 5000, 10, 0},
	} {
		calls := 0
		got := capture(bytes.NewReader(make([]byte, c.size)), c.keep, c.limit, func() { calls++ })
		if int64(len(got)) != c.wantKept || calls != c.wantCalls {
			t.Errorf("%s: kept %d, calls %d", c.name, len(got), calls)
		}
	}
}

func TestValidate(t *testing.T) {
	good := Spec{Args: []string{"/bin/true"}, Limits: Limits{}.withDefaults()}
	if err := good.validate(); err != nil {
		t.Errorf("defaults refused: %v", err)
	}
	for name, change := range map[string]func(*Spec){
		"no command":       func(s *Spec) { s.Args = nil },
		"relative command": func(s *Spec) { s.Args = []string{"true"} },
		"negative time":    func(s *Spec) { s.Limits.Time = -time.Second },
		"tiny memory":      func(s *Spec) { s.Limits.Memory = 1 << 20 },
		"negative output":  func(s *Spec) { s.Limits.Output = -1 },
	} {
		s := good
		change(&s)
		if s.validate() == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	if l := (Limits{Memory: 512 << 20}).withDefaults(); l.Memory != 512<<20 || l.Time != time.Second {
		t.Errorf("defaults replaced a given value or left a gap: %+v", l)
	}
	if strings.HasPrefix(WorkDir, ProgramDir) {
		t.Error("the work area must not be inside the read-only program directory")
	}
}
