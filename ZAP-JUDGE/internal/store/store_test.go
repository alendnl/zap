package store

import (
	"context"
	"errors"
	"fmt"
	"os"
	"reflect"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
	"uuid"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/event"
	"go.mongodb.org/mongo-driver/v2/mongo"
)

// These tests need a MongoDB with throwaway data (see README). Each uses its own new
// databases and removes them.

type testStore struct {
	*Store
	t          *testing.T
	operations atomic.Int64
}

func open(t *testing.T) *testStore {
	uri := os.Getenv("ZAP_TEST_MONGODB_URI")
	if uri == "" {
		t.Skip("ZAP_TEST_MONGODB_URI is not set")
	}
	s := &testStore{t: t}
	client, err := mongo.Connect(clientOptions(uri).SetMonitor(&event.CommandMonitor{
		Started: func(context.Context, *event.CommandStartedEvent) { s.operations.Add(1) },
	}))
	if err != nil {
		t.Fatal(err)
	}
	name := "zap_test_" + strings.ReplaceAll(uuid.New().String(), "-", "")[:20]
	s.Store = &Store{client, Config{ProductionDatabase: name, QADatabase: name + "_qa", Lease: time.Minute}}
	t.Cleanup(func() {
		s.database("").Drop(context.Background())
		s.database("qa").Drop(context.Background())
		s.Close(context.Background())
	})
	return s
}

// costs checks how many operations the calls since the last costs took.
func (s *testStore) costs(what string, want int64) {
	s.t.Helper()
	if got := s.operations.Swap(0); got != want {
		s.t.Errorf("%s: %d operations, want %d", what, got, want)
	}
}

func (s *testStore) insert(collection string, doc bson.M) {
	s.t.Helper()
	if _, err := s.database("").Collection(collection).InsertOne(s.t.Context(), doc); err != nil {
		s.t.Fatal(err)
	}
	s.operations.Store(0)
}

func (s *testStore) read(collection, id string) bson.M {
	s.t.Helper()
	var doc bson.M
	if err := s.database("").Collection(collection).FindOne(s.t.Context(), bson.M{"_id": id}).Decode(&doc); err != nil {
		s.t.Fatal(err)
	}
	s.operations.Store(0)
	return doc
}

func queued(id string) bson.M {
	return bson.M{"_id": id, "id": id, "userId": "u", "contestId": nil, "questionId": "q", "language": "c", "mode": "RUN",
		"sourceCode": "code", "customInput": "in", "status": "QUEUED", "verdict": nil, "errorMessage": nil, "compileOutput": nil,
		"testResults": bson.A{}, "createdAt": "T1", "submittedAt": "T2", "timeSpentSeconds": 5, "startedAt": nil, "other": "kept"}
}

func (s *testStore) claim(id string, want State) *Submission {
	s.t.Helper()
	sub, state, err := s.Claim(s.t.Context(), "production", id)
	if err != nil || state != want || (sub != nil) != (want == Ours || want == Finished) {
		s.t.Fatalf("claim %s: %+v %s %v", id, sub, state, err)
	}
	return sub
}

func TestTimestamp(t *testing.T) {
	at := time.Date(2026, 1, 2, 3, 4, 5, 6000, time.FixedZone("", 3600))
	if got := timestamp(at); got != "2026-01-02T02:04:05.000006+00:00" {
		t.Error(got)
	}
}

