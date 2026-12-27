// Command sandbox-suite runs the built-in tests on request. It exists only in the
// "suite" image, to check the judge on real Cloud Run machines. A request can pick a
// group of tests by name and nothing else.
package main

import (
	"log"
	"net/http"
	"os"
	"os/exec"
)

type group struct{ binary, tests string }

const (
	sandbox  = "/suite/sandbox.test"
	language = "/suite/language.test"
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
}

func main() {
	http.HandleFunc("POST /{group}", func(w http.ResponseWriter, r *http.Request) {
		g, ok := groups[r.PathValue("group")]
		if !ok {
			http.NotFound(w, r)
			return
		}
		cmd := exec.CommandContext(r.Context(), g.binary, "-test.v", "-test.run="+g.tests, "-test.timeout=280s")
		cmd.Stdout, cmd.Stderr = w, w
		if r.URL.Query().Get("memory") == "poll" {
			cmd.Env = append(os.Environ(), "ZAP_SANDBOX_MEMORY=polling")
		}
		if err := cmd.Run(); err != nil {
			w.Write([]byte("SUITE FAILED: " + err.Error() + "\n"))
		}
	})
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	log.Fatal(http.ListenAndServe(":"+port, nil))
}
