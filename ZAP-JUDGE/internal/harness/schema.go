package harness

import (
	"regexp"
	"strconv"
	"strings"
)

// Schema says how a question's function is called. The names and values are those of
// ioSchema in the database. An empty field means the default.
type Schema struct {
	Mode             string  `json:"mode" bson:"mode"`             // FUNCTION (default) or PROGRAM
	MethodName       string  `json:"methodName" bson:"methodName"` // default: solve
	Params           []Param `json:"params" bson:"params"`
	ReturnType       string  `json:"returnType" bson:"returnType"` // default: void_stdout
	MutateParamIndex int     `json:"mutateParamIndex" bson:"mutateParamIndex"`
	OutputFormat     string  `json:"outputFormat" bson:"outputFormat"` // JSON (default) or LINES
	CompareMode      string  `json:"compareMode" bson:"compareMode"`   // see Match
}

type Param struct {
	Name string `json:"name" bson:"name"`
	Type string `json:"type" bson:"type"`
}

func (s *Schema) empty() bool {
	return s == nil || s.Params == nil && s.MutateParamIndex == 0 &&
		s.Mode+s.MethodName+s.ReturnType+s.OutputFormat+s.CompareMode == ""
}

// normalize fills in the defaults. The result is nil if there is no schema.
func (s *Schema) normalize() *Schema {
	if s.empty() {
		return nil
	}
	if strings.ToUpper(s.Mode) == "PROGRAM" {
		return &Schema{Mode: "PROGRAM"}
	}
	return &Schema{
		Mode:             "FUNCTION",
		MethodName:       or(s.MethodName, "solve"),
		Params:           s.Params,
		ReturnType:       or(s.ReturnType, "void_stdout"),
		MutateParamIndex: s.MutateParamIndex,
		OutputFormat:     strings.ToUpper(or(s.OutputFormat, "JSON")),
		CompareMode:      strings.ToUpper(or(s.CompareMode, "EXACT")),
	}
}

func or(value, fallback string) string {
	if value == "" {
		return fallback
	}
	return value
}

func (s *Schema) uses(ioType string) bool {
	if s == nil {
		return false
	}
	for _, p := range s.Params {
		if p.Type == ioType {
			return true
		}
	}
	return s.ReturnType == ioType
}

// json writes a normalized schema the way Python's json.dumps does.
func (s *Schema) json(none string) string {
	if s == nil {
		return none
	}
	var params []string
	for _, p := range s.Params {
		params = append(params, `{"name": `+quote(p.Name)+`, "type": `+quote(p.Type)+`}`)
	}
	return `{"mode": ` + quote(s.Mode) +
		`, "methodName": ` + quote(s.MethodName) +
		`, "params": [` + strings.Join(params, ", ") +
		`], "returnType": ` + quote(s.ReturnType) +
		`, "mutateParamIndex": ` + strconv.Itoa(s.MutateParamIndex) +
		`, "outputFormat": ` + quote(s.OutputFormat) +
		`, "compareMode": ` + quote(s.CompareMode) + `}`
}

// The rest guesses the schema of a C or C++ function from its first line, for questions
// without one.

const ident = `[A-Za-z_][A-Za-z0-9_]*`

var (
	spaces       = regexp.MustCompile(ws + `+`)
	star         = regexp.MustCompile(ws + `*\*` + ws + `*`)
	cppSolution  = regexp.MustCompile(wordStart + `class` + ws + `+Solution(?:[^\pL\pN_{][^{]*)?\{`)
	cppPublic    = regexp.MustCompile(wordStart + `public` + ws + `*:`)
	cppSignature = regexp.MustCompile(`([A-Za-z_][A-Za-z0-9_:<>*&` + wsChars + `]*?)` + ws + `+(` + ident + `)` + ws + `*\(([^)]*)\)` + ws + `*(?:const` + ws + `*)?\{`)
	cppParam     = regexp.MustCompile(`^(.*?)(` + ident + `)$`)
	cSignature   = regexp.MustCompile(`([A-Za-z_][A-Za-z0-9_*` + wsChars + `]*?)` + ws + `+(` + ident + `)` + ws + `*\(([^)]*)\)` + ws + `*\{`)
	cParam       = regexp.MustCompile(`^(.*?[*` + wsChars + `])(` + ident + `)$`)
)

var cppTypes = map[string]string{
	"int": "int", "long": "long", "long long": "long", "double": "double", "float": "double",
	"bool": "bool", "char": "char", "string": "string", "void": "void_stdout",
	"TreeNode*": "TreeNode", "TreeNode *": "TreeNode", "ListNode*": "ListNode", "ListNode *": "ListNode",
}

