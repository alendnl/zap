package language

import (
	"bytes"
	"regexp"
	"strings"
	"unicode/utf8"

	"zap-judge/internal/sandbox"
)

const (
	maxCompileText = 16 << 10
	maxStderr      = 64 << 10
	cutNote        = "\n[cut here: too long]"
)

func compileErrorText(r sandbox.Result) string {
	text := r.Stderr
	if len(bytes.TrimSpace(text)) == 0 {
		text = r.Stdout
	}
	message := shorten(string(shortPaths(text)), maxCompileText)
	switch r.Exceeded {
	case sandbox.Time:
		return "Compiling took too long and was stopped.\n" + message
	case sandbox.Memory:
		return "The compiler needed too much memory and was stopped.\n" + message
	}
	if strings.TrimSpace(message) == "" {
		return "Compilation failed."
	}
	return message
}

// Directories of the sandbox and the compilers, up to the last slash.
var directories = regexp.MustCompile(`/(?:program|box|tmp|usr|lib|lib64|etc|proc)/(?:[\w.+~-]+/)*`)

// shortPaths keeps only the file name of every path.
func shortPaths(text []byte) []byte { return directories.ReplaceAll(text, nil) }

var javaMemoryReport = regexp.MustCompile(`(?:#\n)?# java\.lang\.OutOfMemoryError: .*\n# -XX:OnOutOfMemoryError=.*\n#   Executing .*\n`)

func cleanStderr(stderr []byte, marker string) []byte {
	if bytes.Contains(stderr, []byte(marker)) {
		stderr = javaMemoryReport.ReplaceAll(stderr, nil)
	}
	stderr = bytes.ReplaceAll(stderr, []byte(source), nil)
	return []byte(shorten(string(stderr), maxStderr))
}

// shorten cuts long text between two characters, never inside one.
func shorten(text string, limit int) string {
	text = strings.ToValidUTF8(text, "\uFFFD")
	if len(text) <= limit {
		return text
	}
	for !utf8.RuneStart(text[limit]) {
		limit--
	}
	return text[:limit] + cutNote
}
