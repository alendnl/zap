#!/usr/bin/env python3
"""Time an optimal and a brute-force solution in every language with ZAP's plain compiler,
and set the time limit of each language from the result.

Each solution is only the student's function or class, as in starterCode. It is wrapped here
with the same text the judge adds, then sent to the compiler once for each test.

The big tests run first; only if they all pass do both solutions run the other tests, which proves
that the brute force that is saved is right too.

Solutions folder: optimal.py .js .java .cpp .c and brute.py .js .java .cpp .c, and for --write
optimal.md and brute.md, which explain each approach to a reader of the solutions.

The runner is ZAP's live compiler. The script signs in with ZAP_QUESTION_EMAIL and
ZAP_QUESTION_PASSWORD from the environment or the repository's .env, and signs out at the end.
--runner can name a local judge in play mode to test this script; nothing is sent to sign in then.
"""
import argparse
import json
import os
import re
from pathlib import Path
import sys
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit

REPO_ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(REPO_ROOT / "ZAP-BE"))

from app.questions.limits import limits_by_language
from executor.core.harness import outputs_match, prepare_executable_code

API_BASE = "https://zap-api-394729648143.asia-south1.run.app"
LIVE_RUNNER = f"{API_BASE}/api/v1/compiler/run"

EXTENSIONS = {"python": "py", "node": "js", "java": "java", "cpp": "cpp", "c": "c"}

CAP_MS = 1000  # no language gets more
FLOOR_MS = 500  # nor less: start-up time and noise on a busy judge
HEADROOM = 3  # limit = slowest optimal run times this
OPTIMAL_MAX_MS = CAP_MS // 2  # above this the input is too big
BRUTE_MARGIN = 1.5  # brute force must take this many times the limit on some hidden test
RUN_TIMEOUT_MS = 3000  # every run is stopped here
MAX_INPUT_BYTES = 1 << 20  # what the compiler accepts
BATCH_SIZE = 10  # inputs in one batch call


