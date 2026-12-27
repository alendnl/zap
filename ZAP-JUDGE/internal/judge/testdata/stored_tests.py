"""Saves questions with big tests with ZAP-BE, once in file storage and once in the database,
and judges them with the first executor and with this judge. The saved results must be the same.

Runs in the "compare" image as root, next to a throwaway MongoDB; see README.md. Google Cloud
Storage and its access tokens are imitated in this container under their real addresses, so
both sides use the same code and the same encrypted connection as in production.
"""
import hashlib
import json
import logging
import os
import re
import ssl
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.environ.get("ZAP_BE", "/be"))
DB = "stored_" + uuid.uuid4().hex[:8]
CERT = "/tmp/cert.pem"
os.environ.update(PRODUCTION_DATABASE_NAME=DB, QA_DATABASE_NAME=DB + "_qa", GCP_PROJECT_ID="", TEST_STORAGE_BUCKET="tests",
                  REQUESTS_CA_BUNDLE=CERT, SSL_CERT_FILE=CERT, GCE_METADATA_IP="127.0.0.1", GOOGLE_CLOUD_PROJECT="test")

from fastapi import HTTPException, Request  # noqa: E402
from pymongo import MongoClient  # noqa: E402

from app.config import get_settings  # noqa: E402
from app.questions.models import QuestionCreate  # noqa: E402
from app.questions.service import QuestionService  # noqa: E402
from app.submissions.models import Submission  # noqa: E402
from executor.tasks import handler  # noqa: E402

logging.disable(logging.CRITICAL)
objects, calls, state = {}, [], {"down": False}


class Google(BaseHTTPRequestHandler):
    def answer(self, code, data=b"{}"):
        self.send_response(code)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Content-Type", "application/json")
        self.send_header("Metadata-Flavor", "Google")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        url = urllib.parse.urlsplit(self.path)
        if url.path.startswith("/computeMetadata/"):
            if url.path.endswith("/token"):
                return self.answer(200, b'{"access_token":"T","expires_in":3599,"token_type":"Bearer"}')
            return self.answer(200, b'{"email":"test@example.com","scopes":[]}')
        if url.path == "/":  # is this Google Cloud?
            return self.answer(200)
        name = url.path.removeprefix("/storage/v1/b/tests/o/")
        calls.append(("GET", url.query))
        if state["down"]:
            return self.answer(503)
        if self.headers["Authorization"] != "Bearer T":
            return self.answer(401)
        if name not in objects:
            return self.answer(404)
        self.answer(200, objects[name] if url.query == "alt=media" else b"{}")

    def do_POST(self):
        url = urllib.parse.urlsplit(self.path)
        query = dict(urllib.parse.parse_qsl(url.query))
        data = self.rfile.read(int(self.headers["Content-Length"]))
        calls.append(("POST", url.query))
        if self.headers["Authorization"] != "Bearer T" or url.path != "/upload/storage/v1/b/tests/o" or query.get("uploadType") != "media":
            return self.answer(400)
        if query["name"] in objects and query.get("ifGenerationMatch") == "0":
            return self.answer(412)
        objects[query["name"]] = data
        self.answer(200)

    def log_message(self, *_):
        pass


def imitate_google():
    with open("/etc/hosts", "a") as hosts:
        hosts.write("127.0.0.1 storage.googleapis.com metadata.google.internal\n")
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=storage.googleapis.com", "-addext",
                    "subjectAltName=DNS:storage.googleapis.com", "-keyout", "/tmp/key.pem", "-out", CERT], check=True, capture_output=True)
    secure = ThreadingHTTPServer(("127.0.0.1", 443), Google)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(CERT, "/tmp/key.pem")
    secure.socket = context.wrap_socket(secure.socket, server_side=True)
    for server in (secure, ThreadingHTTPServer(("127.0.0.1", 80), Google)):
        threading.Thread(target=server.serve_forever, daemon=True).start()


def start_judge():
    log = open("/tmp/judge.log", "w")
    judge = subprocess.Popen(["/judge/zap-judge"], stdout=log, stderr=log, env={
        "PATH": "/usr/bin", "MONGODB_URI": os.environ["MONGODB_URI"], "PRODUCTION_DATABASE_NAME": DB, "GOMEMLIMIT": "200MiB",
        "TEST_STORAGE_BUCKET": "tests", "SSL_CERT_FILE": CERT})
    for _ in range(100):
        try:
            urllib.request.urlopen("http://127.0.0.1:8080/health")
            return judge
        except OSError:
            time.sleep(0.1)
    raise RuntimeError("the judge did not start: " + open("/tmp/judge.log").read()[-2000:])


