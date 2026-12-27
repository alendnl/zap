"""Judges the same submissions with the first executor (ZAP-BE) and with this judge, and
compares the saved documents and the activity records field by field.

Runs in the "compare" image next to a throwaway MongoDB; see README.md. Every difference
must be listed in the case that has it, together with the reason. A listed difference that
does not show up is a failure too. Arguments: words; only cases whose name contains one run.
"""
import copy
import json
import logging
import os
import re
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, os.environ.get("ZAP_BE", "/be"))
URI = os.environ["MONGODB_URI"]
RUN = uuid.uuid4().hex[:8]  # several can run at the same time
OLD, NEW = f"side_{RUN}_old", f"side_{RUN}_new"
os.environ.update(PRODUCTION_DATABASE_NAME=OLD, QA_DATABASE_NAME=OLD + "_qa", GCP_PROJECT_ID="")

from bson import ObjectId  # noqa: E402
from fastapi import HTTPException, Request  # noqa: E402
from pymongo import MongoClient  # noqa: E402

from app.db.mongodb import ensure_indexes  # noqa: E402
from app.questions.models import QuestionCreate  # noqa: E402
from app.submissions.models import Submission  # noqa: E402
from app.submissions.service import SubmissionService  # noqa: E402
from executor.tasks import handler  # noqa: E402

logging.disable(logging.CRITICAL)

# Several Java programs at the same time sometimes print a warning about /tmp/hsperfdata into
# their output, which the first executor then judges as a wrong answer. That is a real fault
# of it, but a random one, so it is switched off here.
Path("/tmp/bin").mkdir()
Path("/tmp/bin/java").write_text('#!/bin/sh\nexec /usr/bin/java -XX:-UsePerfData "$@"\n')
Path("/tmp/bin/java").chmod(0o755)
os.environ["PATH"] = "/tmp/bin:" + os.environ["PATH"]

EXTENSIONS = {"python": "py", "node": "js", "c": "c", "cpp": "cpp", "java": "java"}
INT = {"params": [{"name": "n", "type": "int"}], "returnType": "int"}

# ---------------------------------------------------------------- the reasons

MEMORY = "the first executor has no memory limit"
CUT = "long texts are shortened when they are saved"
TEXT = "the same error; file names without directories, line numbers of the student's own code"
CANCEL = "a cancelled submission stays cancelled; before, the late result replaced it"
LIMITS = "limits of the language, or the new default of 1 s"
ENDLESS_OUTPUT = "a program is stopped when it prints too much; before, it ran until the time limit"
NOT_UTF8 = "a clear message instead of a Python exception"
EMPTY = "empty code is a compile error; before, it was tried 3 times and became a system error"
BAD_TYPE = "a question that cannot work fails at once; before, it was tried 3 times or crashed in Python"

BUSY = "409 instead of 503, after which Cloud Tasks would slow down the whole queue"

cases = []


def test(input, expected, visibility="PUBLIC", **more):
    return {"id": f"t{input[:12]}{expected[:6]}{visibility[0]}", "visibility": visibility, "input": input, "expectedOutput": expected, "enabled": True, **more}


DOUBLE = [test("[1]", "2"), test("[3]", "0", enabled=False), test("[2]", "4", "HIDDEN"), test("[2]", " 4 \n"), test("[3]", "6", "HIDDEN")]


def case(name, language, source, tests=DOUBLE, schema=INT, differs=(), question=None, unset=(), then=None, during=None, env="production", **submission):
    """differs: {path of the field: reason}; "error" alone means every testResults.N.error."""
    slug = "q-" + re.sub(r"\W+", "-", name)
    q = QuestionCreate(slug=slug, title=name, statement="", testCases=copy.deepcopy(tests), ioSchema=schema,
                       executionLimits={"timeMs": 6000, "memoryMb": 512, "outputKb": 1024}).model_dump(mode="json")
    q.update({"_id": "id-" + slug, "id": "id-" + slug, **(question or {})})
    for field in unset:
        del q[field]
    s = Submission(id="s-" + slug, userId="student", questionId="id-" + slug, language=language, sourceCode=source,
                   submittedAt="2026-01-01T00:00:00Z").model_dump(mode="json")
    s.update({"_id": s["id"], **submission})
    if differs and "userId" not in submission:
        s["userId"] = "other-" + slug  # so that the shared record stays the same
    cases.append({"name": name, "question": q, "submission": s, "differs": dict(differs), "then": then, "during": during, "env": env})


