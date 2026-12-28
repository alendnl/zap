// Package live keeps the running quizzes in Redis. Every copy of the service works on the
// same data, so each change is one script that Redis runs without anything in between.
package live

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/redis/go-redis/v9"

	"zap-quiz/internal/rules"
)

type Status string

const (
	Lobby       Status = "LOBBY"
	Question    Status = "QUESTION"
	Leaderboard Status = "LEADERBOARD"
	Finished    Status = "FINISHED"
)

var (
	ErrGone      = errors.New("the quiz is not running")
	ErrConflict  = errors.New("the quiz has changed in between")
	ErrNotJoined = errors.New("not a player of this quiz")
	ErrClosed    = errors.New("the question takes no answers")
	ErrLocked    = errors.New("there is another answer already")
)

// Keys are deleted after the results are saved. These times are only a safety net. Every
// action of the host starts the first one again.
const (
	keepQuiz    = 48 * time.Hour
	keepAnswers = 7 * 24 * time.Hour
)

// State is the small record that says where a quiz is. Version goes up with every change.
type State struct {
	Status      Status
	Question    int   // -1 in the lobby
	StartedAt   int64 // of the question, in milliseconds
	EndsAt      int64
	FirstAt     int64 // start of the first question
	FinishedAt  int64
	Version     int64
	Run         string // a new one for every start from the lobby
	QuizVersion int64  // which questions, see Quiz
}

// Over is true when the time of the open question and the grace have passed.
func (s State) Over(now time.Time) bool {
	return s.Status == Question && now.UnixMilli() >= s.EndsAt+rules.Grace.Milliseconds()
}

// Quiz is the content, which does not change while questions run.
type Quiz struct {
	Version int64 `json:"version"`
	rules.Content
}

type Store struct{ redis *redis.Client }

func New(client *redis.Client) *Store { return &Store{redis: client} }

// Open reads a normal Redis address: redis:// or, with encryption, rediss://.
func Open(address string) (*Store, error) {
	options, err := redis.ParseURL(address)
	if err != nil {
		return nil, errors.New("REDIS_URL cannot be read") // not the error, which can quote the password
	}
	options.DialTimeout, options.ReadTimeout, options.WriteTimeout = 3*time.Second, 3*time.Second, 3*time.Second
	options.PoolSize = 10 // small, because free plans allow few connections
	options.MinIdleConns = 1
	return New(redis.NewClient(options)), nil
}

func (s *Store) Ping(ctx context.Context) error { return s.redis.Ping(ctx).Err() }
func (s *Store) Close() error                   { return s.redis.Close() }

// The braces keep all keys of a quiz on one machine of a Redis cluster.
func key(quiz, name string) string { return "quiz:{" + quiz + "}:" + name }

func answersKey(quiz, run string, q int) string { return key(quiz, run+":answers:"+strconv.Itoa(q)) }
func boardKey(quiz, run string, q int) string   { return key(quiz, run+":board:"+strconv.Itoa(q)) }

// NewRun makes the name of a run.
func NewRun() string {
	raw := make([]byte, 6)
	rand.Read(raw)
	return hex.EncodeToString(raw)
}

// ── Changing the state ──────────────────────────────────────────────────────

var start = redis.NewScript(`
if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
redis.call('HSET', KEYS[1], 'status', 'LOBBY', 'q', -1, 'startedAt', 0, 'endsAt', 0, 'firstAt', 0, 'finishedAt', 0, 'version', 1, 'run', ARGV[1], 'quizVersion', ARGV[2])
redis.call('SET', KEYS[2], ARGV[3])
redis.call('DEL', KEYS[3], KEYS[4])
redis.call('EXPIRE', KEYS[1], ARGV[4])
redis.call('EXPIRE', KEYS[2], ARGV[4])
return 1`)

// Start opens the lobby. If the quiz runs already, nothing happens and it returns false.
func (s *Store) Start(ctx context.Context, id, run string, quiz Quiz) (bool, error) {
	content, err := json.Marshal(quiz)
	if err != nil {
		return false, err
	}
	keys := []string{key(id, "state"), key(id, "quiz"), key(id, "players"), key(id, "present")}
	created, err := start.Run(ctx, s.redis, keys, run, quiz.Version, content, int(keepQuiz.Seconds())).Bool()
	if created {
		s.redis.Publish(ctx, key(id, "events"), "version "+run+" 1")
	}
	return created, err
}

