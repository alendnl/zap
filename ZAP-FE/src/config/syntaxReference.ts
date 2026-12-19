import type { SupportedLanguageId } from "./languages";

export interface SyntaxEntry {
  operation: string;
  syntax: string;
  note?: string;
}

export interface SyntaxCategory {
  id: string;
  title: string;
  items: SyntaxEntry[];
}

export const SYNTAX_REFERENCE: Record<SupportedLanguageId, SyntaxCategory[]> = {
  python: [
    {
      id: "lists",
      title: "Lists (Arrays)",
      items: [
        { operation: "Empty list", syntax: "arr = []", note: "or list()" },
        { operation: "Fixed size / prefilled", syntax: "arr = [0] * n", note: "2D: [[0] * m for _ in range(n)]" },
        { operation: "Append to end", syntax: "arr.append(val)", note: "O(1) amortized" },
        { operation: "Insert at index", syntax: "arr.insert(idx, val)", note: "O(n)" },
        { operation: "Extend / merge", syntax: "arr.extend([1, 2])", note: "or arr += [1, 2]" },
        { operation: "Get / set element", syntax: "x = arr[i]; arr[i] = v", note: "arr[-1] for last" },
        { operation: "Slice", syntax: "sub = arr[start:end]", note: "arr[::-1] reverses" },
        { operation: "Pop last / by index", syntax: "arr.pop(); arr.pop(i)", note: "Returns removed item" },
        { operation: "Remove by value", syntax: "arr.remove(val)", note: "Removes first match" },
        { operation: "Length / check", syntax: "len(arr); val in arr", note: "O(1) len, O(n) in" },
        { operation: "Sort", syntax: "arr.sort() / sorted(arr)", note: "reverse=True for desc" },
        { operation: "List comprehension", syntax: "[x * 2 for x in arr if x > 0]" },
      ],
    },
    {
      id: "strings",
      title: "Strings",
      items: [
        { operation: "Length", syntax: "len(s)" },
        { operation: "Substring / slice", syntax: "s[start:end]" },
        { operation: "Split / join", syntax: "s.split(' '); ','.join(arr)" },
        { operation: "Trim whitespace", syntax: "s.strip()" },
        { operation: "Case conversion", syntax: "s.lower(); s.upper()" },
        { operation: "Find / check", syntax: "'ab' in s; s.find('ab')", note: "find returns -1 if missing" },
        { operation: "Char ASCII", syntax: "ord('a'); chr(97)", note: "97 <-> 'a'" },
        { operation: "Int <-> String", syntax: "int('42'); str(42)" },
      ],
    },
    {
      id: "sets",
      title: "Sets",
      items: [
        { operation: "Empty set", syntax: "st = set()", note: "Never {} (that is a dict)" },
        { operation: "Initialize with values", syntax: "st = {1, 2, 3}" },
        { operation: "Add element", syntax: "st.add(val)", note: "O(1) average" },
        { operation: "Remove element", syntax: "st.discard(val)", note: "Safe if missing; remove() raises" },
        { operation: "Membership / length", syntax: "val in st; len(st)", note: "O(1) average" },
        { operation: "Union / Intersection", syntax: "a | b; a & b; a - b" },
      ],
    },
    {
      id: "dicts",
      title: "Dictionaries (Maps)",
      items: [
        { operation: "Empty dict", syntax: "mp = {}", note: "or dict()" },
        { operation: "Set / update", syntax: "mp[key] = val" },
        { operation: "Get with default", syntax: "mp.get(key, 0)", note: "Avoids KeyError" },
        { operation: "Check key / delete", syntax: "key in mp; mp.pop(key, None)" },
        { operation: "Iterate entries", syntax: "for k, v in mp.items():", note: "also .keys(), .values()" },
        { operation: "Counter / defaultdict", syntax: "from collections import Counter, defaultdict" },
      ],
    },
    {
      id: "stacks_queues",
      title: "Stacks, Queues & Heaps",
      items: [
        { operation: "Stack (using list)", syntax: "st.append(x); st.pop(); st[-1]" },
        { operation: "Queue (deque)", syntax: "from collections import deque; q = deque()" },
        { operation: "Deque push / pop", syntax: "q.append(x); q.popleft()", note: "O(1) both ends" },
        { operation: "Min-heap", syntax: "import heapq; heapq.heappush(h, x); heapq.heappop(h)" },
        { operation: "Max-heap trick", syntax: "heapq.heappush(h, -x); -heapq.heappop(h)" },
      ],
    },
    {
      id: "loops_math",
      title: "Loops, Math & I/O",
      items: [
        { operation: "Range loop", syntax: "for i in range(0, n, 1):" },
        { operation: "Index + value", syntax: "for i, val in enumerate(arr):" },
        { operation: "Integer division / pow", syntax: "a // b; a ** b; pow(a, b, mod)" },
        { operation: "Infinity / Min / Max", syntax: "float('inf'); float('-inf'); min(a, b); max(a, b)" },
        { operation: "Read / Print", syntax: "input(); print(ans)" },
      ],
    },
  ],

  java: [
    {
      id: "arrays",
      title: "Arrays & ArrayList",
      items: [
        { operation: "Fixed array", syntax: "int[] arr = new int[n];", note: "Literal: new int[]{1, 2, 3}" },
        { operation: "Array length / sort", syntax: "arr.length; Arrays.sort(arr);" },
        { operation: "Fill array", syntax: "Arrays.fill(arr, -1);" },
        { operation: "Empty ArrayList", syntax: "List<Integer> list = new ArrayList<>();" },
        { operation: "Append / insert", syntax: "list.add(val); list.add(idx, val);" },
        { operation: "Get / set", syntax: "list.get(i); list.set(i, val);" },
        { operation: "Remove / size", syntax: "list.remove(idx); list.size();" },
        { operation: "Sort ArrayList", syntax: "Collections.sort(list);", note: "Desc: Collections.reverseOrder()" },
      ],
    },
    {
      id: "strings",
      title: "Strings & StringBuilder",
      items: [
        { operation: "Length / charAt", syntax: "s.length(); s.charAt(i);" },
        { operation: "Substring", syntax: "s.substring(start, end);", note: "end is exclusive" },
        { operation: "Equals / compare", syntax: "s1.equals(s2); s1.compareTo(s2);" },
        { operation: "Split / toCharArray", syntax: "s.split(\" \"); s.toCharArray();" },
        { operation: "StringBuilder", syntax: "StringBuilder sb = new StringBuilder();" },
        { operation: "SB append / toString", syntax: "sb.append(ch); sb.reverse(); sb.toString();" },
        { operation: "Int <-> String", syntax: "Integer.parseInt(s); String.valueOf(n);" },
      ],
    },
    {
      id: "sets",
      title: "HashSet & TreeSet",
      items: [
        { operation: "Empty HashSet", syntax: "Set<Integer> st = new HashSet<>();" },
        { operation: "Add / remove", syntax: "st.add(val); st.remove(val);" },
        { operation: "Contains / size", syntax: "st.contains(val); st.size();" },
        { operation: "Ordered Set", syntax: "TreeSet<Integer> ts = new TreeSet<>();", note: "first(), last(), ceiling()" },
      ],
    },
    {
      id: "maps",
      title: "HashMap & TreeMap",
      items: [
        { operation: "Empty HashMap", syntax: "Map<Integer, Integer> mp = new HashMap<>();" },
        { operation: "Put / get", syntax: "mp.put(k, v); mp.get(k);" },
        { operation: "Get with default", syntax: "mp.getOrDefault(k, 0);" },
        { operation: "Check / remove", syntax: "mp.containsKey(k); mp.remove(k);" },
        { operation: "Iterate entries", syntax: "for (var e : mp.entrySet()) { e.getKey(); e.getValue(); }" },
      ],
    },
    {
      id: "stacks_queues",
      title: "Stacks, Queues & Heaps",
      items: [
        { operation: "Stack (ArrayDeque)", syntax: "Deque<Integer> st = new ArrayDeque<>(); st.push(x); st.pop();" },
        { operation: "Queue (ArrayDeque)", syntax: "Queue<Integer> q = new ArrayDeque<>(); q.offer(x); q.poll();" },
        { operation: "Min-Heap", syntax: "PriorityQueue<Integer> pq = new PriorityQueue<>();" },
        { operation: "Max-Heap", syntax: "PriorityQueue<Integer> pq = new PriorityQueue<>(Collections.reverseOrder());" },
        { operation: "Heap ops", syntax: "pq.offer(x); pq.poll(); pq.peek();" },
      ],
    },
    {
      id: "loops_math",
      title: "Loops, Math & Limits",
      items: [
        { operation: "For / For-each", syntax: "for (int i = 0; i < n; i++) {} / for (int x : arr) {}" },
        { operation: "Min / Max / Abs", syntax: "Math.min(a, b); Math.max(a, b); Math.abs(x);" },
        { operation: "Int limits", syntax: "Integer.MAX_VALUE; Integer.MIN_VALUE;" },
      ],
    },
  ],

  cpp: [
    {
      id: "vectors",
      title: "Vectors (Dynamic Arrays)",
      items: [
        { operation: "Empty vector", syntax: "vector<int> v;" },
        { operation: "Fixed size / prefilled", syntax: "vector<int> v(n, 0);", note: "2D: vector<vector<int>> dp(n, vector<int>(m, 0));" },
        { operation: "Append / pop back", syntax: "v.push_back(x); v.pop_back();" },
        { operation: "Get / set / back", syntax: "v[i]; v.front(); v.back();" },
        { operation: "Insert / erase", syntax: "v.insert(v.begin() + i, x); v.erase(v.begin() + i);" },
        { operation: "Size / empty", syntax: "v.size(); v.empty();" },
        { operation: "Sort / reverse", syntax: "sort(v.begin(), v.end()); reverse(v.begin(), v.end());", note: "Desc: greater<int>()" },
      ],
    },
    {
      id: "strings",
      title: "Strings",
      items: [
        { operation: "Length / append", syntax: "s.size(); s.push_back(c); s += \"abc\";" },
        { operation: "Substring", syntax: "s.substr(pos, len);" },
        { operation: "Find substring", syntax: "s.find(\"ab\") != string::npos" },
        { operation: "Int <-> String", syntax: "stoi(s); stoll(s); to_string(n);" },
      ],
    },
    {
      id: "sets",
      title: "Sets (unordered_set & set)",
      items: [
        { operation: "Empty hash set", syntax: "unordered_set<int> st;" },
        { operation: "Insert / erase", syntax: "st.insert(x); st.erase(x);" },
        { operation: "Check membership", syntax: "st.count(x) > 0", note: "C++20+: st.contains(x)" },
        { operation: "Ordered set", syntax: "set<int> s;", note: "s.lower_bound(x), *s.begin()" },
      ],
    },
    {
      id: "maps",
      title: "Maps (unordered_map & map)",
      items: [
        { operation: "Empty hash map", syntax: "unordered_map<int, int> mp;" },
        { operation: "Set / increment", syntax: "mp[k] = v; mp[k]++;" },
        { operation: "Check key / erase", syntax: "mp.count(k) > 0; mp.erase(k);" },
        { operation: "Iterate entries", syntax: "for (auto& [k, v] : mp) {}" },
      ],
    },
    {
      id: "stacks_queues",
      title: "Stacks, Queues & Heaps",
      items: [
        { operation: "Stack", syntax: "stack<int> st; st.push(x); st.top(); st.pop();" },
        { operation: "Queue", syntax: "queue<int> q; q.push(x); q.front(); q.pop();" },
        { operation: "Max-Heap", syntax: "priority_queue<int> pq; pq.push(x); pq.top(); pq.pop();" },
        { operation: "Min-Heap", syntax: "priority_queue<int, vector<int>, greater<int>> pq;" },
      ],
    },
    {
      id: "loops_math",
      title: "Loops, Math & Limits",
      items: [
        { operation: "Range-based loop", syntax: "for (int x : v) {} / for (int i = 0; i < n; i++) {}" },
        { operation: "Min / Max / Swap", syntax: "min(a, b); max(a, b); swap(a, b);" },
        { operation: "Limits", syntax: "INT_MAX; INT_MIN; LLONG_MAX;" },
      ],
    },
  ],

  c: [
    {
      id: "arrays",
      title: "Arrays & Dynamic Memory",
      items: [
        { operation: "Fixed array", syntax: "int arr[100] = {0};" },
        { operation: "Dynamic array", syntax: "int *arr = (int *)malloc(n * sizeof(int));", note: "Zero-init: calloc(n, sizeof(int))" },
        { operation: "Free memory", syntax: "free(arr);" },
        { operation: "Fill memory (0 or -1)", syntax: "memset(arr, 0, n * sizeof(int));" },
        { operation: "Get / set element", syntax: "int x = arr[i]; arr[i] = val;" },
        { operation: "Sort (qsort)", syntax: "qsort(arr, n, sizeof(int), cmp);", note: "int cmp(const void* a, const void* b)" },
      ],
    },
    {
      id: "strings",
      title: "Strings (<string.h>)",
      items: [
        { operation: "Declare string", syntax: "char s[100];" },
        { operation: "Length", syntax: "strlen(s)" },
        { operation: "Copy / concat", syntax: "strcpy(dst, src); strcat(dst, src);" },
        { operation: "Compare", syntax: "strcmp(s1, s2) == 0", note: "0 means equal" },
        { operation: "Find char / substr", syntax: "strchr(s, 'a'); strstr(s, \"ab\");" },
        { operation: "String to int", syntax: "atoi(s); strtol(s, NULL, 10);" },
      ],
    },
    {
      id: "structs_pointers",
      title: "Structs & Pointers",
      items: [
        { operation: "Define struct", syntax: "typedef struct { int x, y; } Point;" },
        { operation: "Pointer access", syntax: "Point *p; p->x = 10;" },
      ],
    },
    {
      id: "loops_math",
      title: "Loops, Math & I/O",
      items: [
        { operation: "For / While loop", syntax: "for (int i = 0; i < n; i++) {}" },
        { operation: "Limits (<limits.h>)", syntax: "INT_MAX; INT_MIN; LLONG_MAX;" },
        { operation: "Abs (<stdlib.h>)", syntax: "abs(x); labs(x);" },
        { operation: "Read / Print", syntax: "scanf(\"%d\", &n); printf(\"%d\\n\", ans);" },
      ],
    },
  ],

  node: [
    {
      id: "arrays",
      title: "Arrays",
      items: [
        { operation: "Empty array", syntax: "const arr = [];" },
        { operation: "Fixed size / prefilled", syntax: "const arr = new Array(n).fill(0);" },
        { operation: "Append / pop end", syntax: "arr.push(val); arr.pop();" },
        { operation: "Add / remove front", syntax: "arr.unshift(val); arr.shift();", note: "O(n) on JS Arrays" },
        { operation: "Get / set element", syntax: "arr[i]; arr.at(-1);", note: "at(-1) gets last element" },
        { operation: "Slice / splice", syntax: "arr.slice(start, end); arr.splice(idx, count);" },
        { operation: "Length / includes", syntax: "arr.length; arr.includes(val);" },
        { operation: "Numeric sort", syntax: "arr.sort((a, b) => a - b);", note: "Default .sort() is lexicographic!" },
        { operation: "Map / Filter / Reduce", syntax: "arr.map(x => x * 2); arr.filter(x => x > 0);" },
      ],
    },
    {
      id: "strings",
      title: "Strings",
      items: [
        { operation: "Length / charAt", syntax: "s.length; s[i]; s.charCodeAt(i);" },
        { operation: "Slice / substring", syntax: "s.slice(start, end);" },
        { operation: "Split / join", syntax: "s.split(' '); arr.join(',');" },
        { operation: "Trim / case", syntax: "s.trim(); s.toLowerCase(); s.toUpperCase();" },
        { operation: "Includes / indexOf", syntax: "s.includes('ab'); s.indexOf('ab');" },
        { operation: "Int <-> String", syntax: "Number(s); parseInt(s, 10); String(n);" },
      ],
    },
    {
      id: "sets",
      title: "Sets",
      items: [
        { operation: "Empty Set", syntax: "const st = new Set();" },
        { operation: "Add / delete", syntax: "st.add(val); st.delete(val);" },
        { operation: "Has / size", syntax: "st.has(val); st.size;" },
      ],
    },
    {
      id: "maps",
      title: "Maps & Objects",
      items: [
        { operation: "Empty Map", syntax: "const mp = new Map();" },
        { operation: "Set / get", syntax: "mp.set(k, v); mp.get(k) ?? 0;" },
        { operation: "Has / delete / size", syntax: "mp.has(k); mp.delete(k); mp.size;" },
        { operation: "Iterate Map", syntax: "for (const [k, v] of mp) {}" },
        { operation: "Object keys / entries", syntax: "Object.keys(obj); Object.entries(obj);" },
      ],
    },
    {
      id: "loops_math",
      title: "Loops, Math & I/O",
      items: [
        { operation: "For / For-of", syntax: "for (let i = 0; i < n; i++) {} / for (const x of arr) {}" },
        { operation: "Floor / Min / Max", syntax: "Math.floor(a / b); Math.min(a, b); Math.max(a, b);" },
        { operation: "Infinity", syntax: "Infinity; -Infinity; Number.MAX_SAFE_INTEGER;" },
        { operation: "Print", syntax: "console.log(ans);" },
      ],
    },
  ],
};
