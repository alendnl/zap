"""Golden safety-net test for Task 7 (Admin pages).

Seeds 42 users (without activity, with deleted questions, with activity keyed by id or email),
3 questions, 3 MCQs, 2 contests, and submissions, then captures normalized outputs of all
admin endpoints so splitting admin/service.py preserves exact numbers.

Regenerate intentionally only before a refactor:
    UPDATE_ADMIN_SNAPSHOT=1 MONGODB_URI=mongodb://localhost:27017 .venv/bin/pytest ZAP-BE/tests/test_admin_safety_net.py
"""
import json
import os
from pathlib import Path

import mongomock
import pytest
from fastapi.testclient import TestClient

from app.db.mongodb import clear_database_cache, ensure_indexes, set_test_database
from app.main import app
from tests.conftest import auth_headers, create_user_and_token

SNAPSHOT_PATH = Path(__file__).parent / "fixtures" / "admin_safety_net.json"
VOLATILE_KEYS = {"calculatedAt", "generatedAt"}


def _normalize(obj):
    if isinstance(obj, dict):
        return {k: _normalize(v) for k, v in sorted(obj.items()) if k not in VOLATILE_KEYS}
    if isinstance(obj, list):
        return [_normalize(v) for v in obj]
    return obj


def _seed_admin_world(db):
    _, admin_tok = create_user_and_token(db, email="sn-admin@zap.dev", name="Admin", is_admin=True, user_id="sn-admin-id")
    db.users.update_one({"id": "sn-admin-id"}, {"$set": {"createdAt": "2026-10-30T10:00:00+00:00"}})
    db.questions.insert_many([
        {"_id": "q-easy", "id": "q-easy", "slug": "q-easy", "title": "Easy Q", "difficulty": "EASY", "status": "PUBLISHED"},
        {"_id": "q-med", "id": "q-med", "slug": "q-med", "title": "Med Q", "difficulty": "MEDIUM", "status": "DRAFT"},
        {"_id": "q-hard", "id": "q-hard", "slug": "q-hard", "title": "Hard Q", "difficulty": "HARD", "status": "ARCHIVED"},
    ])
    db.mcq_questions.insert_many([
        {"_id": "m-1", "id": "m-1", "category": "DSA", "status": "PUBLISHED"},
        {"_id": "m-2", "id": "m-2", "category": "OS", "status": "DRAFT"},
        {"_id": "m-3", "id": "m-3", "category": "DBMS", "status": "ARCHIVED"},
    ])
    db.contests.insert_many([
        {"_id": "c-1", "id": "c-1", "status": "PUBLISHED"},
        {"_id": "c-2", "id": "c-2", "status": "DRAFT"},
    ])

    colleges = ["Alpha Univ", "Beta College", "Gamma Tech", "Delta Inst"]
    users = []
    activities = []
    subs = []
    for i in range(42):
        uid = f"u-{i:02d}"
        email = f"student{i:02d}@example.com"
        college = colleges[i % len(colleges)]
        users.append({
            "_id": uid, "id": uid, "name": f"Student {i:02d}",
            "studentId": f"STU{i:03d}", "collegeName": college,
            "email": email, "createdAt": f"2026-10-{(i % 28) + 1:02d}T10:00:00+00:00",
        })
        if i % 5 == 0:
            # No activity
            continue
        solved = []
        if i % 2 == 0:
            solved.append("q-easy")
        if i % 3 == 0:
            solved.append("q-med")
        if i % 7 == 0:
            solved.append("deleted-q-999")  # deleted question
        attempted = list(dict.fromkeys(solved + ["q-hard"]))
        act_key = email if i % 4 == 1 else uid  # mix activity stored under email vs id
        activities.append({
            "_id": act_key, "userId": act_key, "totalSolved": len(solved),
            "totalAttempted": len(attempted), "solvedQuestionIds": solved,
            "attemptedQuestionIds": attempted,
            "problems": {q: {"solvedAt": "2026-10-20T10:00:00+00:00"} for q in solved},
            "updatedAt": f"2026-10-{(i % 20) + 1:02d}T12:00:00+00:00",
        })
        for si, qid in enumerate(attempted):
            verdict = "ACCEPTED" if qid in solved else "WRONG_ANSWER"
            subs.append({
                "_id": f"s-{i:02d}-{si}", "id": f"s-{i:02d}-{si}",
                "userId": uid, "userEmail": email, "questionId": qid,
                "language": "python", "mode": "SUBMIT", "status": "COMPLETED",
                "verdict": verdict, "sourceCode": f"print({i})",
                "createdAt": f"2026-10-{(i % 20) + 1:02d}T11:0{si}:00+00:00",
            })

    db.users.insert_many(users)
    db.user_activities.insert_many(activities)
    db.submissions.insert_many(subs)
    return admin_tok


def test_admin_safety_net():
    db = mongomock.MongoClient()["admin_safety_net"]
    ensure_indexes(db)
    set_test_database(db, "production")
    try:
        admin_tok = _seed_admin_world(db)
        client = TestClient(app, headers=auth_headers(admin_tok))
        actual = _normalize({
            "overview": client.get("/api/v1/admin/overview").json(),
            "users_name_p1": client.get("/api/v1/admin/users?page=1&limit=10&sort_by=name_asc").json(),
            "users_joined_p1": client.get("/api/v1/admin/users?page=1&limit=10&sort_by=recent_joined").json(),
            "users_college": client.get("/api/v1/admin/users?college=Alpha%20Univ&page=1&limit=10&sort_by=name_asc").json(),
            "users_search": client.get("/api/v1/admin/users?search=student03&page=1&limit=10").json(),
            "detail_by_id": client.get("/api/v1/admin/users/u-02").json(),
            "detail_by_email": client.get("/api/v1/admin/users/u-01").json(),
            "detail_deleted_q": client.get("/api/v1/admin/users/u-07").json(),
            "detail_no_activity": client.get("/api/v1/admin/users/u-00").json(),
        })
        if os.getenv("UPDATE_ADMIN_SNAPSHOT") == "1" or not SNAPSHOT_PATH.exists():
            SNAPSHOT_PATH.parent.mkdir(parents=True, exist_ok=True)
            SNAPSHOT_PATH.write_text(json.dumps(actual, indent=2, sort_keys=True) + "\n")
            return
        expected = json.loads(SNAPSHOT_PATH.read_text())
        assert actual == expected
    finally:
        set_test_database(None, "production")
        clear_database_cache()