// change writes new fields only if nobody was faster: KEYS state, quiz, players and then
// keys to delete, ARGV expected version, time to live, new content or "", then the fields.
var change = redis.NewScript(`
local version = redis.call('HGET', KEYS[1], 'version')
if not version then return -1 end
if version ~= ARGV[1] then return 0 end
if ARGV[3] ~= '' then redis.call('SET', KEYS[2], ARGV[3]) end
for i = 4, #ARGV, 2 do redis.call('HSET', KEYS[1], ARGV[i], ARGV[i + 1]) end
for i = 4, #KEYS do redis.call('DEL', KEYS[i]) end
for i = 1, 3 do redis.call('EXPIRE', KEYS[i], ARGV[2]) end
return redis.call('HINCRBY', KEYS[1], 'version', 1)`)

func (s *Store) change(ctx context.Context, id string, from State, content string, remove []string, fields ...any) error {
	keys := append([]string{key(id, "state"), key(id, "quiz"), key(id, "players")}, remove...)
	args := append([]any{from.Version, int(keepQuiz.Seconds()), content}, fields...)
	version, err := change.Run(ctx, s.redis, keys, args...).Int64()
	switch {
	case err != nil:
		return err
	case version == -1:
		return ErrGone
	case version == 0:
		return ErrConflict
	}
	// A lost message is found by every copy within a few seconds, so it is no error.
	s.redis.Publish(ctx, key(id, "events"), fmt.Sprintf("version %s %d", from.Run, version))
	return nil
}

// OpenQuestion starts question q. An open one before it is closed by that.
func (s *Store) OpenQuestion(ctx context.Context, id string, from State, q int, limit int64, now time.Time) error {
	fields := []any{"status", string(Question), "q", q, "startedAt", now.UnixMilli(), "endsAt", now.UnixMilli() + limit}
	if from.FirstAt == 0 {
		fields = append(fields, "firstAt", now.UnixMilli())
	}
	return s.change(ctx, id, from, "", nil, fields...)
}

func (s *Store) CloseQuestion(ctx context.Context, id string, from State) error {
	return s.change(ctx, id, from, "", nil, "status", string(Leaderboard))
}

func (s *Store) Finish(ctx context.Context, id string, from State, now time.Time) error {
	return s.change(ctx, id, from, "", nil, "status", string(Finished), "finishedAt", now.UnixMilli())
}

// Edit replaces the content. Only for the lobby.
func (s *Store) Edit(ctx context.Context, id string, from State, quiz Quiz) error {
	content, err := json.Marshal(quiz)
	if err != nil {
		return err
	}
	return s.change(ctx, id, from, string(content), nil, "quizVersion", quiz.Version)
}

// Reset goes back to the lobby. The players stay, their answers go.
func (s *Store) Reset(ctx context.Context, id string, from State, run string) error {
	return s.change(ctx, id, from, "", questionKeys(id, from),
		"status", string(Lobby), "q", -1, "startedAt", 0, "endsAt", 0, "firstAt", 0, "finishedAt", 0, "run", run)
}

func questionKeys(id string, state State) []string {
	var keys []string
	for q := range state.Question + 1 {
		keys = append(keys, answersKey(id, state.Run, q), boardKey(id, state.Run, q))
	}
	return keys
}

var remove = redis.NewScript(`
if redis.call('HGET', KEYS[1], 'run') ~= ARGV[1] then return 0 end
return redis.call('DEL', unpack(KEYS))`)

// Remove deletes everything of this run, if it is still the present one.
func (s *Store) Remove(ctx context.Context, id string, state State, message string) error {
	keys := append([]string{key(id, "state"), key(id, "quiz"), key(id, "players"), key(id, "present")}, questionKeys(id, state)...)
	if err := remove.Run(ctx, s.redis, keys, state.Run).Err(); err != nil {
		return err
	}
	s.redis.Publish(ctx, key(id, "events"), message)
	return nil
}

// ── Reading ─────────────────────────────────────────────────────────────────

func parseState(fields map[string]string) (State, error) {
	if len(fields) == 0 || fields["version"] == "" {
		return State{}, ErrGone
	}
	var broken error
	number := func(name string) int64 {
		n, err := strconv.ParseInt(fields[name], 10, 64)
		if err != nil {
			broken = fmt.Errorf("state of a quiz: %s is no number", name)
		}
		return n
	}
	state := State{
		Status: Status(fields["status"]), Question: int(number("q")),
		StartedAt: number("startedAt"), EndsAt: number("endsAt"), FirstAt: number("firstAt"), FinishedAt: number("finishedAt"),
		Version: number("version"), Run: fields["run"], QuizVersion: number("quizVersion"),
	}
	return state, broken
}

