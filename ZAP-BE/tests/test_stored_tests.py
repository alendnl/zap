"""Big tests in file storage (app/questions/stored_tests.py)."""
import hashlib
import json
from types import SimpleNamespace

import mongomock
import pytest
from fastapi import HTTPException, Request
from fastapi.testclient import TestClient

from app.config import get_settings
from app.db.mongodb import set_test_database
from app.main import app
from app.questions import stored_tests
from app.questions.models import Question, QuestionCreate
from app.questions.service import QuestionService
from app.submissions.models import SubmissionCreateRequest
from app.submissions.queue import MemorySubmissionQueue
from app.submissions.service import SubmissionService
from executor.tasks import handler
from tests.conftest import auth_headers, create_user_and_token

client = TestClient(app)
CAP = 32_000
UNREACHABLE = "The file storage for big tests cannot be reached. Please try again in a minute."
DAMAGED = "A big test of this question is missing or damaged in the file storage."


@pytest.fixture(autouse=True)
def db():
    db = mongomock.MongoClient()["stored_tests"]
    set_test_database(db)
    _, token = create_user_and_token(db, email="admin-bigtests@example.com", is_admin=True)
    client.headers.update(auth_headers(token))
    handler.clear_question_cache()
    yield db
    client.headers.pop("Authorization", None)
    handler.clear_question_cache()
    set_test_database(None)


@pytest.fixture(autouse=True)
def settings(monkeypatch, tmp_path):
    s = get_settings()
    for name, value in {"TEST_STORAGE_ENABLED": True, "TEST_STORAGE_CAP_CHARS": CAP, "TEST_STORAGE_BUCKET": "",
                        "TEST_STORAGE_DIR": str(tmp_path / "files"), "GCP_PROJECT_ID": ""}.items():
        monkeypatch.setattr(s, name, value)
    return s


@pytest.fixture
def files(tmp_path):
    return tmp_path / "files"


def case(id, text, expected="1", visibility="HIDDEN"):
    return {"id": id, "visibility": visibility, "input": text, "expectedOutput": expected, "enabled": True}


def big(letter="x", size=CAP):
    return letter * size


def create(*tests, slug="q", **more):
    r = client.post("/api/v1/questions", json={"slug": slug, "title": "T", "statement": "s", "testCases": list(tests), **more})
    assert r.status_code == 201, r.text
    return r.json()


def get(id, hidden=True):
    r = client.get(f"/api/v1/questions/{id}", params={"include_hidden": hidden})
    assert r.status_code == 200, r.text
    return r.json()


def put(id, **body):
    return client.put(f"/api/v1/questions/{id}", json=body)


def names(folder):
    return sorted(p.name for p in folder.iterdir()) if folder.exists() else []


# ---------------------------------------------------------------- the format and the cap

def test_format_is_the_one_the_go_judge_reads(db, files):
    text, expected = big("ü") + '"\\\n\r\t\x00\x01\u2028😀தமிழ்', "\x00😀"
    q = create(case("a", text, expected))
    saved = db.questions.find_one({})["testCases"][0]
    name = saved["stored"]["object"]
    assert saved == {**case("a", "", ""), "stored": {
        "object": name, "inputChars": len(text), "expectedOutputChars": 2}}  # characters, not bytes or UTF-16 units
    data = (files / name).read_bytes()
    assert name == hashlib.sha256(data).hexdigest() + ".json"
    assert json.loads(data.decode("utf-8")) == {"input": text, "expectedOutput": expected}
    assert names(files) == [name]
    assert get(q["id"])["testCases"] == q["testCases"] == [case("a", text, expected)]


