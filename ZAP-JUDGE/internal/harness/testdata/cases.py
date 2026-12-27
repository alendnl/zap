"""Programs to run from start to finish: every type in every language, plus the backend's own tests."""
import json
import random
import sys

LANGUAGES = ["python", "node", "c", "cpp", "java"]
SCALARS = ["int", "Integer", "long", "double", "bool", "char", "string"]
INT = [2147483647, -2147483648, 0, 7]
LONG = [9223372036854775807, -9223372036854775808, 9007199254740993, -3]
DOUBLE = [2.5, -0.5, 0.0, 1e-07, 123456.789, 1234567.891, 1.2345678, 1e300, 1e16, 3, 0.1]
TEXT = ["hello", "", " a  b ", "a\"b\\c/d", "line\nbreak\ttab", "caf\u00e9 \u4f60\u597d", "\U0001f600", "true", "12", "[1,2]", "null", "a,b", "'q'"]
CHAR = ["a", " ", "\"", "\\", "\n", ",", "\u00e9", "\U0001f600", "0"]
VALUES = {"int": INT, "Integer": [5, None, -1], "long": LONG, "double": DOUBLE, "bool": [True, False], "char": CHAR, "string": TEXT}


def inputs(io_type, size):
    if io_type in VALUES:
        return VALUES[io_type]
    rng = random.Random(io_type)
    if io_type == "TreeNode":
        return [[1, 2, 3], [], [1], [1, None, 2, 3], [-5, None, -3, 2147483647, -2147483648], [1, 2, None, 3, None, 4], [0] * size]
    if io_type == "ListNode":
        return [[1, 2, 3], [], [-1], [2147483647, -2147483648], list(range(size))]
    base = io_type.removesuffix("[]").removesuffix("[]")
    some = VALUES[base]
    if io_type.endswith("[][]"):
        side = max(2, int(size ** 0.5))
        return [[some[:2], some[1:2]], [], [[]], [[], some[-1:], []], [some, some[::-1]], [[rng.choice(some) for _ in range(side)] for _ in range(side)]]
    return [some[:3], [], some[:1], some, [rng.choice(some) for _ in range(size)]]


# What a finished solution does instead of the starter code's body.
def echo(language, io_type):
    if language == "c":
        if io_type.endswith("[][]"):
            return "*returnSize = aSize; *returnColumnSizes = aColSize; return a;"
        if io_type.endswith("[]"):
            return "*returnSize = aSize; return a;"
    return "return a" if language == "python" else "return a;"


C_TYPES = {"int": "int", "Integer": "int", "long": "long long", "double": "double", "bool": "bool", "char": "char", "string": "char*"}


def reverse(language, base):
    return {
        "python": "a.reverse()",
        "node": "a.reverse();",
        "cpp": "reverse(a.begin(), a.end());",
        "c": f"for (int i = 0; i < aSize / 2; i++) {{ {C_TYPES[base]} t = a[i]; a[i] = a[aSize - 1 - i]; a[aSize - 1 - i] = t; }}",
        "java": "for (int i = 0; i < a.length / 2; i++) { var t = a[i]; a[i] = a[a.length - 1 - i]; a[a.length - 1 - i] = t; }",
    }[language]


def starter(schema, language):
    from app.questions.models import IOSchema
    from app.questions.schema_utils import generate_starter_code
    return generate_starter_code(IOSchema(**schema))[language]


def fill(source, body):
    """Puts the body in place of the starter code's comment and default result."""
    head, rest = source.split("Write your solution here\n")
    start = head.rindex("\n") + 1
    margin = head[start:].rstrip("/# ")
    close = "\n    }" if "Solution {" in head else "\n}" if "}" in rest else None
    return head[:start] + (margin or head[start:].rstrip().rstrip("/#")) + body + (("\n" + rest)[("\n" + rest).index(close):] if close else "\n")


def lines(value):
    if isinstance(value, list):
        return "\n".join(x if isinstance(x, str) else json.dumps(x, ensure_ascii=False) for x in value)
    return value if isinstance(value, str) else json.dumps(value)