def call_old(id, retry=0):
    handler.clear_question_cache()
    request = Request({"type": "http", "headers": [(b"x-cloudtasks-taskretrycount", str(retry).encode())]})
    try:
        return 200, handler.execute_task(request, handler.TaskPayload(submissionId=id, environment="production"))
    except HTTPException as exc:
        return exc.status_code, {}


def call_new(id, retry=0):
    body = json.dumps({"submissionId": id, "environment": "production"}).encode()
    try:
        with urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:8080/internal/tasks/execute", body), timeout=300) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as exc:
        return exc.code, json.load(exc)


PYTHON = ("python", "import sys\nt = sys.stdin.buffer.read().decode()\nprint(len(t), sum(map(ord, t[:9999])))")
JAVA = ("java", "import java.nio.charset.StandardCharsets;\nclass Solution { public static void main(String[] a) throws Exception {\n"
        "String t = new String(System.in.readAllBytes(), StandardCharsets.UTF_8); int n = t.codePointCount(0, t.length());\n"
        "System.out.println(n + \" \" + t.codePoints().limit(9999).asLongStream().sum()); } }")
ECHO = ("python", "import sys\nsys.stdout.buffer.write(sys.stdin.buffer.read())")


def test(text, expected=None, visibility="HIDDEN"):
    if expected is None:
        expected = f"{len(text)} {sum(map(ord, text[:9999]))}"
    return {"id": hashlib.md5((text + expected).encode()).hexdigest()[:8], "visibility": visibility, "input": text, "expectedOutput": expected}


