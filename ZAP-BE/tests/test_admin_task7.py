"""Focused unit & API tests for Task 7 (Admin pages, caches, MCQ rules, delete guards)."""
from __future__ import annotations

import threading
import time
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

import mongomock
import pytest
from fastapi.testclient import TestClient

from app.admin import overview as admin_overview
from app.admin.overview import clear_admin_caches, get_cached_overview
from app.db.mongodb import clear_database_cache, set_test_database
from app.main import app
from app.mcq.service import clear_mcq_counts_cache
from tests.conftest import auth_headers, create_user_and_token


@pytest.fixture
def admin_env():
    db = mongomock.MongoClient()["task7_admin"]
    set_test_database(db, "production")
    _, token = create_user_and_token(db, email="admin-t7@zap.dev", name="Admin T7", is_admin=True, user_id="admin-t7")
    client = TestClient(app, headers=auth_headers(token))
    try:
        yield db, client
    finally:
        clear_admin_caches()
        clear_mcq_counts_cache()
        set_test_database(None, "production")
        clear_database_cache()


def test_users_pagination_no_duplicates_across_all_sorts(admin_env):
    db, client = admin_env
    # Deliberately create ties across name, createdAt, totalSolved, and accuracyRate.
    users = []
    acts = []
    for i in range(25):
        uid = f"stu-{i:02d}"
        users.append({
            "_id": uid,
            "id": uid,
            "name": "Same Name" if i < 10 else f"Name {i % 5}",
            "email": f"u{i:02d}@college.edu",
            "studentId": f"S{i:02d}",
            "collegeName": f"College {i % 3}",
            "createdAt": "2026-10-10T10:00:00+00:00" if i < 12 else f"2026-10-{(i % 5) + 1:02d}T10:00:00+00:00",
        })
        if i % 3 != 0:
            solved = i % 3
            acts.append({
                "_id": uid if i % 2 == 0 else f"u{i:02d}@college.edu",
                "userId": uid if i % 2 == 0 else f"u{i:02d}@college.edu",
                "totalSolved": solved,
                "totalAttempted": solved + 1,
                "solvedQuestionIds": [f"q{j}" for j in range(solved)],
                "attemptedQuestionIds": [f"q{j}" for j in range(solved + 1)],
                "updatedAt": "2026-10-20T10:00:00+00:00",
            })
    db.users.insert_many(users)
    db.user_activities.insert_many(acts)
    expected_ids = {u["id"] for u in users} | {"admin-t7"}

    for sort_by in ("solved_desc", "accuracy_desc", "name_asc", "recent_joined"):
        seen = []
        page = 1
        while True:
            res = client.get(f"/api/v1/admin/users?page={page}&limit=7&sort_by={sort_by}")
            assert res.status_code == 200
            body = res.json()
            seen.extend(row["id"] for row in body["users"])
            if page >= body["totalPages"]:
                break
            page += 1
        assert len(seen) == len(expected_ids), f"Duplicate or missing users for sort={sort_by}"
        assert set(seen) == expected_ids, f"Mismatched user set for sort={sort_by}"


def test_overview_single_flight_for_20_concurrent_requests(admin_env):
    db, _ = admin_env
    clear_admin_caches()
    calls = 0
    calls_lock = threading.Lock()
    original_compute = admin_overview._compute_overview

    def counted_compute(target_db):
        nonlocal calls
        with calls_lock:
            calls += 1
        time.sleep(0.05)
        return original_compute(target_db)

    with patch.object(admin_overview, "_compute_overview", side_effect=counted_compute):
        with ThreadPoolExecutor(max_workers=20) as pool:
            results = list(pool.map(lambda _: get_cached_overview(db), range(20)))

    assert calls == 1
    timestamps = {r.calculated_at for r in results}
    assert len(timestamps) == 1


def test_users_search_escapes_regex_metacharacters(admin_env):
    db, client = admin_env
    db.users.insert_one({
        "_id": "u-regex",
        "id": "u-regex",
        "name": "A+B (Test).User",
        "email": "a+b@example.com",
        "studentId": "ID(1)+2.3",
        "collegeName": "MIT",
        "createdAt": "2026-10-01T10:00:00+00:00",
    })
    for term in ("A+B (Test).User", "a+b@", "(1)+2.3", ".+("):
        res = client.get("/api/v1/admin/users", params={"search": term, "page": 1, "limit": 10})
        assert res.status_code == 200
        if term == ".+(":
            assert res.json()["totalUsers"] == 0
        else:
            assert res.json()["totalUsers"] == 1
            assert res.json()["users"][0]["id"] == "u-regex"


