package web

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/redis/go-redis/v9"
	"go.mongodb.org/mongo-driver/v2/bson"

	"zap-quiz/internal/game"
	"zap-quiz/internal/hub"
	"zap-quiz/internal/library"
	"zap-quiz/internal/live"
	"zap-quiz/internal/login"
	"zap-quiz/internal/rules"
)

// These tests need a real Redis and MongoDB, see README.md.

type world struct {
	t      *testing.T
	redis  *redis.Client
	store  *live.Store
	lib    *library.Store
	faulty *faulty
	api    *httptest.Server
	apiOff atomic.Bool
}

// logBook collects what the service logs.
type logBook struct {
	mu   sync.Mutex
	text bytes.Buffer
}

func (l *logBook) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.text.Write(p)
}

var logs = &logBook{} // of all tests

func TestMain(m *testing.M) {
	slog.SetDefault(slog.New(slog.NewJSONHandler(logs, nil)))
	code := m.Run()
	if code != 0 {
		fmt.Println(logs.String())
	}
	os.Exit(code)
}

func (l *logBook) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.text.String()
}

// faulty is the library with errors on purpose.
type faulty struct {
	game.Library
	results, complete atomic.Int32 // so many of the next calls fail
}

var errBroken = errors.New("broken on purpose")

func (f *faulty) SaveResults(ctx context.Context, id, run string, players []library.PlayerResult) error {
	if f.results.Add(-1) >= 0 {
		f.Library.SaveResults(ctx, id, run, players[:len(players)/2]) // half of them got through
		return errBroken
	}
	return f.Library.SaveResults(ctx, id, run, players)
}

func (f *faulty) Complete(ctx context.Context, id, run string, content rules.Content, result library.Result, now time.Time) error {
	if f.complete.Add(-1) >= 0 {
		return errBroken
	}
	return f.Library.Complete(ctx, id, run, content, result, now)
}

func newWorld(t *testing.T) *world {
	t.Helper()
	redisURL, mongoURI := os.Getenv("QUIZ_TEST_REDIS_URL"), os.Getenv("QUIZ_TEST_MONGODB_URI")
	if redisURL == "" || mongoURI == "" {
		t.Skip("needs QUIZ_TEST_REDIS_URL and QUIZ_TEST_MONGODB_URI")
	}
	t.Parallel()
	options, err := redis.ParseURL(redisURL)
	check(t, err)
	client := redis.NewClient(options)
	lib, err := library.Open(mongoURI, "quiz_test_"+live.NewRun())
	check(t, err)
	check(t, lib.MakeIndexes(t.Context()))
	w := &world{t: t, redis: client, store: live.New(client), lib: lib, faulty: &faulty{Library: lib}}
	w.api = httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		if w.apiOff.Load() {
			rw.WriteHeader(http.StatusBadGateway)
			return
		}
		fmt.Fprintf(rw, `{"isAdmin": %v}`, strings.HasPrefix(r.Header.Get("Authorization"), "Bearer host"))
	}))
	t.Cleanup(func() {
		w.api.Close()
		lib.Database.Drop(context.Background())
		lib.Close(context.Background())
		client.Close()
	})
	return w
}

// user makes a login. The token is the name.
func (w *world) user(name string, ends time.Duration) string {
	w.t.Helper()
	token := name + "-token-of-a-test"
	sum := sha256.Sum256([]byte(token))
	_, err := w.lib.Database.Collection("sessions").InsertOne(w.t.Context(), bson.M{"_id": hex.EncodeToString(sum[:]), "userId": "id-" + name, "expiresAt": time.Now().Add(ends)})
	check(w.t, err)
	_, err = w.lib.Database.Collection("users").InsertOne(w.t.Context(), bson.M{
		"id": "id-" + name, "name": "Name " + name, "email": name + "@mail.test", "studentId": "SID" + name, "collegeName": "College", "passwordHash": "x"})
	check(w.t, err)
	return token
}

// service is one copy of the service.
type service struct {
	*world
	server *Server
	http   *httptest.Server
}

