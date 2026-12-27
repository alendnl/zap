"""Runs the same programs through the plain compiler of the first executor and through this one,
and compares everything but the time. Each difference must be in KNOWN, with its reason. See README."""
import json, os, re, subprocess, sys, time, urllib.request

sys.path.insert(0, "/be")
from executor.compiler_runner import CompilerRunRequest, execute_compiler_run

URL = "http://127.0.0.1:8080"
LANGUAGES = ["python", "node", "java", "c", "cpp"]
C = "#include <stdio.h>\n#include <stdlib.h>\n#include <string.h>\n"
CPP = "#include <bits/stdc++.h>\nusing namespace std;\n"


def java(body, extra=""):
    return "import java.util.*;\nimport java.io.*;\npublic class Solution {\n%s\npublic static void main(String[] args) throws Exception {\n%s\n}\n}\n" % (extra, body)


# name: (input, python, node, java, c, cpp). None: does not apply.
CASES = {
    "adds two numbers": ("3 4\n",
        "a, b = map(int, input().split())\nprint(a + b)",
        "const [a, b] = require('fs').readFileSync(0, 'utf8').split(' ').map(Number);\nconsole.log(a + b);",
        java("Scanner s = new Scanner(System.in);\nSystem.out.println(s.nextInt() + s.nextInt());"),
        C + 'int main() { int a, b; scanf("%d %d", &a, &b); printf("%d\\n", a + b); }',
        CPP + "int main() { int a, b; cin >> a >> b; cout << a + b << endl; }"),
    "input line by line": ("one\ntwo\n\nfour",
        "import sys\nfor line in sys.stdin: print(repr(line))",
        "const r = require('readline').createInterface({input: process.stdin});\nr.on('line', l => console.log('[' + l + ']'));",
        java('BufferedReader r = new BufferedReader(new InputStreamReader(System.in));\nfor (String l; (l = r.readLine()) != null; ) System.out.println("[" + l + "]");'),
        C + 'int main() { char l[99]; while (fgets(l, 99, stdin)) printf("[%s]", l); }',
        CPP + 'int main() { string l; while (getline(cin, l)) cout << "[" << l << "]\\n"; }'),
    "input as events or bytes": ("a b\n",
        "import sys\nprint(len(sys.stdin.buffer.read()))",
        "let s = '';\nprocess.stdin.on('data', d => s += d).on('end', () => console.log(s.length));",
        java("System.out.println(System.in.readAllBytes().length);"),
        C + 'int main() { int n = 0; while (getchar() != EOF) n++; printf("%d\\n", n); }',
        CPP + "int main() { cout << string(istreambuf_iterator<char>(cin), {}).size() << endl; }"),
    "input with Windows line ends": ("a\r\nb\r\n",
        "import sys\nprint(sys.stdin.buffer.read())",
        "console.log(JSON.stringify(require('fs').readFileSync('/dev/stdin', 'utf8')));",
        java("System.out.println(Arrays.toString(System.in.readAllBytes()));"),
        C + 'int main() { int c; while ((c = getchar()) != EOF) printf("%d ", c); }',
        CPP + 'int main() { char c; while (cin.get(c)) cout << int(c) << " "; }'),
    "waits for input that is not there": ("",
        "print(input('Name: '))",
        "process.stdin.on('data', d => console.log(d)).on('end', () => console.log('nothing'));",
        java("System.out.println(new Scanner(System.in).nextInt());"),
        C + 'int main() { int a = 7; printf("%d %d\\n", scanf("%d", &a), a); }',
        CPP + "int main() { int a = 7; cin >> a; cout << a << endl; }"),
    "no output": ("", "x = 1", "let x = 1;", java("int x = 1;"), "int main() { return 0; }", "int main() {}"),
    "no newline at the end": ("", "print('a \\n b ', end='')", "process.stdout.write('a \\n b ');", java('System.out.print("a \\n b ");'),
        C + 'int main() { printf("a \\n b "); }', CPP + 'int main() { cout << "a \\n b "; }'),
    "Windows line ends and a lone return": ("", "print('a\\r\\nb\\rc')", "console.log('a\\r\\nb\\rc');", java('System.out.println("a\\r\\nb\\rc");'),
        C + 'int main() { puts("a\\r\\nb\\rc"); }', CPP + 'int main() { cout << "a\\r\\nb\\rc\\n"; }'),
    "text that is not ASCII": ("வணக்கம் é 😀\n",
        "s = input()\nprint(s, len(s), 'ñ 日本')",
        "const s = require('fs').readFileSync(0, 'utf8').trim();\nconsole.log(s, [...s].length, 'ñ 日本');",
        java('String s = new Scanner(System.in).nextLine();\nSystem.out.println(s + " " + s.codePointCount(0, s.length()) + " ñ 日本");'),
        C + 'int main() { char s[99]; fgets(s, 99, stdin); s[strcspn(s, "\\n")] = 0; printf("%s %zu ñ 日本\\n", s, strlen(s)); }',
        CPP + 'int main() { string s; getline(cin, s); cout << s << " " << s.size() << " ñ 日本\\n"; }'),
    "output that is not text": ("", "import sys\nsys.stdout.buffer.write(b'ok \\xff\\n')", "process.stdout.write(Buffer.from([111, 107, 32, 255, 10]));",
        java("System.out.write(new byte[]{111, 107, 32, (byte) 255, 10});System.out.flush();"),
        C + 'int main() { printf("ok \\xff\\n"); }', CPP + 'int main() { cout << "ok \\xff\\n"; }'),
    "success with error output": ("", "import sys\nprint('out')\nprint('note', file=sys.stderr)", "console.log('out');\nconsole.error('note');",
        java('System.out.println("out");\nSystem.err.println("note");'), C + 'int main() { puts("out"); fputs("note\\n", stderr); }',
        CPP + 'int main() { cout << "out\\n"; cerr << "note\\n"; }'),
    "runtime error after some output": ("", "print('before')\nprint(1 // 0)", "console.log('before');\nnull.x;",
        java('System.out.println("before");\nSystem.out.println(new int[1][0][5]);'),
        C + 'int main() { puts("before"); fflush(stdout); *(volatile int *)0 = 1; }',
        CPP + 'int main() { cout << "before" << endl; vector<int> v; cout << v.at(3); }'),
    "exit code 3": ("", "import sys\nprint('x')\nsys.exit(3)", "console.log('x');\nprocess.exit(3);", java('System.out.println("x");\nSystem.exit(3);'),
        C + 'int main() { puts("x"); return 3; }', CPP + 'int main() { cout << "x\\n"; exit(3); }'),
    "compile error": ("", "print('a')\nif True\n  print(1)", "console.log('a');\nlet x = ;", java("int x = true;\nundefined();"),
        C + "int main() { int x = y; }", CPP + "int main() { strin s; }"),
    "warning from the compiler": ("", "print('\\d')", None, java("Date d = new Date(100, 1, 1);\nSystem.out.println(d.getYear());"),
        C + 'int main() { long x = 5; printf("%d\\n", x); }', CPP + 'int main() { int x; printf("%s\\n", "a"); return 0; }'),
    "empty source": ("", "", "", "", "", ""),
    "endless loop": ("", "while True: pass", "while (true) {}", java("while (true) {}"), "int main() { volatile int x = 0; while (1) x++; }",
        "int main() { volatile int x = 0; while (true) x = x + 1; }"),
    "endless loop after some output": ("", "print('before', flush=True)\nwhile True: pass", "require('fs').writeSync(1, 'before\\n');\nwhile (true) {}",
        java('System.out.println("before");\nwhile (true) {}'), C + 'int main() { puts("before"); fflush(stdout); for (volatile int x = 0;; x++); }',
        CPP + 'int main() { cout << "before" << endl; for (volatile int x = 0;; x = x + 1); }'),
    "0.9 MB of output": ("", "print('x' * 900_000)", "console.log('x'.repeat(900000));", java('System.out.println("x".repeat(900000));'),
        C + "int main() { for (int i = 0; i < 900000; i++) putchar('x'); }", CPP + 'int main() { cout << string(900000, \'x\') << endl; }'),
    "3 MB of output": ("", "for i in range(3): print('x' * 1_000_000)", "for (let i = 0; i < 3; i++) console.log('x'.repeat(1000000));",
        java('for (int i = 0; i < 3; i++) System.out.println("x".repeat(1000000));'), C + "int main() { for (int i = 0; i < 3000000; i++) putchar('x'); }",
        CPP + "int main() { cout << string(3000000, 'x') << endl; }"),
    "about 200 MB of memory": ("", "a = bytearray(180_000_000)\nprint(len(a))", "const a = Buffer.alloc(200e6, 1);\nconsole.log(a.length);",
        java("byte[] a = new byte[200_000_000];\nSystem.out.println(a.length);"),
        C + 'int main() { volatile char *a = malloc(200000000); for (int i = 0; i < 200000000; i += 1000) a[i] = 1; printf("%d\\n", a[1000]); }',
        CPP + "int main() { vector<char> a(200000000, 1); cout << a.size() << endl; }"),
    "about 900 MB of memory": ("", "a = b'x' * 900_000_000\nprint(len(a))", "const a = [];\nfor (let i = 0; i < 9; i++) a.push(Buffer.alloc(100e6, 1));\nconsole.log(a.length);",
        java("List<byte[]> a = new ArrayList<>();\nfor (int i = 0; i < 9; i++) a.add(new byte[100_000_000]);\nSystem.out.println(a.size());"),
        C + 'int main() { volatile char *a = malloc(900000000); for (int i = 0; i < 900000000; i += 1000) a[i] = 1; printf("%d\\n", a[1000]); }',
        CPP + "int main() { vector<char> a(900000000, 1); cout << a.size() << endl; }"),
    "recursion 5,000 deep": ("", "import sys\nsys.setrecursionlimit(10000)\ndef f(n): return n and 1 + f(n - 1)\nprint(f(5000))",
        "const f = n => n && 1 + f(n - 1);\nconsole.log(f(5000));", java("System.out.println(f(5000));", "static int f(int n) { return n == 0 ? 0 : 1 + f(n - 1); }"),
        C + 'int f(volatile int n) { volatile char a[100]; a[5] = n; return n ? 1 + f(n - 1) + a[5] * 0 : 0; }\nint main() { printf("%d\\n", f(5000)); }',
        CPP + "int f(volatile int n) { volatile char a[100]; a[5] = n; return n ? 1 + f(n - 1) + a[5] * 0 : 0; }\nint main() { cout << f(5000) << endl; }"),
    "recursion without end": ("", "def f(n): return f(n + 1) + 1\nf(0)", "const f = n => f(n + 1) + 1;\nf(0);",
        java("System.out.println(f(0));", "static int f(int n) { return f(n + 1) + 1; }"),
        C + 'int f(volatile int n) { volatile char a[100]; a[5] = n; return f(n + 1) + a[5]; }\nint main() { printf("%d\\n", f(0)); }',
        CPP + "int f(volatile int n) { volatile char a[100]; a[5] = n; return f(n + 1) + a[5]; }\nint main() { cout << f(0) << endl; }"),
    "class Main": ("", None, None, 'class Main { public static void main(String[] a) { System.out.println("hi"); } }', None, None),
    "public class Main": ("", None, None, 'public class Main { public static void main(String[] a) { System.out.println("hi"); } }', None, None),
    "two classes": ("", None, None, 'class Node { int v = 5; }\npublic class Solution { public static void main(String[] a) { System.out.println(new Node().v); } }', None, None),
    "looks like a function for the judge": ("5", "class Solution:\n    def twice(self, n): return n * 2", "function twice(n) { return n * 2; }", None,
        "int twice(int n) { return n * 2; }", "class Solution { public: int twice(int n) { return n * 2; } };"),
}
MB = "New: a memory limit (256 MB, or 512 MB for Java and JavaScript). The first executor had none"
SHOWN = "New: what the program printed before it was stopped is shown, and the text names the limit"
KNOWN = {
    ("endless loop", None): SHOWN,
    ("endless loop after some output", None): SHOWN,
    ("3 MB of output", None): "New: stopped at 1 MB as RUNTIME_ERROR, the first 4 KB are shown. The first executor said SUCCESS and cut the text",
    ("about 900 MB of memory", None): MB,
    ("output that is not text", None): "New: the bad byte is replaced. The first executor lost the whole output",
    ("empty source", None): "New: 'Source code cannot be empty.' for every language",
    ("compile error", "python"): "One more empty line at the end",
}
PATHS = re.compile(r"/(?:tmp/zap|usr|program|box|lib)/(?:[\w.+~-]+/)*")