func guessCppType(raw string) string {
	t := strings.ReplaceAll(strings.ReplaceAll(raw, "&", ""), "const ", "")
	t = strings.ReplaceAll(strip(spaces.ReplaceAllString(t, " ")), "std::", "")
	if strings.HasPrefix(t, "vector<vector<") {
		return guessCppType(strip(cut(t, len("vector<vector<"), 2))) + "[][]"
	}
	if strings.HasPrefix(t, "vector<") {
		return guessCppType(strip(cut(t, len("vector<"), 1))) + "[]"
	}
	return or(cppTypes[t], "string")
}

func guessCppSchema(source string) *Schema {
	body := stripCComments(source)
	if at := cppSolution.FindStringIndex(body); at != nil {
		body = body[at[1]:]
	}
	if at := cppPublic.FindStringIndex(body); at != nil {
		body = body[at[1]:]
	}
	m := cppSignature.FindStringSubmatch(body)
	if m == nil {
		return nil
	}
	s := guessed(m[2], guessCppType(m[1]))
	if all := strip(m[3]); all != "" && all != "void" {
		for i, part := range strings.Split(m[3], ",") {
			part = strip(part)
			if part == "" {
				continue
			}
			ioType, name := part, "arg"+strconv.Itoa(i)
			if m := cppParam.FindStringSubmatch(part); m != nil {
				ioType, name = strip(m[1]), m[2]
			}
			s.Params = append(s.Params, Param{name, guessCppType(ioType)})
		}
	}
	s.guessInplace()
	return s
}

func guessed(method, returnType string) *Schema {
	return &Schema{Mode: "FUNCTION", MethodName: method, ReturnType: returnType, OutputFormat: "JSON", CompareMode: "EXACT"}
}

// A function that returns nothing and takes one array changes that array.
func (s *Schema) guessInplace() {
	if s.ReturnType == "void_stdout" && len(s.Params) == 1 && strings.HasSuffix(s.Params[0].Type, "[]") {
		s.ReturnType = "void_inplace"
	}
}

var cTypes = map[string]string{
	"char**": "string[]", "char*": "string",
	"long long**": "long[][]", "long long **": "long[][]", "long long*": "long[]", "long long *": "long[]",
	"int**": "int[][]", "int **": "int[][]", "int*": "int[]", "int *": "int[]",
	"double**": "double[][]", "double **": "double[][]", "double*": "double[]", "double *": "double[]",
	"bool*": "bool[]", "bool *": "bool[]",
	"int": "int", "long": "long", "long long": "long", "double": "double", "float": "double",
	"bool": "bool", "char": "char", "void": "void_stdout",
}

func guessCType(raw string) string {
	t := strip(spaces.ReplaceAllString(strings.ReplaceAll(raw, "const ", ""), " "))
	if strings.Contains(t, "TreeNode") {
		return "TreeNode"
	}
	if strings.Contains(t, "ListNode") {
		return "ListNode"
	}
	return or(cTypes[t], "int")
}

func guessCSchema(source string) *Schema {
	for _, m := range cSignature.FindAllStringSubmatch(stripCComments(source), -1) {
		if hasAnyPrefix(strip(m[1]), "if", "while", "for", "switch", "return", "else") || m[2] == "main" {
			continue
		}
		s := guessed(m[2], guessCType(m[1]))
		s.Params = guessCParams(m[3])
		s.guessInplace()
		return s
	}
	return nil
}

// guessCParams leaves out the sizes that follow an array, since the wrapper passes them.
func guessCParams(list string) []Param {
	var raw, params []Param
	for part := range strings.SplitSeq(list, ",") {
		if part = strip(part); part == "" || part == "void" {
			continue
		}
		p := Param{"arg" + strconv.Itoa(len(raw)), part}
		if m := cParam.FindStringSubmatch(part); m != nil {
			p = Param{m[2], strip(star.ReplaceAllString(m[1], "*"))}
		}
		raw = append(raw, p)
	}
	next := func(i int, name string) bool { return i+1 < len(raw) && raw[i+1].Name == name }
	for i := 0; i < len(raw); i++ {
		name := raw[i].Name
		if name == "returnSize" || name == "returnColumnSizes" {
			continue
		}
		ioType := guessCType(raw[i].Type)
		if ioType == "string" && next(i, name+"Size") {
			ioType = "char[]"
		}
		if strings.HasSuffix(ioType, "[]") && next(i, name+"Size") {
			i++
		}
		if strings.HasSuffix(ioType, "[][]") && next(i, name+"ColSize") {
			i++
		}
		params = append(params, Param{name, ioType})
	}
	return params
}

func hasAnyPrefix(s string, prefixes ...string) bool {
	for _, p := range prefixes {
		if strings.HasPrefix(s, p) {
			return true
		}
	}
	return false
}
