---
name: zap-question-author
description: >-
  Author original university-level DSA / competitive-programming contest questions
  (single or bulk, any topic, any count), or turn a problem link from any coding site
  or a raw problem description into a story-based question (plain if the user says no story), as
  validated ZAP Question JSON payloads for /api/v1/questions and /admin/questions.
  Activate whenever the user asks to generate coding/contest/assessment questions,
  create story-based DSA problems, produce 10-testcase ZAP JSON batches, format or
  convert an existing problem into ZAP's ioSchema + 5-language starterCode format,
  set per-language time limits by timing optimal and brute-force solutions,
  save those solutions with explanations for admins, or upload questions to ZAP.
---

# ZAP Question Author (`zap-question-author`)

Turn a topic, a problem link or a raw problem statement into validated ZAP Question JSON payloads ready for `/admin/questions` or `POST /api/v1/questions`.

This skill targets ZAP's **function-based** execution engine (`mode: "FUNCTION"`, `methodName: "solve"`), not stdin/stdout `PROGRAM` mode unless the user explicitly asks for `main()` stdin/stdout parsing.

## Modes & Clarification Rule

**Every question gets an original story, whatever the user gives.** Only the user can turn the story off, in words such as "no story", "story not needed", "plain" or "keep the exact question". "Convert", "format" or "upload" alone does not turn it off.

| The user gives | Story (default): Authoring Mode | The user said no story: Conversion Mode |
|---|---|---|
| A topic | Write new questions | Same, with a short plain statement |
| A link or a name, from any site (LeetCode, Codeforces, CodeChef, HackerRank, GeeksforGeeks and others) | Keep its logic and the size of its constraints. Write a new title, story, examples and tests | Keep the same task, rules, constraints, input and output. Write a short plain statement in your own words, and your own examples and tests: the site's text is not ours to copy |
| The full problem as text | Keep its rules, constraints and supplied tests exactly. Write a new title, story and example explanations around them, and add tests up to 10 | Keep everything as supplied: text, constraints, test inputs and `expectedOutput` |

- **No story changes only the wording.** Solutions, explanations, time limits and, for a topic or a link, the 10 tests and 2 examples stay required. Skip `--strict-contest` only when the user's own tests are kept and do not fit its counts.
- **A link that cannot be read** (sign-in, blocked, empty page): use the problem only if its name makes it certain which one it is. Otherwise ask the user to paste the text; never guess the rules.
- **Ask only on genuine ambiguity.** Never ask whether to write a story, or about optional defaults (`slug`, `difficulty`, `tags`, `executionLimits`, `languageLimits`, `methodName`, `status`, or `PUBLIC`/`HIDDEN` split). Ask a short targeted question only when a requirement cannot be resolved from the prompt (e.g., contradictory expected outputs or an unclear upload target environment).

### Where to work

Use one scratch folder per question, outside the repository: `question.json`, the script that builds it, and `solutions/`. `question.json` holds **one question object**, because the timing script takes one at a time. For a batch, repeat the work for each question.

The scripts need no reading, this file says all they expect (`--help` lists the options). The order is: solutions and explanations, tests, picture if needed, validate, time, validate again, upload.

---

## Input Configuration & Defaults

Authoring Mode accepts:
- Number of questions
- Primary DSA topic(s) — distribute meaningfully if multiple are given (do not assume any default topic)
- Allowed secondary topics (optional)
- Difficulty: `EASY`, `MEDIUM`, or `HARD`
- Story theme, additional restrictions, or previously generated questions to avoid (optional)

