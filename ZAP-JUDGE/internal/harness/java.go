package harness

import (
	"regexp"
	"strconv"
	"strings"
)

var (
	javaDriver      = template("java/driver.java")
	javaTree        = template("java/tree.java")
	javaList        = template("java/list.java")
	javaMain        = regexp.MustCompile(wordStart + `void` + ws + `+main` + ws + `*\(`)
	javaImport      = regexp.MustCompile(`import` + ws + `+java\.util`)
	javaDefinesTree = regexp.MustCompile(wordStart + `class` + ws + `+TreeNode` + ws + `*\{`)
	javaDefinesList = regexp.MustCompile(wordStart + `class` + ws + `+ListNode` + ws + `*\{`)
)

func wrapJava(b *builder, source string, schema *Schema) bool {
	if !strings.Contains(source, "class Solution") {
		return false
	}
	code := blank(source, javaCode)
	if strings.Contains(source, "static void main") && javaMain.MatchString(code) {
		return false
	}
	// Before a class can be closed there must be a "}" to put the driver in front of.
	end := strings.LastIndex(source, "}")
	if !javaImport.MatchString(source) || !javaImport.MatchString(code) {
		b.wrapper("import java.util.*;\nimport java.io.*;\n\n")
	}
	if end < 0 {
		b.student(source, 1)
		return true
	}

	stripped := stripCComments(source)
	tree := needsNode("TreeNode", schema, source, javaDefinesTree.MatchString(stripped))
	list := needsNode("ListNode", schema, source, javaDefinesList.MatchString(stripped))

	s := Schema{OutputFormat: "JSON"}
	if schema != nil {
		s = *schema
	}
	var types []string
	for _, p := range s.Params {
		types = append(types, `"`+p.Type+`"`)
	}
	driver := javaDriver
	for _, value := range [][2]string{
		{"__HAS_SCHEMA__", strconv.FormatBool(schema != nil)},
		{"__METHOD_NAME__", quote(s.MethodName)},
		{"__PARAM_TYPES__", strings.Join(types, ", ")},
		{"__RETURN_TYPE__", quote(s.ReturnType)},
		{"__MUTATE_IDX__", strconv.Itoa(s.MutateParamIndex)},
		{"__OUTPUT_FORMAT__", quote(s.OutputFormat)},
	} {
		driver = strings.ReplaceAll(driver, value[0], value[1])
	}

	b.student(source[:end], 1)
	b.wrapper(driver)
	b.student(source[end:], 1+strings.Count(source[:end], "\n"))
	if tree {
		b.wrapper(javaTree)
	}
	if list {
		b.wrapper(javaList)
	}
	return true
}