func TestClaim(t *testing.T) {
	s := open(t)
	s.insert("submissions", queued("a"))
	sub := s.claim("a", Ours)
	s.costs("claim", 1)
	in, spent := "in", 5
	want := &Submission{ID: "a", Environment: "production", UserID: "u", QuestionID: "q", Language: "c", Mode: "RUN", SourceCode: "code",
		CustomInput: &in, CreatedAt: "T1", SubmittedAt: "T2", TimeSpentSeconds: &spent, StartedAt: sub.StartedAt,
		Judge: Holder{sub.Judge.By, sub.StartedAt, 1}}
	if !reflect.DeepEqual(sub, want) || len(sub.StartedAt) != 32 || len(sub.Judge.By) != 36 {
		t.Errorf("%+v", sub)
	}
	s.claim("a", Busy)
	s.costs("claim of a busy one", 2)
	s.claim("nobody", Missing)
	s.costs("claim of a missing one", 2)
	if _, state, _ := s.Claim(t.Context(), "qa", "a"); state != Missing {
		t.Error("the other environment has the same database")
	}

	// The lease runs out: another machine takes it, and the first one can do nothing more.
	s.age("a", 59*time.Second, true)
	s.claim("a", Busy)
	s.age("a", 61*time.Second, true)
	first := *sub
	second := s.claim("a", Ours)
	if second.Judge.Tries != 2 {
		t.Errorf("%+v", second.Judge)
	}
	result := &Result{Status: Completed, Verdict: "ACCEPTED"}
	if state, err := s.Save(t.Context(), &first, result); state != Busy || err != nil {
		t.Error("late save:", state, err)
	}
	if state, err := s.Release(t.Context(), &first, false, "x"); state != Busy || err != nil {
		t.Error("late release:", state, err)
	}
	if state, err := s.Renew(t.Context(), &first); state != Busy || err != nil {
		t.Error("late renewal:", state, err)
	}
	s.age("a", 59*time.Second, true)
	s.operations.Store(0)
	if state, err := s.Renew(t.Context(), second); state != Ours || err != nil {
		t.Error("renewal:", state, err)
	}
	s.costs("renewal", 1)
	s.claim("a", Busy)
	if doc := s.read("submissions", "a"); time.Since(parse(t, doc["startedAt"])) > 10*time.Second {
		t.Errorf("not renewed: %v", doc["startedAt"])
	}
	if state, err := s.Save(t.Context(), second, result); state != Ours || err != nil {
		t.Error("save:", state, err)
	}
	s.costs("save", 1)
	if state, err := s.Save(t.Context(), second, result); state != Ours || err != nil {
		t.Error("the same save again, because its answer was lost:", state, err)
	}
	s.claim("a", Finished)
	if done, _, _ := s.Claim(t.Context(), "", "a"); !done.Uncounted() || done.Verdict != "ACCEPTED" || done.UserID != "u" || done.SourceCode != "" {
		t.Errorf("finished: %+v", done)
	}
}

// age moves the last sign of life into the past. ours: the judge has it, not the first executor.
func (s *testStore) age(id string, age time.Duration, ours bool) {
	s.t.Helper()
	fields := bson.M{"startedAt": timestamp(time.Now().Add(-age))}
	if ours {
		fields["judge.at"] = fields["startedAt"]
	}
	if _, err := s.database("").Collection("submissions").UpdateByID(s.t.Context(), id, bson.M{"$set": fields}); err != nil {
		s.t.Fatal(err)
	}
	s.operations.Store(0)
}

func parse(t *testing.T, text any) time.Time {
	at, err := time.Parse("2006-01-02T15:04:05.000000-07:00", text.(string))
	if err != nil {
		t.Error(err)
	}
	return at
}

// The first executor and this judge can take submissions from each other.
func TestFirstExecutor(t *testing.T) {
	s := open(t)
	// It has a submission: its lease is 120 s, and it leaves no field "judge".
	doc := queued("a")
	doc["status"] = "RUNNING"
	s.insert("submissions", doc)
	s.age("a", 119*time.Second, false)
	s.claim("a", Busy)
	s.age("a", 121*time.Second, false)
	sub := s.claim("a", Ours)

	// It takes the submission from us after an outage. Only status and startedAt change.
	s.age("a", 0, false)
	for name, f := range map[string]func() (State, error){
		"renew":   func() (State, error) { return s.Renew(t.Context(), sub) },
		"save":    func() (State, error) { return s.Save(t.Context(), sub, &Result{Status: Completed}) },
		"release": func() (State, error) { return s.Release(t.Context(), sub, true, "x") },
	} {
		if state, err := f(); state != Busy || err != nil {
			t.Error(name, state, err)
		}
	}
	s.age("a", 119*time.Second, false)
	s.claim("a", Busy)
	s.age("a", 121*time.Second, false)
	if again := s.claim("a", Ours); again.Judge.Tries != 2 {
		t.Errorf("%+v", again.Judge)
	}

	// RUNNING without a time would stay so for ever.
	doc = queued("b")
	doc["status"] = "RUNNING"
	s.insert("submissions", doc)
	s.claim("b", Ours)
}

