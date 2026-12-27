package harness

import (
	"regexp"
	"strings"
)

var (
	pyDriver      = template("python/driver.py")
	pyPrelude     = template("python/prelude.py")
	pyTree        = template("python/tree.py")
	pyList        = template("python/list.py")
	pyDefinesTree = regexp.MustCompile(wordStart + `class` + ws + `+TreeNode` + wordEnd)
	pyDefinesList = regexp.MustCompile(wordStart + `class` + ws + `+ListNode` + wordEnd)
	pyTyping      = regexp.MustCompile(wordStart + `(?:Optional|List)\[`)
	pySolution    = regexp.MustCompile(`class` + ws + `+Solution` + wordEnd)
	pyFunction    = regexp.MustCompile(`def` + ws + `+[a-zA-Z0-9_]+` + ws + `*\(`)
)

func wrapPython(b *builder, source string, s *Schema) bool {
	if checksMain(source) {
		code := blank(source, pyCode)
		if checksMain(code) || !pyOnlyDefines(code) {
			return false
		}
	}
	lines, numbers := fillEmptyFunctions(splitLines(source))
	source = strings.Join(lines, "\n")
	code := stripPyComments(source)

	tree := needsNode("TreeNode", s, source, pyDefinesTree.MatchString(code))
	list := needsNode("ListNode", s, source, pyDefinesList.MatchString(code))
	prelude := ""
	if tree || list || pyTyping.MatchString(code) {
		prelude = pyPrelude
		if tree {
			prelude += pyTree
		}
		if list {
			prelude += pyList
		}
	}

	b.wrapper(prelude)
	for i, line := range lines {
		if i > 0 {
			b.wrapper("\n")
		}
		if numbers[i] > 0 {
			b.student(line, numbers[i])
		} else {
			b.wrapper(line)
		}
	}
	// Without a function there is nothing to call: the code runs as it is.
	if all := prelude + source; pySolution.MatchString(all) || pyFunction.MatchString(all) {
		b.wrapper(strings.Replace(pyDriver, "__SCHEMA_JSON__", s.json("None"), 1))
	}
	return true
}

// checksMain reports whether Python is a complete program: if __name__ == "__main__".
func checksMain(code string) bool {
	return strings.Contains(code, "__name__") && strings.Contains(code, "__main__")
}

var pyDefinition = regexp.MustCompile(`^(?:\s.*|[)\]}][)\]},:\s]*|(?:async|def|class|from|import)\b[^;]*|@[^;]*|[A-Za-z_]\w*\s*(?::[^=(;]+)?=[^=(;][^(;]*|)$`)

// pyOnlyDefines reports whether the code, run by itself, prints nothing for certain:
// every line at the left margin belongs to an import, a class, a function or a constant.
func pyOnlyDefines(code string) bool {
	for _, line := range splitLines(code) {
		if !pyDefinition.MatchString(line) {
			return false
		}
	}
	return true
}

// fillEmptyFunctions adds "pass" to functions without a body, such as starter code that
// was not changed, so that they compile. It also returns the student's line number for
// every line, 0 for the added ones.
func fillEmptyFunctions(lines []string) (out []string, numbers []int) {
	for i := 0; i < len(lines); i++ {
		out, numbers = append(out, lines[i]), append(numbers, i+1)
		text := strip(lines[i])
		if !hasAnyPrefix(text, "def ", "async def ") || !strings.HasSuffix(text, ":") {
			continue
		}
		next := i + 1
		for next < len(lines) {
			if t := strip(lines[next]); t != "" && t[0] != '#' {
				break
			}
			next++
		}
		margin := indent(lines[i])
		if next < len(lines) && indent(lines[next]) > margin {
			continue
		}
		for i+1 < next {
			i++
			out, numbers = append(out, lines[i]), append(numbers, i+1)
		}
		out, numbers = append(out, strings.Repeat(" ", margin+4)+"pass"), append(numbers, 0)
	}
	return out, numbers
}
