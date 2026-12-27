package language

import (
	"strconv"
	"strings"
)

// Student programs for the tests, by language.

// javaMain wraps statements in the class every Java solution has.
func javaMain(body string) string {
	return "import java.io.*; import java.util.*;\npublic class Solution { public static void main(String[] args) throws Exception {\n" + body + "\n} }"
}

func cppMain(body string) string {
	return "#include <bits/stdc++.h>\nusing namespace std;\nint main() {\n" + body + "\n}"
}

func cMain(body string) string {
	return "#include <stdio.h>\n#include <stdlib.h>\n#include <string.h>\nint main(void) {\n" + body + "\n}"
}

var sumPrograms = map[string]string{
	"python": "import sys\nn, *a = map(int, sys.stdin.read().split())\nprint(sum(a[:n]))",
	"node":   "const [n, ...a] = require('fs').readFileSync(0, 'utf8').split(/\\s+/).map(Number);\nconsole.log(a.slice(0, n).reduce((x, y) => x + y, 0));",
	"c":      cMain(`int n, x, s = 0; scanf("%d", &n); while (n--) { scanf("%d", &x); s += x; } printf("%d\n", s);`),
	"cpp":    cppMain(`int n; cin >> n; vector<int> v(n); for (auto &x : v) cin >> x; cout << accumulate(v.begin(), v.end(), 0) << endl;`),
	"java":   javaMain(`Scanner in = new Scanner(System.in); int n = in.nextInt(), s = 0; while (n-- > 0) s += in.nextInt(); System.out.println(s);`),
}

var crashPrograms = map[string]string{
	"python": "print('before')\n[][1]",
	"node":   "console.log('before');\nnull.x",
	"c":      cMain(`puts("before"); fflush(stdout); *(volatile int *)0 = 1;`),
	"cpp":    cppMain(`cout << "before" << endl; vector<int> v; v.at(1);`),
	"java":   javaMain(`System.out.println("before"); int[] a = new int[1]; a[args.length + 1] = 1;`),
}

var exitPrograms = map[string]string{
	"python": "import sys; sys.exit(3)",
	"node":   "process.exit(3)",
	"c":      cMain("return 3;"),
	"cpp":    cppMain("exit(3);"),
	"java":   javaMain("System.exit(3);"),
}

var loopPrograms = map[string]string{
	"python": "while True: pass",
	"node":   "while (true);",
	"c":      cMain("for (volatile int i = 0;; i++);"),
	"cpp":    cppMain("for (volatile int i = 0;; i = i + 1);"),
	"java":   javaMain("while (true);"),
}

var endlessRecursionPrograms = map[string]string{
	"python": "def f(n): return f(n + 1) + 1\nf(0)",
	"node":   "function f(n) { return f(n + 1) + 1 }\nf(0)",
	"c":      "int f(volatile int n) { return f(n + 1) + n; }\nint main(void) { return f(0) & 1; }",
	"cpp":    "int f(volatile int n) { return f(n + 1) + n; }\nint main() { return f(0) & 1; }",
	"java":   "public class Solution { static int f(int n) { return f(n + 1) + 1; } public static void main(String[] a) { f(0); } }",
}

// Memory that fills up step by step.
var hogPrograms = map[string]string{
	"python": "a = []\nwhile True: a.append([0] * 1000)",
	"node":   "const a = [];\nwhile (true) a.push(new Array(1000).fill(1.5));",
	"c":      cMain("while (1) { char *p = malloc(1 << 20); memset(p, 1, 1 << 20); }"),
	"cpp":    cppMain("vector<vector<int>> v; while (true) v.emplace_back(1 << 18, 1);"),
	"java":   javaMain("List<int[]> a = new ArrayList<>(); while (true) a.add(new int[1000]);"),
}

// One request that no limit allows.
var hugeRequestPrograms = map[string]string{
	"python": "a = [0] * 10**13",
	"node":   "const a = new Float64Array(2 ** 32).fill(1);",
	"cpp":    cppMain("vector<long long> v(1LL << 45, 1); cout << v[5];"),
	"java":   javaMain("int[][] a = new int[100000][100000]; System.out.println(a[5][5]);"),
}

var wrappedHogPrograms = map[string]string{
	"python": `import sys, traceback
try:
    a = [0] * 10**16
except Exception:
    traceback.print_exc(file=sys.stderr)
    sys.exit(1)`,
	"java": javaMain("try { List<int[]> a = new ArrayList<>(); while (true) a.add(new int[100000]); } catch (Throwable t) { t.printStackTrace(System.err); System.exit(1); }"),
}

