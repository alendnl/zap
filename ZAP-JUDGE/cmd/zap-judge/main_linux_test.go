package main

import (
	"net/http"
	"os"
	"strings"
	"syscall"
	"testing"
	"time"

	"zap-judge/internal/sandbox"
)

func TestMain(m *testing.M) {
	sandbox.RunChild()
	os.Exit(m.Run())
}

// The real service, with a database that does not answer: SIGTERM arrives in the middle of
// a call. The call gets an answer, and all is over before Cloud Run kills the machine.
func TestShutdown(t *testing.T) {
	if os.Getenv("ZAP_SERVICE_TEST") == "" {
		t.Skip("needs root and the suite image")
	}
	for name, value := range map[string]string{
		"MONGODB_URI": "mongodb://127.0.0.1:1", "PORT": "8099", "GCP_PROJECT_ID": "", "K_SERVICE": "",
	} {
		t.Setenv(name, value)
	}
	ended := make(chan error, 1)
	go func() { ended <- run() }()
	address := "http://127.0.0.1:8099"
	for deadline := time.Now().Add(20 * time.Second); ; time.Sleep(100 * time.Millisecond) {
		if r, err := http.Get(address + "/health"); err == nil {
			r.Body.Close()
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the service did not start")
		}
	}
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
