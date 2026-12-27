package harness

import (
	"errors"
	"strconv"
	"strings"
	"testing"
)

var addOne = &Schema{MethodName: "solve", Params: []Param{{"a", "int"}}, ReturnType: "int"}

func wrap(t *testing.T, language, source string, s *Schema) *Code {
	t.Helper()
	code, err := Wrap(language, source, s)
	if err != nil {
		t.Fatal(err)
	}
	return code
}

func TestCompleteProgramIsNotChanged(t *testing.T) {
	for language := range files {
		source := "class Solution { int main = 1; }\r\n\t# def f(x):\f"
		if code := wrap(t, language, source, &Schema{Mode: "program"}); code.Source != source || code.StudentLines(files[language]+":1") != files[language]+":1" {
			t.Errorf("%s: %q", language, code.Source)
		}
	}
	if _, err := Wrap("cobol", "", nil); err == nil {
		t.Error("cobol")
	}
}

func TestUnsupportedType(t *testing.T) {
	for _, language := range []string{"c", "cpp"} {
		_, err := Wrap(language, "class Solution { public: int solve(int* a) { return 0; } };", &Schema{Params: []Param{{"a", "Integer[]"}}})
		if !errors.Is(err, ErrUnsupportedType) {
			t.Errorf("%s: %v", language, err)
		}
	}
}

func TestFastHeader(t *testing.T) {
	solution := func(before, body string) string {
		return before + "\nclass Solution {\npublic:\n    int solve(int a) { " + body + " }\n};\n"
	}
	for source, fast := range map[string]bool{
		solution("", "return a;"): true,
		solution("#include <vector>\nusing namespace std;", "return a;"):          true,
		solution("", "int index = a; index++; return index;"):                     true, // a local name hides any other
		solution("struct P { int time; };", "P p; p.time = a; return p.time;"):    true,
		solution("int f(int index) { return index; }", "return f(a);"):            true,
		solution("// a list of time and norm", `string s = "bitset"; return a;`):  true,
		solution("#include <bits/stdc++.h>\nint norm(int);", "bitset<9> b;"):      true, // everything is visible anyway
		solution("#include <bits/stdc++.h>\nusing namespace std;", "return a;"):   true,
		solution("#ifdef X\n#include <bits/stdc++.h>\n#endif\nint norm;", "a++;"): false,
		solution("int norm(int x) { return x; }", "return norm(a);"):              false, // clashes with std::norm
		solution("int index;", "return index;"):                                   false,
		solution("struct list {};", "return a;"):                                  false,
		solution("enum { red, any };", "return a;"):                               false,
		solution("namespace my { int index; }", "return a;"):                      false,
		solution("#define list 5", "return a;"):                                   false,
		solution("#define L list<int>", "return a;"):                              false,
		solution("", "int assert = a; return assert;"):                            false, // a macro
		solution("", "bitset<9> b; return a;"):                                    false, // did not compile before
		solution("#include <functional>", "function<int()> f; return a;"):         false,
		solution("", "return memcmp(&a, &a, 4);"):                                 false,
		solution("}", "return a;"):                                                false, // brackets do not match
	} {
		code := wrap(t, "cpp", source, addOne)
		if got := strings.HasPrefix(code.Source, fastHeader); got != fast {
			t.Errorf("fast = %v for\n%s", got, source)
		}
	}
}

func TestBlank(t *testing.T) {
	for _, c := range []struct {
		syntax   syntax
		in, want string
	}{
		{cCode, "a // b\nc /* d\ne */ f", "a     \nc     \n     f"},
		{cCode, `x = "/*" + '"' + "\"//"; y`, `x =      +     +       ; y`},
		{cCode, "a = 'b\nmain()", "a =   \nmain()"},
		{cCode, "a /* b", "a /* b"},
		{cppCode, `f(1'000, u8"x", L'"', 'a')`, `f(1'000, u8   , L   ,    )`},
		{cppCode, `R"x( )" main() )x" b`, `                   b`},
		{javaCode, "\"\"\"\n main( \"\n\"\"\"; b", "   \n        \n   ; b"},
		{jsCode, "a = '//' // b", "a = '//'     "},
		{jsCode, "a = /[/*]/ /* b */", "a = /[/*]/        "},
		{jsCode, "a = b / 2 // c / d", "a = b / 2         "},
		{jsCode, "`${`//${1}`} /* ` // b", "`${`//${1}`} /* `     "},
		{pyCode, "a = '#' # b\n\"\"\"c\n# d\"\"\"e", "a = '#'    \n    \n      e"},
		{pyCode, `a = "\"#" #b`, `a = "\"#"   `},
	} {
		if got := blank(c.in, c.syntax); got != c.want {
			t.Errorf("%q\ngot  %q\nwant %q", c.in, got, c.want)
		}
	}
}

func TestStudentLines(t *testing.T) {
	find := func(code *Code, text string) string {
		before, _, _ := strings.Cut(code.Source, text)
		return strconv.Itoa(1 + strings.Count(before, "\n"))
	}
	// "HERE" is on line 2, or on line 5 behind an empty function, of every source.
	for _, c := range []struct{ language, source, message, want string }{
		{"c", "int solve(int a) {\n  HERE\n}", "solution.c:N:3: error: x\n    N |   HERE\nsolution.c:900:1: note\n  900 | y", "solution.c:2:3: error: x\n" + strings.Repeat(" ", 6) + "2 |   HERE\njudge wrapper:900:1: note\n  900 | y"},
		{"cpp", "class Solution {\n  HERE\n};", "In file included from solution.cpp:N:\nvector.h:N:1: error\n  N | t", "In file included from solution.cpp:2:\nvector.h:N:1: error\n  N | t"},
		{"java", "class Solution {\n  HERE\n}", "Solution.java:N: error: x\n\tat Solution.solve(Solution.java:N)", "Solution.java:2: error: x\n\tat Solution.solve(Solution.java:2)"},
		{"node", "// TreeNode\nfunction f() { HERE }", "solution.js:N\n    at f (solution.js:N:16)\n    at _zapRun (solution.js:N0:9)", "solution.js:2\n    at f (solution.js:2:16)\n    at _zapRun (judge wrapper:N0:9)"},
		{"python", "def f(a: List[int]):\n    HERE", "  File \"solution.py\", line N, in f\n    x on line N\nIndentationError: expected x on line N", "  File \"solution.py\", line 2, in f\n    x on line N\nIndentationError: expected x on line 2"},
		{"python", "class Solution:\n    def g(self):\n\n    def f(self):\n        HERE", "File \"solution.py\", line N", "File \"solution.py\", line 5"},
	} {
		code := wrap(t, c.language, c.source, addOne)
		n := find(code, "HERE")
		got := code.StudentLines(strings.ReplaceAll(c.message, "N", n))
		if want := strings.ReplaceAll(c.want, "N", n); strings.ReplaceAll(got, " ", "") != strings.ReplaceAll(want, " ", "") {
			t.Errorf("%s, line %s\ngot  %q\nwant %q", c.language, n, got, want)
		}
	}
	// The closing brace after the Java driver keeps its number too.
	code := wrap(t, "java", "class Solution {\n}\n// last", addOne)
	if got := code.StudentLines("Solution.java:" + find(code, "// last")); got != "Solution.java:3" {
		t.Error(got)
	}
}
