package harness

import (
	"regexp"
	"strconv"
	"strings"
)

var (
	cppPrelude     = template("cpp/prelude.cpp")
	cppTree        = template("cpp/tree.cpp")
	cppList        = template("cpp/list.cpp")
	cppRuntime     = template("cpp/runtime.cpp")
	cppTreeRuntime = template("cpp/tree_runtime.cpp")
	cppListRuntime = template("cpp/list_runtime.cpp")
	cppOneArg      = template("cpp/one_arg.cpp")
	cppManyArgs    = template("cpp/many_args.cpp")
)

// fastHeader is compiled in advance (see prepare-languages.sh). g++ uses the compiled
// form only if this is the first #include of the file.
const fastHeader = "#include <bits/stdc++.h>\n"

var cppScalars = map[string]string{
	"int":      "int",
	"long":     "long long",
	"double":   "double",
	"bool":     "bool",
	"char":     "char",
	"string":   "std::string",
	"TreeNode": "TreeNode*",
	"ListNode": "ListNode*",
}

func (b *builder) cppType(ioType string) string {
	scalar := func(base string) string {
		t, ok := cppScalars[base]
		if !ok {
			b.unsupported(ioType)
		}
		return t
	}
	if t, ok := cppScalars[ioType]; ok {
		return t
	}
	if base, ok := strings.CutSuffix(ioType, "[][]"); ok {
		return "std::vector<std::vector<" + scalar(base) + ">>"
	}
	if base, ok := strings.CutSuffix(ioType, "[]"); ok {
		return "std::vector<" + scalar(base) + ">"
	}
	return "std::string"
}

// cppRead returns the expression that converts a parsed value to a type.
func (b *builder) cppRead(ioType, from string) string {
	if reader, ok := cReaders[ioType]; ok {
		return reader + "(" + from + ")"
	}
	if base, ok := strings.CutSuffix(ioType, "[][]"); ok {
		return "_zap_as_vec2d<" + b.cppType(base) + ">(" + from + ", [](const _ZapVal& v) { return " + b.cppRead(base, "v") + "; })"
	}
	if base, ok := strings.CutSuffix(ioType, "[]"); ok {
		return "_zap_as_vec<" + b.cppType(base) + ">(" + from + ", [](const _ZapVal& v) { return " + b.cppRead(base, "v") + "; })"
	}
	return "_zap_as_str(" + from + ")"
}

func (b *builder) cppPrint(v, ioType, format string) string {
	lines := strconv.FormatBool(format == "LINES")
	switch ioType {
	case "TreeNode":
		return "    _zap_print_tree(" + v + ");\n"
	case "ListNode":
		return "    _zap_print_list(" + v + ");\n"
	case "bool":
		return "    std::cout << (" + v + ` ? "true" : "false") << "\n";` + "\n"
	}
	if base, ok := strings.CutSuffix(ioType, "[][]"); ok {
		return "    _zap_print_vec2d(" + v + ", " + lines + ", [](const " + b.cppType(base) + "& x) { _zap_print_elem_" + base + "(x); });\n"
	}
	if base, ok := strings.CutSuffix(ioType, "[]"); ok {
		return "    _zap_print_vec(" + v + ", " + lines + ", [](const " + b.cppType(base) + "& x) { _zap_print_elem_" + base + "(x); });\n"
	}
	return "    std::cout << " + v + ` << "\n";` + "\n"
}