@pytest.mark.parametrize("text, expected, is_stored", [
    ("x" * (CAP - 2), "1", False), ("x" * (CAP - 1), "1", False), ("x" * CAP, "1", True), ("1", "x" * CAP, True),
    ("😀" * (CAP - 1), "1", False), ("😀" * CAP, "1", True), ("", "", False),
])
def test_cap(db, files, text, expected, is_stored):
    q = create(case("a", text, expected))
    saved = db.questions.find_one({})["testCases"][0]
    assert ("stored" in saved, len(names(files))) == (is_stored, int(is_stored))
    if not is_stored:
        assert saved == case("a", text, expected)
    assert get(q["id"])["testCases"] == [case("a", text, expected)]


def test_what_utf8_cannot_carry_is_refused(db, files):
    body = b'{"slug":"q","title":"T","statement":"s","testCases":[{"input":"' + b"x" * CAP + b'\\ud800","expectedOutput":"1"}]}'
    r = client.post("/api/v1/questions", content=body, headers={"Content-Type": "application/json"})
    assert r.status_code == 422
    with pytest.raises(ValueError):
        stored_tests.save_tests([case("a", big() + "\ud800")])
    assert db.questions.count_documents({}) == 0 and names(files) == []


def test_too_big_for_the_judge(monkeypatch, db, files):
    monkeypatch.setattr(stored_tests, "MAX_OBJECT_BYTES", CAP + 10)
    r = client.post("/api/v1/questions", json={"slug": "q", "title": "T", "statement": "s", "testCases": [case("a", big())]})
    assert r.status_code == 422 and "'a' is larger than" in r.json()["detail"]
    assert db.questions.count_documents({}) == 0 and names(files) == []


# ---------------------------------------------------------------- the switch

def test_off_saves_everything_in_the_database(db, settings, files):
    settings.TEST_STORAGE_ENABLED = False
    q = create(case("a", big()), case("b", "1"))
    assert db.questions.find_one({})["testCases"] == [case("a", big()), case("b", "1")]
    assert put(q["id"], testCases=[case("a", big("y"))]).status_code == 200
    assert db.questions.find_one({})["testCases"] == [case("a", big("y"))]
    assert names(files) == []


def test_off_after_on(db, settings, files):
    q = create(case("a", big("a")), case("b", big("b")), case("c", "1"))
    before = db.questions.find_one({})["testCases"]
    settings.TEST_STORAGE_ENABLED = False
    tests = get(q["id"])["testCases"]
    assert [t["input"] for t in tests] == [big("a"), big("b"), "1"]
    # A new big text goes to the database; one that did not change keeps its reference.
    tests[1]["input"] = big("c")
    assert put(q["id"], testCases=tests, title="New").json()["testCases"] == tests
    after = db.questions.find_one({})["testCases"]
    assert after[0] == before[0] and after[1] == case("b", big("c"))
    assert get(q["id"])["testCases"] == tests and len(names(files)) == 2
    # On again: the next save moves it.
    settings.TEST_STORAGE_ENABLED = True
    assert put(q["id"], testCases=tests).status_code == 200
    assert "stored" in db.questions.find_one({})["testCases"][1]
    assert get(q["id"])["testCases"] == tests


def test_big_tests_already_in_the_database_keep_working(db, files):
    db.questions.insert_one({"_id": "old", "id": "old", "slug": "old", "title": "T", "statement": "s", "testCases": [case("a", big())]})
    assert get("old")["testCases"] == [case("a", big())]
    assert put("old", title="New").status_code == 200
    assert db.questions.find_one({})["testCases"] == [case("a", big())] and names(files) == []


# ---------------------------------------------------------------- editing

