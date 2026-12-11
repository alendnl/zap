import test from "node:test";
import assert from "node:assert/strict";
import { transpilePythonToJava } from "../pythonToJava/index.ts";

test("transpiles variables, arithmetic, and print to Main class", () => {
  const py = `
x = 10
y = 3.5
name = "Alice"
active = True
z = x + y
print("Result:", z, name, active)
`;
  const res = transpilePythonToJava(py);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.match(res.javaCode, /public class Main/);
  assert.match(res.javaCode, /int x = 10;/);
  assert.match(res.javaCode, /double y = 3\.5;/);
  assert.match(res.javaCode, /String name = "Alice";/);
  assert.match(res.javaCode, /boolean active = true;/);
  assert.match(res.javaCode, /double z = \(x \+ y\);/);
  assert.match(res.javaCode, /System\.out\.println\(/);
});

test("transpiles variable reassignment without redeclaring type", () => {
  const py = `
count = 0
count = count + 1
count += 2
`;
  const res = transpilePythonToJava(py);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.match(res.javaCode, /int count = 0;/);
  assert.match(res.javaCode, /\n\s+count = \(count \+ 1\);/);
  assert.match(res.javaCode, /\n\s+count \+= 2;/);
});

test("transpiles if / elif / else and chained comparisons", () => {
  const py = `
score = 85
if 90 <= score <= 100:
    grade = "A"
elif score >= 80:
    grade = "B"
else:
    grade = "C"
`;
  const res = transpilePythonToJava(py);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.match(res.javaCode, /if \(\(90 <= score\) && \(score <= 100\)\) \{/);
  assert.match(res.javaCode, /\} else if \(score >= 80\) \{/);
  assert.match(res.javaCode, /\} else \{/);
});

test("transpiles for range, enumerate, and while loops", () => {
  const py = `
total = 0
for i in range(1, 5):
    total += i

nums = [10, 20, 30]
for idx, val in enumerate(nums):
    print(idx, val)

n = 3
while n > 0:
    n -= 1
`;
  const res = transpilePythonToJava(py);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.match(res.javaCode, /for \(int i = 1; i < 5; i\+\+\)/);
  assert.match(res.javaCode, /List<Integer> nums = new ArrayList<>\(Arrays\.asList\(10, 20, 30\)\);/);
  assert.match(res.javaCode, /for \(int idx = 0; idx < nums\.size\(\); idx\+\+\)/);
  assert.match(res.javaCode, /int val = nums\.get\(idx\);/);
  assert.match(res.javaCode, /while \(n > 0\)/);
});

test("transpiles functions with type inference and recursion", () => {
  const py = `
def fib(n: int) -> int:
    if n <= 1:
        return n
    return fib(n - 1) + fib(n - 2)

print(fib(6))
`;
  const res = transpilePythonToJava(py);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.match(res.javaCode, /public static int fib\(int n\)/);
  assert.match(res.javaCode, /System\.out\.println\(fib\(6\)\);/);
});

test("transpiles classes, __init__, self fields, and methods", () => {
  const py = `
class Counter:
    def __init__(self, start: int):
        self.value = start

    def inc(self) -> int:
        self.value += 1
        return self.value

c = Counter(5)
print(c.inc())
`;
  const res = transpilePythonToJava(py);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.match(res.javaCode, /class Counter \{/);
  assert.match(res.javaCode, /private int value;/);
  assert.match(res.javaCode, /public Counter\(int start\)/);
  assert.match(res.javaCode, /this\.value = start;/);
  assert.match(res.javaCode, /public int inc\(\)/);
  assert.match(res.javaCode, /Counter c = new Counter\(5\);/);
});

test("transpiles Solution class directly as public class Solution", () => {
  const py = `
class Solution:
    def twoSum(self, nums: list[int], target: int) -> list[int]:
        seen: dict[int, int] = {}
        for i, x in enumerate(nums):
            diff = target - x
            if diff in seen:
                return [seen[diff], i]
            seen[x] = i
        return []
`;
  const res = transpilePythonToJava(py);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.match(res.javaCode, /public class Solution \{/);
  assert.match(res.javaCode, /public List<Integer> twoSum\(List<Integer> nums, int target\)/);
  assert.match(res.javaCode, /Map<Integer, Integer> seen = new HashMap<>\(\);/);
  assert.match(res.javaCode, /if \(seen\.containsKey\(diff\)\)/);
  assert.match(res.javaCode, /seen\.put\(x, i\);/);
});

test("transpiles f-strings and list comprehensions", () => {
  const py = `
name = "ZAP"
squares = [x * x for x in range(5) if x % 2 == 0]
msg = f"Hello {name}, count={len(squares)}"
`;
  const res = transpilePythonToJava(py);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.match(res.javaCode, /IntStream\.range\(0, 5\)\.boxed\(\)\.filter\(x -> \(x % 2\) == 0\)\.map\(x -> \(x \* x\)\)\.collect\(Collectors\.toList\(\)\)/);
  assert.match(res.javaCode, /"Hello " \+ \(name\) \+ ", count=" \+ \(squares\.size\(\)\)/);
});

test("reports unsupported syntax with line and column rather than emitting broken code", () => {
  const cases = [
    { code: "def gen():\n    yield 1\n", kind: "UnsupportedSyntaxError" },
    { code: "fn = lambda x: x + 1\n", kind: "UnsupportedSyntaxError" },
    { code: "async def fetch():\n    pass\n", kind: "UnsupportedSyntaxError" },
    { code: "with open('a.txt') as f:\n    pass\n", kind: "UnsupportedSyntaxError" },
    { code: "def bad(\n", kind: "SyntaxError" },
    { code: "   \n", kind: "SyntaxError" },
  ];

  for (const c of cases) {
    const res = transpilePythonToJava(c.code);
    assert.equal(res.ok, false, `Expected failure for: ${c.code}`);
    if (!res.ok) {
      assert.equal(res.error.kind, c.kind);
      assert.ok(res.error.line >= 1);
      assert.ok(res.error.message.length > 0);
    }
  }
});
