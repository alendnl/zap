"""Asks the first executor (ZAP-BE) what it does, so that the Go tests can compare.

    python reference.py wrap  <file> <seed> <count>   generated programs: hashes
    python reference.py match <file> <seed> <count>   output comparisons: verdicts
    python reference.py table <file>                  the same for every pair of difficult texts
    python reference.py cases <file> <size>           programs to run, from cases.py; size of the big inputs
    python reference.py run   <file>                  runs them (Linux, in the image) and adds the results

A count of 0 writes only the hand-written programs. README.md has the commands that made the
committed files and the ones for a wide comparison. Set ZAP_BE to the backend's directory
if it is not next to ZAP-JUDGE. "wrap" and "cases" need the backend's Python packages.
"""
import gzip
import hashlib
import json
import os
import random
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, os.environ.get("ZAP_BE") or str(HERE.parents[3] / "ZAP-BE"))

from executor.core.harness import outputs_match, prepare_executable_code  # noqa: E402
from executor.judge.judge import JudgeEngine  # noqa: E402

LANGUAGES = ["python", "node", "c", "cpp", "java"]


def write(path, items):
    text = "".join(json.dumps(item, ensure_ascii=False, separators=(",", ":")) + "\n" for item in items).encode()
    Path(path).write_bytes(gzip.compress(text, mtime=0) if str(path).endswith(".gz") else text)
    print(path, os.path.getsize(path), "bytes")


# ---------------------------------------------------------------- generated programs

# Words that made the first executor take a function for a complete program, and what to
# write instead so that it does not. The Go version must then produce the same program.
HIDE = {
    "python": [("__main__", "__mqzn__")],
    "node": [("readFileSync", "readFileSqnc"), ("process.stdin", "process.stdqn")],
    "c": [("main", "mqzn")],
    "cpp": [("main", "mqzn")],
    "java": [("static void main", "static void mqzn"), ("java.util", "java.utqz")],
}
JS_RESERVED = set("""break case catch class const continue debugger default delete do else enum export extends false finally
for function if import in instanceof new null return super switch this throw true try typeof var void while with""".split())


def without_reserved(text):
    """Removes candidates such as (typeof for === 'function' ? for : null)."""
    def keep(m):
        parts = [p for p in m.group(1).split(" || ") if p == "null" or not is_reserved(re.match(r"\(typeof (\S+)", p).group(1))]
        return "targetFn = " + (" || ".join(parts) or "null") + ";"
    return re.sub(r"targetFn = ((?:\(typeof \S+ === 'function' \? \S+ : null\)(?: \|\| )?)+);", keep, text)


def is_reserved(name):
    return name in JS_RESERVED or name[0].isdigit()


def wrapped(language, source, schema):
    try:
        return prepare_executable_code(language, source, schema)
    except KeyError:
        return "error"


def hidden(language, source, schema, words):
    """The program without the words, which are put back afterwards."""
    for word, other in words:
        source = source.replace(word, other)
    program = wrapped(language, source, schema)
    if language == "node" and program != source:
        program = without_reserved(program)
    for word, other in words:
        program = program.replace(other, word)
    return program


def digest(text):
    return text if text == "error" else hashlib.sha256(text.encode()).hexdigest()[:16]


def wrap_case(language, source, schema, fixed=None):
    """fixed: None if unknown, else whether the Go version must differ on purpose."""
    case = {"l": language, "s": source, "schema": schema, "now": digest(wrapped(language, source, schema))}
    words = HIDE[language]
    # The two words for Java are independent: one of them can be real code.
    choices = [words] if language != "java" or fixed else [words, words[:1], words[1:], []]
    others = {digest(hidden(language, source, schema, choice)) for choice in choices} - {case["now"]}
    if others and fixed is not False:
        case["fixed"], case["sure"] = sorted(others), fixed is True
    assert not fixed or "fixed" in case, (language, source)
    return case


def starter(schema):
    from app.questions.models import IOSchema
    from app.questions.schema_utils import generate_starter_code
    return generate_starter_code(IOSchema(**schema))


