package judge

import (
	"fmt"
	"strings"
	"unicode/utf8"

	"zap-judge/internal/harness"
	"zap-judge/internal/language"
	"zap-judge/internal/store"
)

// The verdicts and test statuses that ZAP-BE and the website know.
const (
	accepted      = "ACCEPTED"
	passed        = "PASSED"
	customDone    = "CUSTOM"
	wrongAnswer   = "WRONG_ANSWER"
	outputLimit   = "OUTPUT_LIMIT_EXCEEDED"
	timeLimit     = "TIME_LIMIT_EXCEEDED"
	memoryLimit   = "MEMORY_LIMIT_EXCEEDED"
	runtimeError  = "RUNTIME_ERROR"
	compileFailed = "COMPILE_ERROR"
	systemError   = "SYSTEM_ERROR"
)

// If tests fail in different ways, the verdict is the one that comes last here. The first
// executor had no memory limit. A test over it crashed, so it stands next to a crash.
var severity = map[string]int{
	wrongAnswer: 1, outputLimit: 2, timeLimit: 3, memoryLimit: 4, runtimeError: 5,
}

// testResult is what is saved for one test, without any shortening.
func testResult(test store.Test, input, expected, mode string, r language.Result) store.TestResult {
	result := store.TestResult{
		ID:              test.ID,
		Visibility:      test.Visibility,
		ExecutionTimeMs: int(r.WallTime.Milliseconds()),
	}
	expected = harness.Normalize(expected)
	actual, isText := harness.Output(r.Stdout)
	message := ""
	switch {
	case r.Outcome == language.TimeLimit:
		result.Status, message = timeLimit, "Execution timed out."
		actual = "" // never shown, because it can end anywhere
	case r.Outcome == language.OutputLimit:
		result.Status, message = outputLimit, "Output size limit exceeded."
		actual = harness.Normalize(strings.ToValidUTF8(string(r.Stdout), "\uFFFD") + "\n[OUTPUT TRUNCATED: Limit Exceeded]")
	case r.Outcome == language.MemoryLimit:
		result.Status, message = memoryLimit, "Memory limit exceeded."
	case r.Outcome == language.RuntimeError:
		result.Status, message = runtimeError, plainLines(string(r.Stderr))
		if message == "" {
			message = fmt.Sprintf("Non-zero exit code: %d", exitCode(r))
		}
	case !isText:
		result.Status, message = runtimeError, "The program printed bytes that are not UTF-8 text."
	case test.Visibility == store.Custom:
		result.Status, result.Passed = customDone, true
	case harness.Match(actual, expected, mode):
		result.Status, result.Passed = passed, true
	default:
		result.Status = wrongAnswer
	}
	// The student must learn nothing about a hidden test but its status and time.
	if test.Visibility == store.Public || test.Visibility == store.Custom {
		result.Input, result.ActualOutput = &input, &actual
		if message != "" {
			result.Error = &message
		}
	}
	if test.Visibility == store.Public {
		result.ExpectedOutput = &expected
	}
	return result
}

// exitCode is negative for a signal, as in Python.
func exitCode(r language.Result) int {
	if r.Signal != 0 {
		return -int(r.Signal)
	}
	return r.ExitCode
}

func plainLines(text string) string {
	return strings.ReplaceAll(strings.ReplaceAll(text, "\r\n", "\n"), "\r", "\n")
}

// summarize counts the tests and finds the verdict. The student's own input does not count.
func summarize(results []store.TestResult) (verdict string, tests store.Tests, slowest int) {
	verdict = accepted
	for _, r := range results {
		slowest = max(slowest, r.ExecutionTimeMs)
		if r.Visibility == store.Custom {
			continue
		}
		tests.Total++
		if r.Passed {
			tests.Passed++
			continue
		}
		tests.Failed++
		if severity[r.Status] > severity[verdict] {
			verdict = r.Status
		}
	}
	return verdict, tests, slowest
}

// A document of the database can hold 16 MB, and the whole database 0.5 GB. So a saved
// text has at most maxText characters. If the texts of all tests together pass maxTexts
// bytes, the rest keep only shortText characters. The student's own input and its output
// are never cut that short. None of this changes whether a test passed.
const (
	maxText   = 16_000
	shortText = 200
	maxTexts  = 1_000_000
)

type shortener struct{ used int }

func (s *shortener) shorten(r *store.TestResult) {
	for _, text := range []*string{r.Input, r.ExpectedOutput, r.ActualOutput, r.Error} {
		if text == nil {
			continue
		}
		limit := maxText
		if s.used >= maxTexts && r.Visibility != store.Custom {
			limit = shortText
		}
		*text = cut(*text, limit)
		s.used += len(*text)
	}
}

func cut(text string, limit int) string {
	if len(text) <= limit {
		return text
	}
	characters := 0
	for at := range text {
		if characters == limit {
			return fmt.Sprintf("%s\n[cut here: only the first %d of %d characters are kept]", text[:at], limit, utf8.RuneCountInString(text))
		}
		characters++
	}
	return text
}
