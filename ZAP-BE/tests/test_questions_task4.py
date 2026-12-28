"""Task 4 tests: stored counts, slim admin detail, lazy test fetch, keep updates, version conflicts, and caching."""
import mongomock
import pytest
from fastapi.testclient import TestClient

from app.config import get_settings
from app.db.mongodb import set_test_database
from app.main import app
from app.questions import stored_tests
from app.questions.fill_counts import fill_counts_for_db
from app.questions.models import QuestionSummary
from app.questions.service import QuestionService, clear_question_cache
from tests.conftest import auth_headers, create_user_and_token

CAP = 32_000


@pytest.fixture
def env_db(monkeypatch, tmp_path):
    db = mongomock.MongoClient()["task4_questions"]
    set_test_database(db)
    clear_question_cache()
    s = get_settings()
    monkeypatch.setattr(s, "TEST_STORAGE_CAP_CHARS", CAP)
    monkeypatch.setattr(s, "TEST_STORAGE_BUCKET", "")
    monkeypatch.setattr(s, "TEST_STORAGE_DIR", str(tmp_path / "files"))
    monkeypatch.setattr(s, "GCP_PROJECT_ID", "")
    monkeypatch.setattr(s, "TEST_STORAGE_ENABLED", False)

    _, admin_tok = create_user_and_token(db, email="admin-t4@example.com", is_admin=True)
    _, student_tok = create_user_and_token(db, email="student-t4@example.com", is_admin=False)
    admin = TestClient(app, headers=auth_headers(admin_tok))
    student = TestClient(app, headers=auth_headers(student_tok))
    yield db, admin, student, s
    clear_question_cache()
    set_test_database(None)


def _tc(tid: str, inp: str = "[1]", out: str = "1", visibility: str = "PUBLIC", enabled: bool = True) -> dict:
    return {"id": tid, "visibility": visibility, "input": inp, "expectedOutput": out, "enabled": enabled}


def _create(admin: TestClient, slug: str, tests: list[dict], **extra) -> dict:
    payload = {"slug": slug, "title": f"Title {slug}", "statement": "Solve it.", "testCases": tests, **extra}
    r = admin.post("/api/v1/questions", json=payload)
    assert r.status_code == 201, r.text
    return r.json()


def test_test_counts_stored_and_enabled_only(env_db):
    db, admin, student, _ = env_db
    q = _create(
        admin,
        "counts-q",
        [
            _tc("p1", visibility="PUBLIC", enabled=True),
            _tc("p2", visibility="PUBLIC", enabled=False),
            _tc("h1", visibility="HIDDEN", enabled=True),
            _tc("h2", visibility="HIDDEN", enabled=True),
            _tc("h3", visibility="HIDDEN", enabled=False),
        ],
    )
    saved = db.questions.find_one({"id": q["id"]})
    assert saved["testCounts"] == {"public": 1, "hidden": 2}

    item = student.get("/api/v1/questions").json()[0]
    assert set(item.keys()) <= set(QuestionSummary.model_fields.keys())
    assert item["publicTestCasesCount"] == 1
    assert item["hiddenTestCasesCount"] == 2
    assert "statement" not in item and "testCases" not in item and "starterCode" not in item

    detail = student.get(f"/api/v1/questions/{q['id']}").json()
    assert detail["hiddenTestCasesCount"] == 2

    upd = admin.put(f"/api/v1/questions/{q['id']}", json={"testCases": [_tc("p1"), _tc("p2", enabled=True)]})
    assert upd.status_code == 200
    assert db.questions.find_one({"id": q["id"]})["testCounts"] == {"public": 2, "hidden": 0}


def test_fill_counts_dry_run_and_apply_preserve_version_and_updated_at(env_db):
    db, _, student, _ = env_db
    db.questions.insert_one({
        "_id": "legacy-1",
        "id": "legacy-1",
        "slug": "legacy-1",
        "title": "Legacy",
        "statement": "Old doc without testCounts",
        "status": "PUBLISHED",
        "version": 7,
        "updatedAt": "2026-01-01T00:00:00+00:00",
        "testCases": [
            _tc("p1", visibility="PUBLIC", enabled=True),
            _tc("p2", visibility="PUBLIC", enabled=False),
            _tc("h1", visibility="HIDDEN", enabled=True),
        ],
    })

    # Fallback count works even before backfill (disabled excluded)
    item = student.get("/api/v1/questions").json()[0]
    assert item["publicTestCasesCount"] == 1
    assert item["hiddenTestCasesCount"] == 1

    dry = fill_counts_for_db(db, apply=False)
    assert dry == {"scanned": 1, "updated": 1, "unchanged": 0}
    assert "testCounts" not in db.questions.find_one({"_id": "legacy-1"})

    applied = fill_counts_for_db(db, apply=True)
    assert applied == {"scanned": 1, "updated": 1, "unchanged": 0}
    doc = db.questions.find_one({"_id": "legacy-1"})
    assert doc["testCounts"] == {"public": 1, "hidden": 1}
    assert doc["version"] == 7
    assert doc["updatedAt"] == "2026-01-01T00:00:00+00:00"

    second = fill_counts_for_db(db, apply=True)
    assert second == {"scanned": 1, "updated": 0, "unchanged": 1}


