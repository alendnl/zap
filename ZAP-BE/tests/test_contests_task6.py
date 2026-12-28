"""Task 6 tests: contest_papers (on/off/mixed/delete/ops), concurrent start, and batched sync."""
import json
import threading
from datetime import datetime, timedelta, timezone

import mongomock
import pytest
from fastapi.testclient import TestClient

from app.config import get_settings
from app.contests import papers
from app.contests.models import ContestSessionSyncRequest, MCQDelta, ReviewDelta, CodingDelta, ProctoringDelta, ProctoringViolation
from app.contests.service import ContestService
from app.db.mongodb import clear_database_cache, ensure_indexes, set_test_database
from app.main import app
from app.mcq.models import DifficultyLevel as McqDifficulty, MCQOption, MCQQuestionCreate
from app.mcq.service import MCQService
from app.questions.models import DifficultyLevel, QuestionCreate
from app.questions.service import QuestionService
from tests.conftest import auth_headers, create_user_and_token


@pytest.fixture
def env_db(monkeypatch):
    db = mongomock.MongoClient()["task6_contests"]
    ensure_indexes(db)
    set_test_database(db, "production")
    papers.clear_contest_paper_cache()
    settings = get_settings()
    monkeypatch.setattr(settings, "CONTEST_PAPERS_ENABLED", False)

    admin_doc, admin_tok = create_user_and_token(db, email="t6-admin@example.com", is_admin=True, user_id="t6-admin")
    mcq = MCQService(db).create_question(MCQQuestionCreate(
        slug="t6-mcq-1", title="Original MCQ", category="DSA", difficulty=McqDifficulty.EASY,
        statement="Pick right", explanation="Secret explanation",
        options=[MCQOption(id="a", text="Yes", isCorrect=True), MCQOption(id="b", text="No", isCorrect=False)],
        points=1,
    ))
    cq = QuestionService(db).create_question(QuestionCreate(
        slug="t6-code-1", title="Original Code", difficulty=DifficultyLevel.EASY,
        statement="Original statement", examples=[{"input": "1", "output": "1"}], constraints=["n >= 1"],
        testCases=[{"id": "p1", "visibility": "PUBLIC", "input": "1", "expectedOutput": "1", "enabled": True}],
    ))
    db.contests.insert_one({
        "_id": "t6-contest", "id": "t6-contest", "title": "Task 6 Contest", "slug": "t6-contest",
        "description": "d", "durationMinutes": 60, "hasMcq": True, "hasCoding": True,
        "mcqConfig": {"enabled": True, "mode": "MANUAL", "questionIds": [mcq.id], "randomRules": [], "totalQuestions": 1, "pointsPerQuestion": 1},
        "codingConfig": {"enabled": True, "mode": "MANUAL", "questionIds": [cq.id], "randomRules": [], "totalQuestions": 1, "pointsPerQuestion": 10},
        "proctoringConfig": {"tabSwitchEnabled": True, "copyPasteInterceptionEnabled": True, "fullscreenExitEnabled": True},
        "status": "PUBLISHED", "totalPoints": 100, "createdBy": admin_doc["email"],
        "createdAt": datetime.now(timezone.utc).isoformat(), "updatedAt": datetime.now(timezone.utc).isoformat(),
    })
    yield db, TestClient(app, headers=auth_headers(admin_tok)), settings, mcq, cq
    papers.clear_contest_paper_cache()
    set_test_database(None, "production")
    clear_database_cache()