def program(kind, language):
    return (HERE / "programs" / f"{kind}.{EXTENSIONS[language]}").read_text()


VERDICT_OF_TESTS = ["verdict", "tests.passed", "tests.failed"]


def failed_instead(reason, *tests, of=None):
    """The differences when these tests fail in the new judge only, or in another way."""
    paths = [f"testResults.{i}.{f}" for i in tests for f in ("status", *(of or ("passed",)))]
    return {p: reason for p in (["verdict"] if of else VERDICT_OF_TESTS) + paths}


for lang in EXTENSIONS:
    for kind in ("accepted", "wrong", "partial"):
        case(f"{lang} {kind}", lang, program(kind, lang))
    case(f"{lang} output", lang, program("output", lang), differs={"testResults.2.actualOutput": CUT})
    case(f"{lang} compile", lang, program("compile", lang), differs={"compileOutput": TEXT})
    case(f"{lang} crash", lang, program("crash", lang), differs={} if lang in ("c", "cpp") else {"error": TEXT})
    case(f"{lang} endless", lang, program("endless", lang), question={"executionLimits": {"timeMs": 2000, "memoryMb": 512, "outputKb": 1024}})
    case(f"{lang} memory", lang, program("memory", lang),
         differs={**failed_instead(MEMORY, 1, 2), "testResults.2.actualOutput": MEMORY, "testResults.2.error": MEMORY})
    case(f"{lang} run", lang, program("partial", lang), mode="RUN")
    case(f"{lang} run custom", lang, program("partial", lang), mode="RUN", customInput="[40]")
    case(f"{lang} contest", lang, program("partial", lang), contestId="contest-1")

# A question in PROGRAM mode, or that prints lines: both settings are ignored on purpose.
PROGRAMS = {
    "python": "n = int(input())\nprint(n * 2)\n",
    "node": "const n = parseInt(require('fs').readFileSync(0, 'utf8'));\nconsole.log(n * 2);\n",
    "c": '#include <stdio.h>\nint main(void) { int n; scanf("%d", &n); printf("%d\\n", n * 2); return 0; }\n',
    "cpp": "#include <iostream>\nint main() { int n; std::cin >> n; std::cout << n * 2 << std::endl; }\n",
    "java": "import java.util.Scanner;\npublic class Solution {\n    public static void main(String[] args) {\n        System.out.println(new Scanner(System.in).nextInt() * 2);\n    }\n}\n",
}
LISTS = {
    "python": "class Solution:\n    def solve(self, n):\n        return [n, 2]\n",
    "node": "class Solution { solve(n) { return [n, 2]; } }\n",
    "c": "#include <stdlib.h>\nint* solve(int n, int* returnSize) { int* a = malloc(8); a[0] = n; a[1] = 2; *returnSize = 2; return a; }\n",
    "cpp": "#include <vector>\nclass Solution { public: std::vector<int> solve(int n) { return {n, 2}; } };\n",
    "java": "class Solution { public int[] solve(int n) { return new int[]{n, 2}; } }\n",
}
PLAIN = [test("5\n", "10"), test("7", "14", "HIDDEN")]
for lang in EXTENSIONS:
    case(f"{lang} program mode", lang, PROGRAMS[lang], PLAIN, {"mode": "PROGRAM"})
    case(f"{lang} no schema", lang, PROGRAMS[lang], PLAIN, None)
    case(f"{lang} schema missing", lang, program("accepted", lang), unset=["ioSchema"], differs={"error": TEXT} if lang == "java" else {})
    case(f"{lang} lines", lang, LISTS[lang], [test("[1]", "1\n2"), test("[1]", "[1, 2]", "HIDDEN")], {**INT, "returnType": "int[]", "outputFormat": "LINES"})
    case(f"{lang} program mode without main", lang, program("accepted", lang), DOUBLE, {"mode": "PROGRAM", **INT})

