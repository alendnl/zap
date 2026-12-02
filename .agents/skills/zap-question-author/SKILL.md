---
name: zap-question-author
description: >-
  Convert raw DSA or competitive-programming problems (title, statement, constraints, examples,
  and raw test cases) into a validated ZAP Question JSON payload with ioSchema, JSON argument
  array testCases, and 5-language starterCode (Python, Node.js, C++, Java, C). Activate whenever
  a user provides a problem statement and test cases to format, convert, prepare for upload in
  /admin/questions, or turn into ZAP JSON — even if they don't mention "ioSchema" or "starter code".
---

# ZAP Question Author (`zap-question-author`)

Convert raw problem descriptions and test cases into a single valid ZAP Question JSON ready for `/admin/questions` (or API upload).

## Non-Negotiable Rules

1. **Preserve Original Content Faithfully**: Never alter, simplify, or invent problem requirements, constraints, test case input values, or `expectedOutput` values. Only structure them into ZAP's JSON + `ioSchema` format.
2. **Ask Only If Absolutely Necessary**: Do NOT ask about optional defaults (`slug`, `difficulty`, `tags`, `executionLimits`, `methodName`, or `PUBLIC`/`HIDDEN` split). ONLY ask the user a short, targeted question if there is genuine ambiguity that cannot be resolved from the statement and examples (for example, ambiguous raw token grouping or contradictory expected outputs).
3. **JSON-Only Output When Ready**: When no clarification is needed, return **only** the single valid JSON object (no surrounding prose or explanation) unless the user asked for a file or summary.

## Workflow

1. **Read the Schema Reference (if needed)**: See [`references/schema-contract.md`](./references/schema-contract.md) for the exact `IOType` table, 5-language type mappings, and worked examples.
2. **Infer `ioSchema`**:
   - Set `mode`: `"FUNCTION"` (default) or `"PROGRAM"` (only when full `main()` stdin/stdout parsing is explicitly required, such as multi-test-case `T` raw stdin with varying layouts).
   - Set `methodName`: `"solve"` by default (or the exact method name if specified).
   - Map parameters in order using supported `IOType`s (`int`, `long`, `double`, `bool`, `char`, `string`, `1D[]`, `2D[][]`, `TreeNode`, `ListNode`). Prefer `long` / `long[]` / `long[][]` when constraints exceed 32-bit signed integers (`> 2e9`).
   - Set `returnType`: prefer returning the answer directly (`int`, `long`, `string`, `int[]`, etc.). Use `"void_stdout"` only when the problem explicitly prints multi-token/custom stdout inside the method, or `"void_inplace"` (with `mutateParamIndex`) for in-place mutations.
   - Set `outputFormat`: `"JSON"` (default) or `"LINES"` when returning an array whose `expectedOutput` has one item per line.
   - Set `compareMode`: `"EXACT"` (default), `"UNORDERED"`, or `"FLOAT_1E6"`.
3. **Convert `testCases`**:
   - Preserve exact values and `expectedOutput` strings (only trim trailing newlines).
   - In `"FUNCTION"` mode, serialize every `testCase.input` as a JSON array string matching `ioSchema.params` in exact order and type.
   - Mark sample/example cases `"PUBLIC"` and remaining cases `"HIDDEN"` (first 2–3 `"PUBLIC"` if unspecified).
4. **Generate & Align `starterCode`**:
   - Include all 5 languages (`python`, `node`, `cpp`, `java`, `c`).
   - Ensure every parameter and return type matches `ioSchema` — especially C's `T* p, int pSize`, `T** p, int pSize, int* pColSize`, `int* returnSize`, and `int** returnColumnSizes` rules.
   - Optionally generate exact starter templates via `ZAP-BE/app/questions/schema_utils.py:generate_starter_code`.
5. **Validate Programmatically**:
   Run the bundled validator before returning or uploading:
   ```bash
   .venv/bin/python .agents/skills/zap-question-author/scripts/validate_question_json.py <path-to-question.json>
   ```
   Fix any schema, JSON-arity, or starter-signature mismatch before finalizing.
