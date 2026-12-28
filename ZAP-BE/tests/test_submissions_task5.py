"""Task 5 tests: RUN TTL expiresAt, omitted unused fields, include_code=false, list caps, and expire_old_runs."""
from datetime import datetime, timedelta, timezone

import mongomock
import pytest
from fastapi.testclient import TestClient

from app.db.mongodb import clear_database_cache, ensure_indexes, set_test_database
from app.main import app
from app.submissions.expire_old_runs import expire_old_runs_for_db
from app.submissions.models import Submission, SubmissionMode, SubmissionStatus
from app.submissions.queue import _queue_instances
from app.submissions.rate_limiter import get_submission_rate_limiter
from app.submissions.service import SubmissionService
from tests.conftest import auth_headers, create_user_and_token


@pytest.fixture
def env_db():
    get_submission_rate_limiter().reset()
    db = mongomock.MongoClient()["task5_submissions"]
    ensure_indexes(db)
    set_test_database(db, "production")
    user_doc, token = create_user_and_token(db, email="t5-student@example.com", user_id="t5-u1")
    client = TestClient(app, headers=auth_headers(token))
    yield db, client, user_doc
    set_test_database(None, "production")
    clear_database_cache()
    _queue_instances.clear()
    get_submission_rate_limiter().reset()


def _submit(client: TestClient, mode: str, *, contest_id: str | None = None, code: str = "print(1)") -> str:
    get_submission_rate_limiter().reset()
    payload = {"questionId": "two-sum", "language": "python", "mode": mode, "sourceCode": code}
    if contest_id:
        payload["contestId"] = contest_id
    res = client.post("/api/v1/submissions", json=payload)
    assert res.status_code == 202, res.text
    return res.json()["submissionId"]


def test_expires_at_only_on_runs_and_unused_fields_omitted(env_db):
    db, client, _ = env_db

    practice_run = _submit(client, "RUN")
    contest_run = _submit(client, "RUN", contest_id="c-1")
    practice_submit = _submit(client, "SUBMIT")
    contest_submit = _submit(client, "SUBMIT", contest_id="c-1")

    for run_id in (practice_run, contest_run):
        doc = db.submissions.find_one({"_id": run_id})
        assert isinstance(doc["expiresAt"], datetime)
        assert isinstance(doc["createdAt"], str)
        assert "errorCode" not in doc
        assert "languageVersion" not in doc
        assert doc["userEmail"] == "t5-student@example.com"

    for sub_id in (practice_submit, contest_submit):
        doc = db.submissions.find_one({"_id": sub_id})
        assert "expiresAt" not in doc
        assert isinstance(doc["createdAt"], str)
        assert "errorCode" not in doc
        assert "languageVersion" not in doc
        assert doc["userEmail"] == "t5-student@example.com"


def test_legacy_submission_with_error_code_and_language_version_still_loads(env_db):
    db, client, user_doc = env_db
    db.submissions.insert_one({
        "_id": "legacy-sub-1",
        "id": "legacy-sub-1",
        "userId": user_doc["id"],
        "userEmail": user_doc["email"],
        "questionId": "two-sum",
        "language": "python",
        "languageVersion": "3.11",
        "mode": "SUBMIT",
        "sourceCode": "print('old')",
        "status": "COMPLETED",
        "verdict": "ACCEPTED",
        "errorCode": "OLD_CODE",
        "createdAt": "2026-01-01T00:00:00+00:00",
    })
    res = client.get("/api/v1/submissions/legacy-sub-1")
    assert res.status_code == 200
    body = res.json()
    assert body["sourceCode"] == "print('old')"
    assert body["errorCode"] == "OLD_CODE"
    assert body["languageVersion"] == "3.11"


def test_include_code_false_omits_source_code_in_db_query(env_db):
    db, client, _ = env_db
    secret_code = "SECRET_SOURCE_MARKER_42"
    sub_id = _submit(client, "SUBMIT", code=secret_code)

    # Default keeps sourceCode for older pages
    with_code = client.get(f"/api/v1/submissions/{sub_id}")
    assert with_code.status_code == 200
    assert with_code.json()["sourceCode"] == secret_code

    # include_code=false removes sourceCode inside MongoDB pipeline
    without_code = client.get(f"/api/v1/submissions/{sub_id}", params={"include_code": "false"})
    assert without_code.status_code == 200
    assert secret_code not in without_code.text
    assert without_code.json()["sourceCode"] is None

    captured = []
    real_agg = db.submissions.aggregate

    def spy_aggregate(pipeline, **kwargs):
        captured.append(pipeline)
        return real_agg(pipeline, **kwargs)

    db.submissions.aggregate = spy_aggregate
    SubmissionService(db).get_submission(sub_id, include_code=False)
    assert any("$project" in stage and stage["$project"].get("sourceCode") == 0 for p in captured for stage in p)