func (s *Store) State(ctx context.Context, id string) (State, error) {
	fields, err := s.redis.HGetAll(ctx, key(id, "state")).Result()
	if err != nil {
		return State{}, err
	}
	return parseState(fields)
}

// Version is the smallest question a copy can ask: is there something new?
func (s *Store) Version(ctx context.Context, id string) (run string, version int64, err error) {
	values, err := s.redis.HMGet(ctx, key(id, "state"), "run", "version").Result()
	if err != nil {
		return "", 0, err
	}
	run, _ = values[0].(string)
	text, _ := values[1].(string)
	if text == "" {
		return "", 0, ErrGone
	}
	version, err = strconv.ParseInt(text, 10, 64)
	return run, version, err
}

// Overview is the state and the number of players, for lists.
type Overview struct {
	State   State
	Players int
	Running bool
}

// Overviews reads many quizzes in one trip.
func (s *Store) Overviews(ctx context.Context, ids []string) ([]Overview, error) {
	result := make([]Overview, len(ids))
	if len(ids) == 0 {
		return result, nil
	}
	pipe := s.redis.Pipeline()
	states, players := make([]*redis.MapStringStringCmd, len(ids)), make([]*redis.IntCmd, len(ids))
	for i, id := range ids {
		states[i], players[i] = pipe.HGetAll(ctx, key(id, "state")), pipe.HLen(ctx, key(id, "players"))
	}
	if _, err := pipe.Exec(ctx); err != nil {
		return nil, err
	}
	for i := range ids {
		state, err := parseState(states[i].Val())
		result[i] = Overview{State: state, Players: int(players[i].Val()), Running: err == nil}
	}
	return result, nil
}

func (s *Store) Quiz(ctx context.Context, id string) (*Quiz, error) {
	data, err := s.redis.Get(ctx, key(id, "quiz")).Bytes()
	if errors.Is(err, redis.Nil) {
		return nil, ErrGone
	}
	if err != nil {
		return nil, err
	}
	quiz := &Quiz{}
	return quiz, json.Unmarshal(data, quiz)
}

func (s *Store) Players(ctx context.Context, id string) ([]rules.Player, error) {
	fields, err := s.redis.HGetAll(ctx, key(id, "players")).Result()
	if err != nil {
		return nil, err
	}
	players := make([]rules.Player, 0, len(fields))
	for _, text := range fields {
		var p rules.Player
		if err := json.Unmarshal([]byte(text), &p); err != nil {
			return nil, err
		}
		players = append(players, p)
	}
	return players, nil
}

// Counts are the numbers that change without a new version.
type Counts struct {
	Players   int `json:"players"`
	Answered  int `json:"answered"`
	Connected int `json:"-"` // for the host
}

func (s *Store) Counts(ctx context.Context, id string, state State, now time.Time) (Counts, error) {
	pipe := s.redis.Pipeline()
	players, present := pipe.HLen(ctx, key(id, "players")), pipe.HVals(ctx, key(id, "present"))
	answered := pipe.HLen(ctx, answersKey(id, state.Run, max(state.Question, 0)))
	if _, err := pipe.Exec(ctx); err != nil {
		return Counts{}, err
	}
	counts := Counts{Players: int(players.Val()), Answered: int(answered.Val())}
	for _, text := range present.Val() {
		number, at, _ := strings.Cut(text, " ")
		n, _ := strconv.Atoi(number)
		if ms, _ := strconv.ParseInt(at, 10, 64); now.UnixMilli()-ms < 3*PresentEvery.Milliseconds() {
			counts.Connected += n
		}
	}
	return counts, nil
}

// PresentEvery is how often each copy repeats how many students are connected to it. A copy
// that stops doing so does not count any more.
const PresentEvery = 15 * time.Second

// A copy may write this a moment after the quiz was removed, and then nothing may stay behind.
var setPresent = redis.NewScript(`
if redis.call('EXISTS', KEYS[1]) == 0 then return 0 end
redis.call('HSET', KEYS[2], ARGV[1], ARGV[2])
return redis.call('EXPIRE', KEYS[2], ARGV[3])`)