def test_papers_enabled_stores_once_keeps_old_version_and_masks_answers(env_db):
    db, admin, settings, mcq, cq = env_db
    settings.CONTEST_PAPERS_ENABLED = True

    _, tok1 = create_user_and_token(db, email="s1@example.com", user_id="s1")
    s1 = TestClient(app, headers=auth_headers(tok1))
    r1 = s1.post("/api/v1/contests/t6-contest/start")
    assert r1.status_code == 200, r1.text
    body1 = r1.json()
    assert "isCorrect" not in json.dumps(body1["mcqQuestions"])
    assert "explanation" not in json.dumps(body1["mcqQuestions"])

    attempt1 = db.contest_submissions.find_one({"studentId": "s1"})
    assert "paper" in attempt1
    assert "mcqQuestions" not in attempt1 and "codingQuestions" not in attempt1
    assert len(json.dumps(attempt1, default=str).encode("utf-8")) < 10_000
    assert db.contest_papers.count_documents({"contestId": "t6-contest"}) == 2
    assert "contestId_1" in db.contest_papers.index_information()

    # Edit MCQ and coding question during contest; student 1 must keep old text, student 2 gets new
    db.mcq_questions.update_one({"id": mcq.id}, {"$set": {"title": "Edited MCQ"}})
    db.questions.update_one({"id": cq.id}, {"$set": {"title": "Edited Code"}})
    papers.clear_contest_paper_cache()

    _, tok2 = create_user_and_token(db, email="s2@example.com", user_id="s2")
    s2 = TestClient(app, headers=auth_headers(tok2))
    r2 = s2.post("/api/v1/contests/t6-contest/start")
    assert r2.status_code == 200
    assert r2.json()["mcqQuestions"][0]["title"] == "Edited MCQ"
    assert r2.json()["codingQuestions"][0]["title"] == "Edited Code"
    assert db.contest_papers.count_documents({"contestId": "t6-contest"}) == 4

    resumed1 = s1.post("/api/v1/contests/t6-contest/start").json()
    assert resumed1["mcqQuestions"][0]["title"] == "Original MCQ"
    assert resumed1["codingQuestions"][0]["title"] == "Original Code"

    # Admin candidate detail hydrates paper refs
    cand1 = admin.get(f"/api/v1/contests/t6-contest/submissions/{attempt1['id']}").json()
    assert cand1["codingQuestions"][0]["title"] == "Original Code"
    assert cand1["mcqQuestions"][0]["title"] == "Original MCQ"

    # Deleting contest deletes its contest_papers
    assert admin.delete("/api/v1/contests/t6-contest").status_code == 204
    assert db.contest_papers.count_documents({"contestId": "t6-contest"}) == 0


def test_papers_disabled_keeps_embedded_copies_and_both_forms_finish_cleanly(env_db):
    db, _, settings, mcq, cq = env_db
    settings.CONTEST_PAPERS_ENABLED = False
    _, tok_old = create_user_and_token(db, email="old@example.com", user_id="old")
    old_client = TestClient(app, headers=auth_headers(tok_old))
    assert old_client.post("/api/v1/contests/t6-contest/start").status_code == 200
    old_doc = db.contest_submissions.find_one({"studentId": "old"})
    assert "paper" not in old_doc and len(old_doc["mcqQuestions"]) == 1

    settings.CONTEST_PAPERS_ENABLED = True
    _, tok_new = create_user_and_token(db, email="new@example.com", user_id="new")
    new_client = TestClient(app, headers=auth_headers(tok_new))
    assert new_client.post("/api/v1/contests/t6-contest/start").status_code == 200
    new_doc = db.contest_submissions.find_one({"studentId": "new"})
    assert "paper" in new_doc and "mcqQuestions" not in new_doc

    # Both finish with identical scores
    fin_old = old_client.post("/api/v1/contests/t6-contest/submit", json={"studentId": "old", "mcqAnswers": {mcq.id: "a"}}).json()
    fin_new = new_client.post("/api/v1/contests/t6-contest/submit", json={"studentId": "new", "mcqAnswers": {mcq.id: "a"}}).json()
    assert fin_old["totalScore"] == fin_new["totalScore"] == 50.0
    assert fin_old["mcqCorrectCount"] == fin_new["mcqCorrectCount"] == 1


def test_start_with_warm_cache_uses_at_most_5_db_ops(env_db):
    db, _, settings, _, _ = env_db
    settings.CONTEST_PAPERS_ENABLED = True
    _, tok_warm = create_user_and_token(db, email="w1@example.com", user_id="w1")
    _, tok_test = create_user_and_token(db, email="w2@example.com", user_id="w2")

    # Warm session + paper caches
    TestClient(app, headers=auth_headers(tok_warm)).post("/api/v1/contests/t6-contest/start")
    c2 = TestClient(app, headers=auth_headers(tok_test))
    c2.get("/api/v1/contests")

    ops = []
    for cname in ("contests", "contest_submissions", "contest_papers", "questions", "mcq_questions"):
        coll = getattr(db, cname)
        for mname in ("find_one", "insert_one", "update_one"):
            real = getattr(coll, mname)

            def make_wrapper(c, m, fn):
                def wrapped(*a, **kw):
                    ops.append(f"{c}.{m}")
                    return fn(*a, **kw)
                return wrapped

            setattr(coll, mname, make_wrapper(cname, mname, real))

    assert c2.post("/api/v1/contests/t6-contest/start").status_code == 200
    assert len(ops) <= 5, f"Expected <= 5 ops on warm start, got {len(ops)}: {ops}"