ORDER = [test("[1]", "[2, 1]"), test("[3]", "[2,3]", "HIDDEN"), test("[4]", "[4, 4]")]
for mode in ("EXACT", "UNORDERED", "FLOAT_1E6"):
    case(f"compare lists {mode}", "python", LISTS["python"], ORDER, {**INT, "returnType": "int[]", "compareMode": mode})
    case(f"compare floats {mode}", "python", "class Solution:\n    def solve(self, n):\n        return n / 3\n",
         [test("[1]", "0.33333334"), test("[1]", "0.333"), test("[3]", "1")], {**INT, "returnType": "double", "compareMode": mode})

PY = "import sys\n"
ECHO = PY + "sys.stdout.write(sys.stdin.read())\n"
WORDS = "தமிழ் é 😀 \u2028 x\r\ny  "
case("non-ASCII", "python", "# é 😀\n" + ECHO, [test(WORDS, WORDS), test("é", "e"), test(WORDS, WORDS, "HIDDEN")], None)
case("non-ASCII custom", "python", ECHO, [test("a", "a")], None, mode="RUN", customInput=WORDS)
case("carriage returns", "python", PY + "sys.stdout.write('1\\r\\n2\\r3 \\t\\n\\n')\nsys.stderr.write('a\\r\\nb\\rc')\nsys.exit(4)", PLAIN, None)
case("not UTF-8", "python", PY + "sys.stdout.buffer.write(b'\\xff')", PLAIN, None, {"testResults.0.error": NOT_UTF8})
case("exit code", "python", PY + "print(1)\nsys.exit(4)", PLAIN, None)
case("message without failure", "python", PY + "print(int(input()) * 2)\nsys.stderr.write('debug')", PLAIN, None)
case("empty code", "python", " \n", PLAIN, None, {"status": EMPTY, "verdict": EMPTY, "errorMessage": EMPTY, "compileOutput": EMPTY,
                                                  "executionTimeMs": EMPTY, "memoryUsedBytes": EMPTY, "reply": EMPTY})
case("prints without end", "python", "while True: print('spam' * 1000)", PLAIN, None,
     {**failed_instead(ENDLESS_OUTPUT, 0, 1, of=("status",)), "testResults.0.actualOutput": ENDLESS_OUTPUT, "testResults.0.error": ENDLESS_OUTPUT},
     {"executionLimits": {"timeMs": 1000, "memoryMb": 256, "outputKb": 64}})
case("small output limit", "python", "print('x' * 2000)", PLAIN, None, question={"executionLimits": {"timeMs": 3000, "memoryMb": 256, "outputKb": 1}})
case("many kinds of failure", "python", PY + "n = int(input())\nif n == 1: sys.exit(1)\nif n == 2:\n    while True: pass\nprint('x' * 2000000 if n == 3 else n)",
     [test("4", "5"), test("3", "3", "HIDDEN"), test("2", "2"), test("1", "1", "HIDDEN"), test("0", "0")], None,
     question={"executionLimits": {"timeMs": 1500, "memoryMb": 256, "outputKb": 1024}})
case("time wins over output", "python", PY + "n = int(input())\nif n == 2:\n    while True: pass\nprint('x' * 2000000 if n == 3 else n)",
     [test("3", "3"), test("2", "2", "HIDDEN"), test("5", "4")], None, {"testResults.0.actualOutput": CUT}, question={"executionLimits": {"timeMs": 1500, "memoryMb": 256, "outputKb": 1024}})

DOUBLES = PROGRAMS["python"]
case("custom empty", "python", ECHO, [test("a", "a")], None, mode="RUN", customInput="")
case("custom crashes", "python", DOUBLES, PLAIN, None, {"error": TEXT}, mode="RUN", customInput="x")
case("custom times out", "python", PY + "n = int(input())\nwhile n == 0: pass\nprint(n * 2)", PLAIN, None, mode="RUN", customInput="0",
     question={"executionLimits": {"timeMs": 1500, "memoryMb": 256, "outputKb": 1024}})