def test_plain_text_search_escapes_regex_and_limit_capped(env_db):
    _, admin, student, _ = env_db
    _create(admin, "cpp-guide", [], title="C++ Pointers")
    _create(admin, "dot-star", [], title="Match .* literally")
    _create(admin, "plain-abc", [], title="Plain ABC")

    assert [q["slug"] for q in student.get("/api/v1/questions", params={"search": "C++"}).json()] == ["cpp-guide"]
    assert [q["slug"] for q in student.get("/api/v1/questions", params={"search": ".*"}).json()] == ["dot-star"]
    assert student.get("/api/v1/questions", params={"limit": 101}).status_code == 422


def test_hidden_secret_never_leaks_and_projections_exclude_hidden_texts(env_db):
    db, admin, student, _ = env_db
    secret = "ULTRA_UNIQUE_HIDDEN_TOKEN_987654"
    q = _create(
        admin,
        "secret-q",
        [
            _tc("pub-small", "small-in", "small-out", visibility="PUBLIC"),
            _tc("pub-big", "B" * (CAP + 10), "O" * 5, visibility="PUBLIC"),
            _tc("hid-1", secret, secret + "-out", visibility="HIDDEN"),
        ],
    )

    for url in (
        "/api/v1/questions",
        "/api/v1/questions?summary=false",
        f"/api/v1/questions/{q['id']}",
        "/api/v1/questions/secret-q",
    ):
        r = student.get(url)
        assert r.status_code == 200
        assert secret not in r.text

    detail = student.get(f"/api/v1/questions/{q['id']}").json()
    assert detail["testCases"][0] == _tc("pub-small", "small-in", "small-out", visibility="PUBLIC")
    assert detail["testCases"][1] == {
        "id": "pub-big",
        "visibility": "PUBLIC",
        "enabled": True,
        "input": "",
        "expectedOutput": "",
        "inputChars": CAP + 10,
        "expectedOutputChars": 5,
        "isBig": True,
    }

    # Verify aggregation pipelines never reference hidden text fields directly
    captured = []
    real_agg = db.questions.aggregate

    def spy_aggregate(pipeline, **kwargs):
        captured.append(pipeline)
        return real_agg(pipeline, **kwargs)

    db.questions.aggregate = spy_aggregate
    clear_question_cache()
    svc = QuestionService(db)
    svc.list_questions(status="PUBLISHED", summary=True)
    svc.get_student_question(q["id"])
    for pipeline in captured:
        text = str(pipeline)
        assert "testCases.input" not in text
        assert "testCases.expectedOutput" not in text


def test_admin_slim_detail_and_single_test_endpoint(env_db):
    _, admin, student, settings = env_db
    settings.TEST_STORAGE_ENABLED = True
    long_in = "x" * 500
    long_out = "y" * 300
    big_in = "z" * (CAP + 5)
    q = _create(
        admin,
        "slim-q",
        [
            _tc("inline-1", long_in, long_out, visibility="HIDDEN"),
            _tc("stored-1", big_in, "ok", visibility="HIDDEN"),
        ],
    )

    slim = admin.get(f"/api/v1/questions/{q['id']}", params={"include_hidden": True, "slim_tests": True})
    assert slim.status_code == 200, slim.text
    tcs = slim.json()["testCases"]
    assert tcs[0] == {
        "id": "inline-1",
        "visibility": "HIDDEN",
        "enabled": True,
        "inputChars": 500,
        "expectedOutputChars": 300,
        "inputPreview": long_in[:200],
        "expectedOutputPreview": long_out[:200],
        "stored": False,
    }
    assert tcs[1] == {
        "id": "stored-1",
        "visibility": "HIDDEN",
        "enabled": True,
        "inputChars": CAP + 5,
        "expectedOutputChars": 2,
        "inputPreview": "",
        "expectedOutputPreview": "",
        "stored": True,
    }

    assert student.get(f"/api/v1/questions/{q['id']}/tests/inline-1").status_code == 403
    assert admin.get(f"/api/v1/questions/{q['id']}/tests/missing").status_code == 404
    t_inline = admin.get(f"/api/v1/questions/{q['id']}/tests/inline-1").json()
    assert t_inline["input"] == long_in and t_inline["expectedOutput"] == long_out and t_inline["stored"] is False
    t_stored = admin.get(f"/api/v1/questions/{q['id']}/tests/stored-1").json()
    assert t_stored["input"] == big_in and t_stored["expectedOutput"] == "ok" and t_stored["stored"] is True