func (s *Store) SetPresent(ctx context.Context, id, copy string, connected int, now time.Time) error {
	return setPresent.Run(ctx, s.redis, []string{key(id, "state"), key(id, "present")},
		copy, fmt.Sprintf("%d %d", connected, now.UnixMilli()), int(time.Hour.Seconds())).Err()
}

// ── Players and answers ─────────────────────────────────────────────────────

var join = redis.NewScript(`
local status = redis.call('HGET', KEYS[1], 'status')
if not status then return -1 end
if redis.call('HEXISTS', KEYS[2], ARGV[1]) == 1 then return 0 end
if status == 'FINISHED' then return -2 end
redis.call('HSET', KEYS[2], ARGV[1], ARGV[2])
if redis.call('TTL', KEYS[2]) < 0 then redis.call('EXPIRE', KEYS[2], ARGV[3]) end
return 1`)

// Join adds a player. Doing it again changes nothing. isNew says whether the number changed.
func (s *Store) Join(ctx context.Context, id string, player rules.Player) (isNew bool, err error) {
	data, err := json.Marshal(player)
	if err != nil {
		return false, err
	}
	code, err := join.Run(ctx, s.redis, []string{key(id, "state"), key(id, "players")}, player.ID, data, int(keepQuiz.Seconds())).Int()
	switch {
	case err != nil:
		return false, err
	case code == -1:
		return false, ErrGone
	case code == -2:
		return false, ErrClosed
	}
	return code == 1, nil
}

func (s *Store) HasJoined(ctx context.Context, id, user string) (bool, error) {
	return s.redis.HExists(ctx, key(id, "players"), user).Result()
}

// answer: KEYS state, players, answers of this question; ARGV run, question, user, option,
// time of arrival, grace, time to live. It returns what happened and the saved answer.
var answer = redis.NewScript(`
local s = redis.call('HMGET', KEYS[1], 'status', 'run', 'q', 'startedAt', 'endsAt')
if not s[1] then return {'gone', ''} end
if redis.call('HEXISTS', KEYS[2], ARGV[3]) == 0 then return {'not joined', ''} end
if s[2] ~= ARGV[1] or s[3] ~= ARGV[2] then return {'closed', ''} end
local saved = redis.call('HGET', KEYS[3], ARGV[3])
if saved then return {'saved', saved} end
local now, starts, ends = tonumber(ARGV[5]), tonumber(s[4]), tonumber(s[5])
if s[1] ~= 'QUESTION' or now > ends + tonumber(ARGV[6]) then return {'closed', ''} end
local ms = math.min(math.max(now - starts, 0), ends - starts)
local value = ARGV[4] .. ':' .. string.format('%d', ms)
redis.call('HSET', KEYS[3], ARGV[3], value)
if redis.call('TTL', KEYS[3]) < 0 then redis.call('EXPIRE', KEYS[3], ARGV[7]) end
return {'new', value}`)

// Answer saves the one answer of a player. The page repeats a request after a lost
// connection, so the same option again is fine: isNew is false then. With another option it
// returns the saved answer and ErrLocked.
func (s *Store) Answer(ctx context.Context, id, run string, q int, user string, option int, arrived time.Time) (saved rules.Answer, isNew bool, err error) {
	keys := []string{key(id, "state"), key(id, "players"), answersKey(id, run, q)}
	reply, err := answer.Run(ctx, s.redis, keys, run, q, user, option, arrived.UnixMilli(),
		rules.Grace.Milliseconds(), int(keepAnswers.Seconds())).StringSlice()
	if err != nil {
		return saved, false, err
	}
	switch reply[0] {
	case "gone":
		return saved, false, ErrGone
	case "not joined":
		return saved, false, ErrNotJoined
	case "closed":
		return saved, false, ErrClosed
	}
	if saved, err = parseAnswer(reply[1]); err != nil {
		return saved, false, err
	}
	if reply[0] == "saved" && saved.Option != option {
		return saved, false, ErrLocked
	}
	return saved, reply[0] == "new", nil
}

func parseAnswer(text string) (rules.Answer, error) {
	option, ms, _ := strings.Cut(text, ":")
	a, err1 := strconv.Atoi(option)
	b, err2 := strconv.ParseInt(ms, 10, 64)
	return rules.Answer{Option: a, MS: b}, errors.Join(err1, err2)
}

