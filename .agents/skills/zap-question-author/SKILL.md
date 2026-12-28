---
name: zap-question-author
description: >-
  Author original university-level DSA / competitive-programming contest questions
  (single or bulk, any topic, any count) or convert raw problem descriptions into
  validated ZAP Question JSON payloads for /api/v1/questions and /admin/questions.
  Activate whenever the user asks to generate coding/contest/assessment questions,
  create story-based DSA problems, produce 10-testcase ZAP JSON batches, format or
  convert an existing problem into ZAP's ioSchema + 5-language starterCode format,
  or upload questions to ZAP.
---

# ZAP Question Author (`zap-question-author`)

Generate original, contest-grade DSA problems — or convert raw problem statements — into validated ZAP Question JSON payloads ready for `/admin/questions` or `POST /api/v1/questions`.

This skill targets ZAP's **function-based** execution engine (`mode: "FUNCTION"`, `methodName: "solve"`), not stdin/stdout `PROGRAM` mode unless the user explicitly asks for `main()` stdin/stdout parsing.

## Modes & Clarification Rule

1. **Authoring Mode (default)** — User asks to generate 1 or N questions on a topic (e.g., "generate 5 medium hashing questions", "create contest problems on trees"). Follow every authoring, story, no-leakage, test-case, and validation rule below.
2. **Conversion Mode** — User supplies a complete problem statement, constraints, and raw test cases to format for ZAP. Preserve the original requirements, constraints, test-case inputs, and `expectedOutput` values faithfully — do not invent, simplify, or alter them. Structure them into ZAP JSON + `ioSchema`, align `starterCode`, and validate (skip `--strict-contest` if the supplied problem doesn't have 10 test cases / 3 examples).
3. **Ask Only on Genuine Ambiguity** — Never ask about optional defaults (`slug`, `difficulty`, `tags`, `executionLimits`, `languageLimits`, `methodName`, `status`, or `PUBLIC`/`HIDDEN` split). Ask a short targeted question only when a requirement cannot be resolved from the prompt (e.g., contradictory expected outputs or an unclear upload target environment).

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
- Test cases per question: **10** (**3 `PUBLIC`** + **7 `HIDDEN`**)
- Examples per question: **3** (matching the 3 `PUBLIC` test cases)
- `supportedLanguages`: `["python", "c", "cpp", "java", "node"]`
- `languageLimits`, the limits of each language: `timeMs` 1000 for all; `memoryMb` 512 for `java` and `node`, 256 for `python`, `cpp` and `c`; `outputKb` 1024
- `executionLimits`: `{ "timeMs": 2000, "memoryMb": 256, "outputKb": 1024 }` (one set for all languages, used by the old executor and for anything that `languageLimits` leaves out)
- `ioSchema`: `{ "mode": "FUNCTION", "methodName": "solve", "outputFormat": "JSON", "compareMode": "EXACT", "mutateParamIndex": 0 }`
- `status`: `"DRAFT"` (keeps contest questions off the public catalog; use `"PUBLISHED"` only when explicitly requested)

---

## Problem Quality, Story & No-Leakage Standards

### Quality Bar
Act as a university-level / ICPC / Codeforces problem setter. Students should have to understand an unfamiliar scenario, identify the underlying pattern, derive logical relationships, and implement an efficient solution. Every problem must:
- Be original (or a substantially original variation), deterministic, independently solvable, and technically sound within the execution limits.
- Contain at least one non-obvious observation for `MEDIUM` and multiple interacting observations for `HARD`.
- Have constraints that justify the intended efficient algorithm (brute force must be too slow for max constraints on `MEDIUM`/`HARD`).
- Avoid bare textbook exercises (e.g., "count frequencies", "reverse a linked list", "find tree height", "implement binary search", "find max", "check palindrome") unless explicitly requested — embed those mechanics inside a meaningful logical challenge.

### Story & Problem Statement (~250–500 words)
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
Populate every field below and omit undocumented fields. Do **not** include top-level `explanation` or `solutions` unless the user explicitly asks for them (ZAP's model accepts them as optional fields, while contest-bank payloads omit them to avoid leaking solutions).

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
    "timeMs": 2000,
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

### Test Case Distribution (Authoring Mode)
Generate **exactly 10** test cases per question — **3 `PUBLIC`** and **7 `HIDDEN`** — each with a unique UUID `id` and `enabled: true`:
- **3 `PUBLIC` cases**: (1) basic operation, (2) important rule/condition, (3) less obvious scenario.
- **7 `HIDDEN` cases**: non-redundant, constraint-valid cases tailored to the problem — choose from minimum/maximum boundaries, single-element (or empty, if allowed), duplicate-heavy/all-identical/all-distinct, negative/zero (if allowed), impossible/no-answer, multiple-valid (verifying tie-break), already-valid, repeated patterns, large/overflow-risk values, off-by-one boundaries, anti-greedy traps, anti-brute-force stress cases, and special-restriction edge cases. Never make all cases pass with a constant return value.

### Sample Explanations
Generate **exactly 3 `examples`** matching the 3 `PUBLIC` test cases (`image: null`). Each `explanation` must clearly trace which elements, positions, paths, or operations produce the output, why rules are satisfied, and why a better answer is impossible (when relevant) — without naming or explaining the optimized algorithm.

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

1. **Programmatic Reference Solver**: Write and run a Python reference solver (and a brute-force cross-check on small inputs when feasible) against every `(input, expectedOutput)` pair in a temporary scratch script — assert exact equality, constraint satisfaction, optimality/tie-breakers, valid graph/tree structure, and absence of contradictions or integer overflow. Never include the solver or its analysis in the final JSON output.
2. **Deterministic Schema & Starter Code Validation**:
   ```bash
   # Authoring Mode (strict 10-case / 3-example / DRAFT / solve checks + starterCode generation):
   .venv/bin/python .agents/skills/zap-question-author/scripts/validate_question_json.py --fill-starter --strict-contest <path-to-question-or-batch.json>

   # Conversion Mode (flexible count/status/methodName):
   .venv/bin/python .agents/skills/zap-question-author/scripts/validate_question_json.py --fill-starter <path-to-question.json>
   ```
   The validator supports both a single JSON object and a JSON array of questions. Fix every reported error and confirm exit code `0` before outputting or uploading.

---

## Output Rules

- **Authoring Mode (JSON output)**: Return a single valid JSON array containing the exact requested number of importable question objects (properly escaped, no trailing commas, no comments, no duplicate keys). When the user requests JSON-only output, return **only** the raw JSON — no markdown fences, intro/outro, solution explanations, algorithm hints, or complexity analysis.
- **Conversion Mode (JSON output)**: Return **only** the single valid JSON object unless the user asked for a file, summary, or upload.
- **Large batches**: If the batch is too large for a single response, write a complete `.json` file with every question intact — never truncate JSON, shrink test cases, shorten statements, omit starter code, or drop example explanations.

---

## API Upload Workflow (When Requested)

1. **Resolve API Base URL**: read `NEXT_PUBLIC_API_URL` from `ZAP-FE/.env.local` (or local `http://localhost:8000`).
2. **Check Slug Uniqueness**: query `GET <API_BASE>/api/v1/questions?summary=true&status=PUBLISHED`, `DRAFT`, and `ARCHIVED` with `Authorization: Bearer $ZAP_ADMIN_TOKEN` (from an environment variable; never hardcode or commit it) so no slug triggers `409 Conflict`.
3. **Upload & Verify**: `POST <API_BASE>/api/v1/questions` with `Content-Type: application/json` and `Authorization: Bearer $ZAP_ADMIN_TOKEN` for each validated question object. Confirm HTTP `201 Created` and report each created `id`, `slug`, `difficulty`, `status`, and `PUBLIC`/`HIDDEN` test case counts.