def texts(size):
    return {"plain": "7 " * (size // 2), "tamil and emoji": "தமிழ்😀" * (size // 6), "controls": "a\x00\x01\t\u2028\u2029\\\"\x7f" * (size // 9)}


CASES = {  # name: tests, program, mode, number of stored tests
    "small": ([test("1"), test("x" * 31_000, visibility="PUBLIC")], PYTHON, "SUBMIT", 0),
    "one over the cap": ([test("x" * 31_900, "y" * 101)], PYTHON, "SUBMIT", 1),
    "at the cap": ([test("x" * 31_900, "y" * 100)], PYTHON, "SUBMIT", 0),
    **{f"{name}, {language[0]}": ([test(text), test("1", visibility="PUBLIC"), test(text, visibility="PUBLIC"), test(text + "\n", "wrong")],
                                  language, "SUBMIT", 3) for name, text in texts(300_000).items() for language in (PYTHON, JAVA)},
    "big answers": ([test(t + "|", t + "|") for t in texts(200_000).values()], ECHO, "SUBMIT", 3),
    "run": ([test("p" * 40_000, visibility="PUBLIC"), test("h" * 40_000)], PYTHON, "RUN", 2),
    "6.4 million characters": ([test("12345678" * 800_000), test("2")], PYTHON, "SUBMIT", 1),
}
VARIES = {"executionTimeMs", "memoryUsedBytes", "_id", "id", "questionId", "createdAt", "startedAt", "completedAt", "queuedAt", "updatedAt", "submittedAt", "judge"}


def plain(doc):
    results = [{k: v for k, v in r.items() if k != "executionTimeMs"} for r in doc.get("testResults") or []]
    return {**{k: v for k, v in doc.items() if k not in VARIES}, "testResults": results}


def main():
    imitate_google()
    db = MongoClient(os.environ["MONGODB_URI"])[DB]
    handler.get_database_for_env = lambda env: db
    service, settings, failures = QuestionService(db), get_settings(), []
    judge = start_judge()

    def check(what, ok):
        if not ok:
            failures.append(what)
            print("FAIL", what, flush=True)

    def submit(id, question, program, mode="SUBMIT"):
        more = {"customInput": "abc"} if mode == "RUN" else {}
        doc = Submission(id=id, userId="", questionId=question, language=program[0], sourceCode=program[1], mode=mode, **more).model_dump(mode="json")
        db.submissions.insert_one({**doc, "_id": id})

    for name, (tests, program, mode, big) in CASES.items():
        results, slug = {}, re.sub(r"\W+", "-", name)
        for place in ("database", "storage"):
            settings.TEST_STORAGE_ENABLED = place == "storage"
            q = service.create_question(QuestionCreate(slug=f"{slug}-{place}", title=name, statement="", testCases=tests,
                                                       executionLimits={"timeMs": 10_000, "memoryMb": 256, "outputKb": 4096}))
            saved = db.questions.find_one({"_id": q.id})["testCases"]
            check(f"{name}: stored {saved}"[:300], sum("stored" in t for t in saved) == (big if place == "storage" else 0))
            check(f"{name}: read back", service.get_question(q.id, include_hidden=True).testCases == q.testCases)
            for judged_by, call in (("old", call_old), ("new", call_new)):
                id = f"{slug}-{place}-{judged_by}"
                submit(id, q.id, program, mode)
                begin = time.time()
                reply = call(id)
                results[place, judged_by] = plain(db.submissions.find_one({"_id": id}))
                check(f"{name} {place} {judged_by}: {reply}", reply[0] == 200)
                print(f"{name:26} {place:8} {judged_by} {results[place, judged_by].get('verdict'):13} {time.time() - begin:.2f} s", flush=True)
        for judged_by in ("old", "new"):
            check(f"{name}: {judged_by} differs between storage and database", results["database", judged_by] == results["storage", judged_by])
        old, new = results["storage", "old"], results["storage", "new"]
        check(f"{name}: the judges differ", old["verdict"] == new["verdict"] and old["tests"] == new["tests"]
              and [(t["id"], t["status"]) for t in old["testResults"]] == [(t["id"], t["status"]) for t in new["testResults"]])
        passed = sum(t["expectedOutput"] != "wrong" and "y" not in t["expectedOutput"] and (mode == "SUBMIT" or t["visibility"] == "PUBLIC") for t in tests)
        check(f"{name}: {old['tests']} {old['compileOutput']}", old["tests"]["passed"] == passed)

    # An outage is never a try of the new judge and never a wrong answer. A missing file is.
    settings.TEST_STORAGE_ENABLED = True
    q = service.create_question(QuestionCreate(slug="faults", title="", statement="", testCases=[test("f" * 40_000)]))
    submit("outage", q.id, PYTHON)
    submit("outage-old", q.id, PYTHON)
    state["down"] = True
    for _ in range(5):
        reply, doc = call_new("outage"), db.submissions.find_one({"_id": "outage"})
        check(f"outage: {reply} {doc.get('judge')}", reply == (500, {"status": "retry", "reason": "storage_error"}) and doc["status"] == "QUEUED" and doc["judge"]["tries"] == 0)
    reply = call_old("outage-old")
    check(f"outage, old: {reply}", reply[0] == 500 and db.submissions.find_one({"_id": "outage-old"})["status"] == "QUEUED")
    state["down"] = False
    check("after the outage", call_new("outage")[1].get("verdict") == call_old("outage-old", 1)[1].get("verdict") == "ACCEPTED")

    name = db.questions.find_one({"_id": q.id})["testCases"][0]["stored"]["object"]
    content = objects[name]
    for fault in ("missing", "damaged"):
        objects.pop(name, None)
        if fault == "damaged":
            objects[name] = content[:-3] + b'0"}'
        submit(fault, q.id, PYTHON)
        replies = [call_new(fault, i) for i in range(4)]
        doc = db.submissions.find_one({"_id": fault})
        check(f"{fault}: {replies} {doc['verdict']}", [r[0] for r in replies] == [500, 500, 500, 200] and doc["verdict"] == "SYSTEM_ERROR"
              and doc["errorMessage"] == "System error, please submit again.")
        submit(fault + "-old", q.id, PYTHON)
        replies = [call_old(fault + "-old", i) for i in range(3)]
        doc = db.submissions.find_one({"_id": fault + "-old"})
        check(f"{fault}, old: {replies} {doc['verdict']}", [r[0] for r in replies] == [500, 500, 200] and doc["verdict"] == "SYSTEM_ERROR")
    log = open("/tmp/judge.log").read()
    check("a test text is in the log", "ffff" not in log and "12345678" not in log)

    judge.terminate()
    judge.wait()
    db.client.drop_database(DB)
    print(f"{len(CASES)} questions, {len(objects)} files, {len(calls)} calls of storage, {len(failures)} failures")
    sys.exit(bool(failures))


main()