func TestTries(t *testing.T) {
	s := open(t)
	s.insert("submissions", queued("a"))
	for i, want := range []int{1, 1, 1, 2, 3} {
		sub := s.claim("a", Ours)
		if sub.Judge.Tries != want {
			t.Errorf("claim %d: %d tries, want %d", i+1, sub.Judge.Tries, want)
		}
		for range 2 { // the second changes nothing
			if _, err := s.Release(t.Context(), sub, want == 1 && i < 2, "x"); err != nil {
				t.Error(err)
			}
		}
	}

	// A claim whose answer was lost can be given back with what Claim returned.
	s.insert("submissions", queued("b"))
	lost, cancel := context.WithCancel(t.Context())
	cancel()
	mine, _, err := s.Claim(lost, "", "b")
	if err == nil || mine.Judge.By == "" {
		t.Fatal("no error, or no id")
	}
	taken := s.claim("b", Ours)
	if state, err := s.Release(t.Context(), mine, true, "x"); state != Busy || err != nil {
		t.Error("not its own:", state, err)
	}
	if state, err := s.Release(t.Context(), &Submission{ID: "b", Judge: Holder{By: taken.Judge.By}}, true, "x"); state != Ours || err != nil {
		t.Error("its own:", state, err)
	}

	// A document that cannot be read can still be ended.
	doc := queued("c")
	doc["language"] = 5
	s.insert("submissions", doc)
	mine, _, err = s.Claim(t.Context(), "", "c")
	if !errors.Is(err, ErrUnreadable) || Unavailable(err) {
		t.Fatal(err)
	}
	if state, err := s.Save(t.Context(), mine, &Result{Status: Failed}); state != Ours || err != nil {
		t.Error(state, err)
	}
}

func TestUnavailable(t *testing.T) {
	for want, errs := range map[bool][]error{
		true: {context.DeadlineExceeded, errors.New("connection closed"), errKeptChanging, mongo.CommandError{Code: 10107},
			mongo.CommandError{Code: 8000}, mongo.CommandError{Labels: []string{"NetworkError"}},
			mongo.WriteException{WriteConcernError: &mongo.WriteConcernError{Code: 64}}},
		false: {nil, context.Canceled, fmt.Errorf("x: %w", ErrUnreadable), mongo.CommandError{Code: 2},
			mongo.WriteException{WriteErrors: mongo.WriteErrors{{Code: 17419}}}},
	} {
		for _, err := range errs {
			if Unavailable(err) != want {
				t.Errorf("%v: want %v", err, want)
			}
		}
	}
}

func TestOnlyOneClaims(t *testing.T) {
	s := open(t)
	s.insert("submissions", queued("a"))
	var won atomic.Int64
	var all sync.WaitGroup
	for range 20 {
		all.Go(func() {
			if _, state, err := s.Claim(t.Context(), "", "a"); err != nil {
				t.Error(err)
			} else if state == Ours {
				won.Add(1)
			}
		})
	}
	all.Wait()
	if won.Load() != 1 {
		t.Errorf("%d claimed it", won.Load())
	}
}