def test_edits_keep_the_tests(db, files):
    q = create(case("a", big("a")), case("b", big("b"), visibility="PUBLIC"), case("c", "1"))
    original = db.questions.find_one({})["testCases"]
    form = {k: v for k, v in get(q["id"]).items() if k not in ("id", "version")}  # what the editor sends

    assert put(q["id"], **form).status_code == 200
    assert db.questions.find_one({})["testCases"] == original and len(names(files)) == 2

    title_only = put(q["id"], title="Only the title").json()["testCases"]
    assert [(t["id"], t["isBig"], t["inputChars"], t["expectedOutputChars"]) for t in title_only[:2]] == [
        ("a", True, CAP, 1), ("b", True, CAP, 1)
    ]
    assert title_only[2] == form["testCases"][2]
    assert db.questions.find_one({})["testCases"] == original

    form["testCases"][2]["input"] = "2"
    assert put(q["id"], **form).json()["testCases"] == form["testCases"]
    assert db.questions.find_one({})["testCases"][:2] == original[:2]

    form["testCases"][0]["visibility"], form["testCases"][0]["enabled"] = "PUBLIC", False
    form["testCases"][1]["input"] += "b"
    assert put(q["id"], **form).status_code == 200
    saved = db.questions.find_one({})["testCases"]
    assert saved[0] == {**original[0], "visibility": "PUBLIC", "enabled": False}
    assert saved[1]["stored"]["object"] != original[1]["stored"]["object"]
    assert len(names(files)) == 3, "the old file stays"

    form["testCases"][0]["input"] = "small now"
    del form["testCases"][1]
    assert put(q["id"], **form).status_code == 200
    assert db.questions.find_one({})["testCases"] == form["testCases"] == get(q["id"])["testCases"]
    assert db.questions.find_one({})["version"] == 6


def test_validation_reads_stored_tests(db):
    schema = {"params": [{"name": "s", "type": "string"}], "returnType": "int"}
    q = create(case("a", json.dumps([big()])), ioSchema=schema)
    before = db.questions.find_one({})
    r = put(q["id"], ioSchema={**schema, "params": [{"name": "n", "type": "int"}]})
    assert r.status_code == 422 and "expected int, got str" in r.json()["detail"]
    assert put(q["id"], testCases=[case("a", big())]).status_code == 422
    assert db.questions.find_one({}) == before
    assert put(q["id"], ioSchema={**schema, "methodName": "other"}).status_code == 200


def test_page_without_the_text_cannot_overwrite_it(db):
    q = create(case("a", big()), case("b", "1"))
    before = db.questions.find_one({})
    r = put(q["id"], title="New", testCases=[case("a", "", ""), case("b", "2")])
    assert r.status_code == 422 and "Nothing was saved" in r.json()["detail"]
    assert db.questions.find_one({}) == before
    # Changing it on purpose, removing it, and an empty test that is not in its place still work.
    assert put(q["id"], testCases=[case("a", "", "1"), case("new", "", "")]).status_code == 200


def test_callers_cannot_send_a_reference(db, files):
    other = create(case("secret", big("s")), slug="other")
    reference = db.questions.find_one({})["testCases"][0]["stored"]
    q = create(case("a", big("a")))
    before = db.questions.find_one({"slug": "q"})
    for text in ("", "1", big()):
        body = [{**case("a", text), "stored": reference}]
        assert put(q["id"], testCases=body).status_code == 422
        r = client.post("/api/v1/questions", json={"slug": "new", "title": "T", "statement": "s", "testCases": body})
        assert r.status_code == 422 and "not 'stored'" in r.text
    assert db.questions.find_one({"slug": "q"}) == before and db.questions.count_documents({}) == 2
    assert get(other["id"])["testCases"][0]["input"] == big("s")


# ---------------------------------------------------------------- what is not downloaded