def hand_written_wraps():
    from app.questions.schema_utils import SUPPORTED_IO_TYPES, SUPPORTED_RETURN_TYPES
    from programs import FIXED, STYLES
    io, returns = sorted(SUPPORTED_IO_TYPES), sorted(SUPPORTED_RETURN_TYPES)
    # Every type once as a parameter and once as a result, with the starter code.
    pairs = [(t, returns[i % len(returns)]) for i, t in enumerate(io)] + [(io[i * 7 % len(io)], t) for i, t in enumerate(returns)]
    for i, (param, ret) in enumerate(pairs):
        schema = {"methodName": "solve", "params": [{"name": "a", "type": param}], "returnType": ret, "outputFormat": ["JSON", "LINES"][i % 2]}
        for language, source in starter(schema).items():
            yield wrap_case(language, source, schema, False)
            if i % 4 == 0:
                yield wrap_case(language, source, None, False)
    for language, sources in STYLES.items():
        for source in sources:
            for schema in SCHEMAS:
                yield wrap_case(language, source, schema, False)
    for language, sources in FIXED.items():
        for source in sources:
            for schema in SCHEMAS[:3]:
                yield wrap_case(language, source, schema, True)


SCHEMAS = [
    None,
    {"mode": "FUNCTION", "methodName": "solve", "params": [{"name": "a", "type": "int"}, {"name": "b", "type": "string[]"}], "returnType": "int[]", "outputFormat": "LINES"},
    {"methodName": "solve", "params": [{"name": "root", "type": "TreeNode"}], "returnType": "void_inplace", "mutateParamIndex": 5},
    {},
    {"mode": "program", "methodName": "solve"},
    {"mode": "", "methodName": "", "params": [], "returnType": "", "outputFormat": "lines", "compareMode": "unordered"},
    # What the live executor passes today: names of enum members instead of their values.
    {"mode": "IOMode.PROGRAM", "methodName": "solve", "params": [], "returnType": "void_stdout", "mutateParamIndex": 0,
     "outputFormat": "OutputFormat.LINES", "compareMode": "CompareMode.EXACT"},
    {"methodName": "caf\u00e9_\U0001f600\"\\\n", "params": [{"name": "\u4f60", "type": "ListNode"}], "returnType": "ListNode"},
]


