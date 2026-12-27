package harness

import (
	"slices"
	"strings"
	"unicode/utf8"
)

// Normalize removes the spaces at both ends of a text and at the end of every line. The
// output and the expected answer both go through it, and the result is what the student
// sees.
func Normalize(text string) string {
	lines := splitLines(strip(text))
	for i, line := range lines {
		lines[i] = strings.TrimRightFunc(line, isSpace)
	}
	return strings.Join(lines, "\n")
}

// Output is Normalize for what a program printed. It returns false if that is not valid
// UTF-8; the first executor reports a runtime error then, and shows no output.
func Output(stdout []byte) (text string, ok bool) {
	if !utf8.Valid(stdout) {
		return "", false
	}
	return Normalize(string(stdout)), true
}

// Match compares a program's output with the expected answer. The mode is the question's
// compareMode: EXACT, UNORDERED or FLOAT_1E6; any other means EXACT. EXACT is less strict
// than its name: it also accepts equal JSON, equal lists of words, and True for true.
func Match(actual, expected, mode string) bool {
	act, exp := strip(actual), strip(expected)
	switch strings.ToUpper(mode) {
	case "FLOAT_1E6":
		return matchFloats(act, exp)
	case "UNORDERED":
		if matchUnordered(act, exp) {
			return true
		}
	}
	if act == exp {
		return true
	}
	if a, e := strings.ToLower(act), strings.ToLower(exp); isBool(a) && isBool(e) {
		return a == e
	}
	if a, ok := parseJSON(act); ok {
		if e, ok := parseJSON(exp); ok && equal(a, e) {
			return true
		}
	}
	if a := tokens(act); len(a) > 0 && slices.Equal(a, tokens(exp)) {
		return true
	}
	return isQuoted(act, exp) || isQuoted(exp, act)
}

func matchFloats(act, exp string) bool {
	if a, ok := parseJSON(act); ok {
		if e, ok := parseJSON(exp); ok {
			same, err := near(a, e)
			if err != nil {
				return act == exp
			}
			if same {
				return true
			}
		}
	}
	a, e := tokens(act), tokens(exp)
	if len(a) == 0 || len(a) != len(e) {
		return act == exp
	}
	for i := range a {
		x, okX := parseFloat(a[i])
		y, okY := parseFloat(e[i])
		if !okX || !okY {
			return act == exp
		}
		if !isClose(x, y) {
			return false
		}
	}
	return true
}

func matchUnordered(act, exp string) bool {
	if a, ok := parseJSON(act); ok {
		if e, ok := parseJSON(exp); ok {
			a, okA := a.([]any)
			e, okE := e.([]any)
			if okA && okE && len(a) == len(e) && equal(sortedByText(a), sortedByText(e)) {
				return true
			}
		}
	}
	for _, split := range []func(string) []string{fullLines, tokens} {
		a, e := split(act), split(exp)
		slices.Sort(a)
		slices.Sort(e)
		if len(a) > 0 && slices.Equal(a, e) {
			return true
		}
	}
	return false
}

func sortedByText(list []any) []any {
	type entry struct {
		text  string
		value any
	}
	entries := make([]entry, len(list))
	for i, value := range list {
		var text strings.Builder
		writeJSON(&text, value)
		entries[i] = entry{text.String(), value}
	}
	slices.SortStableFunc(entries, func(x, y entry) int { return strings.Compare(x.text, y.text) })
	sorted := make([]any, len(list))
	for i, e := range entries {
		sorted[i] = e.value
	}
	return sorted
}

// fullLines returns the lines that are not empty.
func fullLines(text string) []string {
	var lines []string
	for _, line := range splitLines(text) {
		if line = strip(line); line != "" {
			lines = append(lines, line)
		}
	}
	return lines
}

// tokens splits at spaces and commas and ignores brackets and quotes around a word.
func tokens(text string) []string {
	var words []string
	for _, word := range fields(strings.ReplaceAll(text, ",", " ")) {
		if word = strings.Trim(word, `[],"'`); word != "" {
			words = append(words, word)
		}
	}
	return words
}

func isBool(text string) bool { return text == "true" || text == "false" }

// isQuoted reports whether outer is inner between double quotes. One quote alone counts
// as an empty text, as it always did.
func isQuoted(outer, inner string) bool {
	return outer == `"` && inner == "" || len(outer) >= 2 && outer[0] == '"' && outer[len(outer)-1] == '"' && outer[1:len(outer)-1] == inner
}
