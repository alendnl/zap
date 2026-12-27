// Command sandbox-suite runs the built-in sandbox tests on request. It exists only
// in the "suite" image, to check the sandbox on real Cloud Run machines. A request
// can pick a group of tests by name and nothing else.
package main

import (
	"log"
	"net/http"
	"os"
	"os/exec"
)

var groups = map[string]string{
	"limits":   "^(TestTime|TestMemory|TestOutput|TestProcess|TestOneProcessor|TestDisk|TestCrashes|TestStdin|TestCancel)",
	"escape":   "^(TestSees|TestWrites|TestNetwork|TestLeftovers|TestRefused|TestInit|TestCollect)",
	"runtimes": "^(TestEnvironment|TestRuntimes|TestOverhead)",
	"soak":     "^(TestSoak|TestParallel)",
	"unit":     "^(TestCapture|TestField|TestValidate|TestSyscallFilter)",
}

func main() {
	http.HandleFunc("POST /{group}", func(w http.ResponseWriter, r *http.Request) {
		pattern, ok := groups[r.PathValue("group")]
		if !ok {
			http.NotFound(w, r)
			return
		}
		cmd := exec.CommandContext(r.Context(), "/suite/sandbox.test", "-test.v", "-test.run="+pattern, "-test.timeout=280s")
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