func TestSave(t *testing.T) {
	s := open(t)
	s.insert("submissions", queued("a"))
	sub := s.claim("a", Ours)
	if state, err := s.Release(t.Context(), sub, false, "trouble"); state != Ours || err != nil {
		t.Fatal(state, err)
	}
	doc := s.read("submissions", "a")
	if _, started := doc["startedAt"]; started || doc["status"] != "QUEUED" || doc["errorMessage"] != "trouble" {
		t.Errorf("released: %v", doc)
	}

	sub = s.claim("a", Ours)
	in, want, got := "in", "want", ""
	result := &Result{Status: Completed, Verdict: "WRONG_ANSWER", Judged: &Judged{
		ExecutionTimeMs: 12, MemoryUsedBytes: 5 << 30, Tests: Tests{2, 1, 1}, TestResults: []TestResult{
			{ID: "1", Visibility: "PUBLIC", Status: "WRONG_ANSWER", ExecutionTimeMs: 12, Input: &in, ExpectedOutput: &want, ActualOutput: &got},
			{ID: "2", Visibility: "HIDDEN", Passed: true, Status: "PASSED"}}}}
	if state, err := s.Save(t.Context(), sub, result); state != Ours || err != nil {
		t.Fatal(state, err)
	}
	doc = s.read("submissions", "a")
	finished := doc["completedAt"].(string)
	wanted := queued("a")
	for name, value := range (bson.M{
		"status": "COMPLETED", "verdict": "WRONG_ANSWER", "errorMessage": nil, "completedAt": finished, "startedAt": sub.StartedAt,
		"judge":           bson.D{{Key: "by", Value: sub.Judge.By}, {Key: "at", Value: sub.StartedAt}, {Key: "tries", Value: int32(2)}},
		"executionTimeMs": int32(12), "memoryUsedBytes": int64(5 << 30), "timeSpentSeconds": int32(5),
		"tests": bson.D{{Key: "total", Value: int32(2)}, {Key: "passed", Value: int32(1)}, {Key: "failed", Value: int32(1)}},
		"testResults": bson.A{
			bson.D{{Key: "id", Value: "1"}, {Key: "visibility", Value: "PUBLIC"}, {Key: "passed", Value: false}, {Key: "status", Value: "WRONG_ANSWER"},
				{Key: "executionTimeMs", Value: int32(12)}, {Key: "input", Value: "in"}, {Key: "expectedOutput", Value: "want"},
				{Key: "actualOutput", Value: ""}, {Key: "error", Value: nil}},
			bson.D{{Key: "id", Value: "2"}, {Key: "visibility", Value: "HIDDEN"}, {Key: "passed", Value: true}, {Key: "status", Value: "PASSED"},
				{Key: "executionTimeMs", Value: int32(0)}, {Key: "input", Value: nil}, {Key: "expectedOutput", Value: nil},
				{Key: "actualOutput", Value: nil}, {Key: "error", Value: nil}}},
	}) {
		wanted[name] = value
	}
	if !reflect.DeepEqual(doc, wanted) {
		t.Errorf("got  %v\nwant %v", doc, wanted)
	}

	// The student cancels: a late result must not replace that.
	s.insert("submissions", queued("b"))
	sub = s.claim("b", Ours)
	s.database("").Collection("submissions").UpdateByID(t.Context(), "b", bson.M{"$set": bson.M{"status": "COMPLETED", "verdict": "CANCELLED"}})
	before := s.read("submissions", "b")
	if state, err := s.Save(t.Context(), sub, result); state != Finished || err != nil {
		t.Error("cancelled:", state, err)
	}
	s.costs("save of a cancelled one", 2)
	if after := s.read("submissions", "b"); !reflect.DeepEqual(before, after) {
		t.Errorf("a cancelled submission changed: %v", after)
	}
}

