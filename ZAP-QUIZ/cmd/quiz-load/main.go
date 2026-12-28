// Command quiz-load plays a whole quiz with many students against a service on this computer
// and measures it. See README.md. It makes its own users in a database of its own, and it
// stands in for the API, so it must never be used with a real database.
package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"math/rand/v2"
	"net"
	"net/http"
	"net/url"
	"os/exec"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/redis/go-redis/v9"
	"go.mongodb.org/mongo-driver/v2/bson"

	"zap-quiz/internal/library"
	"zap-quiz/internal/rules"
)

var (
	service   = flag.String("service", "http://127.0.0.1:8090", "address of the service")
	api       = flag.String("api", "127.0.0.1:8091", "where to stand in for the API; the service needs it as API_URL")
	mongoURI  = flag.String("mongo", "mongodb://127.0.0.1:27018", "")
	database  = flag.String("database", "quiz_load", "is deleted afterwards")
	redisURL  = flag.String("redis", "redis://127.0.0.1:6380", "")
	students  = flag.Int("students", 200, "")
	questions = flag.Int("questions", 30, "")
	spread    = flag.Duration("spread", 1900*time.Millisecond, "everybody answers within this time")
	drops     = flag.Float64("drops", 0.05, "part of the students who lose the connection in each question")
	process   = flag.Int("process", 0, "process id of the service, to show its memory")
)

func main() {
	flag.Parse()
	for _, address := range []string{*service, *mongoURI, *redisURL} {
		u, err := url.Parse(address)
		if err != nil || !net.ParseIP(u.Hostname()).IsLoopback() && u.Hostname() != "localhost" {
			log.Fatal("only for addresses on this computer")
		}
	}
	if err := run(context.Background()); err != nil {
		log.Fatal(err)
	}
}

type student struct {
	token  string
	id     string
	mu     sync.Mutex
	socket *websocket.Conn
	seen   chan seen
	total  rules.Points
	right  int
	ms     int64
}

type seen struct {
	status string
	q      int
	at     time.Time
}

func run(ctx context.Context) error {
	lib, err := library.Open(*mongoURI, *database)
	if err != nil {
		return err
	}
	defer lib.Database.Drop(ctx)
	options, err := redis.ParseURL(*redisURL)
	if err != nil {
		return err
	}
	store := redis.NewClient(options)
	go http.ListenAndServe(*api, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, `{"isAdmin": %v}`, r.Header.Get("Authorization") == "Bearer host")
	}))

	all := make([]*student, *students)
	sessions, users := []any{}, []any{}
	login := func(token, id string) {
		sum := sha256.Sum256([]byte(token))
		sessions = append(sessions, bson.M{"_id": hex.EncodeToString(sum[:]), "userId": id, "expiresAt": time.Now().Add(time.Hour)})
		users = append(users, bson.M{"id": id, "name": "Student " + id, "email": id + "@load.test", "studentId": id, "collegeName": "Load"})
	}
	login("host", "host")
	for i := range all {
		all[i] = &student{token: fmt.Sprint("student-", i), id: fmt.Sprint("u", i), seen: make(chan seen, 100)}
		login(all[i].token, all[i].id)
	}
	if _, err := lib.Database.Collection("sessions").InsertMany(ctx, sessions); err != nil {
		return err
	}
	if _, err := lib.Database.Collection("users").InsertMany(ctx, users); err != nil {
		return err
	}
	if err := lib.MakeIndexes(ctx); err != nil {
		return err
	}

	var content rules.Content
	content.Title = "Load"
	for i := range *questions {
		content.Questions = append(content.Questions, rules.Question{Text: strings.Repeat("What is it? ", 20) + strconv.Itoa(i),
			Options: []string{"first option", "second option", "third option", "fourth option"}, Correct: i % 4, Seconds: 30, Explanation: "Because."})
	}
	var quiz hostQuiz
	if _, err := call("host", "POST", "/v1/admin/quizzes", content, &quiz); err != nil {
		return err
	}
	callsBefore := calls(ctx, store)
	cpuBefore := usage()
	act := func(action string) (time.Time, error) {
		version := quiz.Version
		if quiz.Live != nil {
			version = quiz.Live.Version
		}
		at := time.Now()
		_, err := call("host", "POST", "/v1/admin/quizzes/"+quiz.ID+"/actions", map[string]any{"action": action, "version": version}, &quiz)
		return at, err
	}
	if _, err := act("open"); err != nil {
		return err
	}

	// Everybody comes within two seconds.
	joinTimes, err := parallel(all, 2*time.Second, func(s *student) error {
		if _, err := call(s.token, "POST", "/v1/quizzes/"+quiz.ID+"/join", nil, nil); err != nil {
			return err
		}
		return s.connect(ctx, quiz.ID)
	})
	if err != nil {
		return err
	}

	var pushes, answers []time.Duration
	var timesLock sync.Mutex
	for q := range *questions {
		action := "next"
		if q == 0 {
			action = "start"
		}
		clicked, err := act(action)
		if err != nil {
			return err
		}
		last, err := waitAll(all, "QUESTION", q)
		if err != nil {
			return err
		}
		pushes = append(pushes, last.Sub(clicked))
		_, err = parallel(all, *spread, func(s *student) error {
			if rand.Float64() < *drops {
				s.mu.Lock()
				s.socket.CloseNow()
				s.mu.Unlock()
				if err := s.connect(ctx, quiz.ID); err != nil {
					return err
				}
			}
			if rand.Float64() < 0.03 {
				return nil // does not answer
			}
			option := rand.IntN(4)
			var reply struct{ TimeMs int64 }
			took, err := call(s.token, "POST", "/v1/quizzes/"+quiz.ID+"/answers", map[string]int{"questionIndex": q, "option": option}, &reply)
			if err != nil {
				return err
			}
			result := rules.Check(content.Questions[q], rules.Answer{Option: option, MS: reply.TimeMs})
			s.mu.Lock()
			defer s.mu.Unlock()
			s.total += result.Points
			s.ms += reply.TimeMs
			if result.Right {
				s.right++
			}
			timesLock.Lock()
			answers = append(answers, took)
			timesLock.Unlock()
			return nil
		})
		if err != nil {
			return err
		}
		if clicked, err = act("close"); err != nil {
			return err
		}
		if last, err = waitAll(all, "LEADERBOARD", q); err != nil {
			return err
		}
		pushes = append(pushes, last.Sub(clicked))
	}
	return finish(ctx, lib, store, all, quiz.ID, act, joinTimes, pushes, answers, callsBefore, cpuBefore)
}