def test_users_page_change_uses_at_most_two_db_reads(admin_env):
    db, client = admin_env
    db.users.insert_many([
        {"_id": f"p-{i}", "id": f"p-{i}", "name": f"P {i:02d}", "email": f"p{i}@x.edu", "collegeName": "X", "createdAt": "2026-10-01T10:00:00+00:00"}
        for i in range(25)
    ])
    # Warm overview + question difficulty caches.
    warm = client.get("/api/v1/admin/users?page=1&limit=10&sort_by=name_asc")
    assert warm.status_code == 200
    assert warm.json()["overview"]["calculatedAt"]

    db_reads = 0
    orig_count = db.users.count_documents
    orig_agg = db.users.aggregate
    orig_sub_find = db.submissions.find
    orig_q_find = db.questions.find

    def count_wrap(*args, **kwargs):
        nonlocal db_reads
        db_reads += 1
        return orig_count(*args, **kwargs)

    def agg_wrap(*args, **kwargs):
        nonlocal db_reads
        db_reads += 1
        return orig_agg(*args, **kwargs)

    def sub_wrap(*args, **kwargs):
        nonlocal db_reads
        db_reads += 1
        return orig_sub_find(*args, **kwargs)

    def q_wrap(*args, **kwargs):
        nonlocal db_reads
        db_reads += 1
        return orig_q_find(*args, **kwargs)

    with (
        patch.object(db.users, "count_documents", side_effect=count_wrap),
        patch.object(db.users, "aggregate", side_effect=agg_wrap),
        patch.object(db.submissions, "find", side_effect=sub_wrap),
        patch.object(db.questions, "find", side_effect=q_wrap),
    ):
        page2 = client.get("/api/v1/admin/users?page=2&limit=10&sort_by=name_asc")
    assert page2.status_code == 200
    assert len(page2.json()["users"]) == 10
    assert db_reads <= 2


def test_user_detail_uses_one_in_query_and_limits_recent_submissions(admin_env):
    db, client = admin_env
    db.users.insert_one({
        "_id": "u-det", "id": "u-det", "name": "Det User", "email": "det@x.edu",
        "studentId": "D1", "collegeName": "X", "createdAt": "2026-10-01T10:00:00+00:00",
    })
    db.questions.insert_many([
        {"_id": f"q-{i}", "id": f"q-{i}", "slug": f"q-{i}", "title": f"Q {i}", "difficulty": "EASY"}
        for i in range(100)
    ])
    db.submissions.insert_many([
        {
            "_id": f"s-{i}", "id": f"s-{i}", "userId": "u-det", "questionId": f"q-{i % 3}",
            "language": "python", "mode": "SUBMIT", "status": "COMPLETED", "verdict": "WRONG_ANSWER",
            "sourceCode": "SECRET_CODE", "testResults": [{"input": "x"}],
            "createdAt": f"2026-10-01T10:{i:02d}:00+00:00",
        }
        for i in range(25)
    ])
    captured_filters = []
    orig_find = db.questions.find

    def capture_find(q_filter, *args, **kwargs):
        captured_filters.append(q_filter)
        return orig_find(q_filter, *args, **kwargs)

    with patch.object(db.questions, "find", side_effect=capture_find):
        res = client.get("/api/v1/admin/users/u-det")
    assert res.status_code == 200
    data = res.json()
    assert len(data["recentSubmissions"]) == 15
    assert all("sourceCode" not in s and "testResults" not in s for s in data["recentSubmissions"])
    assert len(captured_filters) == 1
    assert "$or" in captured_filters[0]
    assert "$in" in captured_filters[0]["$or"][0]["id"]
    assert len(captured_filters[0]["$or"][0]["id"]["$in"]) == 3


def test_mcq_list_hides_answers_and_enforces_rules_and_keeps_option_ids(admin_env):
    db, client = admin_env
    # Validation: 1 option, 7 options, 0 correct, 2 correct -> 422.
    def make_opts(n, correct_indices):
        return [{"text": f"Opt {i}", "isCorrect": i in correct_indices} for i in range(n)]

    for opts in (make_opts(1, {0}), make_opts(7, {0}), make_opts(3, set()), make_opts(3, {0, 1})):
        r = client.post("/api/v1/mcq/questions", json={"title": "Bad", "statement": "S", "options": opts})
        assert r.status_code == 422

    # Valid create with 6 options and exactly 1 correct.
    create_res = client.post("/api/v1/mcq/questions", json={
        "title": "Valid MCQ",
        "statement": "Pick one",
        "explanation": "Secret explanation",
        "options": make_opts(6, {2}),
    })
    assert create_res.status_code == 201
    created = create_res.json()
    orig_ids = [o["id"] for o in created["options"]]

    # Summary list must not contain isCorrect or explanation.
    list_res = client.get("/api/v1/mcq/questions?summary=true")
    assert list_res.status_code == 200
    row = next(q for q in list_res.json() if q["id"] == created["id"])
    assert "explanation" not in row
    assert "options" not in row
    assert row["optionsCount"] == 6
    assert row["correctOptionsCount"] == 0

    # Updating options with existing IDs keeps them.
    updated_opts = [
        {"id": orig_ids[i], "text": f"Edited {i}", "isCorrect": i == 3}
        for i in range(4)
    ]
    upd_res = client.put(f"/api/v1/mcq/questions/{created['id']}", json={"options": updated_opts})
    assert upd_res.status_code == 200
    assert [o["id"] for o in upd_res.json()["options"]] == orig_ids[:4]

    # Updating options omitting IDs preserves existing IDs by position.
    upd_omit = client.put(f"/api/v1/mcq/questions/{created['id']}", json={
        "options": [{"text": f"Inplace {i}", "isCorrect": i == 0} for i in range(3)],
    })
    assert upd_omit.status_code == 200
    assert [o["id"] for o in upd_omit.json()["options"]] == orig_ids[:3]

    # Legacy MCQ breaking rules (2 correct options) can still be read.
    db.mcq_questions.insert_one({
        "_id": "legacy-mcq",
        "id": "legacy-mcq",
        "title": "Legacy",
        "statement": "Old question",
        "options": [
            {"id": "o1", "text": "A", "isCorrect": True},
            {"id": "o2", "text": "B", "isCorrect": True},
        ],
    })
    legacy_res = client.get("/api/v1/mcq/questions/legacy-mcq")
    assert legacy_res.status_code == 200
    assert len(legacy_res.json()["options"]) == 2


