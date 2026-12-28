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

client = TestClient(app)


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
    MCQService(database).seed_default_questions(force=True)
    yield database
    set_test_database(None, "production")
    clear_database_cache()
    _queue_instances.clear()
    get_submission_rate_limiter().reset()


def _create(mode, user="student-1", question="q1", contest=None):
    get_submission_rate_limiter().reset()
    res = client.post("/api/v1/submissions", json={
        "questionId": question, "language": "python", "mode": mode,
        "sourceCode": "print(1)", "userId": user, "contestId": contest,
    })
    assert res.status_code == 202
    return res.json()["submissionId"]


def _finish(db, submission_id):
    db.submissions.update_one({"_id": submission_id}, {"$set": {"status": "COMPLETED"}})


def _ids(db):
    return {doc["_id"] for doc in db.submissions.find({})}


def test_new_run_replaces_the_previous_run(db):
    first = _create("RUN")
    _finish(db, first)
    second = _create("RUN")
    assert _ids(db) == {second}


def test_submits_and_other_scopes_are_never_discarded(db):
    kept = [
        _create("SUBMIT"),
        _create("RUN", user="student-2"),
        _create("RUN", question="q2"),
        _create("RUN", contest="contest-1"),
    ]
    for submission_id in kept:
        _finish(db, submission_id)
    latest = _create("RUN")
    assert _ids(db) == {*kept, latest}


def test_run_still_executing_is_not_discarded(db):
    in_flight = _create("RUN")
    latest = _create("RUN")
    assert _ids(db) == {in_flight, latest}


def test_shared_playground_user_keeps_other_peoples_runs(db):
    first = _create("RUN", user="guest-playground")
    _finish(db, first)
    second = _create("RUN", user="guest-playground")
    assert _ids(db) == {first, second}


@pytest.mark.parametrize("client_points_at_run", [True, False])
def test_contest_score_comes_from_submit_not_run(db, client_points_at_run):
    client.get("/api/v1/contests")  # seeds the sample contest
    contest = client.get("/api/v1/contests/zap-grand-assessment-1").json()
    start = client.post("/api/v1/contests/zap-grand-assessment-1/start?student_id=cand-1").json()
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
    res = client.post("/api/v1/contests/zap-grand-assessment-1/submit", json=payload)

    assert res.status_code == 200
    item = next(c for c in res.json()["codingBreakdown"] if c["questionId"] == question_id)
    assert item["submissionId"] == "accepted"
    assert item["score"] == 100.0