func (w *world) service() *service {
	g := game.New(w.store, w.faulty)
	g.Pause = 5 * time.Millisecond
	server := &Server{Game: g, Hub: hub.New(g), Library: w.lib, Login: login.New(w.lib.Database, w.api.URL),
		Origins: []string{"https://good.test"}, Pattern: regexp.MustCompile(`\Ahttps://[a-z]+[.]ok[.]test\z`)}
	s := &service{w, server, httptest.NewServer(server.Handler())}
	w.t.Cleanup(func() { s.kill(); g.Wait() })
	return s
}

func (s *service) kill() {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	s.server.Hub.Stop(ctx)
	s.http.Close()
}

type object = map[string]any

func (s *service) call(token, method, path string, body any) (int, object) {
	s.t.Helper()
	status, data := s.raw(token, method, path, body)
	var result object
	if err := json.Unmarshal(data, &result); err != nil {
		s.t.Fatalf("%s %s: %s", method, path, data)
	}
	return status, result
}

func (s *service) raw(token, method, path string, body any) (int, []byte) {
	s.t.Helper()
	data, _ := json.Marshal(body)
	request, _ := http.NewRequest(method, s.http.URL+path, bytes.NewReader(data))
	if token != "" {
		request.Header.Set("Authorization", "Bearer "+token)
	}
	response, err := http.DefaultClient.Do(request)
	check(s.t, err)
	defer response.Body.Close()
	data, err = io.ReadAll(response.Body)
	check(s.t, err)
	return response.StatusCode, data
}

func (s *service) ok(token, method, path string, body any) object {
	s.t.Helper()
	status, result := s.call(token, method, path, body)
	if status != 200 {
		s.t.Fatalf("%s %s: %d %v", method, path, status, result)
	}
	return result
}

// act presses a button of the host with the present version.
func (s *service) act(host, id, action string) object {
	s.t.Helper()
	quiz := s.ok(host, "GET", "/v1/admin/quizzes/"+id, nil)
	return s.ok(host, "POST", "/v1/admin/quizzes/"+id+"/actions", object{"action": action, "version": version(quiz)})
}

func version(quiz object) any {
	if l, ok := quiz["live"].(object); ok {
		return l["version"]
	}
	return quiz["version"]
}

func (s *service) quiz(host string, questions, seconds int) string {
	s.t.Helper()
	var list []object
	for i := range questions {
		list = append(list, object{"text": fmt.Sprintf("Text-%d", i), "options": []string{"red", "green", "blue"}, "correct": 1, "seconds": seconds, "explanation": fmt.Sprintf("Because-%d", i)})
	}
	return s.ok(host, "POST", "/v1/admin/quizzes", object{"title": "A quiz", "questions": list})["id"].(string)
}

type page struct {
	t        *testing.T
	socket   *websocket.Conn
	messages chan object
	raw      chan string
	closed   chan websocket.CloseError
}

func (s *service) page(token, quiz string, host bool) *page {
	s.t.Helper()
	socket, _, err := websocket.Dial(s.t.Context(), s.http.URL+"/v1/live?quiz="+quiz, nil)
	check(s.t, err)
	socket.SetReadLimit(1 << 20)
	p := &page{s.t, socket, make(chan object, 1000), make(chan string, 1000), make(chan websocket.CloseError, 1)}
	hello, _ := json.Marshal(object{"type": "hello", "token": token, "host": host})
	check(s.t, socket.Write(s.t.Context(), websocket.MessageText, hello))
	go func() {
		for {
			_, data, err := socket.Read(context.Background())
			if err != nil {
				var e websocket.CloseError
				errors.As(err, &e)
				p.closed <- e
				return
			}
			var m object
			json.Unmarshal(data, &m)
			p.raw <- string(data)
			p.messages <- m
		}
	}()
	s.t.Cleanup(func() { socket.CloseNow() })
	return p
}

