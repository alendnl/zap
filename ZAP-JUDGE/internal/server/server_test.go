package server

import (
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"zap-judge/internal/judge"
	"zap-judge/internal/play"
)

func TestRoutes(t *testing.T) {
	var got judge.Job
	h := Handler("cgroup v2", nil, func(_ context.Context, job judge.Job) judge.Reply {
		got = job
		return judge.Reply{Code: 503, Status: "retry"}
	})
	const execute = "/internal/tasks/execute"
	for _, c := range []struct {
		method, path, body string
		code               int
		answer             string
	}{
		{"GET", "/health", "", 200, "cgroup v2"},
		{"POST", "/health", "", 405, ""},
		{"GET", "/", "", 404, ""},
		{"GET", execute, "", 405, ""},
		{"POST", "/internal/compiler/run", "{}", 404, ""}, // only in play mode
		{"POST", execute, "", 400, ""},
		{"POST", execute, "{}", 400, ""},
		{"POST", execute, `{"submissionId": 5}`, 400, ""},
		{"POST", execute, `{"submissionId": "a", "extra": {"b": [1]}, "timeSpentSeconds": null}`, 503, `"status":"retry"`},
	} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(c.method, c.path, strings.NewReader(c.body)))
		if w.Code != c.code || !strings.Contains(w.Body.String(), c.answer) {
			t.Errorf("%s %s %s: %d %s", c.method, c.path, c.body, w.Code, w.Body)
		}
	}
	if got != (judge.Job{SubmissionID: "a", Environment: "production"}) {
		t.Errorf("job without headers: %+v", got)
	}
	r := httptest.NewRequest("POST", execute, strings.NewReader(`{"submissionId":"b","environment":"qa"}`))
	r.Header.Set("X-CloudTasks-TaskRetryCount", "2")
	r.Header.Set("X-CloudTasks-TaskName", "task")
	h.ServeHTTP(httptest.NewRecorder(), r)
	if got != (judge.Job{SubmissionID: "b", Environment: "qa", TaskName: "task", Retry: 2}) {
		t.Errorf("job: %+v", got)
	}
}

func TestPlayRoutes(t *testing.T) {
	var got play.Request
	response, failure := play.Response{Status: "SUCCESS", Stdout: "<é>\n", ExecutionTimeMs: 7}, error(nil)
	h := PlayHandler("cgroup v2", nil, func(_ context.Context, r play.Request) (play.Response, error) {
		got = r
		return response, failure
	}, func(_ context.Context, b play.Batch) (play.BatchResponse, error) {
		return play.BatchResponse{Results: make([]play.Response, len(b.Stdins))}, failure
	})
	const run = "/internal/compiler/run"
	call := func(method, path, body string) (int, string) {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(method, path, strings.NewReader(body)))
		return w.Code, w.Body.String()
	}
	for _, c := range []struct {
		method, path, body string
		code               int
	}{
		{"GET", "/health", "", 200},
		{"POST", "/internal/tasks/execute", `{"submissionId":"a"}`, 404},
		{"GET", run, "", 405},
		{"POST", run, "", 400},
		{"POST", run, `{"sourceCode": 5}`, 400},
		{"POST", run, `{"sourceCode": "` + strings.Repeat("a", maxPlayBody) + `"}`, 400},
	} {
		if code, body := call(c.method, c.path, c.body); code != c.code {
			t.Errorf("%s %s: %d %s", c.method, c.path, code, body)
		}
	}
	// What ZAP-BE sends when nothing but the code was given, and with everything.
	call("POST", run, `{"language":"c","sourceCode":"x","stdin":null,"timeoutMs":null,"memoryMb":null,"submittedAt":null}`)
	if got != (play.Request{Language: "c", SourceCode: "x"}) {
		t.Errorf("empty fields: %+v", got)
	}
	code, body := call("POST", run, `{"language":"c","sourceCode":"x","stdin":"1","timeoutMs":2,"memoryMb":3}`)
	if got != (play.Request{Language: "c", SourceCode: "x", Stdin: "1", TimeoutMs: 2, MemoryMB: 3}) {
		t.Errorf("all fields: %+v", got)
	}
	var fields map[string]any
	if err := json.Unmarshal([]byte(body), &fields); err != nil || code != 200 || len(fields) != 6 || fields["status"] != "SUCCESS" ||
		fields["stdout"] != "<é>\n" || fields["stderr"] != "" || fields["exitCode"] != 0.0 || fields["executionTimeMs"] != 7.0 || fields["timedOut"] != false {
		t.Errorf("response: %d %s", code, body)
	}
	const batch = "/internal/compiler/batch"
	if code, body := call("POST", batch, `{"language":"c","sourceCode":"x","stdins":["1","2"]}`); code != 200 || strings.Count(body, `"status"`) != 2 {
		t.Errorf("batch: %d %s", code, body)
	}
	if code, body := call("GET", batch, ""); code != 405 {
		t.Errorf("batch by GET: %d %s", code, body)
	}
	failure = &play.RequestError{Text: "Too long."}
	if code, body := call("POST", run, "{}"); code != 400 || !strings.Contains(body, `{"detail":"Too long."}`) {
		t.Errorf("bad request: %d %s", code, body)
	}
	failure = errors.New("disk /secret/path")
	if code, body := call("POST", run, "{}"); code != 500 || strings.Contains(body, "secret") {
		t.Errorf("internal error: %d %s", code, body)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequestWithContext(ctx, "POST", run, strings.NewReader("{}")))
	if w.Code != 503 {
		t.Errorf("stopped: %d", w.Code)
	}
}