def generated_wraps(rng, count):
    from app.questions.schema_utils import SUPPORTED_IO_TYPES, SUPPORTED_RETURN_TYPES
    from programs import FIXED, STYLES
    io, returns = sorted(SUPPORTED_IO_TYPES), sorted(SUPPORTED_RETURN_TYPES)

    def schema():
        s = {"methodName": rng.choice(["solve", "twoSum", "domain", "main2"]),
             "params": [{"name": rng.choice("abcdefg") + str(i), "type": rng.choice(io)} for i in range(rng.choice([0, 1, 1, 2, 3, 5]))],
             "returnType": rng.choice(returns), "outputFormat": rng.choice(["JSON", "LINES"]),
             "compareMode": rng.choice(["EXACT", "UNORDERED", "FLOAT_1E6"])}
        if s["returnType"] == "void_inplace":
            s["mutateParamIndex"] = rng.randrange(max(1, len(s["params"])))
        return s

    if count:
        for param in io:  # every parameter type with every result type and format
            for ret in returns:
                for fmt in ("JSON", "LINES"):
                    s = {"methodName": "solve", "params": [{"name": "a", "type": param}], "returnType": ret, "outputFormat": fmt}
                    for language, source in starter(s).items():
                        yield wrap_case(language, source, s, False)
                        if fmt == "JSON":
                            yield wrap_case(language, source, None, False)
    pieces = {
        "": ["\n", "\n\n", "  ", "\t", "\r\n", "\r", "\f", "\v", "\x1c", "\x85", "\u2028", "\u00a0", "\u3000", "caf\u00e9", "\u4f60", "\U0001f600", "\u0301",
             "(", ")", "{", "}", "[", "]", ";", ",", "*", "&", "<", ">", "=", '"', "'", "\\", "\\\n", "a", "x1", "_", "0", "TreeNode", "ListNode",
             " TreeNode ", "class", "class TreeNode {", "class ListNode{", "struct TreeNode {", "struct ListNode\n{", "//", "/*", "*/", "// x\n", "/* y */"],
        "python": ["def ", "def f(x):", "\ndef g():\n", "async def h(a):", "class Solution:", "\n    def solve(self, a):\n        return a\n", "#", '"""', "'''", "__name__", "__main__",
                   'if __name__ == "__main__":', "Optional[", "List[", "pass", "\n    ", "\n        ", "lambda x: x"],
        "node": ["function ", "const ", "let ", "var ", "function f(a) {", "for", "return ", "`", "${", "/", "/[/*]/", "class Solution {", "solve(a) {", "readFileSync", "process.stdin", "=> ", "$x", "1"],
        "c": ["int ", "main", "main(", "int main", "domain(", "void ", "char* s", "int sSize", "int solve(int a, int* b, int bSize) {", "return 0; }", "struct TreeNode* f(", "long long", "if (x) {", "#define X ",
              "int** m, int mSize, int* mColSize", "int* returnSize", "double ", "const ", "static ", "unsigned "],
        "cpp": ["int ", "main", "main(", "int main", "domain(", "class Solution", "class Solution {", "public:", "vector<int>& a", "vector<vector<string>> f(", "const ", "std::", "string ", "auto ", "R\"(",
                ")\"", "1'000", "int solve(int a, string b) {", "};", "TreeNode* ", "template <typename T> ", "using namespace std;", "#include <list>\n", "void f(vector<char>& s) const {"],
        "java": ["static void main", "public static void main(String[] a) {", "class Solution", "class Solution {", "import java.util.*;", "import java.util.List;", "import  java . util", "public ", "int[] ", "\"\"\"", "void ", "List<Integer> "],
    }
    for _ in range(count):
        language = rng.choice(LANGUAGES)
        s = schema()
        kind = rng.random()
        if kind < 0.3:
            source = starter(s)[language]
        elif kind < 0.7:
            source = rng.choice(STYLES[language] + FIXED[language])
        else:
            source = "".join(rng.choice(pieces[language] + pieces[""]) + rng.choice(["", "", " ", "\n"]) for _ in range(rng.randrange(1, 60)))
        for _ in range(rng.choice([0, 1, 1, 2, 4])):  # insert, delete or repeat something
            at = rng.randrange(len(source) + 1)
            what = rng.random()
            if what < 0.6:
                source = source[:at] + rng.choice(pieces[language] + pieces[""]) + source[at:]
            elif what < 0.8:
                source = source[:at] + source[at + rng.randrange(20):]
            else:
                source = source[:at] + source[max(0, at - rng.randrange(40)):]
        if rng.random() < 0.1:
            source = source.replace("\n", "\r\n")
        if rng.random() < 0.05:
            source = source.replace("    ", "\t")
        yield wrap_case(language, source, rng.choice([s, s, s, None, rng.choice(SCHEMAS)]))


# ---------------------------------------------------------------- output comparisons

def match_case(actual, expected, mode):
    try:
        verdict = outputs_match(actual, expected, mode)
    except (OverflowError, RecursionError) as e:
        verdict = type(e).__name__
    return {"a": actual, "e": expected, "m": mode, "v": verdict, "n": JudgeEngine.normalize_output(actual)}


def match_table():
    """Every pair of the hand-written texts, one character each: 1 equal, 0 different, ! an error."""
    from programs import NASTY
    table = {"texts": NASTY, "normalized": [JudgeEngine.normalize_output(t) for t in NASTY]}
    for mode in ("EXACT", "UNORDERED", "FLOAT_1E6"):
        table[mode] = ["".join({True: "1", False: "0"}.get(match_case(a, b, mode)["v"], "!") for b in NASTY) for a in NASTY]
    return table


