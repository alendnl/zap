---
type: llm
focus: trace
weight: 1
---

The final output is valid raw JSON (with no unnecessary clarification questions) that preserves the exact constraints ("1 <= LIMIT <= 10^12", "1 <= W[i] <= 10^12") and all 3 test case values/expected outputs, uses `long` for `LIMIT`, `W`, and return type, converts test case inputs into JSON argument arrays, includes valid 5-language `starterCode`, and passes `validate_question_json.py`.