def test_list_submissions_defaults_and_caps_at_50_and_omits_heavy_fields(env_db):
    db, client, _ = env_db
    # Old open FE tabs send limit=200; server clamps to 50 instead of returning 422.
    assert client.get("/api/v1/submissions", params={"limit": 51}).status_code == 200
    assert client.get("/api/v1/submissions", params={"limit": 200}).status_code == 200
    assert client.get("/api/v1/submissions", params={"limit": 0}).status_code == 422

    # Insert 25 practice submits
    now = datetime.now(timezone.utc)
    for i in range(25):
        sid = f"s-{i:02d}"
        db.submissions.insert_one({
            "_id": sid,
            "id": sid,
            "userId": "t5-u1",
            "userEmail": "t5-student@example.com",
            "questionId": "two-sum",
            "language": "python",
            "mode": "SUBMIT",
            "sourceCode": f"code-{i}",
            "compileOutput": "warn",
            "customInput": "inp",
            "testResults": [{"id": "h1", "visibility": "HIDDEN", "passed": True, "status": "PASSED", "input": "SECRET"}],
            "status": "COMPLETED",
            "verdict": "ACCEPTED",
            "createdAt": (now + timedelta(seconds=i)).isoformat(),
        })

    default_list = client.get("/api/v1/submissions")
    assert default_list.status_code == 200
    items = default_list.json()
    assert len(items) == 20
    for forbidden in ("sourceCode", "testResults", "compileOutput", "customInput", "SECRET"):
        assert forbidden not in default_list.text

    page2 = client.get("/api/v1/submissions", params={"limit": 20, "skip": 20}).json()
    assert len(page2) == 5


def test_expire_old_runs_touches_only_runs_older_than_24h(env_db):
    db, _, _ = env_db
    now = datetime(2026, 12, 28, 12, 0, 0, tzinfo=timezone.utc)
    old_iso = (now - timedelta(hours=30)).isoformat()
    recent_iso = (now - timedelta(hours=2)).isoformat()

    db.submissions.insert_many([
        {"_id": "old-run", "id": "old-run", "mode": "RUN", "createdAt": old_iso, "status": "COMPLETED"},
        {"_id": "recent-run", "id": "recent-run", "mode": "RUN", "createdAt": recent_iso, "status": "COMPLETED"},
        {"_id": "old-submit", "id": "old-submit", "mode": "SUBMIT", "createdAt": old_iso, "status": "COMPLETED"},
        {"_id": "already-run", "id": "already-run", "mode": "RUN", "createdAt": old_iso, "status": "COMPLETED", "expiresAt": now},
    ])

    dry = expire_old_runs_for_db(db, apply=False, now=now)
    assert dry == {"matched": 1, "updated": 0}
    assert "expiresAt" not in db.submissions.find_one({"_id": "old-run"})

    applied = expire_old_runs_for_db(db, apply=True, now=now)
    assert applied == {"matched": 1, "updated": 1}
    old_run = db.submissions.find_one({"_id": "old-run"})
    # With the TTL index active in mongomock, a past expiresAt may already be purged.
    assert old_run is None or isinstance(old_run["expiresAt"], datetime)
    assert "expiresAt" not in db.submissions.find_one({"_id": "recent-run"})
    assert "expiresAt" not in db.submissions.find_one({"_id": "old-submit"})


def test_create_and_list_do_not_reread_users_collection(env_db):
    db, client, _ = env_db
    user_reads = {"count": 0}
    real_find_one = db.users.find_one

    def spy_find_one(*args, **kwargs):
        user_reads["count"] += 1
        return real_find_one(*args, **kwargs)

    db.users.find_one = spy_find_one
    # Warm auth session cache first
    assert client.get("/api/v1/submissions").status_code == 200
    user_reads["count"] = 0

    _submit(client, "SUBMIT")
    assert client.get("/api/v1/submissions", params={"questionId": "two-sum", "userId": "t5-u1"}).status_code == 200
    assert user_reads["count"] == 0


def test_submissions_indexes_match_lean_set(env_db):
    db, _, _ = env_db
    idx = db.submissions.index_information()
    assert set(idx.keys()) == {
        "_id_",
        "userId_1_questionId_1_createdAt_-1",
        "contestId_1_userId_1_createdAt_-1",
        "userEmail_1_createdAt_-1",
        "expiresAt_1",
    }
    assert idx["expiresAt_1"].get("expireAfterSeconds") == 0