def test_lists_slugs_contests_and_deleting_download_nothing(db, monkeypatch):
    q = create(case("a", big(), visibility="PUBLIC"), case("b", big("b")))
    monkeypatch.setattr(stored_tests, "_read", lambda name: pytest.fail("downloaded"))
    for hidden in (True, False):
        item = client.get("/api/v1/questions", params={"include_hidden": hidden}).json()[0]
        assert (item["testCasesCount"], item["publicTestCasesCount"], item["hiddenTestCasesCount"]) == (1, 1, 1)
    assert client.post("/api/v1/questions", json={"slug": "q", "title": "T", "statement": "s"}).status_code == 409
    assert put("x", slug="q").status_code == 409

    db.admins.insert_one({"email": "admin@example.com"})
    contest = {"title": "Contest", "description": "d", "durationMinutes": 30, "hasMcq": False, "hasCoding": True, "status": "PUBLISHED"}
    for config in ({"mode": "MANUAL", "questionIds": [q["id"]]}, {"mode": "RANDOM", "randomRules": [{"difficulty": "EASY", "count": 1}]}):
        made = client.post("/api/v1/contests", json={**contest, "slug": config["mode"].lower(), "codingConfig": {"enabled": True, "totalQuestions": 1, **config}},
                           headers={"X-Admin-Email": "admin@example.com"})
        assert made.status_code == 201, made.text
        started = client.post(f"/api/v1/contests/{made.json()['id']}/start", json={"studentId": "s", "studentName": "S", "studentEmail": "s@example.com"})
        assert started.status_code == 200, started.text
        assert started.json()["codingQuestions"][0]["id"] == q["id"]
        assert "stored" not in started.text and "testCases" not in started.text
        done = client.post(f"/api/v1/contests/{made.json()['id']}/submit", json={"studentId": "s", "studentName": "S", "studentEmail": "s@example.com"})
        assert done.status_code == 200, done.text
        assert "stored" not in done.text and "testCases" not in done.text
    assert "stored" not in str(list(db.contest_submissions.find({}))) and "stored" not in str(list(db.contests.find({})))
    blocked = client.delete(f"/api/v1/questions/{q['id']}")
    assert blocked.status_code == 409 and "Contest" in blocked.json()["detail"]
    db.contests.delete_many({})
    assert client.delete(f"/api/v1/questions/{q['id']}").status_code == 204


def test_without_a_database(files):
    service = QuestionService(None)
    q = service.create_question(QuestionCreate(slug="q", title="T", statement="s", testCases=[case("a", big()), case("b", "1", visibility="PUBLIC")]))
    assert len(names(files)) == 1
    assert service.get_question("q", include_hidden=True).testCases[0].input == big()
    assert [t.id for t in service.get_question("q").testCases] == ["b"]
    assert service.get_question("q", include_tests=False).testCases == []
    assert service.list_questions(summary=False, include_tests=False)[0].testCases == []
    assert service.list_questions(summary=False, include_hidden=True)[0].testCases[0].input == big()
    assert service.list_questions()[0].hiddenTestCasesCount == 1
    assert service.delete_question(q.id)


# ---------------------------------------------------------------- students

def test_students_see_nothing_of_hidden_tests(db, monkeypatch):
    q = create(case("p", big("p"), visibility="PUBLIC"), case("h", big("h", 54_321), "SECRET"))
    hidden = db.questions.find_one({})["testCases"][1]["stored"]["object"]
    read, opened = stored_tests._read, []
    monkeypatch.setattr(stored_tests, "_read", lambda name: opened.append(name) or read(name))
    for r in (client.get("/api/v1/questions"), client.get("/api/v1/questions?summary=false"), client.get("/questions?summary=false&page=1&limit=5"),
              client.get(f"/api/v1/questions/{q['id']}"), client.get("/questions/q")):
        assert r.status_code == 200
        for secret in ("hhhh", "SECRET", "stored", "54321", hidden, '"h"'):
            assert secret not in r.text
    assert opened == []
    student_detail = get(q["id"], hidden=False)
    assert student_detail["testCases"] == [{
        "id": "p", "visibility": "PUBLIC", "input": "", "expectedOutput": "", "enabled": True,
        "inputChars": CAP, "expectedOutputChars": 1, "isBig": True,
    }]
    assert student_detail["hiddenTestCasesCount"] == 1


# ---------------------------------------------------------------- when storage fails

@pytest.fixture
def down(monkeypatch):
    def fail(*_):
        raise stored_tests._unreachable("test")
    return lambda what: monkeypatch.setattr(stored_tests, what, fail)