var recoverPrograms = map[string]string{
	"python": "try:\n    a = [0] * 10**16\nexcept MemoryError:\n    print('recovered')",
	"java":   javaMain(`try { int[][] a = new int[100000][100000]; } catch (OutOfMemoryError e) { System.out.println("recovered"); }`),
}

var wordPrograms = map[string]string{
	"python": "import sys\nsys.stderr.write('MemoryError\\nMemoryError: out of memory\\n')\nsys.exit(1)",
	"node":   "console.error('FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory\\nRangeError: Array buffer allocation failed');\nprocess.exit(1)",
	"c":      cMain(`fputs("std::bad_alloc MemoryError java.lang.OutOfMemoryError: Java heap space\n", stderr); return 1;`),
	"cpp":    cppMain(`cerr << "std::bad_alloc\nterminate called after throwing an instance of 'std::bad_alloc'\n"; return 1;`),
	"java":   javaMain(`System.err.println("Exception in thread \"main\" java.lang.OutOfMemoryError: Java heap space\n# java.lang.OutOfMemoryError: Java heap space\n# There is insufficient memory for the Java Runtime Environment to continue.\n"); System.exit(1);`),
}

// Live data that a 256 MB limit has room for, made with plenty of garbage.
var fitPrograms = map[string]string{
	"python": "a = [b'x' * (1 << 20) for _ in range(200)]\nfor _ in range(300): b = b'x' * (1 << 20)\nprint('fits')",
	"node":   "const a = []; for (let i = 0; i < 60; i++) a.push(new Array(1 << 17).fill(1.5));\nlet s = 0; for (let i = 0; i < 3e6; i++) s += ('x' + i).length + [i, i].length;\nconsole.log(a.length === 60 && s > 0 ? 'fits' : '');",
	"c":      cMain(`for (int i = 0; i < 230; i++) memset(malloc(1 << 20), 1, 1 << 20); puts("fits");`),
	"cpp":    cppMain(`vector<vector<int>> v(230, vector<int>(1 << 18, 1)); cout << "fits" << endl;`),
	"java": javaMain(`List<int[]> a = new ArrayList<>(); for (int i = 0; i < 100; i++) a.add(new int[1 << 18]);
long s = 0; for (int i = 0; i < 5000000; i++) s += ("x" + i).length() + new int[4].length;
Thread[] t = new Thread[20]; for (int i = 0; i < 20; i++) { t[i] = new Thread(() -> new ArrayList<>(List.of(1, 2, 3)).stream().map(x -> x + 1).toList()); t[i].start(); } for (Thread x : t) x.join();
System.out.println(s > 0 && a.size() == 100 ? "fits" : "");`),
}

var floodPrograms = map[string]string{
	"python": "while True: print('x' * 1000)",
	// Node keeps output in memory until the program pauses. Without a pause, this would
	// end at the time limit, as with the first executor.
	"node": "(function print() { for (let i = 0; i < 100; i++) console.log('x'.repeat(100)); setImmediate(print); })()",
	"c":    cMain(`while (1) puts("xxxxxxxxxxxxxxxxxxxx");`),
	"cpp":  cppMain(`while (true) cout << "xxxxxxxxxxxxxxxxxxxx" << '\n';`),
	"java": javaMain(`while (true) System.out.println("xxxxxxxxxxxxxxxxxxxx");`),
}

var echoPrograms = map[string]string{
	"python": "import sys\nfor line in sys.stdin: print(line, end='')",
	"node":   "for (const l of require('fs').readFileSync(0, 'utf8').trimEnd().split('\\n')) console.log(l);",
	"c":      cMain("char b[4096]; while (fgets(b, sizeof b, stdin)) fputs(b, stdout);"),
	"cpp":    cppMain("string s; while (getline(cin, s)) cout << s << '\\n';"),
	"java":   javaMain("BufferedReader r = new BufferedReader(new InputStreamReader(System.in)); String s; while ((s = r.readLine()) != null) System.out.println(s);"),
}

var literalPrograms = map[string]string{
	"python": `print("TEXT")`,
	"node":   `console.log("TEXT")`,
	"c":      cMain(`puts("TEXT");`),
	"cpp":    cppMain(`cout << "TEXT" << endl;`),
	"java":   javaMain(`System.out.println("TEXT");`),
}

