"""What limits apply to a question in each language.

Each limit comes from the first place that sets it: languageLimits of that language,
executionLimits, the default of the language. This is limitsFor in
ZAP-JUDGE/internal/judge/judge.go. Both are tested with the examples in
ZAP-JUDGE/internal/judge/testdata/limits.json.

Today's executor knows only executionLimits.
"""
from typing import Any, Dict, Mapping, Optional

from pydantic import BaseModel

LanguageLimits = Dict[str, Dict[str, int]]

DEFAULT_LANGUAGE_LIMITS: LanguageLimits = {
    "python": {"timeMs": 1000, "memoryMb": 256, "outputKb": 1024},
    "node": {"timeMs": 1000, "memoryMb": 512, "outputKb": 1024},
    "java": {"timeMs": 1000, "memoryMb": 512, "outputKb": 1024},
    "cpp": {"timeMs": 1000, "memoryMb": 256, "outputKb": 1024},
    "c": {"timeMs": 1000, "memoryMb": 256, "outputKb": 1024},
}
# What an admin can save. The judge moves memory and output into the same range, but takes any
# time. It refuses a question with more than 15 minutes of tests.
_RANGES = {"timeMs": (100, 30_000), "memoryMb": (16, 1536), "outputKb": (1, 16384)}

_LANGUAGE_LABELS = {"python": "Python", "node": "JavaScript", "java": "Java", "cpp": "C++", "c": "C"}
_FIELD_LABELS = {"timeMs": ("time", "ms"), "memoryMb": ("memory", "MB"), "outputKb": ("output", "KB")}


def limits_by_language(question: Mapping[str, Any]) -> LanguageLimits:
    """All limits of all languages, also those the question does not support. Never fails,
    whatever the question has saved."""
    own, common = _mapping(question.get("languageLimits")), _mapping(question.get("executionLimits"))
    return {
        language: {
            field: _as_judged(field, _set(_mapping(own.get(language)), field) or _set(common, field) or default)
            for field, default in defaults.items()
        }
        for language, defaults in DEFAULT_LANGUAGE_LIMITS.items()
    }


def edited_limits(
    question: Mapping[str, Any],
    execution_before: Mapping[str, int],
    execution_after: Mapping[str, int],
    language_limits: Mapping[str, Any],
) -> LanguageLimits:
    """The languageLimits to save after an edit, always complete.

    A number of executionLimits that the edit changes is the new number of every language. The
    admin page sends executionLimits with every edit, so an unchanged one says nothing. What the
    edit sends in languageLimits comes last, and what it leaves out stays.
    """
    limits = limits_by_language(question)
    check_language_limits(language_limits, limits)
    changed = {f: v for f, v in execution_after.items() if v != execution_before[f] and _set(execution_after, f)}
    return limits_by_language({
        "languageLimits": {
            language: {**values, **changed, **language_limits.get(language, {})}
            for language, values in limits.items()
        }
    })


def check_language_limits(sent: Mapping[str, Any], saved: Optional[LanguageLimits] = None) -> None:
    """Raise ValueError, in words for the admin. Languages and fields may be left out. A number
    that is saved already may stay, or an old question could not be edited any more."""
    for language, values in sent.items():
        if language not in DEFAULT_LANGUAGE_LIMITS:
            raise ValueError(
                f"languageLimits has a language that does not exist: '{language}'. "
                "Use python, node (for JavaScript), java, cpp or c."
            )
        label = _LANGUAGE_LABELS[language]
        if not isinstance(values, Mapping):
            raise ValueError(f"The limits for {label} must look like this: {{\"timeMs\": 1000, \"memoryMb\": 256}}.")
        for field, value in values.items():
            if field not in _RANGES:
                raise ValueError(f"The limits for {label} have an unknown name: '{field}'. Use timeMs, memoryMb and outputKb.")
            name, unit = _FIELD_LABELS[field]
            if isinstance(value, bool) or not isinstance(value, int):
                raise ValueError(f"The {name} limit for {label} must be a whole number of {unit}, not {value!r}.")
            low, high = _RANGES[field]
            if not low <= value <= high and value != (saved or {}).get(language, {}).get(field):
                raise ValueError(f"The {name} limit for {label} is {value} {unit}. It must be from {low} to {high} {unit}.")


def _mapping(value: Any) -> Mapping[str, Any]:
    if isinstance(value, BaseModel):
        return value.model_dump()
    return value if isinstance(value, Mapping) else {}


def _set(values: Mapping[str, Any], field: str) -> int:
    """The number, or 0 if there is none that makes sense."""
    value = values.get(field)
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    return value if isinstance(value, int) and not isinstance(value, bool) and value > 0 else 0


def _as_judged(field: str, value: int) -> int:
    low, high = _RANGES[field]
    return value if field == "timeMs" else max(low, min(value, high))