def test_upload_fails(db, down):
    q = create(case("a", big()))
    before = db.questions.find_one({})
    down("_write")
    r = client.post("/api/v1/questions", json={"slug": "new", "title": "T", "statement": "s", "testCases": [case("a", big("n"))]})
    assert (r.status_code, r.json()) == (503, {"detail": UNREACHABLE})
    r = put(q["id"], title="New", testCases=[case("a", big("n"))])
    assert (r.status_code, r.json()) == (503, {"detail": UNREACHABLE})
    assert list(db.questions.find({})) == [before]
    create(case("a", "small"), slug="small")


def test_reading_fails(db, down):
    q = create(case("p", big(), visibility="PUBLIC"), case("h", "1"))
    before = db.questions.find_one({})
    down("_read")
    for r in (client.get("/api/v1/questions/q?include_hidden=true", headers={"Origin": "http://localhost:3000"}),
              client.get("/api/v1/questions/q/tests/p", headers={"Origin": "http://localhost:3000"})):
        assert (r.status_code, r.json()) == (503, {"detail": UNREACHABLE})
    assert client.get("/api/v1/questions/q?include_hidden=true", headers={"Origin": "http://localhost:3000"}).headers["access-control-allow-origin"]
    assert db.questions.find_one({}) == before
    assert client.get("/api/v1/questions").status_code == 200
    assert client.get("/api/v1/questions/q").status_code == 200
    assert client.get("/api/v1/questions?summary=false").status_code == 200
    assert put(q["id"], title="New").status_code == 200


@pytest.mark.parametrize("damage", [
    lambda f: f.write_bytes(f.read_bytes()[:-1]), lambda f: f.write_bytes(b""), lambda f: f.unlink(),
    lambda f: f.write_bytes(json.dumps({"input": "x", "expectedOutput": "1"}).encode())])
def test_damaged_file(files, damage):
    create(case("p", big(), visibility="PUBLIC"))
    damage(files / names(files)[0])
    r = client.get("/api/v1/questions/q?include_hidden=true")
    assert (r.status_code, r.json()) == (500, {"detail": DAMAGED})
    assert client.get("/api/v1/questions/q/tests/p").status_code == 500


def test_reference_that_is_no_file_name(db):
    q = create(case("p", big(), visibility="PUBLIC"))
    for name in ("../secret", None, "0" * 64, "0" * 64 + ".json\n"):
        db.questions.update_one({}, {"$set": {"testCases.0.stored.object": name}})
        assert client.get(f"/api/v1/questions/{q['id']}?include_hidden=true").status_code == 500


def test_forgotten_load_is_an_error_and_not_an_empty_test(db):
    create(case("a", big()))
    with pytest.raises(ValueError, match="stored"):
        Question(**db.questions.find_one({}, {"_id": 0}))


@pytest.mark.parametrize("project", ["", "some-project"])
def test_not_configured(settings, project, db):
    settings.GCP_PROJECT_ID = project
    if not project:
        settings.TEST_STORAGE_DIR = ""
    r = client.post("/api/v1/questions", json={"slug": "q", "title": "T", "statement": "s", "testCases": [case("a", big())]})
    assert r.status_code == 503 and db.questions.count_documents({}) == 0


# ---------------------------------------------------------------- the first executor

SOURCE = "import sys\nprint(len(sys.stdin.read()))"


def submit(db, mode="SUBMIT"):
    handler.clear_question_cache()
    service = SubmissionService(db, MemorySubmissionQueue(), "production")
    sub = service.create_submission(SubmissionCreateRequest(questionId="q", language="python", sourceCode=SOURCE, userId="u", mode=mode))

    def run(retry):
        request = Request({"type": "http", "headers": [(b"x-cloudtasks-taskretrycount", str(retry).encode())]})
        return handler.execute_task(request, handler.TaskPayload(submissionId=sub.id, environment="production"))
    return run, lambda: service.get_submission(sub.id)


