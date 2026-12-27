package harness

import (
	"regexp"
	"strconv"
	"strings"
)

var (
	cPrelude       = template("c/prelude.c")
	cTree          = template("c/tree.c")
	cList          = template("c/list.c")
	cRuntime       = template("c/runtime.c")
	cTreeRuntime   = template("c/tree_runtime.c")
	cListRuntime   = template("c/list_runtime.c")
	cOneArg        = template("c/one_arg.c")
	cManyArgs      = template("c/many_args.c")
	cMain          = regexp.MustCompile(wordStart + `main(?:` + ws + `|\\\r?\n)*\(`)
	cDefinesTree   = regexp.MustCompile(wordStart + `struct` + ws + `+TreeNode` + ws + `*\{`)
	cDefinesList   = regexp.MustCompile(wordStart + `struct` + ws + `+ListNode` + ws + `*\{`)
	cppDefinesTree = regexp.MustCompile(wordStart + `(?:struct|class)` + ws + `+TreeNode` + ws + `*\{`)
	cppDefinesList = regexp.MustCompile(wordStart + `(?:struct|class)` + ws + `+ListNode` + ws + `*\{`)
)

// hasMain reports whether C or C++ source is a complete program. The word main must be
// code: not part of a comment, a string, or a name such as domain.
func hasMain(source string, s syntax) bool {
	return (strings.Contains(source, "int main") || strings.Contains(source, "main(")) && cMain.MatchString(blank(source, s))
}

var cBaseTypes = map[string]string{
	"int":      "int",
	"long":     "long long",
	"double":   "double",
	"bool":     "bool",
	"char":     "char",
	"string":   "char*",
	"TreeNode": "struct TreeNode*",
	"ListNode": "struct ListNode*",
}

func (b *builder) cBaseType(ioType string) string {
	t, ok := cBaseTypes[ioType]
	if !ok {
		b.unsupported(ioType)
	}
	return t
}

var cReaders = map[string]string{
	"int": "_zap_as_int", "long": "_zap_as_long", "double": "_zap_as_double", "bool": "_zap_as_bool", "char": "_zap_as_char",
	"string": "_zap_as_str", "TreeNode": "_zap_build_tree", "ListNode": "_zap_build_list",
}

// cReadArg writes the statements that read one parameter and returns the arguments it
// becomes in the call: an array is followed by its sizes.
func (b *builder) cReadArg(i int, ioType string) []string {
	from := "_root.arr[" + strconv.Itoa(i) + "]"
	v := "_arg" + strconv.Itoa(i)
	size, cols := v+"_sz", v+"_csz"
	if reader, ok := cReaders[ioType]; ok {
		b.wrapper("    " + cBaseTypes[ioType] + " " + v + " = " + reader + "(" + from + ");\n")
		return []string{v}
	}
	if ioType == "char[]" {
		b.wrapper("    int " + size + " = 0;\n")
		b.wrapper("    char* " + v + " = _zap_as_char_arr(" + from + ", &" + size + ");\n")
		return []string{v, size}
	}
	if base, ok := strings.CutSuffix(ioType, "[][]"); ok {
		b.wrapper("    int " + size + " = 0;\n")
		b.wrapper("    int* " + cols + " = NULL;\n")
		b.wrapper("    " + b.cBaseType(base) + "** " + v + " = _zap_as_2d_" + base + "(" + from + ", &" + size + ", &" + cols + ");\n")
		return []string{v, size, cols}
	}
	if base, ok := strings.CutSuffix(ioType, "[]"); ok {
		b.wrapper("    int " + size + " = 0;\n")
		b.wrapper("    " + b.cBaseType(base) + "* " + v + " = _zap_as_arr_" + base + "(" + from + ", &" + size + ");\n")
		return []string{v, size}
	}
	return nil
}