def limit_for(slowest_optimal_ms: int) -> int:
    wanted = -(-slowest_optimal_ms * HEADROOM // 100) * 100
    return max(FLOOR_MS, min(wanted, CAP_MS))


def setting(name: str) -> str:
    """From the environment, or from .env. Never printed."""
    if os.environ.get(name):
        return os.environ[name]
    env = REPO_ROOT / ".env"
    for line in env.read_text(encoding="utf-8").splitlines() if env.is_file() else []:
        key, found, value = line.partition("=")
        if found and key.strip().removeprefix("export ").strip() == name:
            return value.strip().strip("\"'")
    return ""


def post(url: str, payload: dict, token: str):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return urllib.request.urlopen(urllib.request.Request(url, json.dumps(payload).encode(), headers), timeout=90)


def sign_in() -> str:
    email, password = setting("ZAP_QUESTION_EMAIL"), setting("ZAP_QUESTION_PASSWORD")
    if not email or not password:
        raise SystemExit("Add ZAP_QUESTION_EMAIL and ZAP_QUESTION_PASSWORD to .env.")
    try:
        with post(f"{API_BASE}/api/v1/auth/login", {"email": email, "password": password}, "") as answer:
            return json.load(answer)["token"]
    except urllib.error.HTTPError as exc:
        raise SystemExit(f"Sign-in failed with {exc.code}. Check the two settings in .env.") from None
    except OSError as exc:
        raise SystemExit(f"Cannot reach {API_BASE}: {exc}") from None


def sign_out(token: str) -> None:
    try:
        post(f"{API_BASE}/api/v1/auth/logout", {}, token).close()
    except OSError:
        print("Sign-out failed; the session ends by itself.", file=sys.stderr)


def run(url: str, request: dict, token: str, optional: bool = False):
    """The compiler's answer. None if an optional route cannot be used."""
    for pause in (2, 10, 30, None):
        try:
            with post(url, request, token) as answer:
                return json.load(answer)
        except urllib.error.HTTPError as exc:
            if optional and exc.code != 429:
                return None
            if pause is None or exc.code not in (429, 502, 503, 504):
                raise SystemExit(f"The compiler answered {exc.code}: {exc.read()[:500].decode(errors='replace')}")
        except OSError as exc:  # no connection, or it was dropped before the answer
            if pause is None:
                raise SystemExit(f"Cannot reach the compiler at {url}: {exc}")
        print(f"The compiler did not answer, trying again in {pause} s.", file=sys.stderr, flush=True)
        time.sleep(pause)


def normalized(text: str) -> str:
    return "\n".join(line.rstrip() for line in text.strip().splitlines())


class Compiler:
    """Sends a program with several inputs in one call where that works (the /batch route,
    admins only), and one input a call where it does not."""

    def __init__(self, url: str, token: str):
        self.url, self.token, self.batch = url, token, True

    def run_all(self, request: dict, stdins: list) -> list:
        if self.batch:
            url = self.url.removesuffix("/run") + "/batch"
            answers = []
            for start in range(0, len(stdins), BATCH_SIZE):
                answer = run(url, {**request, "stdins": stdins[start:start + BATCH_SIZE]}, self.token, optional=True)
                if answer is None:
                    print("Batch runs are not available, so each test is sent on its own.", flush=True)
                    self.batch = False
                    break
                answers += answer["results"]
            else:
                return answers
        return [run(self.url, {**request, "stdin": stdin}, self.token) for stdin in stdins]


def measure(compiler: Compiler, question: dict, language: str, source: str, tests: list, memory_mb: int) -> list:
    """For each test: the status, the run time, whether the output is right and why a run failed."""
    request = {
        "language": language,
        "sourceCode": prepare_executable_code(language, source, question["ioSchema"]),
        "timeoutMs": RUN_TIMEOUT_MS,
        "memoryMb": memory_mb,
    }
    measured = []
    for test, answer in zip(tests, compiler.run_all(request, [test["input"] for test in tests])):
        if answer["status"] == "COMPILE_ERROR":
            raise SystemExit(f"{language} does not compile:\n{answer['stderr']}")
        right = answer["status"] == "SUCCESS" and outputs_match(
            normalized(answer["stdout"]),
            normalized(test["expectedOutput"]),
            question["ioSchema"].get("compareMode", "EXACT"),
        )
        # The first line of stderr names a memory or output limit.
        note = "" if answer["status"] == "SUCCESS" else answer["stderr"][:300]
        measured.append((answer["status"], answer["executionTimeMs"], right, note))
    return measured


# A picture inside a text: ![what it shows](address) on a line of its own.
PICTURE = re.compile(r"^!\[([^\]\n]*)\]\(([^()\s]+)\)[ \t]*$", re.MULTILINE)


def explanation_problems(name: str, text: str) -> list:
    """What the page would show badly. Solutions and examples use the same formatting."""
    found = [] if text.strip() else [f"{name} is empty"]
    if text.count("```") % 2:
        found.append(f"{name}: a ``` block is not closed")
    for index, part in enumerate(PICTURE.sub("", text).split("```")):
        lines = part.strip("\n").splitlines()
        if index % 2:
            if len(lines) > 15 or any(len(line) > 64 for line in lines):
                found.append(f"{name}: a ``` block is too big, keep it to 12 lines of 60 characters")
        elif any(re.match(r"\s*(#{1,6} |\|.*\|\s*$|.*!\[)", line) for line in lines):
            found.append(f"{name}: no # headings or tables here, and a picture is ![what it shows](data:...) alone on its line")
    return found


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("question", help="one question as JSON, with all test texts in it")
    parser.add_argument("--solutions", required=True, help="folder with optimal.* and brute.*")
    parser.add_argument("--runner", default=LIVE_RUNNER, help="only to test this script locally")
    parser.add_argument("--big", help="numbers of the big tests, comma separated; default: the last 3 hidden")
    parser.add_argument("--write", action="store_true", help="save the limits in the question, if all is well")
    parser.add_argument("--brute-may-pass", default="", help="languages, comma separated, where that is accepted")
    args = parser.parse_args()
    # The password and the session go nowhere but to ZAP's API.
    if args.runner != LIVE_RUNNER and urlsplit(args.runner).hostname not in ("127.0.0.1", "localhost"):
        parser.error("--runner can only be a local address")

    path, folder = Path(args.question), Path(args.solutions)
    question = json.loads(path.read_text(encoding="utf-8"))
    languages = question.get("supportedLanguages") or list(EXTENSIONS)
    tests = [t for t in question["testCases"] if t.get("enabled", True)]
    accepted = {name.strip() for name in args.brute_may_pass.split(",") if name.strip()}

    missing = [
        f"{kind}.{EXTENSIONS[language]}" for language in languages for kind in ("optimal", "brute")
        if not (folder / f"{kind}.{EXTENSIONS[language]}").is_file()
    ]
    if args.write:
        missing += [name for name in ("optimal.md", "brute.md") if not (folder / name).is_file()]
    if missing:
        raise SystemExit(f"Missing in {folder}: {', '.join(missing)}")
    if args.write:
        unclear = [problem for name in ("optimal.md", "brute.md")
                   for problem in explanation_problems(name, (folder / name).read_text(encoding="utf-8"))]
        if unclear:
            raise SystemExit("\n".join(unclear))
    for number, test in enumerate(tests, 1):
        if len(test["input"].encode()) > MAX_INPUT_BYTES:
            raise SystemExit(f"Test {number} has more than 1 MB of input. Make it smaller.")

    if args.big:
        big = [int(n) for n in args.big.split(",")]
    else:
        big = [n for n, t in enumerate(tests, 1) if t.get("visibility") == "HIDDEN"][-3:]
    if not big or not set(big) <= set(range(1, len(tests) + 1)):
        parser.error(f"--big needs test numbers from 1 to {len(tests)}")
    small = [n for n in range(1, len(tests) + 1) if n not in big]

    memory = limits_by_language(question)
    problems, chosen, slowest, brute_runs, brute_proven = [], {}, {}, {}, set()
    sources = {
        (language, kind): (folder / f"{kind}.{EXTENSIONS[language]}").read_text(encoding="utf-8")
        for language in languages for kind in ("optimal", "brute")
    }

    def time_tests(language: str, kind: str, numbers: list):
        measured = measure(
            compiler, question, language, sources[language, kind], [tests[n - 1] for n in numbers],
            memory[language]["memoryMb"],
        )
        for number, (status, ms, right, note) in zip(numbers, measured):
            print(f"{language:6} test {number:2}  {kind:7} {ms:5} ms {status}", flush=True)
            if kind == "optimal":
                slowest[language] = max(slowest.get(language, 0), ms)
                if status != "SUCCESS" or not right:
                    problems.append(f"{language}: optimal fails test {number}: {status if status != 'SUCCESS' else 'wrong answer'} {note}".rstrip())
            else:
                brute_runs.setdefault(language, []).append((ms, status, number))
                if right:
                    brute_proven.add(language)
                elif status not in ("SUCCESS", "TIME_LIMIT_EXCEEDED") and number in small:
                    problems.append(f"{language}: brute force fails test {number}: {status} {note}".rstrip())
                if status == "SUCCESS" and not right:
                    problems.append(f"{language}: brute force gives another answer on test {number}, so one of the two is wrong")

    def too_slow_on(language: str) -> list:
        # A crash or a memory limit is not proof that brute force is too slow.
        limit = limit_for(slowest[language])
        return [n for ms, status, n in brute_runs[language]
                if status == "TIME_LIMIT_EXCEEDED" or (status == "SUCCESS" and ms >= limit * BRUTE_MARGIN)]

    token = sign_in() if args.runner == LIVE_RUNNER else ""
    compiler = Compiler(args.runner, token)
    try:
        # The big tests decide everything, so they go first: a wrong size costs few runs.
        for language in languages:
            time_tests(language, "optimal", big)
            time_tests(language, "brute", big)
            if slowest[language] > OPTIMAL_MAX_MS:
                problems.append(f"{language}: optimal takes {slowest[language]} ms, more than {OPTIMAL_MAX_MS}. Make the big tests smaller.")
            if not too_slow_on(language) and language not in accepted:
                problems.append(f"{language}: brute force is not clearly over {limit_for(slowest[language])} ms on a big test. Make the big tests bigger.")
        # Then both solutions once over the rest, to check every answer.
        if not problems:
            for language in languages:
                time_tests(language, "optimal", small)
                time_tests(language, "brute", small)
                if language not in brute_proven:
                    problems.append(f"{language}: brute force gave no right answer on any test")
    finally:
        if token:
            sign_out(token)

    for language in languages:
        chosen[language] = limit_for(slowest[language])
        print(f"{language:6} slowest optimal {slowest[language]} ms -> limit {chosen[language]} ms; brute force too slow on tests {too_slow_on(language) or 'none'}")

    print("\nLimits: " + ", ".join(f"{language} {ms} ms" for language, ms in chosen.items()))
    if problems:
        print("\n".join(problems), file=sys.stderr)
        return 1
    if args.write:
        limits = question.get("languageLimits") or {}
        question["languageLimits"] = {**limits, **{
            language: {**memory[language], "timeMs": ms} for language, ms in chosen.items()
        }}
        question["executionLimits"] = {**(question.get("executionLimits") or {}), "timeMs": max(chosen.values())}
        question["solutions"] = [
            {
                "language": language,
                "code": sources[language, kind],
                "kind": saved_as,
                "explanation": (folder / f"{kind}.md").read_text(encoding="utf-8").strip(),
                "visibility": "FACULTY_ONLY",
            }
            for kind, saved_as in (("brute", "BRUTE_FORCE"), ("optimal", "OPTIMAL"))
            for language in languages
        ]
        path.write_text(json.dumps(question, indent=2) + "\n", encoding="utf-8")
        print(f"Saved in {path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