func TestQuestion(t *testing.T) {
	s := open(t)
	limits := func(ms int) bson.M { return bson.M{"timeMs": ms, "memoryMb": 99} }
	question := func(id any, slug string) bson.M {
		return bson.M{"_id": id, "id": "id-" + slug, "slug": slug, "statement": "long", "supportedLanguages": bson.A{"c", "java"},
			"executionLimits": bson.M{"timeMs": 2000.0, "memoryMb": int64(256), "outputKb": 1024},
			"languageLimits":  bson.M{"c": limits(1), "java": limits(2)},
			"ioSchema":        bson.M{"mode": "PROGRAM", "params": bson.A{bson.M{"name": "n", "type": "int"}}, "compareMode": "UNORDERED"},
			"testCases": bson.A{
				bson.M{"id": "1", "visibility": "HIDDEN", "input": "a", "expectedOutput": "b", "enabled": true},
				bson.M{"id": "2", "visibility": "PUBLIC", "input": "c", "expectedOutput": "d", "enabled": false},
				bson.M{"id": "3", "visibility": "PUBLIC", "input": "", "expectedOutput": "", "enabled": true,
					"stored": bson.M{"object": "o.json", "inputChars": 7, "expectedOutputChars": 8}},
				bson.M{"id": "4", "input": "e", "expectedOutput": "f"}}}
	}
	objectID := bson.NewObjectID()
	s.insert("questions", question("x", "one"))
	s.insert("questions", question(objectID, "two"))
	s.insert("questions", bson.M{"_id": "bare"})

	for id, slug := range map[string]string{"x": "one", "id-one": "one", "one": "one", objectID.Hex(): "two"} {
		q, err := s.Question(t.Context(), "", id, "java", false)
		if err != nil || q == nil || q.Slug != slug {
			t.Fatalf("%s: %+v %v", id, q, err)
		}
	}
	s.costs("four questions", 4)

	q, _ := s.Question(t.Context(), "", "x", "java", false)
	ids := func(q *Question) (all string) {
		for _, test := range q.Tests {
			all += test.ID
		}
		return all
	}
	if ids(q) != "134" || q.Tests[0] != (Test{"1", "HIDDEN", "a", "b", nil}) || q.Tests[1].Stored == nil || q.Tests[1].Stored.ExpectedOutputChars != 8 ||
		!reflect.DeepEqual(q.LanguageLimits, map[string]Limits{"java": {TimeMs: 2, MemoryMB: 99}}) || q.ExecutionLimits != (Limits{2000, 256, 1024}) ||
		q.IOSchema.Mode != "PROGRAM" || q.IOSchema.Params[0].Type != "int" || !slices.Equal(q.SupportedLanguages, []string{"c", "java"}) {
		t.Errorf("%+v", q)
	}
	if q, _ = s.Question(t.Context(), "", "x", "", true); ids(q) != "34" || len(q.LanguageLimits) != 0 {
		t.Errorf("public only: %+v", q)
	}
	if q, err := s.Question(t.Context(), "", "bare", "c", false); err != nil || q.IOSchema != nil || q.SupportedLanguages != nil || len(q.Tests) != 0 {
		t.Errorf("bare: %+v %v", q, err)
	}
	if q, err := s.Question(t.Context(), "", "none", "c", false); q != nil || err != nil {
		t.Errorf("none: %+v %v", q, err)
	}
}