def test_20_concurrent_starts_create_single_attempt(env_db):
    db, _, settings, _, _ = env_db
    settings.CONTEST_PAPERS_ENABLED = True
    svc = ContestService(db)
    results = []
    errors = []

    def worker():
        try:
            r = svc.start_contest_session("t6-contest", student_id="race-stu", student_email="race@example.com")
            results.append(r.sessionId)
        except Exception as exc:
            errors.append(exc)

    threads = [threading.Thread(target=worker) for _ in range(20)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    assert not errors
    assert len(set(results)) == 1
    assert db.contest_submissions.count_documents({"contestId": "t6-contest", "studentId": "race-stu"}) == 1


def test_batched_sync_is_idempotent_and_handles_mixed_reviews(env_db):
    db, _, settings, mcq, cq = env_db
    settings.CONTEST_PAPERS_ENABLED = True
    _, tok = create_user_and_token(db, email="sync@example.com", user_id="sync-u")
    stu = TestClient(app, headers=auth_headers(tok))
    assert stu.post("/api/v1/contests/t6-contest/start").status_code == 200

    batch = {
        "studentId": "sync-u",
        "isDelta": True,
        "mcqDeltas": [
            {"questionId": mcq.id, "selectedOptionId": "b"},
            {"questionId": mcq.id, "selectedOptionId": "a", "submittedAt": "2026-12-28T10:00:00Z"},
            {"questionId": "q-cleared", "selectedOptionId": "x"},
            {"questionId": "q-cleared", "selectedOptionId": None},
        ],
        "reviewDeltas": [
            {"questionId": "r-keep", "isReviewed": True},
            {"questionId": "r-drop", "isReviewed": True},
            {"questionId": "r-drop", "isReviewed": False},
        ],
        "codingDeltas": [
            {"questionId": cq.id, "language": "python", "code": "print(1)"},
            {"questionId": cq.id, "language": "python", "code": "print(2)", "status": "ATTEMPTED"},
        ],
        "proctoringDeltas": [
            {"tabSwitchCount": 1, "newViolation": {"type": "TAB_SWITCH", "timestamp": "2026-12-28T10:00:00Z"}},
            {"tabSwitchCount": 2, "copyPasteAttempts": 1},
        ],
        "timeSpentSeconds": 120,
    }
    assert stu.post("/api/v1/contests/t6-contest/sync", json=batch).status_code == 200
    doc1 = db.contest_submissions.find_one({"studentId": "sync-u"})
    assert doc1["mcqAnswers"] == {mcq.id: "a"}
    assert doc1["reviewedQuestionIds"] == ["r-keep"]
    assert doc1["codingState"][cq.id]["code"]["python"] == "print(2)"
    assert doc1["proctoring"]["tabSwitchCount"] == 2
    assert doc1["proctoring"]["copyPasteAttempts"] == 1
    assert len(doc1["proctoring"]["violationsLog"]) == 1

    # Re-sending the batch keeps final answer/review/code/counts idempotent
    batch_no_log = {**batch, "proctoringDeltas": [{"tabSwitchCount": 2, "copyPasteAttempts": 1}]}
    assert stu.post("/api/v1/contests/t6-contest/sync", json=batch_no_log).status_code == 200
    doc2 = db.contest_submissions.find_one({"studentId": "sync-u"})
    assert doc2["mcqAnswers"] == {mcq.id: "a"}
    assert doc2["reviewedQuestionIds"] == ["r-keep"]
    assert doc2["codingState"][cq.id]["code"]["python"] == "print(2)"
    assert doc2["proctoring"]["tabSwitchCount"] == 2