// until reads messages until one fits.
func (p *page) until(what string, fits func(object) bool) object {
	p.t.Helper()
	limit := time.After(12 * time.Second)
	for {
		select {
		case m := <-p.messages:
			if fits(m) {
				return m
			}
		case e := <-p.closed:
			p.t.Fatalf("closed %v while waiting for %s", e, what)
		case <-limit:
			p.t.Fatalf("no %s", what)
		}
	}
}

func (p *page) status(status string, q int) object {
	p.t.Helper()
	return p.until(fmt.Sprint(status, " ", q), func(m object) bool {
		return m["type"] == "state" && m["status"] == status && m["questionIndex"] == float64(q)
	})
}

func (p *page) ends(code websocket.StatusCode, reason string) {
	p.t.Helper()
	select {
	case e := <-p.closed:
		if e.Code != code || reason != "" && e.Reason != reason {
			p.t.Errorf("closed with %v, want %d %s", e, code, reason)
		}
	case <-time.After(12 * time.Second):
		p.t.Error("still open, want", code, reason)
	}
}

func check(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func answer(q, option int) object { return object{"questionIndex": q, "option": option} }

// A whole quiz: the host uses one copy of the service, students both.
func TestAWholeQuizOnTwoCopies(t *testing.T) {
	w := newWorld(t)
	one, two := w.service(), w.service()
	host, a, b := w.user("host", time.Hour), w.user("a", time.Hour), w.user("b", time.Hour)
	id := one.quiz(host, 2, 60)
	path := "/v1/quizzes/" + id

	if status, r := one.call(a, "POST", path+"/join", nil); status != 404 {
		t.Error("joined a draft", status, r)
	}
	one.act(host, id, "open")
	joined := one.ok(a, "POST", path+"/join", nil)
	if joined["status"] != "LOBBY" || joined["players"] != 1.0 {
		t.Error(joined)
	}
	two.ok(b, "POST", path+"/join", nil)
	pageA, pageB, pageHost := one.page(a, id, false), two.page(b, id, false), one.page(host, id, true)
	pageA.status("LOBBY", -1)
	pageB.status("LOBBY", -1)
	pageHost.until("2 connected", func(m object) bool { return m["connected"] == 2.0 && m["players"] == 2.0 })

	one.act(host, id, "start")
	pageHost.status("QUESTION", 0)
	pageA.status("QUESTION", 0)
	m := pageB.status("QUESTION", 0)
	if m["question"].(object)["text"] != "Text-0" || m["reveal"] != nil || m["leaderboard"] != nil {
		t.Error(m)
	}
	reply := two.ok(b, "POST", path+"/answers", answer(0, 1))
	if reply["option"] != 1.0 || reply["right"] != nil {
		t.Error(reply)
	}
	one.ok(a, "POST", path+"/answers", answer(0, 0))
	if status, r := one.call(a, "POST", path+"/answers", answer(0, 1)); status != 409 || r["answer"].(object)["option"] != 0.0 {
		t.Error(status, r)
	}
	pageA.until("2 answers", func(m object) bool { return m["type"] == "counts" && m["answered"] == 2.0 })
	// b comes back, on the other copy.
	again := one.page(b, id, false).status("QUESTION", 0)
	if again["me"].(object)["answer"].(object)["option"] != 1.0 {
		t.Error("the answer is lost after a reload", again)
	}

	one.act(host, id, "close")
	m = pageB.status("LEADERBOARD", 0)
	me := m["me"].(object)
	if me["rank"] != 1.0 || me["position"] != 0.0 || me["answer"].(object)["right"] != true || m["reveal"].(object)["correct"] != 1.0 {
		t.Error(m)
	}
	if first := m["leaderboard"].([]any)[0].(object); first["last"].(object)["right"] != true || first["email"] != nil {
		t.Error(first)
	}
	m = pageHost.status("LEADERBOARD", 0)
	if fmt.Sprint(m["stats"].(object)["perOption"]) != "[1 1 0]" {
		t.Error(m["stats"])
	}
	one.act(host, id, "next")
	m = pageA.status("QUESTION", 1)
	if m["me"].(object)["rank"] != 2.0 || m["me"].(object)["answer"] != nil {
		t.Error(m["me"])
	}
	two.ok(a, "POST", path+"/answers", answer(1, 1))
	quiz := one.act(host, id, "finish")
	if quiz["title"] != "A quiz" {
		t.Error(quiz)
	}
	m = pageB.status("FINISHED", 1)
	if m["question"] != nil || len(m["leaderboard"].([]any)) != 2 || m["me"].(object)["rank"] == nil {
		t.Error(m)
	}
	pageHost.until("saved", func(m object) bool { return m["saved"] == "saved" })
	if keys := w.redis.Keys(t.Context(), "quiz:{"+id+"}*").Val(); len(keys) != 0 {
		t.Error("left in Redis:", keys)
	}
	results := two.ok(b, "GET", path+"/results", nil)
	own := results["me"].(object)
	if results["playerCount"] != 2.0 || len(own["answers"].([]any)) != 1 || own["right"] != 1.0 || own["points"].(float64) < 9 {
		t.Error(results)
	}
	if text := fmt.Sprint(results["top"]); strings.Contains(text, "@") || strings.Contains(text, "SID") {
		t.Error("private data of others:", text)
	}
	all := one.ok(host, "GET", "/v1/admin/quizzes/"+id+"/results", nil)
	if all["total"] != 2.0 || all["players"].([]any)[0].(object)["email"] == nil {
		t.Error(all)
	}
	if status, _ := one.call(a, "POST", path+"/join", nil); status != 409 {
		t.Error("joined a completed quiz")
	}
	one.page(a, "quiz-none", false).ends(4404, "not running")

	for _, secret := range []string{host, a, b, "@mail.test", "Name a"} {
		if strings.Contains(logs.String(), secret) {
			t.Error("in the log:", secret)
		}
	}
	// Completed: reset makes it a draft and deletes the results.
	one.act(host, id, "reset")
	if n, _ := w.lib.Database.Collection("quiz_results").CountDocuments(t.Context(), bson.M{}); n != 0 {
		t.Error("results are left")
	}
	if status, _ := one.call(b, "GET", path+"/results", nil); status != 404 {
		t.Error("results of a draft")
	}
}

// While a question is open, nothing that reaches a student has the solution.
func TestNoSolutionBeforeTheEnd(t *testing.T) {
	w := newWorld(t)
	s := w.service()
	host, a := w.user("host", time.Hour), w.user("a", time.Hour)
	id := s.quiz(host, 3, 60)
	path := "/v1/quizzes/" + id
	s.act(host, id, "open")
	var seen []string
	look := func(q int) {
		t.Helper()
		_, list := s.raw(a, "GET", "/v1/quizzes", nil)
		_, joined := s.raw(a, "POST", path+"/join", nil)
		_, state := s.raw(a, "GET", path+"/state", nil)
		_, reply := s.raw(a, "POST", path+"/answers", answer(max(q, 0), 0))
		_, results := s.raw(a, "GET", path+"/results", nil)
		seen = append(seen, string(list), string(joined), string(state), string(reply), string(results))
		for _, text := range seen {
			for later := q; later < 3; later++ {
				if strings.Contains(text, fmt.Sprintf("Because-%d", max(later, 0))) || later > q && strings.Contains(text, fmt.Sprintf("Text-%d", later)) {
					t.Fatalf("question %d is open, but: %s", q, text)
				}
			}
			for _, field := range []string{`"questions"`, `"stats"`, `"connected"`, `"perOption"`} {
				if strings.Contains(text, field) {
					t.Fatalf("%s in %s", field, text)
				}
			}
		}
		if q >= 0 && (strings.Contains(string(state), `"correct"`) || strings.Contains(string(reply), `"right"`)) {
			t.Fatal(string(state), string(reply))
		}
	}
	look(-1)
	p := s.page(a, id, false)
	drain := func() {
		for {
			select {
			case text := <-p.raw:
				seen = append(seen, text)
			default:
				return
			}
		}
	}
	for q, action := range []string{"start", "next", "next"} {
		s.act(host, id, action)
		p.status("QUESTION", q)
		drain()
		look(q)
		s.act(host, id, "close")
		if m := p.status("LEADERBOARD", q); m["reveal"].(object)["explanation"] != fmt.Sprintf("Because-%d", q) {
			t.Error(m)
		}
		p.t.Log("messages looked at:", len(seen))
	}
}

func TestLogin(t *testing.T) {
	w := newWorld(t)
	s := w.service()
	host, a, ended := w.user("host", time.Hour), w.user("a", time.Hour), w.user("ended", -time.Minute)
	id := s.quiz(host, 1, 60)
	s.act(host, id, "open")
	for _, address := range []string{"GET /v1/quizzes", "POST /v1/quizzes/X/join", "POST /v1/quizzes/X/answers", "GET /v1/quizzes/X/state", "GET /v1/quizzes/X/results",
		"GET /v1/admin/quizzes", "POST /v1/admin/quizzes", "GET /v1/admin/quizzes/X", "PUT /v1/admin/quizzes/X", "DELETE /v1/admin/quizzes/X", "POST /v1/admin/quizzes/X/actions", "GET /v1/admin/quizzes/X/results"} {
		method, path, _ := strings.Cut(strings.ReplaceAll(address, "X", id), " ")
		for _, token := range []string{"", "unknown", ended} {
			if status, r := s.call(token, method, path, object{}); status != 401 || r["detail"] != "Please sign in again." {
				t.Error(address, status, r)
			}
		}
		if strings.Contains(path, "admin") {
			if status, _ := s.call(a, method, path, object{}); status != 403 {
				t.Error("student at", address, status)
			}
		}
	}
	s.page("unknown", id, false).ends(4401, "")
	s.page(ended, id, false).ends(4401, "")
	s.page(a, id, true).ends(4401, "")
	s.page(a, id, false).ends(4403, "")
	s.page(a, "quiz-other", false).ends(4404, "not running")

	silent, _, err := websocket.Dial(t.Context(), s.http.URL+"/v1/live?quiz="+id, nil)
	check(t, err)
	start := time.Now()
	if _, _, err = silent.Read(t.Context()); time.Since(start) < 4*time.Second || time.Since(start) > 7*time.Second {
		t.Error("without hello:", err, time.Since(start))
	}
	for origin, want := range map[string]bool{"https://good.test": true, "https://abc.ok.test": true, "https://bad.test": false, "https://a.ok.test.bad.test": false} {
		c, _, err := websocket.Dial(t.Context(), s.http.URL+"/v1/live?quiz="+id, &websocket.DialOptions{HTTPHeader: http.Header{"Origin": {origin}}})
		if (err == nil) != want {
			t.Error(origin, err)
		}
		if c != nil {
			c.CloseNow()
		}
		request, _ := http.NewRequest("OPTIONS", s.http.URL+"/v1/quizzes", nil)
		request.Header.Set("Origin", origin)
		response, err := http.DefaultClient.Do(request)
		check(t, err)
		if (response.Header.Get("Access-Control-Allow-Origin") == origin) != want {
			t.Error("CORS", origin)
		}
	}
	w.apiOff.Store(true)
	if status, r := w.service().call(host, "GET", "/v1/admin/quizzes", nil); status != 503 {
		t.Error("without the API:", status, r)
	}
}

func TestSavingFails(t *testing.T) {
	w := newWorld(t)
	s := w.service()
	host := w.user("host", time.Hour)
	var students []string
	for i := range 6 {
		students = append(students, w.user(fmt.Sprint("s", i), time.Hour))
	}
	for name, fail := range map[string]func(int32){"results": w.faulty.results.Store, "quiz": w.faulty.complete.Store} {
		id := s.quiz(host, 1, 60)
		path := "/v1/quizzes/" + id
		s.act(host, id, "open")
		for _, token := range students {
			s.ok(token, "POST", path+"/join", nil)
		}
		s.act(host, id, "start")
		for i, token := range students {
			s.ok(token, "POST", path+"/answers", answer(0, i%3))
		}
		p := s.page(host, id, true)
		p.status("QUESTION", 0)
		fail(3)
		s.act(host, id, "finish")
		p.until("failed", func(m object) bool { return m["saved"] == "failed" })
		if n := len(w.redis.Keys(t.Context(), "quiz:{"+id+"}*").Val()); n < 4 {
			t.Error(name, "Redis was emptied without saving", n)
		}
		if status, _ := s.call(students[0], "GET", path+"/results", nil); status != 409 {
			t.Error(name, "results before saving")
		}
		fail(1) // the first try fails, the second works
		s.act(host, id, "finish")
		p.until("saved", func(m object) bool { return m["saved"] == "saved" })
		all := s.ok(host, "GET", "/v1/admin/quizzes/"+id+"/results", nil)
		if all["total"] != 6.0 || len(w.redis.Keys(t.Context(), "quiz:{"+id+"}*").Val()) != 0 {
			t.Error(name, all["total"])
		}
	}
	// Not saved, and the service stops. The list of a new copy saves it.
	id := s.quiz(host, 1, 60)
	s.act(host, id, "open")
	s.ok(students[0], "POST", "/v1/quizzes/"+id+"/join", nil)
	w.faulty.complete.Store(3)
	s.act(host, id, "finish")
	s.server.Game.Wait()
	s.kill()
	other := w.service()
	other.raw(host, "GET", "/v1/admin/quizzes", nil)
	other.server.Game.Wait()
	if quiz := other.ok(host, "GET", "/v1/admin/quizzes/"+id, nil); quiz["status"] != "COMPLETED" {
		t.Error(quiz["status"])
	}
}

func TestTheClockClosesTheQuestion(t *testing.T) {
	w := newWorld(t)
	one, two := w.service(), w.service()
	host, a, b := w.user("host", time.Hour), w.user("a", time.Hour), w.user("b", time.Hour)
	id := one.quiz(host, 1, 5)
	one.act(host, id, "open")
	one.ok(a, "POST", "/v1/quizzes/"+id+"/join", nil)
	two.ok(b, "POST", "/v1/quizzes/"+id+"/join", nil)
	pageA, pageB := one.page(a, id, false), two.page(b, id, false)
	one.act(host, id, "start")
	started := pageA.status("QUESTION", 0)
	pageB.status("QUESTION", 0)
	time.Sleep(5500 * time.Millisecond) // in the extra time
	if r := two.ok(b, "POST", "/v1/quizzes/"+id+"/answers", answer(0, 1)); r["timeMs"] != 5000.0 {
		t.Error("late answer:", r)
	}
	m := pageA.status("LEADERBOARD", 0)
	late := m["now"].(float64) - started["endsAt"].(float64)
	if late < 1500 || late > 2000 || m["version"] != 3.0 {
		t.Error("closed after", late, "version", m["version"])
	}
	if m := pageB.status("LEADERBOARD", 0); m["version"] != 3.0 || m["me"].(object)["points"] != 5.0 {
		t.Error(m)
	}
}

// The messages between the copies are lost: here the state changes without any.
func TestALostMessage(t *testing.T) {
	w := newWorld(t)
	s := w.service()
	host, a := w.user("host", time.Hour), w.user("a", time.Hour)
	id := s.quiz(host, 1, 60)
	s.act(host, id, "open")
	s.ok(a, "POST", "/v1/quizzes/"+id+"/join", nil)
	p := s.page(a, id, false)
	p.status("LOBBY", -1)
	now := time.Now().UnixMilli()
	w.redis.HSet(t.Context(), "quiz:{"+id+"}:state", "status", "QUESTION", "q", 0, "startedAt", now, "endsAt", now+60000, "firstAt", now, "version", 9)
	start := time.Now()
	p.status("QUESTION", 0)
	if took := time.Since(start); took > 6500*time.Millisecond {
		t.Error(took)
	}
}

func TestACopyStops(t *testing.T) {
	w := newWorld(t)
	one, two := w.service(), w.service()
	host, a := w.user("host", time.Hour), w.user("a", time.Hour)
	id := one.quiz(host, 2, 60)
	path := "/v1/quizzes/" + id
	one.act(host, id, "open")
	one.ok(a, "POST", path+"/join", nil)
	p := one.page(a, id, false)
	one.act(host, id, "start")
	before := p.status("QUESTION", 0)
	one.ok(a, "POST", path+"/answers", answer(0, 1))
	one.act(host, id, "next")
	p.status("QUESTION", 1)
	reply := one.ok(a, "POST", path+"/answers", answer(1, 2))
	one.kill()
	p.ends(1012, "")
	m := two.page(a, id, false).status("QUESTION", 1)
	me := m["me"].(object)
	if me["points"].(float64) < 9 || me["answer"].(object)["option"] != 2.0 || me["answer"].(object)["timeMs"] != reply["timeMs"] || m["endsAt"].(float64) < before["endsAt"].(float64) {
		t.Error(m)
	}
	two.act(host, id, "close")
}

func TestRedisLosesTheQuiz(t *testing.T) {
	w := newWorld(t)
	s := w.service()
	host, a := w.user("host", time.Hour), w.user("a", time.Hour)
	id := s.quiz(host, 1, 60)
	s.act(host, id, "open")
	s.ok(a, "POST", "/v1/quizzes/"+id+"/join", nil)
	p := s.page(a, id, false)
	p.status("LOBBY", -1)
	w.redis.Del(t.Context(), w.redis.Keys(t.Context(), "quiz:{"+id+"}*").Val()...)
	p.ends(4404, "interrupted")
	if status, r := s.call(a, "POST", "/v1/quizzes/"+id+"/join", nil); status != 409 || !strings.Contains(r["detail"].(string), "interrupted") {
		t.Error(status, r)
	}
	if quiz := s.act(host, id, "open"); quiz["live"].(object)["status"] != "LOBBY" {
		t.Error(quiz)
	}
	s.ok(a, "POST", "/v1/quizzes/"+id+"/join", nil)
	p = s.page(a, id, false)
	p.status("LOBBY", -1)
	s.ok(host, "DELETE", "/v1/admin/quizzes/"+id, nil)
	p.ends(4404, "deleted")
}

func TestHostButtons(t *testing.T) {
	w := newWorld(t)
	s := w.service()
	host, a := w.user("host", time.Hour), w.user("a", time.Hour)
	id := s.quiz(host, 2, 60)
	path := "/v1/admin/quizzes/" + id
	press := func(action string, version any) (int, object) {
		return s.call(host, "POST", path+"/actions", object{"action": action, "version": version})
	}
	draft := s.ok(host, "GET", path, nil)
	draft["title"] = "Changed"
	edited := s.ok(host, "PUT", path, draft)
	if edited["title"] != "Changed" || edited["version"] != 2.0 {
		t.Error(edited)
	}
	if status, r := s.call(host, "PUT", path, draft); status != 409 || r["quiz"].(object)["version"] != 2.0 {
		t.Error("an old version was saved", status, r)
	}
	if status, _ := press("start", 2); status != 409 {
		t.Error("started a draft")
	}
	s.act(host, id, "open")
	s.ok(a, "POST", "/v1/quizzes/"+id+"/join", nil)
	p := s.page(a, id, false)
	p.status("LOBBY", -1)
	edited["title"] = "In the lobby"
	lobby := s.ok(host, "PUT", path, edited)
	p.until("the new title", func(m object) bool {
		q, _ := m["quiz"].(object)
		return q["title"] == "In the lobby"
	})
	// Two hosts press at once.
	var good atomic.Int32
	var wait sync.WaitGroup
	for range 8 {
		wait.Go(func() {
			if status, r := press("start", version(lobby)); status == 200 {
				good.Add(1)
			} else if status != 409 || r["quiz"].(object)["live"].(object)["status"] != "QUESTION" {
				t.Error(status, r)
			}
		})
	}
	wait.Wait()
	if good.Load() != 1 {
		t.Error("started", good.Load(), "times")
	}
	if status, _ := s.call(host, "PUT", path, lobby); status != 409 {
		t.Error("changed while running")
	}
	if status, _ := s.call(host, "DELETE", path, nil); status != 409 {
		t.Error("deleted while running")
	}
	s.act(host, id, "next") // while the question is open
	p.status("QUESTION", 1)
	quiz := s.ok(host, "GET", path, nil)
	if status, r := press("next", version(quiz)); status != 409 || !strings.Contains(r["detail"].(string), "last") {
		t.Error(status, r)
	}
	s.act(host, id, "reset")
	m := p.status("LOBBY", -1)
	if m["players"] != 1.0 || m["run"] == quiz["live"].(object)["run"] {
		t.Error(m)
	}
	s.act(host, id, "start")
	if m := p.status("QUESTION", 0); m["me"].(object)["points"] != 0.0 {
		t.Error("points of the run before", m)
	}
	s.act(host, id, "finish")
	p.status("FINISHED", 0)
	s.server.Game.Wait()
	if n := s.ok(host, "GET", path+"/results", nil)["total"]; n != 1.0 {
		t.Error(n)
	}
}

func TestLimits(t *testing.T) {
	w := newWorld(t)
	s := w.service()
	host, a := w.user("host", time.Hour), w.user("a", time.Hour)
	id := s.quiz(host, 1, 60)
	path := "/v1/quizzes/" + id
	s.act(host, id, "open")
	s.ok(a, "POST", path+"/join", nil)
	var pages []*page
	for range 6 {
		p := s.page(a, id, false)
		p.status("LOBBY", -1)
		pages = append(pages, p)
	}
	pages[0].ends(4409, "")
	s.act(host, id, "start")
	for _, p := range pages[1:] {
		p.status("QUESTION", 0)
	}
	if status, _ := s.call(a, "POST", path+"/answers", answer(0, 3)); status != 422 {
		t.Error("an option that does not exist", status)
	}
	s.ok(a, "POST", path+"/answers", answer(0, 2))
	pages[1].until("the answer from another tab", func(m object) bool {
		own, _ := m["me"].(object)
		return own["answer"] != nil
	})
	refused := 0
	for range 20 {
		if status, _ := s.call(a, "POST", path+"/answers", answer(0, 2)); status == 429 {
			refused++
		}
	}
	if refused == 0 {
		t.Error("no limit for answers")
	}
	if status, _ := s.raw(a, "POST", path+"/answers", object{"questionIndex": 0, "option": 0, "x": strings.Repeat("x", 5000)}); status != 413 && status != 429 {
		t.Error("a large body", status)
	}
	if status, _ := s.raw(host, "POST", "/v1/admin/quizzes", object{"title": strings.Repeat("x", 1<<20+100)}); status != 413 {
		t.Error("a very large body", status)
	}
	if status, _ := s.call("", "GET", "/health", nil); status != 200 {
		t.Error("health", status)
	}
}

// Connections come and go while the quiz changes. Meant for -race.
func TestComingAndGoing(t *testing.T) {
	w := newWorld(t)
	s := w.service()
	s.server.Hub.Life = 300 * time.Millisecond
	host := w.user("host", time.Hour)
	id := s.quiz(host, 20, 60)
	s.act(host, id, "open")
	var wait sync.WaitGroup
	done := make(chan struct{})
	for i := range 20 {
		token := w.user(fmt.Sprint("s", i), time.Hour)
		s.ok(token, "POST", "/v1/quizzes/"+id+"/join", nil)
		wait.Go(func() {
			for {
				p := s.page(token, id, false)
				select {
				case e := <-p.closed:
					if e.Code != 1012 {
						t.Error(e)
						return
					}
				case <-done:
					return
				}
			}
		})
	}
	s.act(host, id, "start")
	for range 19 {
		s.act(host, id, "close")
		s.act(host, id, "next")
	}
	close(done)
	wait.Wait()
	s.page(host, id, true).status("QUESTION", 19)
}