func TestActivity(t *testing.T) {
	s := open(t)
	s.insert("users", bson.M{"_id": "u", "id": "u", "email": "u@x", "studentId": "22"})
	sub := func(id, question, mode string) *Submission {
		return &Submission{ID: id, UserID: "u", QuestionID: question, Language: "c", Mode: mode, CreatedAt: "T1", SubmittedAt: "T2"}
	}
	record := func(sub *Submission, verdict string) {
		t.Helper()
		if err := s.RecordActivity(t.Context(), sub, &Result{Status: Completed, Verdict: verdict}); err != nil {
			t.Error(err)
		}
	}
	record(sub("1", "q.2", "RUN"), "WRONG_ANSWER")
	s.costs("first activity", 3)
	record(sub("2", "q.2", "SUBMIT"), "ACCEPTED")
	s.costs("next activity", 3)
	record(sub("3", "q1", "SUBMIT"), "RUNTIME_ERROR")
	record(sub("4", "q.2", "SUBMIT"), "WRONG_ANSWER")
	before := s.read("user_activities", "u@x")
	record(sub("4", "q.2", "SUBMIT"), "WRONG_ANSWER") // again
	s.costs("the same again", 2)
	contest := sub("5", "q1", "SUBMIT")
	contest.ContestID = "c"
	record(contest, "ACCEPTED")
	record(&Submission{ID: "6"}, "ACCEPTED")
	s.costs("a contest, and nobody", 0)
	doc := s.read("user_activities", "u@x")
	if !reflect.DeepEqual(before, doc) {
		t.Errorf("changed: %v", doc)
	}
	problems := doc["problems"].(bson.D)
	first := bsonMap(problems[0].Value)
	if doc["totalSolved"] != int32(1) || doc["totalAttempted"] != int32(2) || !reflect.DeepEqual(doc["attemptedQuestionIds"], bson.A{"q.2", "q1"}) ||
		problems[0].Key != "q.2" || first["attemptsCount"] != int32(3) || first["submitsCount"] != int32(2) || first["runsCount"] != int32(1) ||
		first["status"] != "SOLVED" || first["bestVerdict"] != "ACCEPTED" || first["latestVerdict"] != "WRONG_ANSWER" || first["latestSubmissionId"] != "4" {
		t.Errorf("%v", doc)
	}
	for i := range 30 {
		record(sub(fmt.Sprint("n", i), "q1", "RUN"), "ACCEPTED")
	}
	recent := s.read("user_activities", "u@x")["recentSubmissions"].(bson.A)
	if len(recent) != keepRecent || bsonMap(recent[0])["submissionId"] != "n29" {
		t.Errorf("%d recent: %v", len(recent), recent[0])
	}
}

func bsonMap(value any) bson.M {
	m := bson.M{}
	for _, e := range value.(bson.D) {
		m[e.Key] = e.Value
	}
	return m
}

// Submissions of one student that end together must all be counted.
func TestActivityTogether(t *testing.T) {
	s := open(t)
	const together = 3
	var all sync.WaitGroup
	for i := range together {
		all.Go(func() {
			sub := &Submission{ID: fmt.Sprint(i), UserID: "u", QuestionID: "q", Mode: "SUBMIT"}
			if err := s.RecordActivity(t.Context(), sub, &Result{Verdict: "ACCEPTED"}); err != nil {
				t.Error(err)
			}
		})
	}
	all.Wait()
	if n := bsonMap(s.read("user_activities", "u")["problems"].(bson.D)[0].Value)["attemptsCount"]; n != int32(together) {
		t.Errorf("counted %v of %d", n, together)
	}
}

// Connections count towards the limit of the free plan.
func TestConnections(t *testing.T) {
	s := open(t)
	count := func() int32 {
		var status struct{ Connections struct{ Current int32 } }
		if err := s.client.Database("admin").RunCommand(t.Context(), bson.M{"serverStatus": 1}).Decode(&status); err != nil {
			t.Fatal(err)
		}
		return status.Connections.Current
	}
	before := count()
	other, err := Open(Config{URI: os.Getenv("ZAP_TEST_MONGODB_URI"), ProductionDatabase: "zap_test"})
	if err != nil {
		t.Fatal(err)
	}
	defer other.Close(context.Background())
	for range 5 {
		other.Claim(t.Context(), "", "none")
	}
	time.Sleep(200 * time.Millisecond)
	if n := count() - before; n != 2 {
		t.Errorf("%d connections to one server", n)
	}
}

func TestDatabaseDown(t *testing.T) {
	client, err := mongo.Connect(clientOptions("mongodb://127.0.0.1:1").SetServerSelectionTimeout(200 * time.Millisecond))
	if err != nil {
		t.Fatal(err)
	}
	s := &Store{client, Config{ProductionDatabase: "x"}}
	defer s.Close(context.Background())
	if _, _, err := s.Claim(t.Context(), "", "a"); err == nil {
		t.Error("claim")
	}
	if _, err := s.Question(t.Context(), "", "a", "", false); err == nil {
		t.Error("question")
	}
	if _, err := s.Save(t.Context(), &Submission{}, &Result{}); err == nil {
		t.Error("save")
	}
}
