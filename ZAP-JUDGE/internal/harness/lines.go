package harness

import (
	"regexp"
	"strconv"
	"strings"
)

// The file name of the source in each language, as it appears in error messages.
var files = map[string]string{
	"python": "solution.py", "node": "solution.js", "c": "solution.c", "cpp": "solution.cpp", "java": "Solution.java",
}

// Code is a program that is ready for language.Prepare.
type Code struct {
	Source string
	file   string
	lines  []int // the student's line for each line of Source, 0 for the wrapper's lines
}

var (
	place       = regexp.MustCompile(`(File ")?\b([\w.+-]+\.\w+)(:|", line )(\d+)`)
	sourceQuote = regexp.MustCompile(`^( *)(\d+)( \|)`) // "   12 |     int x" from gcc
	onLine      = regexp.MustCompile(`^(?:\w*Error: .*) on line (\d+)`)
)

// StudentLines changes the line numbers in an error message, which are those of the
// complete program, to those of the student's own source. Places in the wrapper are
// called "judge wrapper", so that nobody looks for them in their own code.
func (c *Code) StudentLines(message string) string {
	if c.lines == nil {
		return message
	}
	lines := strings.Split(message, "\n")
	inSource := false // whether gcc is now quoting the student's file, not a header
	for i, line := range lines {
		if m := sourceQuote.FindStringSubmatch(line); m != nil && inSource {
			if n := c.studentLine(m[2]); n > 0 {
				number := strconv.Itoa(n)
				pad := strings.Repeat(" ", max(0, len(m[1])+len(m[2])-len(number)))
				lines[i] = pad + number + line[len(m[1])+len(m[2]):]
			}
			continue
		}
		if m := onLine.FindStringSubmatchIndex(line); m != nil && c.file == files["python"] {
			if n := c.studentLine(line[m[2]:m[3]]); n > 0 {
				lines[i] = line[:m[2]] + strconv.Itoa(n) + line[m[3]:]
			}
			continue
		}
		lines[i] = place.ReplaceAllStringFunc(line, func(text string) string {
			m := place.FindStringSubmatch(text)
			if inSource = m[2] == c.file; !inSource {
				return text
			}
			if n := c.studentLine(m[4]); n > 0 {
				return m[1] + m[2] + m[3] + strconv.Itoa(n)
			}
			return m[1] + "judge wrapper" + m[3] + m[4]
		})
	}
	return strings.Join(lines, "\n")
}

func (c *Code) studentLine(number string) int {
	n, err := strconv.Atoi(number)
	if err != nil || n < 1 || n > len(c.lines) {
		return 0
	}
	return c.lines[n-1]
}
