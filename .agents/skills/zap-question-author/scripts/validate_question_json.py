#!/usr/bin/env python3
"""Deterministic validator for ZAP Question JSON payloads (single object or batch array)."""

import argparse
import base64
import json
from pathlib import Path
import re
import sys
from xml.etree import ElementTree

REPO_ROOT = Path(__file__).resolve().parents[4]
ZAP_BE_DIR = REPO_ROOT / "ZAP-BE"
if str(ZAP_BE_DIR) not in sys.path:
    sys.path.insert(0, str(ZAP_BE_DIR))

from app.questions.limits import check_language_limits
from app.questions.models import QuestionCreate
from measure_limits import PICTURE, explanation_problems
from app.questions.schema_utils import generate_starter_code, validate_io_schema_and_testcases

EXPECTED_LANGUAGES = ["python", "c", "cpp", "java", "node"]
_FORBIDDEN_STARTER_PATTERNS = [
    (re.compile(r"\bmain\s*\("), "main()"),
    (re.compile(r"\bScanner\b"), "Scanner"),
    (re.compile(r"\binput\s*\("), "input()"),
    (re.compile(r"\bstdin\b"), "stdin"),
    (re.compile(r"\bconsole\.log\s*\("), "console.log()"),
    (re.compile(r"\bprintf\s*\("), "printf()"),
    (re.compile(r"\bprint\s*\("), "print()"),
]

# Names of techniques that give the solution away to a student.
_LEAKS = re.compile(
    r"\b(hash ?(map|set|table)s?|two[- ]pointers?|sliding window|prefix sums?|binary search|dynamic programming"
    r"|memoi[sz]ation|monotonic (stack|queue)|priority queue|union[- ]find|topological sort|breadth[- ]first"
    r"|depth[- ]first|BFS|DFS|brute[- ]force|time complexity|O\([^)]*\))(?!\w)",
    re.IGNORECASE,
)


def _check_student_text(question: QuestionCreate) -> list[str]:
    texts = {"title": question.title, "statement": question.statement, "constraints": "\n".join(question.constraints)}
    texts |= {f"examples[{i}].explanation": ex.explanation or "" for i, ex in enumerate(question.examples)}
    errors = [error for name, text in texts.items() for error in _check_text_pictures(name, text)]
    texts = {name: PICTURE.sub(r"\1", text) for name, text in texts.items()}
    errors += [f"{name} gives the solution away: '{leak.group(0)}'" for name, text in texts.items()
              for leak in [_LEAKS.search(text)] if leak]
    # Students never see these, so they may name the technique.
    for text in {solution.explanation or "" for solution in question.solutions or []}:
        errors += _check_text_pictures("a solution's explanation", text, student=False)
    for name, text in texts.items():
        if name.startswith("examples") and text.strip():
            errors += explanation_problems(name, text)
            if any(len(line) > 400 for line in text.splitlines()):
                errors.append(f"{name} has a paragraph over 400 characters, hard to read: split it into points or shorter paragraphs")
    return errors


def _check_text_pictures(name: str, text: str, student: bool = True) -> list[str]:
    errors: list[str] = []
    for number, (shows, address) in enumerate(PICTURE.findall(text), 1):
        errors += _check_picture(f"{name}, picture {number}", address, student)
        if not shows.strip():
            errors.append(f"{name}, picture {number} needs words in ![...] that say what it shows")
    if "![" in PICTURE.sub("", text):
        errors.append(f"{name}: a picture must be ![what it shows](data:...) alone on its line")
    return errors


def _check_picture(name: str, image: str, student: bool = True) -> list[str]:
    """A picture is an SVG inside the question, so it needs no upload and no other website."""
    prefix = "data:image/svg+xml;base64,"
    if not image.startswith(prefix):
        return [f"{name} must start with {prefix}"]
    try:
        svg = base64.b64decode(image[len(prefix):], validate=True)
        if b"<!" in svg:
            return [f"{name}: leave out DOCTYPE, comments and CDATA"]
        root = ElementTree.fromstring(svg)
    except (ValueError, ElementTree.ParseError) as exc:
        return [f"{name} is not a readable SVG: {exc}"]
    errors = [f"{name} is over 15 KB, draw less"] if len(svg) > 15_000 else []
    if root.tag != "{http://www.w3.org/2000/svg}svg":
        errors.append(f"{name}: the root must be <svg xmlns=\"http://www.w3.org/2000/svg\">")
    try:
        width, height = float(root.get("width", "")), float(root.get("height", ""))
        if not (300 <= width <= 560 and 80 <= height <= 260 and root.get("viewBox")):
            raise ValueError
    except ValueError:
        errors.append(f"{name} needs a viewBox, a width of 300 to 560 and a height of 80 to 260, in plain numbers")
    for node in root.iter():
        tag = str(node.tag).rsplit("}", 1)[-1]
        if tag in {"script", "style", "foreignObject", "image", "animate", "animateTransform"}:
            errors.append(f"{name}: <{tag}> is not allowed")
        size = node.get("font-size")
        if size and not (re.fullmatch(r"[\d.]+", size) and float(size) >= 13):
            errors.append(f"{name}: font-size {size} is too small to read, use 13 or more")
    words = " ".join(" ".join(root.itertext()).split())
    if student and (leak := _LEAKS.search(words)):
        errors.append(f"{name} gives the solution away: '{leak.group(0)}'")
    if not any(str(node.tag).endswith("}title") and (node.text or "").strip() for node in root):
        errors.append(f"{name} needs a <title> that says what it shows")
    return errors