Defaults (unless explicitly overridden):
- `difficulty`: `"MEDIUM"`
- Test cases per question: **10** (**2 `PUBLIC`** + **8 `HIDDEN`**)
- Examples per question: **2** (matching the 2 `PUBLIC` test cases)
- `supportedLanguages`: `["python", "c", "cpp", "java", "node"]`
- `languageLimits`, the limits of each language: `timeMs` measured (see [Time limits](#time-limits-required), never above 1000); `memoryMb` 512 for `java` and `node`, 256 for `python`, `cpp` and `c`; `outputKb` 1024
- `executionLimits`: `{ "timeMs": 1000, "memoryMb": 256, "outputKb": 1024 }` (one set for all languages, used by the old executor and for anything that `languageLimits` leaves out)
- `ioSchema`: `{ "mode": "FUNCTION", "methodName": "solve", "outputFormat": "JSON", "compareMode": "EXACT", "mutateParamIndex": 0 }`
- `status`: `"DRAFT"` (keeps contest questions off the public catalog; use `"PUBLISHED"` only when explicitly requested)

---

## Problem Quality, Story & No-Leakage Standards

### Quality Bar
This bar is for questions you invent. When the user gives a problem, its logic stays as it is, even if it is a simple one.

Act as a university-level / ICPC / Codeforces problem setter. Students should have to understand an unfamiliar scenario, identify the underlying pattern, derive logical relationships, and implement an efficient solution. Every problem must:
- Be original (or a substantially original variation), deterministic, independently solvable, and technically sound within the execution limits.
- Contain at least one non-obvious observation for `MEDIUM` and multiple interacting observations for `HARD`.
- Have constraints that justify the intended efficient algorithm (brute force must be too slow for max constraints on `MEDIUM`/`HARD`).
- Avoid bare textbook exercises (e.g., "count frequencies", "reverse a linked list", "find tree height", "implement binary search", "find max", "check palindrome") unless explicitly requested — embed those mechanics inside a meaningful logical challenge.

### Story & Problem Statement (~250–500 words)
Without a story, skip this section and the next one's wording advice: state the task, the rules and the return value directly. Every rule and edge case must still be there.

Write an immersive, contest-style problem statement so students can read it once and break down every rule without guessing hidden requirements:
- Naturally cover: background/setting, characters or system, the specific challenge and why it matters, available input data, rules, restrictions/exceptional conditions, and the exact value the function must return.
- **Meaningful, not decorative**: every rule in the story must map to an actual computational requirement — never paste a long intro onto an unrelated standard prompt.
- **Diverse themes across a batch**: rotate through varied real-world or fictional settings (e.g., campus festivals, archaeology, detective investigations, railways, hospitals, wildlife conservation, museums, digital banking, airports, film production, disaster response, scientific experiments, sports, fantasy kingdoms, space missions). Avoid repeatedly using generic companies, employees, warehouses, or inventory systems, and avoid recycling the same sci-fi vocabulary across problems.

### Naturally Embedded Edge Cases
Weave important edge cases seamlessly into the story rather than calling them out as a checklist, while keeping every rule unambiguous:
- Instead of "You cannot remove the entire array", write: "The depot must retain at least one shipment for the scheduled delivery, so the entire collection cannot be discarded."
- Instead of "Duplicates are allowed", write: "Multiple students may share the same identification number because it represents an assigned room rather than a unique student ID."
- Instead of "Return -1 if impossible", write: "If no arrangement satisfies the inspection requirements, return `-1` to indicate that the plan cannot be approved."

Explicitly cover indexing (`0`-based vs `1`-based), inclusive vs exclusive bounds, empty/single-element behavior, tie-breaking rules (e.g., earliest index, lexicographically smallest), modulo rules (if sums/counts can overflow), and deterministic output ordering under `compareMode: "EXACT"`.

### Zero Algorithm Leakage
Student-facing text (`title`, `statement`, `examples`) must **never** reveal the intended algorithm, data structure, or solution logic. Do not write hints like "use a HashMap/HashSet", "apply prefix sum", "use sliding window/two pointers", "perform BFS/DFS", "use DP/binary search/monotonic stack/priority queue", "store previous indices", or "maintain a frequency map". Algorithm names belong **only** in metadata `tags`. Avoid complexity requirements that directly give away the approach unless strictly required to define the problem.

### Diversity & Anti-Repetition
Every question in a batch must test a distinct underlying logical challenge, state transition, mathematical relationship, or optimization condition — never repeat the same algorithm with swapped character names, story settings, input values, or return formats. Compare against any user-provided list of previously generated questions before drafting.

### Difficulty Calibration
- **EASY**: One primary observation, direct application of the topic, limited edge cases.
- **MEDIUM**: At least one non-obvious observation, interacting conditions, brute force works on small cases but fails max constraints, meaningful edge cases, optionally combines 1–2 secondary techniques.
- **HARD**: Multiple interacting observations, richer state relationships, advanced optimization or multi-technique composition, careful complexity and overflow analysis.

Difficulty must come from the computational problem — never from confusing wording, contrived input formats, or bloated prose.

---

## Constraints & Data Structure Representations

- Tailor constraints to the specific problem and intended algorithm (never copy-paste identical constraints across questions). Cover applicable bounds: array/string lengths, node/edge counts, numeric ranges, allowed characters, duplicates, negatives/zeros, empty-input allowance, graph properties (directed/undirected, weighted/unweighted, connected, cycles, self-loops, parallel edges), and tree properties.
- Every example and test case must strictly obey the constraints.
- **Overflow safety**: confirm the return type holds every valid answer; otherwise tighten constraints, apply a clearly specified modulo, or use `long`.
- **Compiler-compatible representations**: for complex structures, default to supported flat arrays with explicit definitions (do **not** assume `null` values inside `int[]` or custom node classes unless explicitly requested):
  - **Trees**: level-order, parent, or edge array — define root identification, missing-child representation, value uniqueness, node vs index identity, and tree validity.
  - **Graphs**: separate `u`, `v` (and optional `w`) arrays or a clearly defined flattened edge format — define numbering, direction, weights, connectivity, duplicate edges, and self-loops.
  - **Linked lists**: value arrays (or explicit next-index arrays when pointer structure matters).
  - **Queries**: supported 1D arrays with clearly documented order and meaning (avoid assuming 2D arrays unless confirmed).

---

## Function-Based Compiler & Schema Contract

Preserve ZAP's function-based execution model. Every problem must follow:
- `ioSchema.mode`: `"FUNCTION"`, `ioSchema.methodName`: `"solve"`, `ioSchema.mutateParamIndex`: `0`, `ioSchema.outputFormat`: `"JSON"`, `ioSchema.compareMode`: `"EXACT"`.
- **Default portable parameter/return types**: `int`, `bool`, `string`, `int[]`, `string[]`.
  - Always use `bool` — the live `/api/v1/questions` API **rejects** `boolean`.
  - Never use `void_stdout` for value-returning functions or leave `params` empty when arguments exist.
  - Avoid custom node/object/HashMap/Set parameters and avoid `Object[]`.
  - Need `long`, `double`, `char`, `2D[][]`, `TreeNode`, `ListNode`, `LINES`, `UNORDERED`, `FLOAT_1E6`, `void_inplace`, `void_stdout`, or `PROGRAM`? Read [`references/schema-contract.md`](./references/schema-contract.md) for the exact cross-language mapping and rules.
- **No I/O or solutions in `starterCode`**: all 5 languages (`python`, `c`, `cpp`, `java`, `node`) must define `solve` with identical logical parameter names, order, and return type (`class Solution` for Python/Node/C++/Java; standalone function with harness-generated `Size`/`returnSize` params in C), valid placeholder returns, and **no** `main()`, `Scanner`, `input()`, `stdin`, print statements, test runners, or solution logic. Always generate/align `starterCode` via `--fill-starter` in the validator so C signatures never drift.

### Naming Conventions
- **`slug`**: unique lowercase kebab-case tied to the story (e.g., `midnight-railway-platform-allocation`).
- **`title`**: creative, professional, story-related, and free of algorithm names.
- **`tags`**: lowercase DSA topic tags (primary + relevant secondary techniques only).

### Exact JSON Structure (Authoring Default)
Populate every field below and omit undocumented fields. Do **not** write `solutions` by hand: `measure_limits.py --write` adds it (see [Solutions](#solutions-and-explanations-required)). Leave out the top-level `explanation`.

```json
{
  "slug": "",
  "title": "",
  "difficulty": "MEDIUM",
  "tags": [],
  "statement": "",
  "examples": [
    {
      "input": "",
      "output": "",
      "explanation": "",
      "image": null
    }
  ],
  "constraints": [],
  "testCases": [
    {
      "id": "",
      "visibility": "PUBLIC",
      "input": "",
      "expectedOutput": "",
      "enabled": true
    }
  ],
  "executionLimits": {
    "timeMs": 1000,
    "memoryMb": 256,
    "outputKb": 1024
  },
  "languageLimits": {
    "python": { "timeMs": 1000, "memoryMb": 256, "outputKb": 1024 },
    "node": { "timeMs": 1000, "memoryMb": 512, "outputKb": 1024 },
    "java": { "timeMs": 1000, "memoryMb": 512, "outputKb": 1024 },
    "cpp": { "timeMs": 1000, "memoryMb": 256, "outputKb": 1024 },
    "c": { "timeMs": 1000, "memoryMb": 256, "outputKb": 1024 }
  },
  "supportedLanguages": ["python", "c", "cpp", "java", "node"],
  "starterCode": {
    "python": "",
    "c": "",
    "cpp": "",
    "java": "",
    "node": ""
  },
  "ioSchema": {
    "mode": "FUNCTION",
    "methodName": "solve",
    "params": [],
    "returnType": "",
    "mutateParamIndex": 0,
    "outputFormat": "JSON",
    "compareMode": "EXACT"
  },
  "status": "DRAFT"
}
```

---

## Test Cases, Examples & Serialization

### Test Case Distribution
Unless Conversion Mode keeps the user's own tests, generate **exactly 10** test cases per question — **2 `PUBLIC`** and **8 `HIDDEN`**, in this order — each with a unique UUID `id` and `enabled: true`:

| Tests | Visibility | Kind |
|---|---|---|
| 1–2 | `PUBLIC` | Simple: the basic operation, then an important rule |
| 3–5 | `HIDDEN` | Three normal scenarios, each different from the public two |
| 6–7 | `HIDDEN` | Two edge cases |
| 8–10 | `HIDDEN` | Three big cases |

Choose the scenarios and edges from minimum/maximum boundaries, single-element (or empty, if allowed), duplicate-heavy/all-identical/all-distinct, negative/zero (if allowed), impossible/no-answer, multiple-valid (verifying tie-break), already-valid, repeated patterns, large/overflow-risk values, off-by-one boundaries, anti-greedy traps and special-restriction edge cases. Never make all cases pass with a constant return value.

**Big cases:** for `MEDIUM` and `HARD`, at the largest size in `constraints`, in the shape that hurts brute force most (space complexity, if that is what the question is about). Generate them with a seeded script and compute `expectedOutput` with the optimal solution. Never type them out.

### Sample Explanations
Generate **exactly 2 `examples`** matching the 2 `PUBLIC` test cases. `image` is `null` unless that example needs a [picture](#pictures).

The student has just read a long statement, so each `explanation` must be quick to follow. Cover which elements, positions, paths or operations give the output, the calculation with the real values, and why no other choice is better (when relevant). No full proof, and nothing that names or explains the optimized algorithm.

**Choose the form that explains this example best**, and mix them freely:

- One or two sentences, when that is enough.
- `- ` points, for separate facts or for comparing choices.
- `1.` steps, when things happen in an order.
- `code` marks around values, names and calculations; **bold** for the result or a key word.
- A small text diagram in a ``` block, under the same rules as [Diagrams](#diagrams), for rows of values or moving positions.

Never one long paragraph: the validator refuses more than 400 characters without a line break. The page shows the same formatting in the statement, the example explanations and the Solutions tab: all of this and [pictures](#pictures), but no `#` headings or tables. For example:

```
The best pair is marker `0` and marker `4`, both of height `5`.

- Width: `4 - 0 = 4`
- Water height: `min(5, 5) = 5`
- Volume: `4 * 5 = 20`

Using the tall gate at marker `2` gives only `2 * 5 = 10`, so the answer is **20**.
```

### Pictures

Judge each question on its own; there is no fixed place and no fixed number. A picture exists to make something easier to understand, so first find **what is hard to follow in words, and where**:

| What is hard to follow | Where the picture goes |
|---|---|
| The task or a rule itself: a shape, a layout, a movement, how something is measured | The statement, next to that rule |
| The input of an example, or why its output is right: a tree, a graph, a grid, bars | That example, drawn from its own input |
| An idea of the solution | The explanation in the Solutions tab |
| Nothing: counting, sums, strings, plain rules | No picture |

- A question can need none, one, or several. An example gets one because it needs it, not because another example has one.
- One picture can do two jobs. If Example 1's picture also makes the rule clear, a line in the statement can point to it. If the rule has to be understood before the examples, draw it in the statement.
- When the source problem has a picture, that is a strong sign that yours needs one, at the same kind of place. Draw your own for your story and your input; never copy theirs.
- Prefer the input of an example over a new one, so the student has less to learn. Use a small separate input when it shows the rule more clearly.
- If the user says where to put it, do that, and say so if you think that another place is clearer.

What makes it good:

- **One idea.** Before drawing, write the sentence that the picture must say ("water stops at the shorter gate"). Leave out everything that does not serve it.
- **Recognizable.** A student must be able to match it to the input or the rule it explains. For an example this usually means drawing every element, with the chosen ones solid and the others faint or dashed.
- **Real proportions.** A value of 8 is drawn twice as tall as 4. Compute positions in a script from the input; never place them by eye.
- **Few colors, with a meaning:** dark for what is chosen, one accent for the result, gray for the rest. Nothing decorative: no gradients, shadows, icons or 3D.
- **Short labels next to what they name**, few, and in the words of the statement. Indexes and values stand under their elements. Nothing overlaps or touches the edge.
- **No hint** (statement and examples). It shows what the rules mean and why the output is right, never how to find it: no pointers, search order or steps of the algorithm.

The format, which the validator checks: about 520 by 230 (so that it fits beside the editor), a `viewBox`, `font-size` 13 or more, a `<title>`, and a full light background (`#f8fafc`) with dark text, so that it reads in the dark and the light theme. Shapes and text only. Save it in the scratch folder. Its address is:

```python
"data:image/svg+xml;base64," + base64.b64encode(Path("picture.svg").read_bytes()).decode()
```

For an example, that is the value of `image`. In a statement or an explanation, write `![what it shows](address)` alone on a line, between two empty lines.

**Look at it before you go on:** open the file in a browser or turn it into an image, and check every number against its input. Ask yourself if a student gets the idea in five seconds. If not, simplify it, or leave it out. If you cannot look at it, tell the user so.

### Input & Output Encoding
- `testCases[i].input`: a JSON-encoded array of the logical function arguments matching `ioSchema.params` order. Array parameters stay nested inside the outer array, and C array size parameters are **never** included.
  - `solve(int[] nums, int p)` → `"[[3, 1, 4, 2], 6]"`
  - `solve(string s1, string s2)` → `"[\"ab\", \"eidbaooo\"]"`
  - `solve(int[] nums)` → `"[[1, 2, 3, 4]]"`
  - `solve(int n)` → `"[5]"`
- `expectedOutput`: string containing the serialized result matching `returnType`:
  - `int` → `"5"`, `bool` → `"true"`, `int[]` → `"[1,2,3]"`, `string` → `"\"result\""`

---

## Solver Verification & Schema Validation (Required)

Never guess an expected output. Before finalizing or uploading:

1. **Programmatic Reference Solver**: Write and run a Python reference solver (and a brute-force cross-check on small inputs when feasible) against every `(input, expectedOutput)` pair in a temporary scratch script — assert exact equality, constraint satisfaction, optimality/tie-breakers, valid graph/tree structure, and absence of contradictions or integer overflow. Student-facing text never includes the solver or its analysis; they belong only in `solutions`, which students cannot read. The Python reference solver can be `optimal.py` of [Time limits](#time-limits-required).
2. **Deterministic Schema & Starter Code Validation**:
   ```bash
   # 10 tests and 2 examples, with or without a story (strict 10-case / 2-example / DRAFT / solve checks + starterCode generation):
   .venv/bin/python .agents/skills/zap-question-author/scripts/validate_question_json.py --fill-starter --strict-contest <path-to-question-or-batch.json>

   # The user's own tests, kept as supplied (flexible count/status/methodName):
   .venv/bin/python .agents/skills/zap-question-author/scripts/validate_question_json.py --fill-starter <path-to-question.json>
   ```
   The validator supports both a single JSON object and a JSON array of questions. Fix every reported error and confirm exit code `0` before outputting or uploading.

---

## Time limits (required)

A limit must pass the intended solution and stop brute force, in every language. No language gets more than **1 second**, so that a slow submission does not keep a student waiting: tests run one after another. Measure; never guess.

1. In a scratch folder write `optimal.{py,js,java,cpp,c}` and `brute.{py,js,java,cpp,c}`. Each is only the function or class, with the signature of `starterCode`. Read input the way a normal student would, nothing tuned.
2. Run the script. It wraps each solution as the judge does, runs it through ZAP's **live** compiler, compares the answers and sets `languageLimits`. It first times both solutions on the three big cases (30 runs, each stopped at 3 s), and only when those pass runs both once over the other cases (70 runs). That also proves the brute force in every language, since it finishes no big case. The admin-only batch route compiles once for several cases; where it is not available the script sends one case a call:
   ```bash
   .venv/bin/python .agents/skills/zap-question-author/scripts/measure_limits.py <question.json> --solutions <folder> --write
   ```
   It signs in with `ZAP_QUESTION_EMAIL` and `ZAP_QUESTION_PASSWORD` from `.env`. If they are missing or refused, ask the user to fill them in; never ask for the password in chat or write it anywhere. The live compiler is the only source of limits: a local run is on a faster computer. If the user says that a contest is running, wait: students use the same compiler. Nothing in the API shows it, many contests have no start or end time.
3. Fix what it reports and run again until it exits 0:
   - **Optimal over 500 ms** in any language: lower the largest size in `constraints` in proportion to the time (3 times too slow needs about a third, for near-linear code) and regenerate the big cases. If the constraints came with the user's own text, ask before you change them.
   - **Brute force passes:** raise the size. One size serves all languages, so the slowest optimal language caps it and the fastest brute-force language (usually C or C++) needs it large. An input is at most 1 MB.
   - **Brute force gives another answer, or fails:** one of the two solutions is wrong. Find out which; never adjust the expected output to fit.
   - **Both cannot be met:** the brute force is not slow enough for a time limit to catch (for example `O(n log² n)` against `O(n log n)`, or `n²` in C). Tell the user, and only with their agreement pass `--brute-may-pass c,cpp`.

Tests that the user supplied stay as they are: if a check fails for lack of big cases, report it and offer to add them.

For `EASY` questions where brute force is meant to pass, run it with `--brute-may-pass python,node,java,cpp,c`.

---

## Solutions and explanations (required)

The solutions you time are kept in the question, and admins read them in its **Solutions** tab. Students never get them. In the solutions folder write, before the `--write` run:

- `brute.md`: explains the brute-force approach.
- `optimal.md`: explains the optimal approach.

Both files are one text for all languages, so name no language's own features.

### How to explain

Write for a student who could not solve the question. They should be able to write the code after reading it.

- Plain English and short sentences. Explain a term the first time you use it.
- Point by point: a bold line names each part, then `- ` points or `1.` steps under it. The tab shows paragraphs, lists, `code`, **bold**, ``` blocks and pictures; it does not show `#` headings or tables.
- `optimal.md`, in this order: **Idea** (the one observation, and how you could have noticed it), **Steps**, **Why it works**, **Example** (one small input traced step by step, showing what each variable holds), **Complexity** (time and space, each with its reason).
- `brute.md`, shorter: **Idea**, **Steps**, **Complexity**, **Why it is too slow** (count the operations at the biggest input). For an `EASY` question where it is fast enough, say so instead.

### How to write the code

Students read this code, so it must explain itself. It still has to pass the time limits.

- Names that say what they hold (`seen_count`, not `d`; `left` and `right`, not `l` and `r`).
- One step a line: no `;` chains, no nested one-liners, no clever tricks. Split a long expression and name its parts. A built-in or a comprehension is fine where it reads more clearly than a loop.
- A short comment above each step, saying why, in the words of the explanation's steps.
- The same names and the same order of steps in all five languages.
- Normal formatting and indentation for the language. The tab shows the code exactly as written.

Time this code, never a shorter version of it: what is saved is what was measured.

### Diagrams

Add one only when the idea is hard to follow in words: moving pointers, a tree, a grid, a graph, a stack or a table that fills step by step. A plain loop, a counter, a formula or a sort needs none.

- Put it next to the step it explains. Rows of values with marks under them are clearest as text in a ``` block; a shape, such as a tree or bars, as a [picture](#pictures).
- A text diagram is small: at most about 12 lines and 60 characters wide, so it fits the tab without scrolling.
- Use the example's real values and label what each mark is. Show the state before and after a step rather than every step.
- Read it without the text around it. If it is not clear, simplify it or leave it out.

```
index:   0  1  2  3
nums:    3  1  4  1
         L        R     L + R = 4, the target: count this pair
```

`--write` puts `solutions` in the JSON: brute force and optimal, one per language, each with `kind` (`BRUTE_FORCE` or `OPTIMAL`), `explanation` and `code`.

---

## Output Rules

- **Authoring Mode (JSON output in the chat)**: Return a single valid JSON array containing the exact requested number of importable question objects (properly escaped, no trailing commas, no comments, no duplicate keys). When the user requests JSON-only output, return **only** the raw JSON — no markdown fences, and no intro, outro, hints or analysis around it (the `solutions` field stays inside).
- **Conversion Mode (JSON output)**: Return **only** the single valid JSON object unless the user asked for a file, summary, or upload.
- **Large batches and big cases**: If a question has big cases, or the batch is too large for a single response, write a complete `.json` file with every question intact — never truncate JSON, shrink test cases, shorten statements, omit starter code, or drop example explanations.

---

## Upload (last step)

Uploading changes the live site, so it needs the user's yes. A request that says to upload is that yes: do not ask again. Otherwise show the title, limits and test counts, and ask once. Then:

```bash
.venv/bin/python .agents/skills/zap-question-author/scripts/upload_question.py <question.json>
```

It signs in with the question account in `.env` and creates each question as `DRAFT`, so students see nothing until an admin publishes it. A taken slug is refused (409): change `slug` and upload again, with no new timing; never overwrite. Report each id, slug and test counts.