def new(request):
    body = json.dumps({k: v for k, v in request.items() if v is not None}).encode()
    with urllib.request.urlopen(urllib.request.Request(URL + "/internal/compiler/run", body)) as answer:
        return json.load(answer)


def short(value):
    text = repr(value)
    return text if len(text) < 300 else text[:30] + " ... " + text[-60:] + f" ({len(value)})"


def main():
    env = {**os.environ, "JUDGE_MODE": "play"}
    for name in ("MONGODB_URI", "MONGO_URI"):
        env.pop(name, None)
    service = subprocess.Popen(["/judge/zap-judge"], env=env, stdout=open("/tmp/play.log", "w"))
    for _ in range(100):
        try:
            urllib.request.urlopen(URL + "/health").close()
            break
        except OSError:
            time.sleep(0.1)
    same = paths = 0
    used, unknown = [], []
    for name, (stdin, *sources) in CASES.items():
        for language, source in zip(LANGUAGES, sources):
            if source is None:
                continue
            request = {"language": language, "sourceCode": source, "stdin": stdin, "timeoutMs": 2000}
            old = execute_compiler_run(CompilerRunRequest(**request)).model_dump()
            now = new(request)
            for answer in (old, now):
                answer.pop("executionTimeMs")
            if old == now:
                same += 1
                continue
            shortened = {**old, "stderr": PATHS.sub("", old["stderr"])}
            if shortened == {**now, "stderr": PATHS.sub("", now["stderr"])}:
                paths += 1
                continue
            key = (name, None) if (name, None) in KNOWN else (name, language)
            reason = KNOWN.get(key)
            (used if reason else unknown).append(key)
            print(f"\n{'KNOWN' if reason else 'UNKNOWN'} {name}, {language}: {reason or ''}")
            for field in old:
                if old[field] != now[field]:
                    print(f"  {field}\n    old {short(old[field])}\n    new {short(now[field])}")
    service.terminate()
    service.wait()
    print(f"\n{same} the same, {paths} differ only in directories in error texts, {len(used)} differ for a known reason, "
          f"unknown: {unknown}, no longer different: {sorted(set(KNOWN) - set(used), key=str)}")
    sys.exit(bool(unknown) or set(KNOWN) != set(used))


main()