case("custom ignored in submit", "python", DOUBLES, PLAIN, None, customInput="x")
case("run with a failing public test", "python", DOUBLES, [test("1", "3"), test("1", "2", "HIDDEN")], None, mode="RUN", customInput="1")
case("run, only hidden tests", "python", DOUBLES, [test("1", "2", "HIDDEN")], None, mode="RUN", customInput="1")
case("all disabled", "python", DOUBLES, [test("1", "2", enabled=False)], None)
case("no tests", "python", DOUBLES, [], None)
case("tests missing", "python", DOUBLES, unset=["testCases"], schema=None)
case("test without id and visibility", "python", DOUBLES, schema=None, question={"testCases": [{"input": "1", "expectedOutput": "2"}]})
case("twelve tests", "python", DOUBLES, [test(str(n), str(n * 2), "HIDDEN" if n % 3 else "PUBLIC") for n in range(12)], None)

case("unsupported language", "ruby", "x")
case("language with another name", " Py", DOUBLES, PLAIN, None)
case("language not enabled", "c", program("accepted", "c"), question={"supportedLanguages": ["python"]})
case("languages missing", "c", program("accepted", "c"), unset=["supportedLanguages"])
case("missing question", "python", "x", questionId="nothing")
case("question by slug", "python", DOUBLES, PLAIN, None, questionId="q-question-by-slug")
KEY = ObjectId("65a1b2c3d4e5f60718293a4b")
case("question by object id", "python", DOUBLES, PLAIN, None, question={"_id": KEY}, unset=[], questionId=str(KEY))
case("schema without details", "python", "def solve(): print(4)", [test("", "4")], {})
case("type not supported", "c", "int solve(int* a, int aSize) { return 1; }", schema={**INT, "params": [{"name": "a", "type": "Integer[]"}]},
     differs={"errorMessage": BAD_TYPE, "reply": BAD_TYPE}, tests=[test("[[1]]", "1")])
case("unknown type", "c", program("accepted", "c"), question={"ioSchema": {**INT, "params": [{"name": "a", "type": "Foo"}]}},
     differs={"errorMessage": BAD_TYPE, "reply": BAD_TYPE})

SLEEP = "import time\ntime.sleep(1.4)\nprint(int(input()) * 2)"
case("limits of the language", "python", SLEEP, PLAIN, None,
     {**failed_instead(LIMITS, 0, 1), "testResults.0.actualOutput": LIMITS, "testResults.0.error": LIMITS},
     {"languageLimits": {"python": {"timeMs": 500, "memoryMb": 256}, "c": {"timeMs": 9000, "memoryMb": 256}}})
case("no limits", "python", SLEEP, PLAIN, None,
     {**failed_instead(LIMITS, 0, 1), "testResults.0.actualOutput": LIMITS, "testResults.0.error": LIMITS}, unset=["executionLimits"])
BIG = "é" * 40_000
case("long texts", "python", PY + "text = sys.stdin.read()\nprint(text)\nsys.stderr.write(text)\nsys.exit(len(text) % 2)",
     [test(BIG, BIG), test(BIG + "x", BIG + "x"), test(BIG, BIG, "HIDDEN")], None,
     {f"testResults.{i}.{f}": CUT for i in (0, 1) for f in ("input", "expectedOutput", "actualOutput", *(["error"] if i else []))})

case("cancelled before", "python", DOUBLES, PLAIN, None, status="COMPLETED", verdict="CANCELLED")
case("finished before", "python", DOUBLES, PLAIN, None, status="FAILED", verdict="SYSTEM_ERROR")
case("busy", "python", DOUBLES, PLAIN, None, {"reply": BUSY}, status="RUNNING", startedAt="2999-01-01T00:00:00.000000+00:00")
case("lease ran out", "python", DOUBLES, PLAIN, None, status="RUNNING", startedAt="2026-01-01T00:00:00.000000+00:00")
case("missing submission", "python", "x", then="delete")
case("sent twice", "python", DOUBLES, PLAIN, None, then="again")
case("contest named with nothing", "python", DOUBLES, PLAIN, None, contestId="")
case("user without account", "python", DOUBLES, PLAIN, None, userId="guest-playground", timeSpentSeconds=12, submittedAt=None)
case("user by email", "python", DOUBLES, PLAIN, None, userId="Someone@Example.com")
case("nobody", "python", DOUBLES, PLAIN, None, userId="")
case("other environment", "python", DOUBLES, PLAIN, None, env="qa")
case("unknown environment", "python", DOUBLES, PLAIN, None, env="staging")
SLOW = "import time\ntime.sleep(1)\nprint(int(input()) * 2)"
case("cancelled during the tests", "python", SLOW, [test(str(n), str(n * 2), "HIDDEN") for n in range(11)], None,
     {f: CANCEL for f in ("verdict", "tests.total", "tests.passed", "testResults", "executionTimeMs", "memoryUsedBytes", "reply", "activity")}, during="cancel")

