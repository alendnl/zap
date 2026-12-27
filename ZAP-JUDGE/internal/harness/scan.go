package harness

import (
	"regexp"
	"strings"
)

// The first executor searched the whole source for words such as "main(" to tell a
// complete program from a function, so a comment could decide it. The functions here
// blank out comments, and if asked strings, so that only real code counts. Blanked
// characters become spaces; line breaks stay.

type syntax struct {
	hash      bool // # starts a comment, and strings can have three quotes: Python
	template  bool // `...` strings and /regular expressions/: JavaScript
	raw       bool // R"(...)" strings and 1'000 numbers: C++
	textBlock bool // """...""" strings: Java
	strings   bool // blank strings too. In Python only those with three quotes
	lineEnds  string
}

type scanner struct {
	syntax
	in  string
	out []byte
	at  int
}

func blank(source string, s syntax) string {
	c := &scanner{syntax: s, in: source, out: []byte(source)}
	for c.at < len(c.in) {
		c.step()
	}
	return string(c.out)
}

// skip moves forward to end, and blanks what lies between if asked.
func (c *scanner) skip(end int, blank bool) {
	for ; c.at < end; c.at++ {
		if blank && c.in[c.at] != '\n' {
			c.out[c.at] = ' '
		}
	}
}

func (c *scanner) has(prefix string) bool { return strings.HasPrefix(c.in[c.at:], prefix) }

// find returns the position after the next text, or -1.
func (c *scanner) find(text string, from int) int {
	if i := strings.Index(c.in[from:], text); i >= 0 {
		return from + i + len(text)
	}
	return -1
}

func (c *scanner) lineEnd() int {
	if end := strings.IndexAny(c.in[c.at:], c.lineEnds); end >= 0 {
		return c.at + end
	}
	return len(c.in)
}

func (c *scanner) step() {
	quote := c.in[c.at]
	switch {
	case c.hash && quote == '#', !c.hash && c.has("//"):
		c.skip(c.lineEnd(), true)
	case !c.hash && c.has("/*"):
		if end := c.find("*/", c.at+2); end > 0 {
			c.skip(end, true)
		} else {
			c.at += 2
		}
	case (c.hash || c.textBlock) && (c.has(`"""`) || c.has(`'''`) && c.hash):
		c.skip(c.stringEnd(c.in[c.at:c.at+3]), c.strings)
	case c.raw && c.has(`R"`) && (!c.afterWord() || c.charPrefix()):
		c.rawString()
	case quote == '\'' && c.raw && c.afterWord() && !c.charPrefix():
		c.at++ // a digit separator
	case quote == '"' || quote == '\'':
		c.skip(c.stringEnd(string(quote)), c.strings && !c.hash)
	case quote == '`' && c.template:
		c.at = c.templateEnd(c.at + 1)
	case quote == '/' && c.template && c.regexCanStart():
		c.at = c.regexEnd()
	default:
		c.at++
	}
}

// stringEnd finds the end of a string. One with a single quote ends with its line at the
// latest, so that a mistake here cannot spread.
func (c *scanner) stringEnd(quote string) int {
	for i := c.at + len(quote); i < len(c.in); i++ {
		switch {
		case c.in[i] == '\\':
			i++
			if i+1 < len(c.in) && c.in[i] == '\r' && c.in[i+1] == '\n' {
				i++
			}
		case strings.HasPrefix(c.in[i:], quote):
			return i + len(quote)
		case c.in[i] == '\n' && len(quote) == 1:
			return i
		}
	}
	return len(c.in)
}

func (c *scanner) afterWord() bool { return c.at > 0 && isWord(rune(c.in[c.at-1])) }

// charPrefix reports whether the quote follows u8, u, U or L, as in L'a'.
func (c *scanner) charPrefix() bool {
	before := c.in[:c.at]
	word := before[strings.LastIndexFunc(before, func(r rune) bool { return !isWord(r) })+1:]
	return word == "u8" || word == "u" || word == "U" || word == "L"
}

func (c *scanner) rawString() {
	open := strings.IndexAny(c.in[c.at+2:], "( )\\\t\v\f\n\"") + 2
	if open < 2 || open > 18 || c.in[c.at+open] != '(' {
		c.at += 2
		return
	}
	end := c.find(")"+c.in[c.at+2:c.at+open]+`"`, c.at+open)
	if end < 0 {
		end = len(c.in)
	}
	c.skip(end, c.strings)
}

// templateEnd finds the end of a JavaScript template string, which can hold code that
// holds template strings.
func (c *scanner) templateEnd(i int) int {
	for ; i < len(c.in); i++ {
		switch {
		case c.in[i] == '\\':
			i++
		case c.in[i] == '`':
			return i + 1
		case strings.HasPrefix(c.in[i:], "${"):
			depth := 1
			for i += 2; i < len(c.in) && depth > 0; i++ {
				switch c.in[i] {
				case '{':
					depth++
				case '}':
					depth--
				case '`':
					i = c.templateEnd(i+1) - 1
				}
			}
			i--
		}
	}
	return len(c.in)
}

var beforeRegex = regexp.MustCompile(`(?:^|[(,=:\[!&|?{};+\-*%<>~^}]|\b(?:return|typeof|case|in|of|delete|void|throw|new|else|do|instanceof))\s*$`)

// regexCanStart tells a regular expression from a division by what stands before it.
func (c *scanner) regexCanStart() bool {
	return beforeRegex.Match(c.out[max(0, c.at-200):c.at]) && c.regexEnd() > c.at+1
}

func (c *scanner) regexEnd() int {
	class := false
	for i := c.at + 1; i < len(c.in) && c.in[i] != '\n'; i++ {
		switch c.in[i] {
		case '\\':
			i++
		case '[':
			class = true
		case ']':
			class = false
		case '/':
			if !class {
				return i + 1
			}
		}
	}
	return c.at + 1
}

var (
	cCode    = syntax{lineEnds: "\n", strings: true}
	cppCode  = syntax{lineEnds: "\n", strings: true, raw: true}
	javaCode = syntax{lineEnds: "\r\n", strings: true, textBlock: true}
	jsCode   = syntax{lineEnds: "\r\n", template: true} // strings stay: fs['readFileSync'] is code
	pyCode   = syntax{lineEnds: "\r\n", hash: true, strings: true}
)