def _check_starter_signatures(question: QuestionCreate) -> list[str]:
    errors: list[str] = []
    if not question.ioSchema:
        return ["ioSchema is missing"]
    if question.ioSchema.mode.value == "PROGRAM":
        for lang in EXPECTED_LANGUAGES:
            if not question.starterCode.get(lang, "").strip():
                errors.append(f"starterCode[{lang}] is empty")
        return errors

    method = question.ioSchema.methodName
    for lang in EXPECTED_LANGUAGES:
        code = question.starterCode.get(lang, "")
        if not code.strip():
            errors.append(f"starterCode[{lang}] is missing")
            continue
        if not re.search(rf"\b{re.escape(method)}\s*\(", code):
            errors.append(f"starterCode[{lang}] missing method '{method}'")
        for pattern, label in _FORBIDDEN_STARTER_PATTERNS:
            if pattern.search(code):
                errors.append(f"starterCode[{lang}] contains forbidden '{label}' in FUNCTION mode")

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


def _outputs_equivalent(a: str, b: str) -> bool:
    if a.strip() == b.strip():
        return True
    try:
        return json.loads(a) == json.loads(b)
    except Exception:
        return False


def _validate_strict_contest(question: QuestionCreate) -> list[str]:
    errors: list[str] = []
    if question.ioSchema is None:
        return ["ioSchema is missing"]
    if question.ioSchema.mode.value != "FUNCTION":
        errors.append(f"expected ioSchema.mode='FUNCTION', got '{question.ioSchema.mode.value}'")
    if question.ioSchema.methodName != "solve":
        errors.append(f"expected ioSchema.methodName='solve', got '{question.ioSchema.methodName}'")
    if question.ioSchema.returnType == "void_stdout":
        errors.append("returnType 'void_stdout' is not allowed for return-based contest questions")
    if set(question.supportedLanguages) != set(EXPECTED_LANGUAGES):
        errors.append(f"supportedLanguages must contain {EXPECTED_LANGUAGES}, got {question.supportedLanguages}")
    without_limits = [lang for lang in EXPECTED_LANGUAGES if not (question.languageLimits or {}).get(lang)]
    if without_limits:
        errors.append(f"languageLimits is missing for {without_limits}")
    if question.status.value != "DRAFT":
        errors.append(f"expected status='DRAFT' in strict contest mode, got '{question.status.value}'")

    tcs = question.testCases
    if len(tcs) != 10:
        errors.append(f"expected exactly 10 testCases, got {len(tcs)}")
    public_tcs = [tc for tc in tcs if tc.visibility.value == "PUBLIC"]
    hidden_tcs = [tc for tc in tcs if tc.visibility.value == "HIDDEN"]
    if len(public_tcs) != 2 or len(hidden_tcs) != 8:
        errors.append(f"expected 2 PUBLIC and 8 HIDDEN testCases, got {len(public_tcs)} PUBLIC / {len(hidden_tcs)} HIDDEN")
    if any(not tc.enabled for tc in tcs):
        errors.append("all testCases must have enabled=true")

    if len(question.examples) != 2:
        errors.append(f"expected exactly 2 examples, got {len(question.examples)}")
    else:
        for idx, ex in enumerate(question.examples):
            if ex.image is not None:
                errors += _check_picture(f"examples[{idx}].image", ex.image)
            if not (ex.explanation and ex.explanation.strip()):
                errors.append(f"examples[{idx}].explanation must be non-empty")
            if idx < len(public_tcs):
                if not _outputs_equivalent(ex.input, public_tcs[idx].input):
                    errors.append(f"examples[{idx}].input does not match PUBLIC testCases[{idx}].input")
                if not _outputs_equivalent(ex.output, public_tcs[idx].expectedOutput):
                    errors.append(f"examples[{idx}].output does not match PUBLIC testCases[{idx}].expectedOutput")

    errors += _check_student_text(question)
    if not question.constraints:
        errors.append("constraints must not be empty")
    if not question.tags:
        errors.append("tags must not be empty")
    return errors