func TestCaller(t *testing.T) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	other, _ := rsa.GenerateKey(rand.Reader, 2048)
	encode := base64.RawURLEncoding.EncodeToString
	status, reads := 200, 0
	keys := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		reads++
		w.WriteHeader(status)
		fmt.Fprintf(w, `{"keys":[{"kid":"k","kty":"RSA","alg":"RS256","n":%q,"e":%q}]}`,
			encode(key.N.Bytes()), encode(big.NewInt(int64(key.E)).Bytes()))
	}))
	defer keys.Close()

	now := time.Now()
	type fields = map[string]any
	token := func(header, change fields, signer *rsa.PrivateKey) string {
		h := fields{"alg": "RS256", "kid": "k"}
		c := fields{"iss": "https://accounts.google.com", "aud": "https://judge", "email": "tasks@x", "email_verified": true,
			"iat": now.Unix(), "exp": now.Add(time.Hour).Unix()}
		for name, value := range header {
			h[name] = value
		}
		for name, value := range change {
			c[name] = value
		}
		hj, _ := json.Marshal(h)
		cj, _ := json.Marshal(c)
		text := encode(hj) + "." + encode(cj)
		hash := sha256.Sum256([]byte(text))
		signature, _ := rsa.SignPKCS1v15(rand.Reader, signer, crypto.SHA256, hash[:])
		return "Bearer " + text + "." + encode(signature)
	}
	c := NewCaller("https://judge", "tasks@x")
	c.keysURL = keys.URL
	good := token(nil, nil, key)
	if err := c.Check(t.Context(), good); err != nil {
		t.Error("good token:", err)
	}
	none := strings.Split(token(fields{"alg": "none"}, nil, key), ".")
	for name, bad := range map[string]string{
		"nothing":       "",
		"not bearer":    strings.TrimPrefix(good, "Bearer "),
		"garbage":       "Bearer a.b.c",
		"no signature":  none[0] + "." + none[1] + ".",
		"algorithm":     token(fields{"alg": "HS256"}, nil, key),
		"other key":     token(nil, nil, other),
		"unknown key":   token(fields{"kid": "z"}, nil, key),
		"issuer":        token(nil, fields{"iss": "https://evil"}, key),
		"audience":      token(nil, fields{"aud": "https://other"}, key),
		"account":       token(nil, fields{"email": "api@x"}, key),
		"not verified":  token(nil, fields{"email_verified": false}, key),
		"expired":       token(nil, fields{"exp": now.Add(-time.Minute).Unix()}, key),
		"not yet valid": token(nil, fields{"iat": now.Add(time.Minute).Unix()}, key),
	} {
		if err := c.Check(t.Context(), bad); err == nil || !strings.HasPrefix(err.Error(), "not allowed") {
			t.Errorf("%s: %v", name, err)
		}
	}
	if reads != 1 {
		t.Errorf("read the keys %d times", reads)
	}

	// The route: no work without a good token, and "try again" if the keys cannot be read.
	h := Handler("", c, func(context.Context, judge.Job) judge.Reply { return judge.Reply{Code: 200} })
	call := func(authorization string) int {
		r := httptest.NewRequest("POST", "/internal/tasks/execute", strings.NewReader(`{"submissionId":"a"}`))
		r.Header.Set("Authorization", authorization)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w.Code
	}
	if a, b := call(good), call("Bearer x"); a != 200 || b != 401 {
		t.Errorf("route: %d %d", a, b)
	}
	playing := PlayHandler("", c, func(context.Context, play.Request) (play.Response, error) { return play.Response{}, nil }, nil)
	for authorization, want := range map[string]int{good: 200, "": 401} {
		r := httptest.NewRequest("POST", "/internal/compiler/run", strings.NewReader("{}"))
		r.Header.Set("Authorization", authorization)
		w := httptest.NewRecorder()
		if playing.ServeHTTP(w, r); w.Code != want {
			t.Errorf("play route: %d, want %d", w.Code, want)
		}
	}
	status = 500
	c.now = func() time.Time { return now.Add(2 * time.Hour) }
	if code := call(good); code != 503 {
		t.Errorf("keys not readable: %d", code)
	}
}

// Reads Google's real keys. Set ZAP_NETWORK_TESTS to run it.
func TestGoogleKeys(t *testing.T) {
	if os.Getenv("ZAP_NETWORK_TESTS") == "" {
		t.Skip("needs the internet")
	}
	for range 3 {
		c := NewCaller("", "")
		start := time.Now()
		_, err := c.key(t.Context(), "")
		t.Logf("%d keys in %v, %v", len(c.keys), time.Since(start), err)
		if err != nil || len(c.keys) == 0 {
			t.Fail()
		}
	}
}
