---
name: zap-question-author
description: >-
  Author or convert DSA and competitive-programming problems into validated ZAP Question JSON
  payloads (with rich story-based statements, detailed explanations, ioSchema, solver-verified
  testCases, and 5-language starterCode) and optionally upload them via the ZAP admin API.
  Activate whenever a user provides a problem statement, problem gists/list, or test cases to
  author, format, convert, prepare for /admin/questions, or upload to ZAP.
---

# ZAP Question Author (`zap-question-author`)

Author story-based DSA problems or convert raw problem descriptions into validated ZAP Question JSON payloads ready for `/admin/questions` or direct API upload.

## Mode Selection

1. **Conversion Mode** (user supplies a complete statement, constraints, and raw test cases):
   - **Preserve Original Content Faithfully**: Never alter, simplify, or invent problem requirements, constraints, test case input values, or `expectedOutput` values. Only structure them into ZAP's JSON + `ioSchema` format.
   - **JSON-Only Output When Ready**: Return **only** the single valid JSON object unless the user asked for a file, summary, or API upload.

2. **Story-Based Authoring & Upload Mode** (user supplies problem gists, topics, or asks to create scenario/story-based questions, generate test cases, and/or upload):
   - Follow all **Story & Clarity Standards**, **Test Case & Solver Verification**, and **API Upload Workflow** rules below.

## Non-Negotiable Rules

1. **Ask Only If Absolutely Necessary**: Do NOT ask about optional defaults (`slug`, `difficulty`, `tags`, `executionLimits`, `methodName`, or `PUBLIC`/`HIDDEN` split). ONLY ask a short, targeted question if there is genuine ambiguity that cannot be resolved from the prompt (e.g., contradictory expected outputs or unclear target environment).
2. **Never Guess Outputs**: Every generated test case's `expectedOutput` MUST be verified by executing a reference solver against `testCase.input`.
3. **Always Validate Before Finalizing or Uploading**: Run `validate_question_json.py` (with `--fill-starter` when generating `starterCode`) and confirm exit code `0`.

---

## Story & Clarity Standards (Scenario-Based Questions)

When authoring scenario/story-based questions, students must be able to read the problem once, understand every rule, and break it down cleanly without guessing hidden requirements:

1. **Rich, Grounded Narrative (5–10 Lines)**:
   - Write a coherent **5–10 line** story (1–2 well-structured paragraphs) set in a realistic, everyday or domain-grounded context (e.g., transit, retail, logistics, scheduling, finance, agriculture, manufacturing, hospitality, publishing).
   - Never write a 2–3 line stub or "dummy" scenario.
   - Vary settings across a batch and avoid repetitive sci-fi clichés (do not reuse words like *telemetry*, *beacon*, *orbital*, *cipher*, *sensor*, *relay* across problems).
2. **Complete, Unambiguous Specification**:
   - Explicitly explain **every input parameter** and what its elements represent in the story.
   - State **all rules, boundary conditions, and edge cases** clearly:
     - Indexing (`0`-based vs `1`-based), inclusive vs exclusive ranges, empty/single-element behavior, and what to return when no valid answer exists (e.g., `-1`, `0`, `""`, `[]`).
     - Tie-breakers (e.g., earliest index, largest sum, lexicographically smallest).
     - Modulo requirements (e.g., `10^9 + 7`) if sums/counts can overflow.
     - Deterministic ordering rules when returning arrays/groups under `compareMode: "EXACT"` (e.g., preserve relative order, or sort inner/outer lists).
   - Keep the problem balanced: clear and self-contained for students to break down, without leaking the implementation code in the statement.
3. **Clear `examples` & Detailed `explanation`**:
   - Provide **2–3 `examples`**, each with a step-by-step `explanation` that traces *why* the input produces that output in terms of the story.
   - Write a thorough, student-friendly `explanation` (editorial) covering:
     - The core intuition / pattern (why brute force is slow or what invariant the optimal approach maintains).
     - Step-by-step walkthrough of the algorithm.
     - Key edge cases to watch out for.
     - Time and space complexity.

---

## Test Case & Solver Verification Standards

