package teststore

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

type memory struct {
	files map[string][]byte
}

func (m *memory) Read(_ context.Context, object string, limit int64) ([]byte, error) {
	data, ok := m.files[object]
	if !ok {
		return nil, errors.New("no such object")
	}
	if int64(len(data)) > limit {
		return nil, errors.New("too large")
	}
	return data, nil
}

func (m *memory) put(input, expected string) *Ref {
	data, _ := json.Marshal(map[string]string{"input": input, "expectedOutput": expected})
	return m.putRaw(data, len([]rune(input)), len([]rune(expected)))
}

func (m *memory) putRaw(data []byte, in, out int) *Ref {
	hash := sha256.Sum256(data)
	name := hex.EncodeToString(hash[:]) + ".json"
	m.files[name] = data
	return &Ref{name, int64(in), int64(out)}
}

func TestLoader(t *testing.T) {
	m := &memory{files: map[string][]byte{}}
	refs := []*Ref{nil, m.put("a\nb", "1"), m.put("தமிழ் 😀\u2028\x01", ""), nil, m.put(strings.Repeat("x", 1<<20), "y")}
	want := []Texts{{}, {"a\nb", "1"}, {"தமிழ் 😀\u2028\x01", ""}, {}, {strings.Repeat("x", 1<<20), "y"}}
	l := Start(t.Context(), m, refs)
	defer l.Close()
	for i := range refs {
		got, err := l.Get(t.Context(), i)
		if err != nil || got != want[i] {
			t.Errorf("test %d: %v, %d and %d bytes", i, err, len(got.Input), len(got.ExpectedOutput))
		}
		l.Done(i)
	}
}

func TestLoaderFails(t *testing.T) {
	m := &memory{files: map[string][]byte{}}
	good := m.put("in", "out")
	damaged := m.put("in2", "out2")
	m.files[damaged.Object] = []byte(`{"input":"in3","expectedOutput":"out2"}`)
	for name, c := range map[string]struct {
		from Reader
		ref  *Ref
	}{
		"no storage":        {nil, good},
		"missing":           {m, &Ref{strings.Repeat("0", 64) + ".json", 1, 1}},
		"damaged":           {m, damaged},
		"bad name":          {m, &Ref{"../secret", 1, 1}},
		"not JSON":          {m, m.putRaw([]byte("secret"), 9, 9)},
		"no expected":       {m, m.putRaw([]byte(`{"input":"secret"}`), 9, 9)},
		"null":              {m, m.putRaw([]byte(`{"input":"secret","expectedOutput":null}`), 9, 9)},
		"larger than it is": {m, m.putRaw([]byte(`{"input":"`+strings.Repeat("secret", 100)+`","expectedOutput":""}`), 1, 0)},
	} {
		l := Start(t.Context(), c.from, []*Ref{c.ref})
		if _, err := l.Get(t.Context(), 0); err == nil || strings.Contains(err.Error(), "secret") && name != "bad name" {
			t.Errorf("%s: %v", name, err)
		}
		l.Close()
	}
}

// slow counts how many calls overlap.
type slow struct{ reading, most atomic.Int64 }

func (s *slow) Read(context.Context, string, int64) ([]byte, error) {
	s.most.Store(max(s.most.Load(), s.reading.Add(1)))
	defer s.reading.Add(-1)
	time.Sleep(20 * time.Millisecond)
	return nil, errors.New("never mind")
}

func TestLoaderIsBounded(t *testing.T) {
	name := strings.Repeat("0", 64) + ".json"
	many := make([]*Ref, 30)
	for i := range many {
		many[i] = &Ref{name, 10, 10}
	}
	s := &slow{}
	l := Start(t.Context(), s, many)
	for i := range many {
		l.Get(t.Context(), i)
	}
	if n := s.most.Load(); n != parallel {
		t.Errorf("%d downloads at the same time", n)
	}

	// Each of these takes a third of the memory, so the fourth waits for a Done.
	big := []*Ref{}
	for range 5 {
		big = append(big, &Ref{name, budget / 6, 0})
	}
	s = &slow{}
	l = Start(t.Context(), s, big)
	l.Get(t.Context(), 0)
	l.Get(t.Context(), 2)
	time.Sleep(50 * time.Millisecond)
	select {
	case <-l.items[3].ready:
		t.Error("the fourth did not wait")
	default:
	}
	l.Done(0)
	if _, err := l.Get(t.Context(), 3); err == nil || errors.Is(err, context.Canceled) {
		t.Error(err)
	}
	l.Close() // the fifth still waits
	if _, err := l.Get(t.Context(), 4); !errors.Is(err, context.Canceled) {
		t.Error("after Close:", err)
	}
}

func TestBucket(t *testing.T) {
	tokens, broken := 0, 0
	google := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasPrefix(r.URL.Path, "/computeMetadata/") && r.Header.Get("Metadata-Flavor") == "Google":
			tokens++
			fmt.Fprint(w, `{"access_token":"T","expires_in":3599,"token_type":"Bearer"}`)
		case r.Header.Get("Authorization") != "Bearer T" || r.URL.Query().Get("alt") != "media":
			w.WriteHeader(401)
		case r.URL.Path == "/storage/v1/b/tests/o/good":
			fmt.Fprint(w, "content")
		case r.URL.Path == "/storage/v1/b/tests/o/shaky" && broken < 2:
			broken++
			w.WriteHeader(503)
		case r.URL.Path == "/storage/v1/b/tests/o/shaky":
			fmt.Fprint(w, "at last")
		case r.URL.Path == "/storage/v1/b/tests/o/down":
			broken++
			w.WriteHeader(500)
		default:
			w.WriteHeader(404)
		}
	}))
	defer google.Close()
	b := NewBucket("tests")
	b.storage, b.metadata, b.pause = google.URL, google.URL, time.Millisecond

	read := func(name string, limit int64, want, wantError string) {
		t.Helper()
		data, err := b.Read(t.Context(), name, limit)
		if string(data) != want || (err == nil) != (wantError == "") || err != nil && !strings.Contains(err.Error(), wantError) {
			t.Errorf("%s: %q, %v", name, data, err)
		}
	}
	read("good", 7, "content", "")
	read("good", 6, "", "larger")
	read("shaky", 10, "at last", "")
	read("missing", 10, "", "404")
	broken = 0
	read("down", 10, "", "500")
	for name, want := range map[string]bool{"down": true, "missing": false, "good": false} {
		if _, err := b.Read(t.Context(), name, 1); errors.Is(err, ErrUnavailable) != want {
			t.Errorf("%s: %v", name, err)
		}
	}
	stopped, stop := context.WithCancel(t.Context())
	stop()
	if _, err := b.Read(stopped, "down", 1); err == nil || errors.Is(err, ErrUnavailable) {
		t.Error("stopped:", err)
	}
	if broken != 2*tries || tokens != 1 {
		t.Errorf("%d tries, %d tokens", broken, tokens)
	}
}
