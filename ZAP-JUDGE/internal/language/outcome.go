package language

import (
	"regexp"
	"strings"
	"syscall"

	"zap-judge/internal/sandbox"
)

// failure describes a program that ended by itself with an error.
type failure struct {
	stderr string
	signal syscall.Signal
	marker string
}

func outcomeOf(lang language, r sandbox.Result, marker string) Outcome {
	switch r.Exceeded {
	case sandbox.Time:
		return TimeLimit
	case sandbox.Memory:
		return MemoryLimit
	case sandbox.Output:
		return OutputLimit
	}
	if r.ExitCode == 0 {
		return OK
	}
	if lang.outOfMemory(failure{string(r.Stderr), r.Signal, marker}) {
		return MemoryLimit
	}
	return RuntimeError
}

// Most memory hogs are stopped by the sandbox. The functions below find programs that
// a runtime ended first, because its heap was full or the system refused one huge
// request. The words alone are not enough; each needs proof of a real failure.

var pythonMemoryError = regexp.MustCompile(`(?s)(^|\n)Traceback \(most recent call last\):\n  .*\nMemoryError(: [^\n]*)?\n*$`)

func pythonOutOfMemory(f failure) bool { return pythonMemoryError.MatchString(f.stderr) }

var (
	nodeHeapFull   = regexp.MustCompile(`(?m)^FATAL ERROR: .*JavaScript heap out of memory$`)
	nodeBufferFail = regexp.MustCompile(`(?m)^RangeError: Array buffer allocation failed\n    at `)
)

func nodeOutOfMemory(f failure) bool {
	return f.signal != 0 && nodeHeapFull.MatchString(f.stderr) || nodeBufferFail.MatchString(f.stderr)
}

func javaOutOfMemory(f failure) bool {
	return strings.Contains(f.stderr, f.marker) ||
		f.signal == syscall.SIGABRT && strings.Contains(f.stderr, "\n# There is insufficient memory for the Java Runtime Environment to continue.\n")
}

func nativeOutOfMemory(f failure) bool {
	return f.signal == syscall.SIGABRT &&
		strings.Contains(f.stderr, "terminate called after throwing an instance of 'std::bad_alloc'\n")
}