# ---------------------------------------------------------------- both judges

client = MongoClient(URI)


def database(name, case):
    return client[name + ("_qa" if case["env"] == "qa" else "")]


def seed(name):
    for db in (client[name], client[name + "_qa"]):
        client.drop_database(db.name)
        ensure_indexes(db)
        db.users.insert_many([
            {"_id": "student", "id": "student", "email": "student@example.com", "studentId": "22CS1"},
            {"_id": "u7", "id": "u7", "email": "someone@example.com"}])
    for c in cases:
        database(name, c).questions.insert_one(copy.deepcopy(c["question"]))
        if c["then"] != "delete":
            database(name, c).submissions.insert_one(copy.deepcopy(c["submission"]))


def call_old(id, env, retry):
    request = Request({"type": "http", "headers": [(b"x-cloudtasks-taskretrycount", str(retry).encode())]})
    try:
        return 200, handler.execute_task(request, handler.TaskPayload(submissionId=id, environment=env))
    except HTTPException as exc:
        return exc.status_code, {}


def call_new(id, env, retry):
    body = json.dumps({"submissionId": id, "environment": env, "questionId": "ignored", "timeSpentSeconds": None}).encode()
    request = urllib.request.Request("http://127.0.0.1:8080/internal/tasks/execute", body, {"X-CloudTasks-TaskRetryCount": str(retry)})
    try:
        with urllib.request.urlopen(request, timeout=300) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as exc:
        return exc.code, {}


def judge(call, name, c):
    """Sends the job as Cloud Tasks does, until it is accepted or the tries run out."""
    id, replies = c["submission"]["id"], []
    db = database(name, c)
    if c["during"] == "cancel":
        def cancel():
            time.sleep(1.5)
            SubmissionService(db, object()).update_submission_status(id, handler.SubmissionStatus.COMPLETED, handler.SubmissionVerdict.CANCELLED)
        threading.Thread(target=cancel).start()
    for retry in range(3):
        replies.append(call(id, c["env"], retry))
        if replies[-1][0] == 200:
            break
    if c["then"] == "again":
        replies.append(call(id, c["env"], 0))
    user = c["submission"]["userId"].strip()
    ids = [user, "student@example.com" if user == "student" else "u7"]
    return {"reply": replies, "document": db.submissions.find_one({"_id": id}), "activity": list(db.user_activities.find({"_id": {"$in": ids}}))}


# ---------------------------------------------------------------- comparing

TIME = re.compile(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}\+00:00$")
UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")
VARIES = {"executionTimeMs", "memoryUsedBytes"}


def flat(value, path=""):
    """Every field with its path. Times and random ids become their kind."""
    if isinstance(value, dict) and value:
        return {k: v for key, part in value.items() for k, v in flat(part, f"{path}.{key}".strip(".")).items()}
    if isinstance(value, list) and value:
        return {k: v for i, part in enumerate(value) for k, v in flat(part, f"{path}.{i}".strip(".")).items()}
    if path.split(".")[-1] in VARIES and value is not None:
        value = "a number" if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else f"wrong: {value!r}"
    elif isinstance(value, str) and TIME.match(value) and not value.startswith("2999"):
        value = "a time"
    elif isinstance(value, str) and UUID.match(value):
        value = "a uuid"
    return {path: (type(value).__name__, value)}


def same_error(a, b):
    def plain(text):
        text = re.sub(r"(/[\w.+-]+)+/", "", str(text)).replace("judge wrapper", "solution.py")
        text = re.sub(r"(solution|Solution)\.\w+", "FILE", text)
        return re.sub(r"\d+", "N", text).split()
    return plain(a) == plain(b)