def test_delete_guard_returns_409_with_contest_titles(admin_env):
    db, client = admin_env
    q_res = client.post("/api/v1/questions", json={
        "slug": "guarded-coding",
        "title": "Guarded Coding",
        "difficulty": "EASY",
        "statement": "Solve it",
        "testCases": [],
    })
    assert q_res.status_code == 201
    qid = q_res.json()["id"]

    m_res = client.post("/api/v1/mcq/questions", json={
        "title": "Guarded MCQ",
        "statement": "Pick",
        "options": [{"text": "A", "isCorrect": True}, {"text": "B", "isCorrect": False}],
    })
    assert m_res.status_code == 201
    mid = m_res.json()["id"]

    db.contests.insert_many([
        {
            "_id": "c-1",
            "id": "c-1",
            "title": "Midterm Contest Alpha",
            "codingConfig": {"questionIds": [qid], "randomRules": []},
            "mcqConfig": {"questionIds": [mid]},
        },
        {
            "_id": "c-2",
            "id": "c-2",
            "title": "Final Contest Beta",
            "codingConfig": {"questionIds": [], "randomRules": [{"questionIds": ["guarded-coding"]}]},
            "mcqConfig": {"questionIds": []},
        },
    ])

    del_q = client.delete(f"/api/v1/questions/{qid}")
    assert del_q.status_code == 409
    assert "Midterm Contest Alpha" in del_q.json()["detail"]
    assert "Final Contest Beta" in del_q.json()["detail"]

    del_m = client.delete(f"/api/v1/mcq/questions/{mid}")
    assert del_m.status_code == 409
    assert "Midterm Contest Alpha" in del_m.json()["detail"]

    # After contests stop referencing them, deletes succeed.
    db.contests.delete_many({})
    assert client.delete(f"/api/v1/questions/{qid}").status_code == 204
    assert client.delete(f"/api/v1/mcq/questions/{mid}").status_code == 204


def test_5000_users_sort_before_lookup_under_500ms(admin_env):
    db, client = admin_env
    users = [
        {
            "_id": f"b-{i:05d}",
            "id": f"b-{i:05d}",
            "name": f"Student {i:05d}",
            "email": f"b{i}@c{i % 20}.edu",
            "studentId": f"B{i:05d}",
            "collegeName": f"College {i % 20}",
            "createdAt": f"2026-01-{(i % 28) + 1:02d}T10:00:00+00:00",
        }
        for i in range(5000)
    ]
    acts = [
        {
            "_id": f"b-{i:05d}",
            "userId": f"b-{i:05d}",
            "totalSolved": i % 6,
            "totalAttempted": (i % 6) + 1,
            "solvedQuestionIds": [],
            "attemptedQuestionIds": [],
            "updatedAt": "2026-02-01T10:00:00+00:00",
        }
        for i in range(3333)
    ]
    db.users.insert_many(users)
    db.user_activities.insert_many(acts)
    clear_admin_caches()
    # Warm overview cache before measuring page-list latency.
    assert client.get("/api/v1/admin/overview").status_code == 200

    for sort_by in ("name_asc", "recent_joined"):
        t0 = time.perf_counter()
        res = client.get(f"/api/v1/admin/users?page=2&limit=10&sort_by={sort_by}")
        elapsed_ms = (time.perf_counter() - t0) * 1000
        assert res.status_code == 200
        assert len(res.json()["users"]) == 10
        assert elapsed_ms < 500, f"{sort_by} took {elapsed_ms:.1f} ms (>= 500 ms)"