1. **Count & Split**:
   - Keep total test cases `<= 10` per question unless the user asks for more (typically **2–3 `PUBLIC`** matching the examples + **7–8 `HIDDEN`** = **9–10 total**).
2. **Edge-Case Coverage**:
   - Include minimum-size/empty inputs, single-element inputs, all-identical elements, strictly sorted/reverse inputs, boundary thresholds (`k = 0`, `k >= n`, exact equality vs strict inequality), and impossible/not-found cases.
3. **Programmatic Reference-Solver Check**:
   - Run a Python reference solver over every `(input, expectedOutput)` pair and assert exact equality before running the schema validator or uploading.

---

## Schema & Starter Code Workflow

1. **Read the Schema Reference (if needed)**: See [`references/schema-contract.md`](./references/schema-contract.md) for the exact `IOType` table, 5-language type mappings, and worked examples.
2. **Infer `ioSchema`**:
   - `mode`: `"FUNCTION"` (default) or `"PROGRAM"` (only when full `main()` stdin/stdout parsing is explicitly required).
   - `methodName`: `"solve"` by default.
   - Map parameters in order using supported `IOType`s (`int`, `long`, `double`, `bool`, `char`, `string`, `1D[]`, `2D[][]`, `TreeNode`, `ListNode`). Prefer `long` / `long[]` / `long[][]` when constraints exceed 32-bit signed integers (`> 2e9`).
   - `returnType`: prefer returning the answer directly (`int`, `long`, `string`, `int[]`, etc.). Use `"void_stdout"` only for multi-token custom stdout, or `"void_inplace"` (with `mutateParamIndex`) for in-place mutations.
   - `outputFormat`: `"JSON"` (default) or `"LINES"`.
   - `compareMode`: `"EXACT"` (default), `"UNORDERED"`, or `"FLOAT_1E6"`.
3. **Convert `testCases`**:
   - In `"FUNCTION"` mode, serialize every `testCase.input` as a JSON array string matching `ioSchema.params` in exact order and type.
   - Serialize `expectedOutput` cleanly (JSON-encoded for arrays/booleans/ints/strings; preserve raw strings when converting).
4. **Generate & Align `starterCode`**:
   - Include all 5 languages (`python`, `node`, `cpp`, `java`, `c`).
   - Use `--fill-starter` in the validator (or `ZAP-BE/app/questions/schema_utils.py:generate_starter_code`) so C's `Size`/`returnSize`/`returnColumnSizes` signatures always match `ioSchema`.
5. **Validate Programmatically**:
   ```bash
   .venv/bin/python .agents/skills/zap-question-author/scripts/validate_question_json.py --fill-starter <path-to-question.json>
   ```
   Fix any schema, JSON-arity, or starter-signature mismatch before finalizing or uploading.

---

## API Upload Workflow (When Requested)

When the user asks to upload questions to ZAP:

1. **Resolve API Base URL**:
   - Read `NEXT_PUBLIC_API_URL` from `ZAP-FE/.env.local` (e.g., `https://zap-api-394729648143.us-central1.run.app` or local `http://localhost:8000`).
2. **Set Visibility & Tags**:
   - `difficulty`: `"EASY"`, `"MEDIUM"`, or `"HARD"`.
   - `tags`: include topic and data-structure tags (e.g., `["two-pointers", "array"]`, `["sliding-window", "string"]`, `["hashing"]`, `["prefix-sum"]`, `["stack", "monotonic-stack"]`). Do **not** add `"basic-programming"` for DSA/contest questions.
   - `status`: use `"DRAFT"` when the user wants questions kept off the main student home page for later contest use; use `"PUBLISHED"` only when explicitly requested for the public catalog.
3. **Check Slug Uniqueness**:
   - Query `GET <API_BASE>/api/v1/questions?summary=true&status=PUBLISHED`, `DRAFT`, and `ARCHIVED` to ensure no slug collides (`409 Conflict`).
4. **Upload & Verify**:
   - `POST <API_BASE>/api/v1/questions` with `Content-Type: application/json` for each validated question JSON.
   - Confirm HTTP `201 Created` and report the created `id`, `slug`, `difficulty`, `status`, and test case counts.