def generated_matches(rng, count):
    from programs import NASTY

    def number():
        return rng.choice([
            lambda: rng.randrange(-5, 6), lambda: rng.randrange(-10**6, 10**6), lambda: rng.choice([2**31 - 1, -2**31, 2**53 + 1, 2**63 - 1, 2**63, -2**63 - 1, 10**25, 10**16]),
            lambda: rng.uniform(-10, 10), lambda: rng.choice([0.1 + 0.2, 1e16, 1e-5, 1e-4, 1e22, 1.5e300, -0.0, 1e-7, 123456789.125, 2.5, float("nan"), float("inf")]),
            lambda: round(rng.uniform(-100, 100), rng.randrange(8))])()

    def text():
        return "".join(rng.choice(["a", "b", "Z", " ", ",", "\"", "\\", "\n", "\t", "é", "你", "😀", "[", "]", "'", "\x7f", "1", "true", "\u2028", "\x85", "\x1f"]) for _ in range(rng.randrange(5)))

    def value(depth=0):
        kind = rng.random()
        if depth < 3 and kind < 0.45:
            return [value(depth + 1) for _ in range(rng.randrange(5))]
        if depth < 3 and kind < 0.5:
            return {text(): value(depth + 1) for _ in range(rng.randrange(4))}
        return rng.choice([number, number, number, text, lambda: rng.choice([True, False, None])])()

    def show(v):
        style = rng.randrange(8)
        if style == 0 and isinstance(v, list):
            return rng.choice([" ", "\n", ", ", "\r\n"]).join(show(x) for x in v)
        if style == 1:
            return str(v)
        if style == 2:
            return json.dumps(v, ensure_ascii=False, indent=rng.choice([None, 1]))
        if style == 3:
            return json.dumps(v, separators=(",", ":"))
        if style == 4 and isinstance(v, float):
            return "%g" % v
        return json.dumps(v)

    def change(v):
        kind = rng.random()
        if isinstance(v, list) and v and kind < 0.7:
            v = list(v)
            if kind < 0.35:
                rng.shuffle(v)
            else:
                i = rng.randrange(len(v))
                v[i] = change(v[i])
            return v
        if isinstance(v, bool):
            return rng.choice([not v, int(v), str(v)])
        if isinstance(v, (int, float)) and v == v and abs(v) < 1e300:
            return rng.choice([float(v), v + 1, v * (1 + 9e-7), v * (1 + 1.1e-6), v + 9e-7, v + 1.1e-6, str(v), -v])
        return rng.choice([v, v, value()])

    def scratch(s):
        for _ in range(rng.choice([0, 0, 0, 1, 2])):
            at = rng.randrange(len(s) + 1)
            s = rng.choice([s[:at] + rng.choice([" ", "\n", ",", "\"", "[", "]", "0", ".", "-", "_", "e", "\r", "\x0b", "\u3000", "\\u00e9", "\\ud83d\\ude00", "\\ud800", "٣", "/", "x"]) + s[at:], s[:at] + s[at + 1:]])
        return s

    for _ in range(count):
        if rng.random() < 0.05:
            a, b = rng.choice(NASTY), rng.choice(NASTY)
        else:
            v = value()
            a, b = show(v), show(v if rng.random() < 0.4 else change(v))
        yield match_case(scratch(a), scratch(b), rng.choice(["EXACT", "UNORDERED", "FLOAT_1E6"]))


# ---------------------------------------------------------------- programs to run

def run_cases(path):
    from executor.core.runner import ExecutionLimits
    from executor.languages import get_runner
    from concurrent.futures import ThreadPoolExecutor
    data = Path(path).read_bytes()
    cases = [json.loads(line) for line in (gzip.decompress(data) if path.endswith(".gz") else data).decode().split("\n") if line]

    def run(numbered):
        i, case = numbered
        tests = [{"id": str(j), "input": t["in"], "expectedOutput": t["want"]} for j, t in enumerate(case["tests"])]
        try:
            result = JudgeEngine().judge(get_runner(case["l"]), case["s"], tests, ExecutionLimits(timeout_seconds=20), f"ref-{i}",
                                         parallel=False, io_schema=case["schema"])
        except KeyError:
            case["error"] = "error"
            return case
        if result.verdict == "COMPILE_ERROR":
            case["error"] = "compile error"
        for t, r in zip(case["tests"], result.test_results):
            t["status"] = r.status
            t["out"] = r.actual_output if len(r.actual_output) <= 100 else "sha:" + digest(r.actual_output)
        return case

    with ThreadPoolExecutor(int(os.environ.get("JOBS", "4"))) as pool:
        write(path, list(pool.map(run, enumerate(cases))))


def main():
    command, path = sys.argv[1:3]
    if command == "run":
        return run_cases(path)
    if command == "cases":
        from cases import cases
        return write(path, cases(int(sys.argv[3])))
    if command == "table":
        return write(path, [match_table()])
    seed, count = map(int, sys.argv[3:5])
    rng = random.Random(seed)
    if command == "wrap":
        items = list(hand_written_wraps()) + list(generated_wraps(rng, count))
    else:
        items = list(generated_matches(rng, count))
    seen, unique = set(), []
    for item in items:
        key = json.dumps(item)
        if key not in seen:
            seen.add(key)
            unique.append(item)
    write(path, unique)
    print(len(unique), "cases")


if __name__ == "__main__":
    main()
