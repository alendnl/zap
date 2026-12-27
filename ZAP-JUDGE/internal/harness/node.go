package harness

import (
	"regexp"
	"strings"
)

var (
	nodeDriver      = template("node/driver.js")
	nodeTree        = template("node/tree.js")
	nodeList        = template("node/list.js")
	nodeDefinesTree = regexp.MustCompile(wordStart + `(?:function|class)` + ws + `+TreeNode` + wordEnd)
	nodeDefinesList = regexp.MustCompile(wordStart + `(?:function|class)` + ws + `+ListNode` + wordEnd)
	nodeNames       = regexp.MustCompile(`(?:var|let|const|function)` + ws + `+([a-zA-Z0-9_$]+)`)

	// The driver's own names, and words that cannot be the name of a function. A comment
	// such as "a function for sorting" would put "typeof for" into the driver, which is
	// a syntax error.
	nodeNotNames = wordSet("require TreeNode ListNode _zapRun Solution " +
		"break case catch class const continue debugger default delete do else enum export extends false finally for function " +
		"if import in instanceof new null return super switch this throw true try typeof var void while with")
)

func wrapNode(b *builder, source string, s *Schema) bool {
	if readsInput(source) {
		code := blank(source, jsCode)
		if readsInput(code) || !nodeOnlyDefines(code) {
			return false
		}
	}
	stripped := stripCComments(source)
	prelude := ""
	if needsNode("TreeNode", s, source, nodeDefinesTree.MatchString(stripped)) {
		prelude += nodeTree
	}
	if needsNode("ListNode", s, source, nodeDefinesList.MatchString(stripped)) {
		prelude += nodeList
	}

	var candidates []string
	for _, m := range nodeNames.FindAllStringSubmatch(prelude+source, -1) {
		if name := m[1]; !nodeNotNames[name] && (name[0] < '0' || name[0] > '9') {
			candidates = append(candidates, "(typeof "+name+" === 'function' ? "+name+" : null)")
		}
	}
	driver := strings.ReplaceAll(nodeDriver, "__CANDIDATE_CHECK__", or(strings.Join(candidates, " || "), "null"))
	driver = strings.ReplaceAll(driver, "__SCHEMA_JSON__", s.json("null"))

	b.wrapper(prelude)
	b.student(source, 1)
	b.wrapper(driver)
	return true
}

// readsInput reports whether JavaScript is a complete program that reads its own input.
func readsInput(code string) bool {
	return strings.Contains(code, "readFileSync") || strings.Contains(code, "process.stdin")
}

var (
	nodeDefinition = regexp.MustCompile(`^(?:\s.*|[)\]};,\s]*|(?:async\s+)?(?:class|function)\b.*|(?:const|let|var)\s+[\w$]+\s*=\s*(?:async\s*)?(?:function\b.*|\([^()]*\)\s*=>.*|[\w$]+\s*=>.*|[^(]*)|module\.exports\s*=[^(]*|['"]use strict['"];?\s*)$`)
	nodeOneLine    = regexp.MustCompile(`\}[\s;]*[\w$(\[]`)
)

// nodeOnlyDefines reports whether the code, run by itself, prints nothing for certain:
// every line at the left margin belongs to a class or a function.
func nodeOnlyDefines(code string) bool {
	for line := range strings.SplitSeq(code, "\n") {
		if !nodeDefinition.MatchString(line) || !isSpaceAt(line) && nodeOneLine.MatchString(line) {
			return false
		}
	}
	return true
}

func isSpaceAt(line string) bool { return line == "" || line[0] == ' ' || line[0] == '\t' }