@pytest.mark.parametrize("storage_on", [False, True])
def test_put_keep_variants_schema_validation_and_storage_failure(env_db, monkeypatch, storage_on):
    db, admin, _, settings = env_db
    settings.TEST_STORAGE_ENABLED = storage_on
    schema = {"params": [{"name": "s", "type": "string"}], "returnType": "int"}
    big_val = f'["{"a" * CAP}"]'
    q = _create(
        admin,
        f"keep-{storage_on}",
        [_tc("small", '["hi"]', "2", visibility="PUBLIC"), _tc("big", big_val, "3", visibility="HIDDEN")],
        ioSchema=schema,
    )

    # Unknown kept id -> 422
    bad = admin.put(f"/api/v1/questions/{q['id']}", json={"testCases": [{"id": "nope", "visibility": "PUBLIC", "enabled": True, "keep": True}]})
    assert bad.status_code == 422

    # Unchanged ioSchema: keep does not call storage _read
    orig_read = stored_tests._read
    monkeypatch.setattr(stored_tests, "_read", lambda name: pytest.fail("should not read storage when ioSchema unchanged"))
    upd = admin.put(
        f"/api/v1/questions/{q['id']}",
        json={
            "version": 1,
            "testCases": [
                {"id": "big", "visibility": "PUBLIC", "enabled": False, "keep": True},
                _tc("added", '["new"]', "3", visibility="HIDDEN"),
                {"id": "small", "visibility": "HIDDEN", "enabled": True, "keep": True},
            ],
        },
    )
    assert upd.status_code == 200, upd.text
    # Kept big test omits body in the PUT response even when TEST_STORAGE_ENABLED is False
    returned_big = upd.json()["testCases"][0]
    assert returned_big["id"] == "big"
    assert returned_big["isBig"] is True
    assert returned_big["input"] == ""
    assert returned_big["inputChars"] == len(big_val)
    saved = db.questions.find_one({"id": q["id"]})
    assert [tc["id"] for tc in saved["testCases"]] == ["big", "added", "small"]
    assert saved["testCounts"] == {"public": 0, "hidden": 2}
    assert saved["version"] == 2

    # Changed ioSchema loads kept tests and validates them
    monkeypatch.setattr(stored_tests, "_read", orig_read)
    if storage_on:
        def down(*_):
            raise stored_tests._unreachable("offline")

        monkeypatch.setattr(stored_tests, "_read", down)
        before = db.questions.find_one({"id": q["id"]})
        fail = admin.put(
            f"/api/v1/questions/{q['id']}",
            json={
                "version": 2,
                "ioSchema": {**schema, "params": [{"name": "n", "type": "int"}]},
                "testCases": [{"id": "big", "visibility": "PUBLIC", "enabled": True, "keep": True}],
            },
        )
        assert fail.status_code == 503
        assert db.questions.find_one({"id": q["id"]}) == before
        monkeypatch.setattr(stored_tests, "_read", orig_read)

    bad_schema = admin.put(
        f"/api/v1/questions/{q['id']}",
        json={
            "version": 2,
            "ioSchema": {**schema, "params": [{"name": "n", "type": "int"}]},
            "testCases": [{"id": "big", "visibility": "PUBLIC", "enabled": True, "keep": True}],
        },
    )
    assert bad_schema.status_code == 422


def test_version_conflict_and_old_client_compat(env_db):
    _, admin, _, _ = env_db
    q = _create(admin, "race-q", [_tc("t1", "1", "1")])

    r1 = admin.put(f"/api/v1/questions/{q['id']}", json={"title": "Admin A", "version": 1})
    assert r1.status_code == 200 and r1.json()["version"] == 2

    r2 = admin.put(f"/api/v1/questions/{q['id']}", json={"title": "Admin B", "version": 1})
    assert r2.status_code == 409
    assert r2.json()["detail"] == "Somebody else changed this question. Please reload it."

    # Old client without version and with complete tests still succeeds
    r3 = admin.put(f"/api/v1/questions/{q['id']}", json={"title": "Old Page", "testCases": [_tc("t1", "2", "2")]})
    assert r3.status_code == 200 and r3.json()["version"] == 3 and r3.json()["testCases"][0]["input"] == "2"


def test_student_detail_and_published_list_cache_invalidated_on_write(env_db):
    db, admin, student, _ = env_db
    q = _create(admin, "cached-q", [_tc("t1", "1", "1")], title="Initial")

    # Warm caches
    assert student.get("/api/v1/questions").json()[0]["title"] == "Initial"
    assert student.get(f"/api/v1/questions/{q['id']}").json()["title"] == "Initial"

    # Direct DB mutation stays invisible until cache cleared by API save
    db.questions.update_one({"id": q["id"]}, {"$set": {"title": "DirectDB"}})
    assert student.get("/api/v1/questions").json()[0]["title"] == "Initial"
    assert student.get(f"/api/v1/questions/{q['id']}").json()["title"] == "Initial"

    assert admin.put(f"/api/v1/questions/{q['id']}", json={"title": "SavedViaAPI"}).status_code == 200
    assert student.get("/api/v1/questions").json()[0]["title"] == "SavedViaAPI"
    assert student.get(f"/api/v1/questions/{q['id']}").json()["title"] == "SavedViaAPI"