func cPrint(v, ioType, size, cols, format string) string {
	lines := "0"
	if format == "LINES" {
		lines = "1"
	}
	switch ioType {
	case "int":
		return `    printf("%d\n", ` + v + ");\n"
	case "long":
		return `    printf("%lld\n", ` + v + ");\n"
	case "double":
		return `    printf("%g\n", ` + v + ");\n"
	case "bool":
		return `    printf("%s\n", ` + v + ` ? "true" : "false");` + "\n"
	case "char":
		return `    printf("%c\n", ` + v + ");\n"
	case "string":
		return `    printf("%s\n", ` + v + " ? " + v + ` : "");` + "\n"
	case "TreeNode":
		return "    _zap_print_tree(" + v + ");\n"
	case "ListNode":
		return "    _zap_print_list(" + v + ");\n"
	}
	if base, ok := strings.CutSuffix(ioType, "[][]"); ok {
		return "    _zap_print_2d_" + base + "(" + v + ", " + size + ", " + cols + ");\n"
	}
	if base, ok := strings.CutSuffix(ioType, "[]"); ok {
		return "    _zap_print_arr_" + base + "(" + v + ", " + size + ", " + lines + ");\n"
	}
	return ""
}

func wrapC(b *builder, source string, schema *Schema) bool {
	if hasMain(source, cCode) {
		return false
	}
	s := schema
	if s == nil {
		if s = guessCSchema(source); s == nil {
			return false
		}
	}
	code := stripCComments(source)
	tree := needsNode("TreeNode", s, source, cDefinesTree.MatchString(code))
	list := needsNode("ListNode", s, source, cDefinesList.MatchString(code))

	b.wrapper(cPrelude)
	if tree {
		b.wrapper(cTree)
	}
	if list {
		b.wrapper(cList)
	}
	b.student(source, 1)
	b.wrapper(cRuntime)
	if tree || s.uses("TreeNode") {
		b.wrapper(cTreeRuntime)
	}
	if list || s.uses("ListNode") {
		b.wrapper(cListRuntime)
	}

	b.wrapper("\nint main(void) {\n    char* _raw = _zap_read_all();\n")
	var args []string
	if len(s.Params) > 0 {
		b.readRoot(schema, len(s.Params), "    size_t _pos = 0;\n    _ZVal _root = _zap_parse_val(_raw, &_pos);\n", cOneArg, cManyArgs)
		for i, p := range s.Params {
			args = append(args, b.cReadArg(i, p.Type)...)
		}
	}
	call := func(extra ...string) string {
		return s.MethodName + "(" + strings.Join(append(args, extra...), ", ") + ");\n"
	}
	ret := s.ReturnType
	print := cPrint("_res", ret, "_retSize", "NULL", s.OutputFormat)
	if ret == "void_stdout" {
		b.wrapper("    " + call())
	} else if ret == "void_inplace" && len(s.Params) > 0 {
		b.wrapper("    " + call())
		i := s.mutated()
		v := "_arg" + strconv.Itoa(i)
		b.wrapper(cPrint(v, s.Params[i].Type, v+"_sz", v+"_csz", s.OutputFormat))
	} else if base, ok := strings.CutSuffix(ret, "[][]"); ok {
		b.wrapper("    int _retSize = 0; int* _retColSizes = NULL;\n")
		b.wrapper("    " + b.cBaseType(base) + "** _res = " + call("&_retSize", "&_retColSizes"))
		b.wrapper(cPrint("_res", ret, "_retSize", "_retColSizes", s.OutputFormat))
	} else if base, ok := strings.CutSuffix(ret, "[]"); ok {
		b.wrapper("    int _retSize = 0;\n")
		b.wrapper("    " + b.cBaseType(base) + "* _res = " + call("&_retSize"))
		b.wrapper(print)
	} else {
		b.wrapper("    " + b.cBaseType(ret) + " _res = " + call())
		b.wrapper(print)
	}
	b.wrapper("    free(_raw);\n    return 0;\n}\n")
	return true
}

// readRoot writes the code that reads the input into _root. With a schema the input is
// one JSON list of all arguments. Without one it can also be one argument per line.
func (b *builder) readRoot(schema *Schema, params int, withSchema, oneArg, manyArgs string) {
	switch {
	case schema != nil:
		b.wrapper(withSchema)
	case params == 1:
		b.wrapper(oneArg)
	default:
		b.wrapper(strings.ReplaceAll(manyArgs, "__COUNT__", strconv.Itoa(params)))
	}
}

// mutated is the parameter that a void_inplace function changes.
func (s *Schema) mutated() int {
	if s.MutateParamIndex >= 0 && s.MutateParamIndex < len(s.Params) {
		return s.MutateParamIndex
	}
	return 0
}
