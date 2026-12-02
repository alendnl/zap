#!/usr/bin/env python3
"""Deterministic validator for ZAP Question JSON payloads."""

import argparse
import json
from pathlib import Path
import re
import sys

REPO_ROOT = Path(__file__).resolve().parents[4]
ZAP_BE_DIR = REPO_ROOT / "ZAP-BE"
if str(ZAP_BE_DIR) not in sys.path:
    sys.path.insert(0, str(ZAP_BE_DIR))

from app.questions.models import QuestionCreate
from app.questions.schema_utils import generate_starter_code, validate_io_schema_and_testcases


def _check_starter_signatures(question: QuestionCreate) -> list[str]:
    errors: list[str] = []
    if not question.ioSchema:
        return ["ioSchema is missing"]
    if question.ioSchema.mode.value == "PROGRAM":
        for lang in ("python", "node", "cpp", "java", "c"):
            if not question.starterCode.get(lang, "").strip():
                errors.append(f"starterCode[{lang}] is empty")
        return errors

    method = question.ioSchema.methodName
    for lang in ("python", "node", "cpp", "java", "c"):
        code = question.starterCode.get(lang, "")
        if not code.strip():
            errors.append(f"starterCode[{lang}] is missing")
            continue
        if not re.search(rf"\b{re.escape(method)}\s*\(", code):
            errors.append(f"starterCode[{lang}] missing method '{method}'")

    # Verify C array size and returnSize parameters
    c_code = question.starterCode.get("c", "")
    c_sig_match = re.search(rf"\b{re.escape(method)}\s*\(([^)]*)\)", c_code)
    if c_sig_match:
        c_params_str = c_sig_match.group(1)
        expected_c_count = 0
        for p in question.ioSchema.params:
            if p.type.endswith("[][]"):
                expected_c_count += 3
            elif p.type.endswith("[]"):
                expected_c_count += 2
            else:
                expected_c_count += 1
        ret = question.ioSchema.returnType
        if ret.endswith("[][]"):
            expected_c_count += 2
        elif ret.endswith("[]"):
            expected_c_count += 1

        c_param_items = [x.strip() for x in c_params_str.split(",") if x.strip() and x.strip() != "void"]
        if len(c_param_items) != expected_c_count:
            errors.append(
                f"starterCode[c] parameter count mismatch: expected {expected_c_count} (including Size/returnSize), got {len(c_param_items)}"
            )
    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate ZAP Question JSON against ioSchema and testCases.")
    parser.add_argument("json_path", help="Path to question JSON file (or '-' for stdin)")
    parser.add_argument("--fill-starter", action="store_true", help="Regenerate starterCode from ioSchema and rewrite file")
    args = parser.parse_args()

    raw = sys.stdin.read() if args.json_path == "-" else Path(args.json_path).read_text(encoding="utf-8")
    try:
        data = json.loads(raw)
    except json.JSONDecodeError as exc:
        print(f"INVALID JSON: {exc}", file=sys.stderr)
        return 1

    try:
        question = QuestionCreate(**data)
    except Exception as exc:
        print(f"PYDANTIC VALIDATION FAILED: {exc}", file=sys.stderr)
        return 1

    if args.fill_starter and question.ioSchema is not None and args.json_path != "-":
        data["starterCode"] = generate_starter_code(question.ioSchema)
        Path(args.json_path).write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
        question = QuestionCreate(**data)

    if question.ioSchema is None:
        print("VALIDATION FAILED: ioSchema is required", file=sys.stderr)
        return 1

    try:
        validate_io_schema_and_testcases(question.ioSchema, question.testCases)
    except ValueError as exc:
        print(f"IOSCHEMA / TESTCASE VALIDATION FAILED: {exc}", file=sys.stderr)
        return 1

    if not question.testCases:
        print("VALIDATION FAILED: testCases must not be empty", file=sys.stderr)
        return 1

    sig_errors = _check_starter_signatures(question)
    if sig_errors:
        for err in sig_errors:
            print(f"STARTER CODE ERROR: {err}", file=sys.stderr)
        return 1

    print(
        f"OK: slug={question.slug} method={question.ioSchema.methodName} "
        f"params={len(question.ioSchema.params)} return={question.ioSchema.returnType} "
        f"testCases={len(question.testCases)}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