// AnswerOf returns nil if the player has not answered.
func (s *Store) AnswerOf(ctx context.Context, id string, state State, user string) (*rules.Answer, error) {
	text, err := s.redis.HGet(ctx, answersKey(id, state.Run, state.Question), user).Result()
	if errors.Is(err, redis.Nil) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	a, err := parseAnswer(text)
	return &a, err
}

func parseAnswers(fields map[string]string) (map[string]rules.Answer, error) {
	answers := make(map[string]rules.Answer, len(fields))
	for user, text := range fields {
		a, err := parseAnswer(text)
		if err != nil {
			return nil, err
		}
		answers[user] = a
	}
	return answers, nil
}

func (s *Store) Answers(ctx context.Context, id string, state State, q int) (map[string]rules.Answer, error) {
	fields, err := s.redis.HGetAll(ctx, answersKey(id, state.Run, q)).Result()
	if err != nil {
		return nil, err
	}
	return parseAnswers(fields)
}

// AllAnswers reads the answers of every question so far in one trip.
func (s *Store) AllAnswers(ctx context.Context, id string, state State) ([]map[string]rules.Answer, error) {
	all := make([]map[string]rules.Answer, state.Question+1)
	if len(all) == 0 {
		return all, nil
	}
	pipe := s.redis.Pipeline()
	replies := make([]*redis.MapStringStringCmd, len(all))
	for q := range all {
		replies[q] = pipe.HGetAll(ctx, answersKey(id, state.Run, q))
	}
	if _, err := pipe.Exec(ctx); err != nil {
		return nil, err
	}
	for q := range all {
		var err error
		if all[q], err = parseAnswers(replies[q].Val()); err != nil {
			return nil, err
		}
	}
	return all, nil
}

// ── Standings ───────────────────────────────────────────────────────────────

// Board returns the standings after question q, which must be closed. Whoever asks first
// works them out. The answers cannot change any more, so two copies that do it at the same
// moment get the same, and the one that saved first counts. nil before the first question.
func (s *Store) Board(ctx context.Context, id string, state State, quiz *Quiz, q int) (*rules.Board, error) {
	if q < 0 {
		return nil, nil
	}
	board, err := s.savedBoard(ctx, id, state, q)
	if board != nil || err != nil {
		return board, err
	}
	before, err := s.Board(ctx, id, state, quiz, q-1)
	if err != nil {
		return nil, err
	}
	players, err := s.Players(ctx, id)
	if err != nil {
		return nil, err
	}
	answers, err := s.Answers(ctx, id, state, q)
	if err != nil {
		return nil, err
	}
	board = rules.Next(before, players, quiz.Questions[q], answers)
	data, err := json.Marshal(board)
	if err != nil {
		return nil, err
	}
	first, err := s.redis.SetNX(ctx, boardKey(id, state.Run, q), data, keepAnswers).Result()
	if err != nil || first {
		return board, err
	}
	return s.savedBoard(ctx, id, state, q)
}

func (s *Store) savedBoard(ctx context.Context, id string, state State, q int) (*rules.Board, error) {
	data, err := s.redis.Get(ctx, boardKey(id, state.Run, q)).Bytes()
	if errors.Is(err, redis.Nil) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	board := &rules.Board{}
	return board, json.Unmarshal(data, board)
}

// ── Messages between the copies ─────────────────────────────────────────────

// Messages on the channel of a quiz, apart from "version <run> <number>".
const (
	CountsChanged = "counts"  // somebody joined or answered
	Saved         = "saved"   // the results are in MongoDB
	NotSaved      = "unsaved" // saving failed, the host has to try again
	Deleted       = "deleted" // the quiz does not exist any more
)

func (s *Store) Publish(ctx context.Context, id, message string) error {
	return s.redis.Publish(ctx, key(id, "events"), message).Err()
}

// Listen gives every message of a quiz until the context ends. "ready" comes after every new
// connection to Redis, because messages before it can be lost.
func (s *Store) Listen(ctx context.Context, id string) <-chan string {
	out := make(chan string, 64)
	subscription := s.redis.Subscribe(ctx, key(id, "events"))
	go func() {
		defer close(out)
		defer subscription.Close()
		for message := range subscription.ChannelWithSubscriptions() {
			text := "ready"
			if m, ok := message.(*redis.Message); ok {
				text = m.Payload
			}
			select {
			case out <- text:
			case <-ctx.Done():
				return
			}
		}
	}()
	go func() { <-ctx.Done(); subscription.Close() }()
	return out
}

// Ready is what Listen gives after every new connection.
const Ready = "ready"