def _validate_one(
    raw_item: dict,
    *,
    fill_starter: bool,
    strict_contest: bool,
    label: str,
) -> tuple[dict, QuestionCreate | None, list[str]]:
    errors: list[str] = []
    try:
        question = QuestionCreate(**raw_item)
    except Exception as exc:
        return raw_item, None, [f"{label}: PYDANTIC VALIDATION FAILED: {exc}"]

    if fill_starter and question.ioSchema is not None:
        raw_item["starterCode"] = generate_starter_code(question.ioSchema)
        question = QuestionCreate(**raw_item)

    try:
        check_language_limits(question.languageLimits or {})
    except ValueError as exc:
        errors.append(f"{label}: LIMITS VALIDATION FAILED: {exc}")

    if question.ioSchema is None:
        return raw_item, question, [*errors, f"{label}: VALIDATION FAILED: ioSchema is required"]

    try:
        validate_io_schema_and_testcases(question.ioSchema, question.testCases)
    except ValueError as exc:
        errors.append(f"{label}: IOSCHEMA / TESTCASE VALIDATION FAILED: {exc}")

    if not question.testCases:
        errors.append(f"{label}: VALIDATION FAILED: testCases must not be empty")
    else:
        seen_ids: set[str] = set()
        for tc in question.testCases:
            if not tc.id or not tc.id.strip():
                errors.append(f"{label}: testCase id must be non-empty")
            elif tc.id in seen_ids:
                errors.append(f"{label}: duplicate testCase id '{tc.id}'")
            else:
                seen_ids.add(tc.id)

    for err in _check_starter_signatures(question):
        errors.append(f"{label}: STARTER CODE ERROR: {err}")

    if strict_contest:
        for err in _validate_strict_contest(question):
            errors.append(f"{label}: CONTEST CHECK FAILED: {err}")

    return raw_item, question, errors


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Validate ZAP Question JSON (single object or batch array) against ioSchema and testCases."
    )
    parser.add_argument("json_path", help="Path to question JSON file (or '-' for stdin)")
    parser.add_argument(
        "--fill-starter",
        action="store_true",
        help="Regenerate starterCode from ioSchema and rewrite file",
    )
    parser.add_argument(
        "--strict-contest",
        action="store_true",
        help="Enforce authoring-mode checks (10 testCases: 2 PUBLIC + 8 HIDDEN, 2 matching examples, DRAFT, solve)",
    )
    args = parser.parse_args()

    raw = sys.stdin.read() if args.json_path == "-" else Path(args.json_path).read_text(encoding="utf-8")
    try:
        data = json.loads(raw)
    except json.JSONDecodeError as exc:
        print(f"INVALID JSON: {exc}", file=sys.stderr)
        return 1

    is_batch = isinstance(data, list)
    if not is_batch and not isinstance(data, dict):
        print("INVALID JSON: root must be a question object or an array of question objects", file=sys.stderr)
        return 1
    if is_batch and not data:
        print("INVALID JSON: question array must not be empty", file=sys.stderr)
        return 1

    items = data if is_batch else [data]
    all_errors: list[str] = []
    validated: list[QuestionCreate] = []
    seen_slugs: set[str] = set()
    updated_items: list[dict] = []

    for idx, item in enumerate(items):
        label = f"question[{idx}]" if is_batch else "question"
        if not isinstance(item, dict):
            all_errors.append(f"{label}: expected JSON object, got {type(item).__name__}")
            updated_items.append(item)
            continue
        new_item, q, errs = _validate_one(
            item,
            fill_starter=args.fill_starter and args.json_path != "-",
            strict_contest=args.strict_contest,
            label=label,
        )
        updated_items.append(new_item)
        all_errors.extend(errs)
        if q is not None:
            if q.slug in seen_slugs:
                all_errors.append(f"{label}: duplicate slug '{q.slug}' in batch")
            else:
                seen_slugs.add(q.slug)
            validated.append(q)

    if args.fill_starter and args.json_path != "-":
        out_payload = updated_items if is_batch else updated_items[0]
        Path(args.json_path).write_text(json.dumps(out_payload, indent=2) + "\n", encoding="utf-8")

    if all_errors:
        for err in all_errors:
            print(err, file=sys.stderr)
        return 1

    for q in validated:
        assert q.ioSchema is not None
        print(
            f"OK: slug={q.slug} method={q.ioSchema.methodName} "
            f"params={len(q.ioSchema.params)} return={q.ioSchema.returnType} "
            f"testCases={len(q.testCases)} status={q.status.value}"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