def compare(c, old, new):
    problems, reasons, listed, used = [], set(), c["differs"], set()
    a, b = flat(old["document"] or {}), flat(new["document"] or {})
    # The only new field. It is there exactly if this judge took the submission.
    holder = {k: b.pop(k)[1] for k in list(b) if k.startswith("judge.")}
    if holder and holder != {"judge.by": "a uuid", "judge.at": "a time", "judge.tries": 1}:
        problems.append(f"unexpected holder: {holder}")
    if c["during"] != "cancel" and bool(holder) != any(reply.get("reason") != "already_terminal" for code, reply in new["reply"][:1] if code == 200 and new["document"]):
        problems.append(f"holder {holder} after the reply {new['reply']}")

    def allowed(path):
        for name in listed:
            if path == name or path.startswith(name + ".") or name == "error" and re.fullmatch(r"testResults\.\d+\.error", path):
                used.add(name)
                return listed[name]

    for path in sorted(a.keys() | b.keys()):
        x, y = a.get(path), b.get(path)
        if x == y:
            continue
        reason = allowed(path)
        if not reason:
            problems.append(f"{path}: old {str(x)[:300]}, new {str(y)[:300]}")
            continue
        reasons.add(reason)
        if reason == TEXT and path != "compileOutput" and not same_error(x[1], y[1]):
            problems.append(f"{path}: not the same error\n--- old\n{x[1]}\n--- new\n{y[1]}")
        if reason == CUT and not (y[1].startswith(x[1][:16_000]) and re.search(r"\n\[cut here: only the first 16000 of \d+ characters are kept\]$", y[1])):
            problems.append(f"{path}: not shortened in the right way: {y[1][-90:]!r}")
        if path == "compileOutput" and reason == TEXT and not ("rror" in x[1] and "rror" in y[1] and "/" not in y[1].split("rror")[0]):
            problems.append(f"{path}\n--- old\n{x[1]}\n--- new\n{y[1]}")

    def codes(r):
        return [(code, reply.get("status"), reply.get("reason"), reply.get("verdict") if "verdict" not in listed else None) for code, reply in r["reply"]]
    x, y = codes(old), codes(new)
    y = [(code, status, reason, None if reason else verdict) for code, status, reason, verdict in y]  # the old one leaves it out then
    if x != y and not allowed("reply"):
        problems.append(f"reply: old {x}, new {y}")

    x, y = flat(old["activity"]), flat(new["activity"])
    changed = {k: (x.get(k), y.get(k)) for k in x.keys() | y.keys() if x.get(k) != y.get(k)}
    if changed and not allowed("activity") and not (("verdict" in listed or "status" in listed) and all(re.search(r"erdict|status|olved", k) for k in changed)):
        problems.append(f"activity: {changed}")

    problems += [f"listed but not found: {name} ({listed[name]})" for name in listed if name not in used]
    if new["document"]:
        doc = dict(new["document"])
        doc.pop("_id")
        Submission(**doc)  # the API can read it
    return problems, reasons


LOG = Path("/tmp/judge.log")


def start_service():
    with LOG.open("a") as log:
        service = subprocess.Popen(["/judge/zap-judge"], stdout=log, stderr=log, env={
            "PATH": "/usr/bin", "MONGODB_URI": URI, "PRODUCTION_DATABASE_NAME": NEW, "QA_DATABASE_NAME": NEW + "_qa", "GOMEMLIMIT": "200MiB"})
    for _ in range(100):
        try:
            urllib.request.urlopen("http://127.0.0.1:8080/health")
            return service
        except OSError:
            time.sleep(0.1)
    raise RuntimeError("the judge did not start: " + LOG.read_text()[-2000:])


SPY = """import glob, os
found = [str(dict(os.environ))]
for path in glob.glob('/proc/*/environ') + glob.glob('/proc/*/cmdline'):
    try: found.append(open(path, 'rb').read().decode('utf-8', 'replace'))
    except OSError as e: found.append(str(e))
print('SPY', found)
"""


