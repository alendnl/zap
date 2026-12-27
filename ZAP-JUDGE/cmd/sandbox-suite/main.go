// Command sandbox-suite runs the built-in tests on request. It exists only in the
// "suite" image, to check the judge on real Cloud Run machines. A request can pick a
// group of tests by name and nothing else.
package main

import (
	"log"
	"net/http"
	"os"
	"os/exec"
	"sync"
	"time"
)

type group struct{ binary, tests string }

const (
	sandbox  = "/suite/sandbox.test"
	language = "/suite/language.test"
	harness  = "/suite/harness.test"
	judge    = "/suite/judge.test"
	server   = "/suite/server.test"
	service  = "/suite/service.test"
)

var groups = map[string]group{
	"limits":   {sandbox, "^(TestTime|TestMemory|TestOutput|TestProcess|TestOneProcessor|TestDisk|TestCrashes|TestStdin|TestCancel)"},
	"escape":   {sandbox, "^(TestSees|TestWrites|TestNetwork|TestLeftovers|TestRefused|TestInit|TestCollect)"},
	"runtimes": {sandbox, "^(TestEnvironment|TestRuntimes|TestOverhead)"},
	"pinning":  {sandbox, "^TestPinning"},
	"soak":     {sandbox, "^(TestSoak|TestParallel)"},
	"unit":     {sandbox, "^(TestCapture|TestField|TestValidate|TestSyscallFilter)"},

	"speed":     {language, "^(TestSpeed|TestPrepared|TestJavacArchive|TestManyPrints|TestWarmFinds)"},
	"cold":      {language, "^TestCold$"},
	"warm":      {language, "^TestWarm$"},
	"results":   {language, "^(TestCorrect|TestCrash|TestExitCode|TestEndless|TestRuns|TestClean|TestShort|TestOutcome)"},
	"memory":    {language, "^(TestMemory|TestHuge|TestRecovers|TestFits|TestUnstartable)"},
	"io":        {language, "^(TestOutput|TestBig|TestNonASCII|TestWays|TestDeep)"},
	"compiling": {language, "^(TestSyntax|TestCompile)"},

	"wrapper":     {harness, "^Test(Complete|Unsupported|FastHeader$|Blank|Student|Same|Error)"},
	"header":      {harness, "^TestFastHeader(Is|Local)"},
	"runs-python": {harness, "^TestRuns/^python$"},
	"runs-node":   {harness, "^TestRuns/^node$"},
	"runs-c":      {harness, "^TestRuns/^c$"},
	"runs-cpp":    {harness, "^TestRuns/^cpp$"},
	"runs-java":   {harness, "^TestRuns/^java$"},

	"judge-python": {judge, "^TestPrograms$/^python$"},
	"judge-node":   {judge, "^TestPrograms$/^node$"},
	"judge-c":      {judge, "^TestPrograms$/^c$"},
	"judge-cpp":    {judge, "^TestPrograms$/^cpp$"},
	"judge-java":   {judge, "^TestPrograms$/^java$"},
	"judge-rest":   {judge, "^Test[^P]"},
	"judge-big":    {judge, "^TestBigTests$"},
	"network":      {server, "^TestGoogleKeys$"},
	"shutdown":     {service, "^TestShutdown$"},
	"play":         {service, "^TestPlay$"},
}

// steady sends output as it is written. Networks on the way drop a response
// that stays silent for long, so keepAlive adds an empty line now and then.
type steady struct {
	mu sync.Mutex
	w  http.ResponseWriter
}

func (s *steady) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	n, err := s.w.Write(p)
	http.NewResponseController(s.w).Flush()
	return n, err
}

// keepAlive returns a function that stops it and waits until it has stopped.
func (s *steady) keepAlive(every time.Duration) (stop func()) {
	quit, done := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(done)
		tick := time.NewTicker(every)
		defer tick.Stop()
		for {
			select {
			case <-tick.C:
				s.Write([]byte("\n"))
			case <-quit:
				return
			}
		}
	}()
	return func() { close(quit); <-done }
}

func main() {
	http.HandleFunc("POST /{group}", func(w http.ResponseWriter, r *http.Request) {
		g, ok := groups[r.PathValue("group")]
		if !ok {
			http.NotFound(w, r)
			return
		}
		cmd := exec.CommandContext(r.Context(), g.binary, "-test.v", "-test.run="+g.tests, "-test.timeout=280s")
		cmd.Env = os.Environ()
		out := &steady{w: w}
		cmd.Stdout, cmd.Stderr = out, out
		defer out.keepAlive(10 * time.Second)()
		if r.PathValue("group") == "network" {
			cmd.Env = append(cmd.Env, "ZAP_NETWORK_TESTS=1")
		}
		if g.binary == service {
			cmd.Env = append(cmd.Env, "ZAP_SERVICE_TEST=1")
		}
		if r.URL.Query().Get("memory") == "poll" {
			cmd.Env = append(cmd.Env, "ZAP_SANDBOX_MEMORY=polling")
		}
		if err := cmd.Run(); err != nil {
			out.Write([]byte("SUITE FAILED: " + err.Error() + "\n"))
		}
	})
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	log.Fatal(http.ListenAndServe(":"+port, nil))
}
