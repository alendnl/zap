// Package harness turns a student's function into a complete program, and compares
// what the program printed with the expected answer.
//
//	code, err := harness.Wrap("cpp", source, schema)
//	program, err := runner.Prepare(ctx, "cpp", code.Source)
//	...
//	output, ok := harness.Output(result.Stdout) // not ok: a runtime error
//	passed := harness.Match(output, harness.Normalize(expected), schema.CompareMode)
//
// The generated program reads one test's input, calls the student's function and prints
// the result. The added code is in templates/. It is the same, byte for byte, as that of
// the first executor (ZAP-BE/executor/core/harness), because marks depend on it. The few
// deliberate differences are listed in the README.
package harness

import (
	"embed"
	"errors"
	"fmt"
	"strings"
)

//go:embed templates
var templates embed.FS

func template(name string) string {
	text, err := templates.ReadFile("templates/" + name)
	if err != nil {
		panic(err) // the file is part of the binary
	}
	return string(text)
}

// ErrUnsupportedType means that a question uses a type which the language's wrapper does
// not know, such as Integer[] in C. The question is at fault, not the student.
var ErrUnsupportedType = errors.New("type not supported in this language")

// Wrap returns the complete program for a student's source. A schema of nil means that
// the question has none; the types are then guessed from the source or at run time.
// Source that is already a complete program is returned unchanged.
func Wrap(language, source string, schema *Schema) (*Code, error) {
	file, ok := files[language]
	if !ok {
		return nil, fmt.Errorf("unknown language %q", language)
	}
	raw := &Code{Source: source}
	s := schema.normalize()
	if s != nil && s.Mode == "PROGRAM" {
		return raw, nil
	}
	b := &builder{}
	wrapped := false
	switch language {
	case "python":
		wrapped = wrapPython(b, source, s)
	case "node":
		wrapped = wrapNode(b, source, s)
	case "cpp":
		wrapped = wrapCpp(b, source, s)
	case "c":
		wrapped = wrapC(b, source, s)
	case "java":
		wrapped = wrapJava(b, source, s)
	}
	if b.err != nil {
		return nil, b.err
	}
	if !wrapped {
		return raw, nil
	}
	return &Code{Source: b.text.String(), file: file, lines: b.lines}, nil
}

// builder puts the program together and remembers which lines are the student's.
type builder struct {
	text  strings.Builder
	lines []int // the student's line for each line of text, 0 for the wrapper's lines
	err   error
}

func (b *builder) wrapper(text string) { b.add(text, 0) }

// student adds a part of the student's source that begins on the given line.
func (b *builder) student(text string, line int) { b.add(text, line) }

func (b *builder) add(text string, line int) {
	b.text.WriteString(text)
	if len(b.lines) == 0 {
		b.lines = append(b.lines, 0)
	}
	for {
		part, rest, more := strings.Cut(text, "\n")
		if last := len(b.lines) - 1; line > 0 && b.lines[last] == 0 && (part != "" || more) {
			b.lines[last] = line
		}
		if !more {
			return
		}
		b.lines = append(b.lines, 0)
		if line > 0 {
			line++
		}
		text = rest
	}
}

func (b *builder) unsupported(ioType string) {
	if b.err == nil {
		b.err = fmt.Errorf("%w: %q", ErrUnsupportedType, ioType)
	}
}

// needsNode reports whether the wrapper must define TreeNode or ListNode: the question or
// the source uses it and the source does not define it.
func needsNode(node string, s *Schema, source string, defined bool) bool {
	return !defined && (s.uses(node) || hasWord(source, node))
}