type hostQuiz struct {
	ID      string
	Status  string
	Version int64
	Live    *struct{ Version int64 }
}

func finish(ctx context.Context, lib *library.Store, store *redis.Client, all []*student, id string, act func(string) (time.Time, error),
	joins, pushes, answers []time.Duration, callsBefore map[string]int64, cpuBefore string) error {
	clicked, err := act("finish")
	if err != nil {
		return err
	}
	last, err := waitAll(all, "FINISHED", *questions-1)
	if err != nil {
		return err
	}
	final := last.Sub(clicked)
	for {
		quiz, err := lib.Outline(ctx, id)
		if err != nil {
			return err
		}
		if quiz.Status == library.Completed {
			break
		}
		if time.Since(clicked) > 30*time.Second {
			return errors.New("not saved after 30 seconds")
		}
		time.Sleep(10 * time.Millisecond)
	}
	saved := time.Since(clicked)

	// The results must be what the students themselves have counted.
	wrong := 0
	for _, s := range all {
		r, err := lib.ResultOf(ctx, id, s.id)
		if err != nil || r == nil {
			return fmt.Errorf("no result: %w", err)
		}
		if rules.PointsOf(r.Points) != s.total || r.Right != s.right || r.TimeMS != s.ms {
			wrong++
		}
	}
	left := store.Keys(ctx, "quiz:{"+id+"}*").Val()

	fmt.Printf("%d students, %d questions\n", *students, *questions)
	show("join and connect", joins)
	show("click to last screen", pushes)
	show("answer", answers)
	fmt.Printf("%-22s %v\n", "finish to last screen", final.Round(time.Millisecond))
	fmt.Printf("%-22s %v\n", "finish to saved", saved.Round(time.Millisecond))
	var total int64
	var parts []string
	for name, n := range calls(ctx, store) {
		if n -= callsBefore[name]; n > 0 {
			total += n
			parts = append(parts, fmt.Sprintf("%s %d", name, n))
		}
	}
	slices.Sort(parts)
	fmt.Printf("Redis commands, with those inside scripts: %d (%s)\n", total, strings.Join(parts, ", "))
	fmt.Printf("service before: %s, after: %s\n", cpuBefore, usage())
	fmt.Printf("wrong results: %d, keys left in Redis: %d\n", wrong, len(left))
	if wrong > 0 || len(left) > 0 {
		return errors.New("FAILED")
	}
	return nil
}