// Every program prints the two numbers and the last line of "3 4\nlast line".
var stdinPrograms = map[string]map[string]string{
	"python": {
		"input":     "a, b = input().split()\nprint(a, b, input(), sep='|')",
		"read":      "import sys\nx, y = sys.stdin.read().split('\\n')\nprint(*x.split(), y, sep='|')",
		"readline":  "import sys\nr = sys.stdin.readline\nprint(*r().split(), r(), sep='|')",
		"buffer":    "import sys\nx, y = sys.stdin.buffer.read().decode().split('\\n')\nprint(*x.split(), y, sep='|')",
		"open(0)":   "x, y = open(0).read().split('\\n')\nprint(*x.split(), y, sep='|')",
		"fileinput": "import fileinput\nx, y = [l.rstrip('\\n') for l in fileinput.input()]\nprint(*x.split(), y, sep='|')",
	},
	"node": {
		"readFileSync(0)":    "const [x, y] = require('fs').readFileSync(0, 'utf8').split('\\n'); console.log([...x.split(' '), y].join('|'));",
		"/dev/stdin":         "const [x, y] = require('fs').readFileSync('/dev/stdin', 'utf8').split('\\n'); console.log([...x.split(' '), y].join('|'));",
		"readline events":    "const l = []; require('readline').createInterface({ input: process.stdin }).on('line', x => l.push(x)).on('close', () => console.log([...l[0].split(' '), l[1]].join('|')));",
		"readline for await": "(async () => { const l = []; for await (const x of require('readline').createInterface({ input: process.stdin })) l.push(x); console.log([...l[0].split(' '), l[1]].join('|')); })()",
		"data events":        "let s = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', d => s += d).on('end', () => { const [x, y] = s.split('\\n'); console.log([...x.split(' '), y].join('|')); });",
	},
	"c": {
		"scanf":   cMain(`int a, b; char s[99]; scanf("%d %d %[^\n]", &a, &b, s); printf("%d|%d|%s\n", a, b, s);`),
		"fgets":   cMain(`char x[99], y[99]; int a, b; fgets(x, 99, stdin); sscanf(x, "%d %d", &a, &b); fgets(y, 99, stdin); printf("%d|%d|%s\n", a, b, y);`),
		"getchar": cMain(`int c, line = 0; while ((c = getchar()) != EOF) { if (c == '\n') line = 1, c = '|'; putchar(c == ' ' && !line ? '|' : c); } puts("");`),
		"getline": cMain(`char *x = 0, *y = 0; size_t n = 0, m = 0; int a, b; getline(&x, &n, stdin); sscanf(x, "%d %d", &a, &b); getline(&y, &m, stdin); printf("%d|%d|%s\n", a, b, y);`),
	},
	"cpp": {
		"cin and getline": cppMain(`int a, b; string s; cin >> a >> b >> ws; getline(cin, s); cout << a << '|' << b << '|' << s << endl;`),
		"without sync":    cppMain(`ios::sync_with_stdio(false); cin.tie(nullptr); int a, b; string s; cin >> a >> b; cin.ignore(); getline(cin, s); cout << a << '|' << b << '|' << s << '\n';`),
		"scanf":           cppMain(`int a, b; char s[99]; scanf("%d %d %[^\n]", &a, &b, s); printf("%d|%d|%s\n", a, b, s);`),
		"iterator":        cppMain(`string t(istreambuf_iterator<char>(cin), {}); stringstream in(t); int a, b; string s; in >> a >> b >> ws; getline(in, s); cout << a << '|' << b << '|' << s << endl;`),
	},
	"java": {
		"Scanner":        javaMain(`Scanner in = new Scanner(System.in); int a = in.nextInt(), b = in.nextInt(); in.nextLine(); System.out.println(a + "|" + b + "|" + in.nextLine());`),
		"BufferedReader": javaMain(`BufferedReader r = new BufferedReader(new InputStreamReader(System.in)); StringTokenizer t = new StringTokenizer(r.readLine()); System.out.println(t.nextToken() + "|" + t.nextToken() + "|" + r.readLine());`),
		"readAllBytes":   javaMain(`String[] l = new String(System.in.readAllBytes()).split("\n"); System.out.println(l[0].replace(' ', '|') + "|" + l[1]);`),
		"/dev/stdin":     javaMain(`Scanner in = new Scanner(new File("/dev/stdin")); int a = in.nextInt(), b = in.nextInt(); in.nextLine(); System.out.println(a + "|" + b + "|" + in.nextLine());`),
	},
}