func wrapCpp(b *builder, source string, schema *Schema) bool {
	if hasMain(source, cppCode) || !strings.Contains(source, "class Solution") {
		return false
	}
	s := schema
	if s == nil {
		if s = guessCppSchema(source); s == nil {
			return false
		}
	}
	code := stripCComments(source)
	tree := needsNode("TreeNode", s, source, cppDefinesTree.MatchString(code))
	list := needsNode("ListNode", s, source, cppDefinesList.MatchString(code))

	if fastHeaderIsSafe(source) {
		b.wrapper(fastHeader)
	}
	b.wrapper(cppPrelude)
	if tree {
		b.wrapper(cppTree)
	}
	if list {
		b.wrapper(cppList)
	}
	b.student(source, 1)
	b.wrapper(cppRuntime)
	if tree || s.uses("TreeNode") {
		b.wrapper(cppTreeRuntime)
	}
	if list || s.uses("ListNode") {
		b.wrapper(cppListRuntime)
	}

	b.wrapper("\nint main() {\n" +
		"    std::ios::sync_with_stdio(false);\n" +
		"    std::cin.tie(nullptr);\n" +
		"    std::string _raw((std::istreambuf_iterator<char>(std::cin)), std::istreambuf_iterator<char>());\n" +
		"    Solution _sol;\n")
	var args []string
	if len(s.Params) > 0 {
		b.readRoot(schema, len(s.Params), "    size_t _pos = 0;\n    _ZapVal _root = _zap_parse_val(_raw, _pos);\n", cppOneArg, cppManyArgs)
		for i, p := range s.Params {
			v := "_arg" + strconv.Itoa(i)
			b.wrapper("    " + b.cppType(p.Type) + " " + v + " = " + b.cppRead(p.Type, "_root.arr["+strconv.Itoa(i)+"]") + ";\n")
			args = append(args, v)
		}
	}
	call := "_sol." + s.MethodName + "(" + strings.Join(args, ", ") + ");\n"
	switch s.ReturnType {
	case "void_stdout":
		b.wrapper("    " + call)
	case "void_inplace":
		b.wrapper("    " + call)
		if len(args) > 0 {
			i := s.mutated()
			b.wrapper(b.cppPrint(args[i], s.Params[i].Type, s.OutputFormat))
		}
	default:
		b.wrapper("    auto _res = " + call)
		b.wrapper(b.cppPrint("_res", s.ReturnType, s.OutputFormat))
	}
	b.wrapper("    return 0;\n}\n")
	return true
}

var (
	cppIncludesAll = regexp.MustCompile(`(?m)^[ \t]*#[ \t]*include[ \t]*<bits/stdc\+\+\.h>`)
	cppCondition   = regexp.MustCompile(`(?m)^[ \t]*#[ \t]*if`)
	cppToken       = regexp.MustCompile(`(?m)^[ \t]*#(?:.*\\\r?\n)*.*|[A-Za-z_][A-Za-z0-9_]*|->|::|[^\s\w]`)
	cppName        = regexp.MustCompile(`^[A-Za-z_]`)
	cppInclude     = regexp.MustCompile(`^[ \t]*#[ \t]*include`)

	// Names that the full header adds to those of cppPrelude, made by testdata/cpp_names.sh.
	cppNewNames  = wordSet(template("cpp/new_names.txt"))
	cppNewMacros = wordSet(template("cpp/new_macros.txt"))

	// Words before a name that do not declare it.
	cppNotTypes = wordSet("return else case new delete throw goto using in and or not co_return typename namespace")
)

func wordSet(text string) map[string]bool {
	set := map[string]bool{}
	for _, word := range strings.Fields(text) {
		set[word] = true
	}
	return set
}

// fastHeaderIsSafe reports whether the source means the same with the full header as
// with cppPrelude alone. The wrapper has "using namespace std", so a student's global
// variable "norm" would clash with std::norm, and code that uses std::list without
// including it would start to compile. If one of the additional names appears and is not
// clearly the student's own local name, the answer is no: slower, but as before.
func fastHeaderIsSafe(source string) bool {
	code := blank(source, cppCode)
	if cppIncludesAll.MatchString(code) && !cppCondition.MatchString(code) {
		return true
	}
	declared, used := map[string]bool{}, map[string]bool{}
	depth := 0
	tokens := cppToken.FindAllString(code, -1)
	for i, token := range tokens {
		if strings.HasPrefix(strings.TrimLeft(token, " \t"), "#") {
			if !cppInclude.MatchString(token) && hasNewName(token) {
				return false
			}
			continue
		}
		before, after := "", ""
		if i > 0 {
			before = tokens[i-1]
		}
		if i+1 < len(tokens) {
			after = tokens[i+1]
		}
		switch {
		case token == "{" || token == "(":
			depth++
		case token == "}" || token == ")":
			if depth--; depth < 0 {
				return false
			}
		case token == "namespace" && before != "using":
			return false
		case cppNewMacros[token]:
			return false
		case !cppNewNames[token] || before == "." || before == "->":
		case depth == 0:
			return false
		case declares(before, after):
			declared[token] = true
		default:
			used[token] = true
		}
	}
	for name := range used {
		if !declared[name] {
			return false
		}
	}
	return depth == 0
}

func hasNewName(directive string) bool {
	for _, word := range cppToken.FindAllString(strings.Replace(directive, "#", " ", 1), -1) {
		if cppNewNames[word] || cppNewMacros[word] {
			return true
		}
	}
	return false
}

// declares recognises "int name =", "vector<int> name;" and similar.
func declares(before, after string) bool {
	return (cppName.MatchString(before) && !cppNotTypes[before] || before == ">" || before == "*" || before == "&") &&
		strings.Contains("=;,)({:[", after) && after != ""
}
