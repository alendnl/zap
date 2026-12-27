package harness

import (
	"fmt"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"
)

// The first executor was written in Python. The functions here follow Python's rules for
// text, which differ from Go's: what counts as a space, a letter or the end of a line.

const (
	// Go's \s and \b know only ASCII. Python's know all of Unicode.
	wsChars   = `\s\v\x1c-\x1f\x{85}\x{a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}`
	ws        = `[` + wsChars + `]`
	wordStart = `(?:^|[^\pL\pN_])`
	wordEnd   = `(?:[^\pL\pN_]|$)`
)

func isSpace(r rune) bool { return unicode.IsSpace(r) || r >= 0x1c && r <= 0x1f }

func isWord(r rune) bool { return r == '_' || unicode.IsLetter(r) || unicode.IsNumber(r) }

func strip(s string) string { return strings.TrimFunc(s, isSpace) }

func fields(s string) []string { return strings.FieldsFunc(s, isSpace) }

// splitLines is str.splitlines.
func splitLines(s string) []string {
	var lines []string
	start := 0
	for i := 0; i < len(s); {
		r, size := utf8.DecodeRuneInString(s[i:])
		switch r {
		case '\n', '\r', '\v', '\f', 0x1c, 0x1d, 0x1e, 0x85, 0x2028, 0x2029:
			lines = append(lines, s[start:i])
			if r == '\r' && strings.HasPrefix(s[i+1:], "\n") {
				size = 2
			}
			start = i + size
		}
		i += size
	}
	if start < len(s) {
		lines = append(lines, s[start:])
	}
	return lines
}

// indent counts the characters before the first one that is not a space.
func indent(line string) int {
	return utf8.RuneCountInString(line) - utf8.RuneCountInString(strings.TrimLeftFunc(line, isSpace))
}

// cut removes bytes at the start and characters at the end, like s[front:-back].
func cut(s string, front, back int) string {
	s = s[front:]
	for range back {
		_, size := utf8.DecodeLastRuneInString(s)
		s = s[:len(s)-size]
	}
	return s
}

// hasWord looks for a whole word.
func hasWord(s, word string) bool {
	for from := 0; ; {
		i := strings.Index(s[from:], word)
		if i < 0 {
			return false
		}
		i += from
		before, _ := utf8.DecodeLastRuneInString(s[:i])
		after, _ := utf8.DecodeRuneInString(s[i+len(word):])
		if !isWord(before) && !isWord(after) {
			return true
		}
		from = i + len(word)
	}
}

// quote is json.dumps of a string: everything outside ASCII is escaped.
func quote(s string) string {
	var out strings.Builder
	out.WriteByte('"')
	for _, r := range s {
		writeQuoted(&out, r)
	}
	out.WriteByte('"')
	return out.String()
}

func writeQuoted(out *strings.Builder, r rune) {
	switch {
	case r == '"' || r == '\\':
		out.WriteByte('\\')
		out.WriteRune(r)
	case r >= ' ' && r <= '~':
		out.WriteRune(r)
	case r == '\n':
		out.WriteString(`\n`)
	case r == '\r':
		out.WriteString(`\r`)
	case r == '\t':
		out.WriteString(`\t`)
	case r == '\b':
		out.WriteString(`\b`)
	case r == '\f':
		out.WriteString(`\f`)
	case r > 0xffff:
		high, low := utf16.EncodeRune(r)
		fmt.Fprintf(out, `\u%04x\u%04x`, high, low)
	default:
		fmt.Fprintf(out, `\u%04x`, r)
	}
}

var (
	cBlockComment = regexp.MustCompile(`(?s)/\*.*?\*/`)
	cLineComment  = regexp.MustCompile(`//.*`)
	pyDocStrings  = []*regexp.Regexp{regexp.MustCompile(`(?s)""".*?"""`), regexp.MustCompile(`(?s)'''.*?'''`)}
	pyComment     = regexp.MustCompile(`#.*`)
)

// stripCComments and stripPyComments are the first executor's simple versions, which do
// not know strings. withoutComments in scan.go does.
func stripCComments(code string) string {
	return cLineComment.ReplaceAllString(cBlockComment.ReplaceAllString(code, ""), "")
}

func stripPyComments(code string) string {
	for _, doc := range pyDocStrings {
		code = doc.ReplaceAllString(code, "")
	}
	return pyComment.ReplaceAllString(code, "")
}