def test_executor_judges_stored_tests(db):
    create(case("p", big(), str(CAP), "PUBLIC"), case("h", big("h", CAP + 5), str(CAP + 5)), case("w", big("w"), "7"))
    run, result = submit(db)
    assert run(0)["verdict"] == "WRONG_ANSWER"
    assert [(t.id, t.passed, t.input) for t in result().testResults] == [("p", True, big()), ("h", True, None), ("w", False, None)]
    run, result = submit(db, "RUN")
    assert run(0)["verdict"] == "ACCEPTED" and len(result().testResults) == 1


@pytest.mark.parametrize("fault", ["down", "missing"])
def test_executor_retries_and_never_says_wrong_answer(db, files, down, fault):
    create(case("h", big(), str(CAP)))
    down("_read") if fault == "down" else (files / names(files)[0]).unlink()
    run, result = submit(db)
    for retry in range(2):
        with pytest.raises(HTTPException) as error:
            run(retry)
        assert error.value.status_code == 500 and result().status == "QUEUED"
    assert run(2) == {"status": "failed", "reason": "retry_limit_exceeded"}
    assert result().verdict == "SYSTEM_ERROR" and result().testResults == []


# ---------------------------------------------------------------- Google Cloud Storage

class FakeGoogle:
    """The three requests that are used, as an AuthorizedSession would send them."""

    def __init__(self):
        self.objects, self.calls, self.broken = {}, [], []

    def request(self, method, url, timeout, data=None, headers=None):
        self.calls.append((method, url))
        if self.broken:
            fault = self.broken.pop(0)
            if isinstance(fault, Exception):
                raise fault
            return SimpleNamespace(status_code=fault, content=b"")
        base = "https://storage.googleapis.com"
        if method == "POST":
            name = url.removeprefix(base + "/upload/storage/v1/b/my%2Fbucket/o?uploadType=media&ifGenerationMatch=0&name=")
            code = 412 if name in self.objects else 200
            self.objects.setdefault(name, data)
            return SimpleNamespace(status_code=code, content=b"{}")
        name, _, query = url.removeprefix(base + "/storage/v1/b/my%2Fbucket/o/").partition("?")
        assert query in ("alt=media", "fields=name")
        return SimpleNamespace(status_code=200 if name in self.objects else 404, content=self.objects.get(name))


@pytest.fixture
def google(monkeypatch, settings):
    fake = FakeGoogle()
    settings.TEST_STORAGE_BUCKET = "my/bucket"
    monkeypatch.setattr(stored_tests, "_google_session", lambda: fake)
    monkeypatch.setattr(stored_tests.time, "sleep", lambda s: None)
    return fake


def test_google_save_and_read(google, files):
    q = create(case("a", big("ü")))
    assert [m for m, _ in google.calls] == ["GET", "POST"] and names(files) == []
    assert get(q["id"])["testCases"] == [case("a", big("ü"))]
    google.calls.clear()
    assert put(q["id"], testCases=q["testCases"]).status_code == 200
    assert [m for m, _ in google.calls] == ["GET"], "not uploaded twice"


def test_google_saved_by_someone_else_at_the_same_time(google):
    google.broken = [404, 412]
    create(case("a", big()))


@pytest.mark.parametrize("faults, code", [
    ([503, OSError("no route")], 200), ([429, 408], 200), ([500] * 3, 503), ([OSError()] * 3, 503), ([401], 503), ([403], 503), ([404], 500)])
def test_google_reading_fails(google, faults, code):
    create(case("a", big(), visibility="PUBLIC"))
    google.broken = list(faults)
    assert client.get("/api/v1/questions/q?include_hidden=true").status_code == code
    assert google.broken == []


@pytest.mark.parametrize("faults, code", [([503, 404, 503], 201), ([404, 403], 503), ([404] + [503] * 3, 503), ([500] * 3, 503)])
def test_google_saving_fails(google, faults, code, db):
    google.broken = list(faults)
    r = client.post("/api/v1/questions", json={"slug": "q", "title": "T", "statement": "s", "testCases": [case("a", big())]})
    assert r.status_code == code and db.questions.count_documents({}) == int(code == 201)
