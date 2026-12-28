from datetime import datetime, timedelta, timezone

import mongomock
import pytest
from fastapi.testclient import TestClient

from app.db.mongodb import clear_database_cache, set_test_database
from app.main import app
from app.mcq.service import MCQService
from app.questions.models import QuestionCreate
from app.questions.service import QuestionService
from app.submissions.queue import _queue_instances
from app.submissions.rate_limiter import get_submission_rate_limiter
from tests.conftest import auth_headers, create_user_and_token
from tests.seed_helpers import seed_test_mcqs, seed_test_sample_contest

client = TestClient(app)
_TOKENS: dict[str, dict[str, str]] = {}


def _headers_for(db, user_id: str) -> dict[str, str]:
    if user_id not in _TOKENS:
        _, tok = create_user_and_token(db, email=f"{user_id}@example.com", user_id=user_id)
        _TOKENS[user_id] = auth_headers(tok)
    return _TOKENS[user_id]


@pytest.fixture
def db():
    get_submission_rate_limiter().reset()
    database = mongomock.MongoClient()["test_zap_platform"]
    set_test_database(database, "production")
    questions = QuestionService(database)
    for i in range(3):
        questions.create_question(QuestionCreate(
            slug=f"problem-{i}", title=f"Problem {i}", difficulty="EASY" if i % 2 == 0 else "MEDIUM",
            statement="s", examples=[{"input": "1", "output": "1"}], constraints=["n"],
        ))
    seed_test_mcqs(database, force=True)
    _TOKENS.clear()
    yield database
    _TOKENS.clear()
    set_test_database(None, "production")
    clear_database_cache()
    _queue_instances.clear()
    get_submission_rate_limiter().reset()


def _create(db, mode, user="student-1", question="q1", contest=None):
    get_submission_rate_limiter().reset()
    res = client.post("/api/v1/submissions", json={
        "questionId": question, "language": "python", "mode": mode,
        "sourceCode": "print(1)", "userId": user, "contestId": contest,
    }, headers=_headers_for(db, user))
    assert res.status_code == 202
    return res.json()["submissionId"]


def _finish(db, submission_id):
    db.submissions.update_one({"_id": submission_id}, {"$set": {"status": "COMPLETED"}})


def _ids(db):
    return {doc["_id"] for doc in db.submissions.find({})}


def test_new_run_replaces_the_previous_run(db):
    first = _create(db, "RUN")
    _finish(db, first)
    second = _create(db, "RUN")
    assert _ids(db) == {second}


def test_submits_and_other_scopes_are_never_discarded(db):
    kept = [
        _create(db, "SUBMIT"),
        _create(db, "RUN", user="student-2"),
        _create(db, "RUN", question="q2"),
        _create(db, "RUN", contest="contest-1"),
    ]
    for submission_id in kept:
        _finish(db, submission_id)
    latest = _create(db, "RUN")
    assert _ids(db) == {*kept, latest}


def test_run_still_executing_is_not_discarded(db):
    in_flight = _create(db, "RUN")
    latest = _create(db, "RUN")
    assert _ids(db) == {in_flight, latest}


def test_shared_playground_user_keeps_other_peoples_runs(db):
    first = _create(db, "RUN", user="guest-playground")
    _finish(db, first)
    second = _create(db, "RUN", user="guest-playground")
    assert _ids(db) == {first, second}


@pytest.mark.parametrize("client_points_at_run", [True, False])
def test_contest_score_comes_from_submit_not_run(db, client_points_at_run):
    cand_headers = _headers_for(db, "cand-1")
    _, admin_tok = create_user_and_token(db, email="admin-ret@example.com", is_admin=True)
    seed_test_sample_contest(db, force=True)
    contest = client.get("/api/v1/contests/zap-grand-assessment-1", headers=cand_headers).json()
    start = client.post("/api/v1/contests/zap-grand-assessment-1/start?student_id=cand-1", headers=cand_headers).json()
    question_id = start["codingQuestions"][0]["id"]

    base = {"userId": "cand-1", "contestId": contest["id"], "questionId": question_id,
            "language": "python", "sourceCode": "x", "status": "COMPLETED"}

    # A Submit counts only if it was made in this attempt.
    now = datetime.now(timezone.utc)
    db.contest_submissions.update_one({}, {"$set": {"startedAt": (now - timedelta(minutes=5)).isoformat()}})

    def ago(minutes):
        return (now - timedelta(minutes=minutes)).isoformat()

    def add(sub_id, mode, verdict, passed, created):
        results = [] if mode == "RUN" else [
            {"id": f"h{i}", "visibility": "HIDDEN", "passed": i < passed, "status": "PASSED"}
            for i in range(4)
        ]
        db.submissions.insert_one({**base, "_id": sub_id, "id": sub_id, "mode": mode,
                                   "verdict": verdict, "testResults": results,
                                   "tests": {"total": 4, "passed": passed, "failed": 4 - passed},
                                   "createdAt": created})

    add("accepted", "SUBMIT", "ACCEPTED", 4, ago(3))
    add("later-wrong", "SUBMIT", "WRONG_ANSWER", 1, ago(2))
    add("latest-run", "RUN", "WRONG_ANSWER", 0, ago(1))

    payload = {"studentId": "cand-1", "mcqAnswers": {}}
    if client_points_at_run:
        payload["codingSubmissions"] = {question_id: "latest-run"}
    res = client.post("/api/v1/contests/zap-grand-assessment-1/submit", json=payload, headers=cand_headers)

    assert res.status_code == 200
    item = next(c for c in res.json()["codingBreakdown"] if c["questionId"] == question_id)
    assert item["submissionId"] == "accepted"
    assert item["score"] == 100.0