var deepPrograms = map[string]string{
	"python": "import sys\nsys.setrecursionlimit(10**6)\ndef f(n): return 0 if n == 0 else 1 + f(n - 1)\nprint('deep' if f(100000) == 100000 else '')",
	"node":   "function f(n) { return n === 0 ? 0 : 1 + f(n - 1) }\nconsole.log(f(7000) === 7000 ? 'deep' : '');",
	"c":      "#include <stdio.h>\n__attribute__((noinline)) int f(volatile int n) { return n == 0 ? 0 : 1 + f(n - 1); }\nint main(void) { if (f(100000) == 100000) puts(\"deep\"); }",
	"cpp":    "#include <bits/stdc++.h>\n__attribute__((noinline)) int f(volatile int n) { return n == 0 ? 0 : 1 + f(n - 1); }\nint main() { if (f(100000) == 100000) puts(\"deep\"); }",
	"java": `import java.util.*;
public class Solution {
    static class Node { int v; Node next; Node(int v, Node next) { this.v = v; this.next = next; } }
    static Node reverse(Node h) { if (h == null || h.next == null) return h; Node p = reverse(h.next); h.next.next = h; h.next = null; return p; }
    static void visit(List<List<Integer>> g, int u, boolean[] seen, List<Integer> order) { seen[u] = true; for (int v : g.get(u)) if (!seen[v]) visit(g, v, seen, order); order.add(u); }
    public static void main(String[] a) {
        int n = 10000; Node h = null; for (int i = 0; i < n; i++) h = new Node(i, h);
        List<List<Integer>> g = new ArrayList<>(); for (int i = 0; i < n; i++) g.add(i + 1 < n ? List.of(i + 1) : List.of());
        List<Integer> order = new ArrayList<>(); visit(g, 0, new boolean[n], order);
        System.out.println(reverse(h).v == 0 && order.size() == n ? "deep" : "");
    }
}`,
}

var syntaxErrorPrograms = map[string]string{
	"python": "x = 1\nif x print(x)",
	"node":   "let x = 1;\nlet = = 2;",
	"c":      "int main(void) {\n return x; }",
	"cpp":    "#include <bits/stdc++.h>\nint main() { std::vector<int> v; v.push(1); }",
	"java":   "public class Solution {\n int x = ; }",
}

const hugeGlobalProgram = "#include <stdio.h>\nstatic char a[1L << 45];\nint main(void) { printf(\"%p\", (void *)a); return 0; }"

var compileBombs = []struct{ name, language, source string }{
	{"endless templates", "cpp", "template<int N> struct A { static const long v = A<N + 1>::v + A<N + 2>::v; };\nint main() { return A<0>::v; }"},
	{"wide templates", "cpp", "template<int N, int M> struct A { A<N - 1, 2 * M> a; A<N - 1, 2 * M + 1> b; };\ntemplate<int M> struct A<0, M> {};\nint main() { A<28, 0> a; }"},
	{"endless constexpr", "cpp", "constexpr long f() { long s = 0; for (long i = 0; i < 1L << 40; i++) s += i; return s; }\nint main() { constexpr long x = f(); return x; }"},
	{"endless include", "c", "#include \"/dev/zero\"\nint main(void) {}"},
	{"endless include in C++", "cpp", "#include </dev/zero>\nint main() {}"},
	{"random include", "c", "#include \"/dev/urandom\"\nint main(void) {}"},
	{"includes itself twice", "c", "#include __FILE__\n#include __FILE__\nint main(void) {}"},
	{"macro doubling", "c", macroBomb},
	{"huge program file", "c", "int a[1 << 28] = {1};\nint main(void) { return a[5]; }"},
	{"huge error output", "cpp", "#include <bits/stdc++.h>\nint main() {\n" + strings.Repeat("std::map<std::string, std::vector<int>> m = std::cout << std::string() + 1;\n", 3000) + "}"},
	{"huge error output in Java", "java", "public class Solution {\n" + strings.Repeat("int x = y;\n", 20000) + "}"},
	{"nested generics", "java", javaMain("var x = " + strings.Repeat("List.of(1, \"a\", ", 24) + "1" + strings.Repeat(")", 24) + "; int y = x;")},
	{"deep nesting", "python", "x = " + strings.Repeat("(", 5000) + strings.Repeat(")", 5000)},
	{"deep nesting in Java", "java", javaMain("int x = " + strings.Repeat("(", 20000) + "1" + strings.Repeat(")", 20000) + ";")},
}

var macroBomb = func() string {
	s := "#define A0 1+\n"
	for i := 1; i <= 40; i++ {
		s += strings.NewReplacer("N", strconv.Itoa(i), "M", strconv.Itoa(i-1)).Replace("#define AN AM AM\n")
	}
	return s + "int main(void) { return A40 0; }"
}()
