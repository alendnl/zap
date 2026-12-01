import json
import math
from typing import Any, List, Optional


def _parse_tokens(text: str) -> List[str]:
    return [t.strip("[],\"'") for t in text.replace(",", " ").split() if t.strip("[],\"'")]


def _try_parse_json(text: str) -> tuple[bool, Any]:
    try:
        return True, json.loads(text)
    except Exception:
        return False, None


def _approx_equal(a: Any, b: Any, tol: float = 1e-6) -> bool:
    if isinstance(a, bool) or isinstance(b, bool):
        return a is b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return math.isclose(float(a), float(b), rel_tol=tol, abs_tol=tol)
    if isinstance(a, list) and isinstance(b, list) and len(a) == len(b):
        return all(_approx_equal(x, y, tol) for x, y in zip(a, b))
    return a == b


def _normalize_sort_key(item: Any) -> str:
    return json.dumps(item, sort_keys=True)


def outputs_match(
    actual: Optional[str],
    expected: Optional[str],
    compare_mode: str = "EXACT",
) -> bool:
    """Compare execution output against expected output under EXACT, UNORDERED, or FLOAT_1E6 rules."""
    if actual is None or expected is None:
        return actual == expected

    act = actual.strip()
    exp = expected.strip()
    mode = (compare_mode or "EXACT").upper()

    if mode == "FLOAT_1E6":
        ok_a, val_a = _try_parse_json(act)
        ok_e, val_e = _try_parse_json(exp)
        if ok_a and ok_e and _approx_equal(val_a, val_e):
            return True
        toks_a = _parse_tokens(act)
        toks_e = _parse_tokens(exp)
        if len(toks_a) == len(toks_e) and toks_a:
            try:
                return all(
                    math.isclose(float(x), float(y), rel_tol=1e-6, abs_tol=1e-6)
                    for x, y in zip(toks_a, toks_e)
                )
            except ValueError:
                pass
        return act == exp

    if mode == "UNORDERED":
        ok_a, val_a = _try_parse_json(act)
        ok_e, val_e = _try_parse_json(exp)
        if ok_a and ok_e and isinstance(val_a, list) and isinstance(val_e, list):
            if len(val_a) == len(val_e) and sorted(val_a, key=_normalize_sort_key) == sorted(val_e, key=_normalize_sort_key):
                return True
        act_lines = sorted(line.strip() for line in act.splitlines() if line.strip())
        exp_lines = sorted(line.strip() for line in exp.splitlines() if line.strip())
        if act_lines and act_lines == exp_lines:
            return True
        toks_a = sorted(_parse_tokens(act))
        toks_e = sorted(_parse_tokens(exp))
        if toks_a and toks_a == toks_e:
            return True

    if act == exp:
        return True

    # 1. Boolean equivalence (e.g. true vs True)
    if act.lower() in ["true", "false"] and exp.lower() in ["true", "false"]:
        return act.lower() == exp.lower()

    # 2. JSON equivalence (e.g. [0, 1] vs [0,1])
    ok_a, val_a = _try_parse_json(act)
    ok_e, val_e = _try_parse_json(exp)
    if ok_a and ok_e and val_a == val_e:
        return True

    # 3. Space-separated / newline-separated tokens vs JSON arrays (e.g. "8\n10" vs "[8, 10]")
    act_tokens = _parse_tokens(act)
    exp_tokens = _parse_tokens(exp)
    if act_tokens and exp_tokens and act_tokens == exp_tokens:
        return True

    # 4. Quoted string equivalence (e.g. '"bab"' vs 'bab')
    if (act.startswith('"') and act.endswith('"') and act[1:-1] == exp) or (
        exp.startswith('"') and exp.endswith('"') and exp[1:-1] == act
    ):
        return True

    return False
