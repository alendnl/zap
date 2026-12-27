package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"os"
	"strings"
	"syscall"
	"testing"
	"time"

	"zap-judge/internal/play"
	"zap-judge/internal/sandbox"
)

func TestMain(m *testing.M) {
	sandbox.RunChild()
	os.Exit(m.Run())
}

// start runs the real service until it answers. What run returns is sent later.
func start(t *testing.T, address string, settings map[string]string) (ended chan error) {
	if os.Getenv("ZAP_SERVICE_TEST") == "" {
		t.Skip("needs root and the suite image")
	}
	t.Setenv("GCP_PROJECT_ID", "")
	t.Setenv("K_SERVICE", "")
	for name, value := range settings {
		t.Setenv(name, value)
	}
	ended = make(chan error, 1)
	go func() { ended <- run() }()
	for deadline := time.Now().Add(20 * time.Second); ; time.Sleep(100 * time.Millisecond) {
		if r, err := http.Get(address + "/health"); err == nil {
			r.Body.Close()
			return ended
		}
		if time.Now().After(deadline) {
			t.Fatal("the service did not start")
		}
	}
}

// The real service, with a database that does not answer: SIGTERM arrives in the middle of
// a call. The call gets an answer, and all is over before Cloud Run kills the machine.
func TestShutdown(t *testing.T) {
	const address = "http://127.0.0.1:8099"
	ended := start(t, address, map[string]string{"MONGODB_URI": "mongodb://127.0.0.1:1", "PORT": "8099"})
	code := make(chan int, 1)
	go func() {
		r, err := http.Post(address+"/internal/tasks/execute", "application/json", strings.NewReader(`{"submissionId": "a"}`))
		if err != nil {
			t.Error(err)
			code <- 0
			return
		}
		r.Body.Close()
		code <- r.StatusCode
	}()
	time.Sleep(time.Second)
	start := time.Now()
	syscall.Kill(os.Getpid(), syscall.SIGTERM)
	err := <-ended
	took := time.Since(start)
	if got := <-code; err != nil || got != 500 || took > stopTime+500*time.Millisecond {
		t.Errorf("answer %d, ended after %v: %v", got, took, err)
	}
	t.Logf("ended after %v", took)
}

// The real service in play mode: programs in, output out, and no database anywhere.
func TestPlay(t *testing.T) {
	const address = "http://127.0.0.1:8098"
	ended := start(t, address, map[string]string{"JUDGE_MODE": "play", "PORT": "8098", "MONGODB_URI": "", "MONGO_URI": ""})
	run := func(ctx context.Context, request play.Request) (code int, response play.Response) {
		body, _ := json.Marshal(request)
		r, _ := http.NewRequestWithContext(ctx, "POST", address+"/internal/compiler/run", bytes.NewReader(body))
		answer, err := http.DefaultClient.Do(r)
		if err != nil {
			return 0, response
		}
		defer answer.Body.Close()
		json.NewDecoder(answer.Body).Decode(&response)
		return answer.StatusCode, response
	}

	for _, c := range []struct{ language, source string }{
		{"python", "print(int(input()) * 2)"},
		{"node", "console.log(require('fs').readFileSync(0, 'utf8') * 2)"},
		{"c", "#include <stdio.h>\nint main(void) { int n; scanf(\"%d\", &n); printf(\"%d\\n\", n * 2); }"},
		{"cpp", "#include <bits/stdc++.h>\nint main() { int n; std::cin >> n; std::cout << n * 2 << std::endl; }"},
		{"java", "public class Solution { public static void main(String[] a) { System.out.println(new java.util.Scanner(System.in).nextInt() * 2); } }"},
	} {
		for _, call := range []string{"first", "second"} {
			start := time.Now()
			code, r := run(t.Context(), play.Request{Language: c.language, SourceCode: c.source, Stdin: "21"})
			if code != 200 || r.Status != "SUCCESS" || r.Stdout != "42\n" || r.Stderr != "" || r.ExitCode != 0 {
				t.Errorf("%s: %d %+v", c.language, code, r)
			}
			t.Logf("%s, %s call: %v, the program took %d ms", c.language, call, time.Since(start).Round(time.Millisecond), r.ExecutionTimeMs)
		}
	}

	endless := play.Request{Language: "python", SourceCode: "print('begin', flush=True)\nwhile True: pass", TimeoutMs: 3_600_000}
	begin := time.Now()
	if code, r := run(t.Context(), endless); code != 200 || r.Status != "TIME_LIMIT_EXCEEDED" || !r.TimedOut || r.Stdout != "begin\n" || time.Since(begin) > 7*time.Second {
		t.Errorf("an hour asked: %d %+v after %v", code, r, time.Since(begin))
	}
	for limit, source := range map[string]string{
		"Memory": "a = 'x' * 10**9",
		"Output": "while True: print('x' * 1000)",
	} {
		if code, r := run(t.Context(), play.Request{Language: "python", SourceCode: source, MemoryMB: 100_000}); code != 200 ||
			r.Status != "RUNTIME_ERROR" || !strings.HasPrefix(r.Stderr, limit+" limit exceeded.") {
			t.Errorf("%s: %d %s %s", limit, code, r.Status, r.Stderr)
		}
	}
	if code, r := run(t.Context(), play.Request{Language: "c", SourceCode: "int main( {"}); code != 200 || r.Status != "COMPILE_ERROR" || r.Stderr == "" || r.ExitCode != 1 {
		t.Errorf("compile error: %d %+v", code, r)
	}

	// The caller leaves in the middle of a run. The next one does not wait for its end.
	leaving, cancel := context.WithTimeout(t.Context(), time.Second)
	run(leaving, endless)
	cancel()
	begin = time.Now()
	if code, _ := run(t.Context(), play.Request{Language: "python", SourceCode: "print(1)"}); code != 200 || time.Since(begin) > 2*time.Second {
		t.Errorf("after a caller left: %d after %v", code, time.Since(begin))
	}

	// SIGTERM in the middle of a run that would take 1 more second than allowed.
	code := make(chan int, 1)
	go func() {
		c, _ := run(t.Context(), endless)
		code <- c
	}()
	time.Sleep(300 * time.Millisecond)
	begin = time.Now()
	syscall.Kill(os.Getpid(), syscall.SIGTERM)
	if err, got := <-ended, <-code; err != nil || got != 503 || time.Since(begin) > stopTime {
		t.Errorf("shutdown: answer %d after %v: %v", got, time.Since(begin), err)
	}
}