func show(name string, times []time.Duration) {
	slices.Sort(times)
	at := func(part float64) time.Duration {
		return times[min(int(part*float64(len(times))), len(times)-1)].Round(100 * time.Microsecond)
	}
	fmt.Printf("%-22s half %v, 95%% %v, slowest %v (%d)\n", name, at(0.5), at(0.95), at(1), len(times))
}

func usage() string {
	if *process == 0 {
		return "?"
	}
	out, _ := exec.Command("ps", "-o", "rss=,time=", "-p", strconv.Itoa(*process)).Output()
	fields := strings.Fields(string(out))
	if len(fields) != 2 {
		return "?"
	}
	kb, _ := strconv.Atoi(fields[0])
	return fmt.Sprintf("%d MB, processor %s", kb/1024, fields[1])
}

func calls(ctx context.Context, store *redis.Client) map[string]int64 {
	result := map[string]int64{}
	for line := range strings.Lines(store.Info(ctx, "commandstats").Val()) {
		name, rest, ok := strings.Cut(strings.TrimPrefix(strings.TrimSpace(line), "cmdstat_"), ":calls=")
		if ok && !slices.Contains([]string{"info", "keys", "client|setinfo", "hello"}, name) {
			number, _, _ := strings.Cut(rest, ",")
			result[name], _ = strconv.ParseInt(number, 10, 64)
		}
	}
	return result
}

// parallel starts do for everybody at a random moment within the time.
func parallel(all []*student, within time.Duration, do func(*student) error) ([]time.Duration, error) {
	times, errs := make([]time.Duration, len(all)), make([]error, len(all))
	var wait sync.WaitGroup
	for i, s := range all {
		wait.Go(func() {
			time.Sleep(rand.N(within))
			start := time.Now()
			errs[i] = do(s)
			times[i] = time.Since(start)
		})
	}
	wait.Wait()
	return times, errors.Join(errs...)
}

func waitAll(all []*student, status string, q int) (time.Time, error) {
	var last time.Time
	limit := time.After(15 * time.Second)
	for _, s := range all {
		for found := false; !found; {
			select {
			case m := <-s.seen:
				if found = m.status == status && m.q == q; found && m.at.After(last) {
					last = m.at
				}
			case <-limit:
				return last, fmt.Errorf("%s does not see %s %d", s.id, status, q)
			}
		}
	}
	return last, nil
}

func (s *student) connect(ctx context.Context, quiz string) error {
	socket, _, err := websocket.Dial(ctx, *service+"/v1/live?quiz="+quiz, nil)
	if err != nil {
		return err
	}
	socket.SetReadLimit(1 << 20)
	if err := socket.Write(ctx, websocket.MessageText, []byte(`{"type":"hello","token":"`+s.token+`"}`)); err != nil {
		return err
	}
	s.mu.Lock()
	s.socket = socket
	s.mu.Unlock()
	first := make(chan struct{})
	go func() {
		once := sync.OnceFunc(func() { close(first) })
		defer once()
		for {
			_, data, err := socket.Read(ctx)
			if err != nil {
				return
			}
			at := time.Now()
			var m struct {
				Type, Status  string
				QuestionIndex int
			}
			if json.Unmarshal(data, &m) == nil && m.Type == "state" {
				once()
				s.seen <- seen{status: m.Status, q: m.QuestionIndex, at: at}
			}
		}
	}()
	<-first
	return nil
}

var client = &http.Client{Transport: &http.Transport{MaxIdleConnsPerHost: 2000}, Timeout: 20 * time.Second}

func call(token, method, path string, body, into any) (time.Duration, error) {
	data, err := json.Marshal(body)
	if err != nil {
		return 0, err
	}
	request, err := http.NewRequest(method, *service+path, bytes.NewReader(data))
	if err != nil {
		return 0, err
	}
	request.Header.Set("Authorization", "Bearer "+token)
	start := time.Now()
	response, err := client.Do(request)
	if err != nil {
		return 0, err
	}
	defer response.Body.Close()
	reply, err := io.ReadAll(response.Body)
	took := time.Since(start)
	if err != nil {
		return took, err
	}
	if response.StatusCode != http.StatusOK {
		return took, fmt.Errorf("%s %s: %d %s", method, path, response.StatusCode, reply)
	}
	if into != nil {
		err = json.Unmarshal(reply, into)
	}
	return took, err
}