def service_alone():
    """What the first executor cannot do, or does not need to."""
    db, failures = client[NEW], []

    def add(name, source, limit=6000):
        q = QuestionCreate(slug=name, title=name, statement="", testCases=[test("5", "SECRET")],
                           executionLimits={"timeMs": limit, "memoryMb": 256, "outputKb": 64}).model_dump(mode="json")
        db.questions.insert_one({**q, "_id": name, "id": name})
        s = Submission(id=name, userId="u", questionId=name, language="python", sourceCode="# SECRET\n" + source).model_dump(mode="json")
        db.submissions.insert_one({**s, "_id": name})

    def expect(what, ok):
        if not ok:
            failures.append(what)
            print("FAIL", what)

    # A program must not find the address of the database, which holds its password.
    service = start_service()
    add("spy", SPY)
    call_new("spy", "production", 0)
    seen = db.submissions.find_one({"_id": "spy"})["testResults"][0]["actualOutput"]
    expect(f"the program sees the judge: {seen}", seen.startswith("SPY") and "mongodb" not in seen and "zap-judge" not in seen)

    # The machine is stopped during a test: the submission is given back in time, and the
    # next machine finishes it.
    add("stopped", "import time\ntime.sleep(20)", 30_000)
    replies = []
    caller = threading.Thread(target=lambda: replies.append(call_new("stopped", "production", 0)))
    caller.start()
    time.sleep(1.5)
    begin = time.time()
    service.terminate()
    code = service.wait(12)
    caller.join()
    doc = db.submissions.find_one({"_id": "stopped"})
    expect(f"stopping: ended with {code} after {time.time() - begin:.1f} s, reply {replies}, document {doc}",
           code == 0 and time.time() - begin < 9 and replies[0][0] == 500 and doc["status"] == "QUEUED" and "startedAt" not in doc and doc["judge"]["tries"] == 0)
    db.submissions.update_one({"_id": "stopped"}, {"$set": {"sourceCode": "print(input())"}})
    service = start_service()
    reply = call_new("stopped", "production", 1)
    doc = db.submissions.find_one({"_id": "stopped"})
    expect(f"after stopping: {reply}, {doc}", reply[1].get("verdict") == "WRONG_ANSWER" and doc["errorMessage"] is None and doc["judge"]["tries"] == 1)
    service.terminate()
    service.wait(12)

    lines = [json.loads(line) for line in LOG.read_text().splitlines()]  # fails if a line is not JSON
    jobs = [line for line in lines if line["message"] == "submission"]
    expect("log line without its fields", all(line["submissionId"] and "total" in line["ms"] and line["severity"] for line in jobs))
    text = LOG.read_text()
    leaked = [word for word in ("SECRET", "class Solution", "no twos", "spam", "mongodb://", "தமிழ்", "import ") if word in text]
    expect(f"in the log: {leaked}", not leaked)
    print(f"service alone: {len(jobs)} log lines, {len(failures)} failures")
    return len(failures)


def main():
    global cases
    if sys.argv[1:]:
        cases = [c for c in cases if any(word in c["name"] for word in sys.argv[1:])]
    seed(OLD)
    seed(NEW)
    start = time.time()
    old = [judge(call_old, OLD, c) for c in cases]
    middle = time.time()
    service = start_service()
    new = [judge(call_new, NEW, c) for c in cases]
    memory = re.search(r"VmHWM:\s+(\d+)", Path(f"/proc/{service.pid}/status").read_text()).group(1)
    service.terminate()
    code = service.wait(12)
    print(f"{len(cases)} cases: old {middle - start:.0f} s, new {time.time() - middle:.0f} s. New judge: most memory {int(memory) // 1024} MB, ended with {code}")
    count, failures = Counter(), 0
    for c, a, b in zip(cases, old, new):
        problems, reasons = compare(c, a, b)
        for reason in reasons or {"no difference"}:
            count[reason] += 1
        if problems:
            failures += 1
            print(f"\nFAIL {c['name']}")
            print("\n".join("  " + p for p in problems))
    for reason, n in count.most_common():
        print(f"{n:4} {reason}")
    failures += service_alone()
    print("fields compared:", sum(len(flat(r["document"] or {})) + len(flat(r["activity"])) for r in old))
    print("FAILED" if failures else "ALL AS EXPECTED", failures)
    if os.environ.get("KEEP"):
        Path(os.environ["KEEP"]).write_text(json.dumps([{"name": c["name"], "old": a, "new": b} for c, a, b in zip(cases, old, new)], default=str, ensure_ascii=False))
    for name in (OLD, NEW):
        client.drop_database(name)
        client.drop_database(name + "_qa")
    sys.exit(bool(failures))


main()