def tests_for(io_type, size, output_format="JSON", change=lambda v: v):
    out = []
    for i, value in enumerate(inputs(io_type, size)):
        wanted = change(value)
        want = lines(wanted) if output_format == "LINES" or isinstance(wanted, str) else json.dumps(wanted, ensure_ascii=False)
        # json.dumps escapes everything outside ASCII, a teacher's editor does not.
        for ascii_only in ([True, False] if not json.dumps(value, ensure_ascii=False).isascii() else [False]):
            out.append({"in": json.dumps([value], ensure_ascii=ascii_only), "want": want})
    return out


def typed(size):
    from app.questions.schema_utils import SUPPORTED_IO_TYPES
    for i, io_type in enumerate(sorted(SUPPORTED_IO_TYPES)):
        fmt = ["JSON", "LINES"][i % 2]
        mode = "FLOAT_1E6" if "double" in io_type else ["EXACT", "UNORDERED"][i // 2 % 2]
        schema = {"methodName": "solve", "params": [{"name": "a", "type": io_type}], "returnType": io_type, "outputFormat": fmt, "compareMode": mode}
        base = io_type.removesuffix("[]")
        for language in LANGUAGES:
            source = starter(schema, language)
            tests = tests_for(io_type, size, fmt)
            yield language, source, schema, tests  # the starter code as it is
            yield language, fill(source, echo(language, io_type)), schema, tests
            yield language, fill(source, echo(language, io_type)), dict(schema, outputFormat=["LINES", "JSON"][i % 2], compareMode="EXACT"), tests
            # The same question without a schema.
            yield language, fill(source, echo(language, io_type)), None, [dict(t, **{"in": json.dumps(json.loads(t["in"])[0], ensure_ascii=False)}) for t in tests]
            if base in SCALARS and base != io_type:
                inplace = dict(schema, returnType="void_inplace", mutateParamIndex=0)
                yield language, fill(starter(inplace, language), reverse(language, base)), inplace, tests_for(io_type, size, fmt, lambda v: v[::-1])


INT_SCHEMA = {"methodName": "solve", "params": [{"name": "a", "type": "int"}], "returnType": "int"}
PRINT = {**INT_SCHEMA, "returnType": "void_stdout"}
TWO = {"methodName": "solve", "params": [{"name": "a", "type": "int[]"}, {"name": "k", "type": "int"}, {"name": "s", "type": "string"}], "returnType": "string"}
ONE = [{"in": "[41]", "want": "42"}, {"in": "[-1]", "want": "0"}]


def method(language, body, before="", after=""):
    """A solution with one int parameter called a."""
    if language == "python":
        return f"{before}class Solution:\n    def solve(self, a):\n        {body}\n{after}"
    if language == "node":
        return f"{before}class Solution {{\n    solve(a) {{\n        {body}\n    }}\n}}\n{after}"
    if language == "java":
        return f"{before}class Solution {{\n    public int solve(int a) {{\n        {body}\n    }}\n{after}}}\n"
    if language == "cpp":
        return f"{before}class Solution {{\npublic:\n    int solve(int a) {{\n        {body}\n    }}\n}};\n{after}"
    return f"{before}int solve(int a) {{\n    {body}\n}}\n{after}"


# Behaviour, one body per language: name -> (python, node, c, cpp, java).
BEHAVIOUR = {
    "own print": ('print("debug"); return a + 1', 'console.log("debug"); return a + 1;', 'printf("debug\\n"); return a + 1;', 'cout << "debug" << endl; return a + 1;', 'System.out.println("debug"); return a + 1;'),
    "own print, no line end": ('print("4", end=""); return 2', 'process.stdout.write("4"); return 2;', 'printf("4"); return 2;', 'cout << "4"; return 2;', 'System.out.print("4"); return 2;'),
    "prints to stderr": ('import sys; print("x", file=sys.stderr); return a + 1', 'console.error("x"); return a + 1;', 'fprintf(stderr, "x"); return a + 1;', 'cerr << "x"; return a + 1;', 'System.err.println("x"); return a + 1;'),
    "leaves early": ("import sys; sys.exit(0)", "process.exit(0);", "exit(0);", "exit(0);", "System.exit(0); return 0;"),
    "leaves early after a print": ("import os, sys; print(42); sys.stdout.flush(); os._exit(0)", "console.log(42); process.exit(0);", 'puts("42"); exit(0);', 'cout << 42 << endl; exit(0);', "System.out.println(42); System.exit(0); return 0;"),
    "leaves with an error after the right answer": ("print(a + 1); raise SystemExit(1)", "console.log(a + 1); process.exit(1);", 'printf("%d\\n", a + 1); exit(1);', "cout << a + 1 << endl; exit(1);", "System.out.println(a + 1); System.exit(1); return 0;"),
    "error": ("return a // 0", "return null.x;", "abort();", "throw 1;", "return a / 0;"),
    "reads the input again": ("import sys; return len(sys.stdin.read()) + a + 1", "return require('fs').readSync(0, Buffer.alloc(9)) + a + 1;", "return (getchar() == EOF ? 0 : 5) + a + 1;", "return (cin.get() == EOF ? 0 : 5) + a + 1;", "try { return System.in.read() + a + 2; } catch (Exception e) { return 0; }"),
}
FIXED = {
    "main in a comment": ("return a + 1  # if __name__ == '__main__':", "return a + 1; // readFileSync", "return a + 1; // int main()", "return a + 1; // int main()", "return a + 1; // public static void main(String[] args)"),
    "main in the name of a variable": ("import sys; mod = 'x'; return a + 1  # __main__, __name__", "let domain = a; return domain + 1; // process.stdin", "int mainValue = a + 1; return mainValue;", "int mainValue = a + 1; return mainValue;", 'String s = "static void main("; return a + 1;'),
}


def behaviour():
    for bodies in BEHAVIOUR.values():
        for language, body in zip(LANGUAGES, bodies):
            for schema in (INT_SCHEMA, PRINT):
                if language == "c" or schema is INT_SCHEMA:
                    yield language, method(language, body), schema, ONE
    # Names of the full C++ header, which the first executor did not include.
    for before, body in (("", "bitset<9> b; return a + 1;"), ("", "memset(&a, 0, 4); return a;"), ("#include <list>\n", "list<int> l{a + 1}; return l.front();"), ("struct any { int x; };\n", "any v{a + 1}; return v.x;"),
                         ("int index;\n", "index = a; return index + 1;"), ("#include <bits/stdc++.h>\nint norm(int x) { return x + 1; }\n", "return norm(a);"), ("#define time 1\n", "return a + time;"),
                         ("#define int long long\n#define pb push_back\n", "vector<int> v; v.pb(a + 1); return v[0];"), ("", "function<int(int)> f = [](int x) { return x + 1; }; return f(a);"),
                         ("#include <functional>\n", "function<int(int)> f = [&](int x) { return x > 1 ? f(x - 1) : 42; }; return a < 0 ? 0 : f(a);"),
                         ("struct Node { int index, time; };\nint get(Node n) { return n.index; }\n", "Node read{a + 1, 2}; int link = get(read); return link;"),
                         ("int pow(int x, int y) { return x + y; }\nvoid swap(int &x, int &y) { x = y; }\n", "int b = pow(a, 1); swap(a, b); return a;")):
        yield "cpp", method("cpp", body, before), INT_SCHEMA, ONE
    # An invalid character on stdout.
    for language, body in {"c": 'putchar(0xff); return a;', "cpp": "cout << (char)0xff; return a;", "python": 'import sys; sys.stdout.buffer.write(b"\\xff"); return a',
                           "node": "process.stdout.write(Buffer.from([255])); return a;", "java": "System.out.write(255); return a;"}.items():
        yield language, method(language, body), INT_SCHEMA, ONE
    # Helpers around the solution.
    around = {
        "python": ("import collections\nMOD = 7\ndef helper(x): return x\nclass Node:\n    pass\n", "\nclass Later:\n    pass\n"),
        "node": ("const helper = x => x;\nclass Node {}\n", "function later() {}\n"),
        "c": ("#include <string.h>\n#define ADD(x) ((x) + 1)\nstruct node { int v; };\nstatic int helper(int x) { return x; }\n", "int later(void) { return 0; }\n"),
        "cpp": ("#include <functional>\n#include <bits/stdc++.h>\n#define ll long long\ntemplate <class T> T helper(T x) { return x; }\nstruct Node { int index; };\n", "int later() { return 0; }\n"),
        "java": ("import java.util.stream.*;\nclass Node { int v; }\n", "    static class Later { }\n    private int helper() { return 1; }\n"),
    }
    for language, (before, after) in around.items():
        yield language, method(language, "return a + 1" + ("" if language == "python" else ";"), before, after), INT_SCHEMA, ONE
    yield "java", method("java", "return a + 1;") + "class Later { }\n", INT_SCHEMA, ONE
    yield "java", method("java", "return a + 1;", "import java.util.HashMap;\n"), INT_SCHEMA, ONE
    # Functions without a class, static methods, windows line ends, clashes with std names.
    bare = {"python": "def solve(a):\n\treturn a + 1\n", "node": "var solve = (a) => a + 1;", "java": "class Solution { static int solve(int a) { return a + 1; } }",
            "cpp": "int norm(int x) { return x + 1; }\nclass Solution { public: int solve(int a) { int index = norm(a); return index; } };",
            "c": "int helper(int x) { return x + 1; }\nint solve(int a) { return helper(a); }"}
    for language, source in bare.items():
        yield language, source, INT_SCHEMA, ONE
        yield language, source.replace("\n", "\r\n"), INT_SCHEMA, ONE
        yield language, source, None, [{"in": "41", "want": "42"}, {"in": "41\n", "want": "42"}, {"in": "abc", "want": "42"}, {"in": "", "want": ""}]
    # The input does not fit the question.
    for language in LANGUAGES:
        yield language, method(language, "return a + 1" + ("" if language == "python" else ";")), INT_SCHEMA, [
            {"in": text, "want": "42"} for text in ("", "41", "[]", "[41, 1]", '["41"]', "[41.0]", "[41", "x", "[null]", " [ 41 ] \n", "[4100000000]")]
    # Several arguments, with and without a schema.
    body = {"python": "return s + str(a[k])", "node": "return s + a[k];", "java": "return s + a[k];", "cpp": "return s + to_string(a[k]);",
            "c": 'char* r = malloc(99); sprintf(r, "%s%d", s, a[k]); return r;'}
    for language in LANGUAGES:
        source = fill(starter(TWO, language), body[language])
        yield language, source, TWO, [{"in": '[[5, 6, 7], 1, "x y"]', "want": "x y6"}, {"in": '[[-1], 0, ""]', "want": "-1"}, {"in": '[[1], 9, "z"]', "want": "?"}][:2 if language in ("c", "cpp") else 3]
        yield language, source, None, [{"in": '[5, 6, 7]\n1\n"x y"', "want": "x y6"}, {"in": '[[5, 6, 7], 1, "x y"]', "want": "x y6"}, {"in": "[5, 6]\r\n0\r\n\"q\"\r\n", "want": "q5"}]
    # Mixed results.
    mixed = {"methodName": "solve", "params": [{"name": "root", "type": "TreeNode"}], "returnType": "Object[]"}
    trees = [{"in": "[[1, 2, 3]]", "want": "[[1, 2, 3], 1, \"x\", null, true]"}, {"in": "[[]]", "want": "[]"}]
    yield "python", "class Solution:\n    def solve(self, root):\n        return [root, 1, 'x', None, True] if root else []", mixed, trees
    yield "node", "class Solution { solve(root) { return root ? [root, 1, 'x', null, true] : []; } }", mixed, trees
    yield "java", "class Solution { Object[] solve(TreeNode root) { return root == null ? new Object[0] : new Object[]{root, 1, \"x\", null, true}; } }", mixed, trees
    lists = {"methodName": "solve", "params": [{"name": "a", "type": "string[][]"}], "returnType": "string[][]", "outputFormat": "LINES"}
    yield "java", "import java.util.*;\nclass Solution { List<List<String>> solve(List<List<String>> a) { return a; } }", lists, tests_for("string[][]", 9)
    numbers = {"methodName": "solve", "params": [{"name": "a", "type": "double[]"}], "returnType": "double[]"}
    yield "java", "import java.util.*;\nclass Solution { List<Double> solve(List<Double> a) { return a; } }", numbers, tests_for("double[]", 9)
    special = {"methodName": "solve", "params": [], "returnType": "double[]", "compareMode": "FLOAT_1E6"}
    odd = [{"in": "[]", "want": "[NaN, Infinity, -0.0]"}, {"in": "", "want": "nan inf 0"}]
    yield "python", "def solve(): return [float('nan'), float('inf'), -0.0]", special, odd
    yield "node", "function solve() { return [NaN, Infinity, -0.0]; }", special, odd
    yield "java", "class Solution { double[] solve() { return new double[]{0.0 / 0, 1 / 0.0, -0.0}; } }", special, odd
    yield "cpp", "class Solution { public: vector<double> solve() { return {NAN, INFINITY, -0.0}; } };", special, odd
    yield "c", "double* solve(int* returnSize) { static double r[] = {NAN, INFINITY, -0.0}; *returnSize = 3; return r; }", special, odd


def fixed():
    """What the first executor judged wrongly: here the wanted answer counts."""
    for bodies in FIXED.values():
        for language, body in zip(LANGUAGES, bodies):
            yield language, method(language, body), INT_SCHEMA, ONE
    yield "c", "int domain(int x) { return x + 1; }\nint solve(int a) { return domain(a); }", INT_SCHEMA, ONE
    yield "c", "/* int main() {} */\nint solve(int a) { return a + 1; }", None, [{"in": "41", "want": "42"}]
    yield "node", method("node", "return a + 1;", "// a function for adding, not a function if\n"), INT_SCHEMA, ONE
    yield "java", method("java", "return a + 1;", "// import java.util.*;\n"), INT_SCHEMA, ONE
    yield "python", method("python", "return a + 1", "", "\n# if __name__ == '__main__':\n#     print(Solution().solve(1))\n"), INT_SCHEMA, ONE


def backend_tests():
    """Runs the backend's own tests and keeps every program they judge."""
    import pytest
    from executor.core.runner import ExecutionLimits
    from executor.judge.judge import JudgeEngine
    recorded, original = [], JudgeEngine.judge

    def judge(self, runner, source_code, test_cases, limits=None, io_schema=None, **kwargs):
        recorded.append((runner.language, source_code, io_schema, [{"in": t["input"], "want": t["expectedOutput"]} for t in test_cases]))
        return original(self, runner, source_code, test_cases, ExecutionLimits(timeout_seconds=20), io_schema=io_schema, **kwargs)

    JudgeEngine.judge = judge
    tests = sys.path[0] + "/tests/"
    code = pytest.main(["-q", "-p", "no:cacheprovider", tests + "test_harness.py", tests + "test_judge.py", tests + "test_submissions.py", "-k", "judge or harness or schema"])
    JudgeEngine.judge = original
    assert code == 0 and recorded
    return recorded


def cases(size):
    seen = set()
    for group, items in (("backend", backend_tests()), ("behaviour", behaviour()), ("fixed", fixed()), ("typed", typed(size))):
        for language, source, schema, tests in items:
            case = {"g": group, "l": language, "s": source, "schema": schema, "tests": tests}
            key = json.dumps(case)
            if key not in seen:
                seen.add(key)
                yield case
