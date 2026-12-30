import mongomock
import pytest
from fastapi.testclient import TestClient
from app.admin import service as admin_service
from app.admin.service import AdminService
from app.main import app
from app.db.mongodb import set_test_database, clear_database_cache
from tests.conftest import auth_headers, create_user_and_token


def _admin_headers(db, email="admin@zap.dev"):
    _, tok = create_user_and_token(db, email=email, name="Admin", is_admin=True)
    return auth_headers(tok)


def _student_headers(db, email="student@example.com"):
    _, tok = create_user_and_token(db, email=email, name="Student", is_admin=False)
    return auth_headers(tok)


@pytest.fixture(autouse=True)
def setup_test_db():
    mock_db = mongomock.MongoClient()["zap_platform_prod"]
    set_test_database(mock_db, "production")
    yield mock_db
    clear_database_cache()


def test_check_admin_access_unauthorized(setup_test_db):
    client = TestClient(app)
    res = client.get("/api/v1/admin/check-access?email=student@example.com", headers=_student_headers(setup_test_db))
    assert res.status_code == 200
    data = res.json()
    assert data["isAdmin"] is False
    assert data["email"] == "student@example.com"


def test_check_admin_access_authorized(setup_test_db):
    mock_db = setup_test_db
    headers = _admin_headers(mock_db, "admin@codezap.in")

    client = TestClient(app)
    res = client.get("/api/v1/admin/check-access", headers=headers)
    assert res.status_code == 200
    assert res.json()["isAdmin"] is True

    # Spoofed query param is ignored; result still reflects the session user.
    res_spoof = client.get("/api/v1/admin/check-access?email=ADMIN@CODEZAP.IN", headers=_student_headers(mock_db))
    assert res_spoof.status_code == 200
    assert res_spoof.json()["isAdmin"] is False


def test_get_users_dashboard_forbidden_for_non_admin(setup_test_db):
    client = TestClient(app)
    res = client.get("/api/v1/admin/users?email=nonadmin@example.com", headers=_student_headers(setup_test_db, "nonadmin@example.com"))
    assert res.status_code == 403
    assert "Forbidden" in res.json()["detail"]


def test_get_users_dashboard_success_and_metrics(setup_test_db):
    mock_db = setup_test_db
    # Add admin
    mock_db.admin.insert_one({"email": "admin@zap.dev"})

    # Add questions
    mock_db.questions.insert_many([
        {"id": "q1", "slug": "two-sum", "title": "Two Sum", "difficulty": "EASY"},
        {"id": "q2", "slug": "three-sum", "title": "Three Sum", "difficulty": "MEDIUM"},
        {"id": "q3", "slug": "median-arrays", "title": "Median of Two Sorted Arrays", "difficulty": "HARD"},
    ])

    # Add users
    mock_db.users.insert_many([
        {
            "id": "u1",
            "name": "Alice Smith",
            "studentId": "MIT001",
            "collegeName": "MIT",
            "email": "alice@mit.edu",
            "createdAt": "2026-10-01T10:00:00Z",
        },
        {
            "id": "u2",
            "name": "Bob Jones",
            "studentId": "STAN001",
            "collegeName": "Stanford",
            "email": "bob@stanford.edu",
            "createdAt": "2026-10-02T10:00:00Z",
        },
    ])

    # Add user activities
    mock_db.user_activities.insert_one({
        "userId": "u1",
        "totalSolved": 2,
        "solvedQuestionIds": ["q1", "q2"],
        "attemptedQuestionIds": ["q1", "q2", "q3"],
        "updatedAt": "2026-10-20T10:00:00Z",
    })

    # Add submissions
    mock_db.submissions.insert_many([
        {
            "id": "s1",
            "userId": "u1",
            "questionId": "q1",
            "verdict": "ACCEPTED",
            "createdAt": "2026-10-10T12:00:00Z",
            "mode": "SUBMIT",
        },
        {
            "id": "s2",
            "userId": "u1",
            "questionId": "q2",
            "verdict": "ACCEPTED",
            "createdAt": "2026-10-12T12:00:00Z",
            "mode": "SUBMIT",
        },
        {
            "id": "s3",
            "userId": "u1",
            "questionId": "q3",
            "verdict": "WRONG_ANSWER",
            "createdAt": "2026-10-15T12:00:00Z",
            "mode": "SUBMIT",
        },
        {
            "id": "s4",
            "userId": "u2",
            "questionId": "q1",
            "verdict": "ACCEPTED",
            "createdAt": "2026-10-16T12:00:00Z",
            "mode": "SUBMIT",
        },
    ])

    client = TestClient(app)
    res = client.get("/api/v1/admin/users?email=admin@zap.dev", headers=_admin_headers(mock_db))
    assert res.status_code == 200
    data = res.json()

    # Verify overview
    overview = data["overview"]
    # 2 seeded students + 1 real admin user document in users collection.
    assert overview["totalStudents"] == 3
    assert overview["totalColleges"] == 3
    assert overview["totalSolvedQuestions"] >= 3
    assert len(overview["topColleges"]) >= 1

    # Verify colleges list
    assert sorted(data["colleges"]) == ["MIT", "Stanford", "Test University"]

    # Verify user stats
    users = data["users"]
    assert len(users) == 3

    alice = next(u for u in users if u["email"] == "alice@mit.edu")
    assert alice["name"] == "Alice Smith"
    assert alice["collegeName"] == "MIT"
    assert alice["totalSolved"] == 2
    assert alice["solvedBreakdown"]["easy"] == 1
    assert alice["solvedBreakdown"]["medium"] == 1
    assert alice["solvedBreakdown"]["hard"] == 0
    assert alice["totalSubmissions"] == 3
    assert alice["accuracyRate"] == 66.7


def test_get_users_dashboard_filter_by_college(setup_test_db):
    mock_db = setup_test_db
    mock_db.admin.insert_one({"email": "admin@zap.dev"})

    mock_db.users.insert_many([
        {
            "id": "u1",
            "name": "Alice Smith",
            "studentId": "MIT001",
            "collegeName": "MIT",
            "email": "alice@mit.edu",
        },
        {
            "id": "u2",
            "name": "Bob Jones",
            "studentId": "STAN001",
            "collegeName": "Stanford",
            "email": "bob@stanford.edu",
        },
    ])

    client = TestClient(app)
    res = client.get("/api/v1/admin/users?email=admin@zap.dev&college=MIT", headers=_admin_headers(mock_db))
    assert res.status_code == 200
    data = res.json()
    assert len(data["users"]) == 1
    assert data["users"][0]["collegeName"] == "MIT"
    assert data["users"][0]["email"] == "alice@mit.edu"


def test_get_users_dashboard_search(setup_test_db):
    mock_db = setup_test_db
    mock_db.admin.insert_one({"email": "admin@zap.dev"})

    mock_db.users.insert_many([
        {
            "id": "u1",
            "name": "Alice Smith",
            "studentId": "MIT001",
            "collegeName": "MIT",
            "email": "alice@mit.edu",
        },
        {
            "id": "u2",
            "name": "Bob Jones",
            "studentId": "STAN001",
            "collegeName": "Stanford",
            "email": "bob@stanford.edu",
        },
    ])

    client = TestClient(app)
    res = client.get("/api/v1/admin/users?email=admin@zap.dev&search=bob", headers=_admin_headers(mock_db))
    assert res.status_code == 200
    data = res.json()
    assert len(data["users"]) == 1
    assert data["users"][0]["name"] == "Bob Jones"


def test_get_user_details_drilldown(setup_test_db):
    mock_db = setup_test_db
    mock_db.admin.insert_one({"email": "admin@zap.dev"})

    mock_db.questions.insert_one({
        "id": "q1",
        "slug": "two-sum",
        "title": "Two Sum",
        "difficulty": "EASY",
    })

    mock_db.users.insert_one({
        "id": "u1",
        "name": "Alice Smith",
        "studentId": "MIT001",
        "collegeName": "MIT",
        "email": "alice@mit.edu",
        "createdAt": "2026-10-01T10:00:00Z",
    })

    mock_db.submissions.insert_one({
        "id": "s1",
        "userId": "u1",
        "questionId": "q1",
        "language": "python",
        "verdict": "ACCEPTED",
        "createdAt": "2026-10-10T12:00:00Z",
        "mode": "SUBMIT",
    })

    client = TestClient(app)
    # Unauthorized
    res_unauth = client.get("/api/v1/admin/users/u1?email=admin@zap.dev", headers=_student_headers(mock_db, "imposter@test.com"))
    assert res_unauth.status_code == 403

    # Authorized
    res = client.get("/api/v1/admin/users/u1?email=admin@zap.dev", headers=_admin_headers(mock_db))
    assert res.status_code == 200
    data = res.json()
    assert data["name"] == "Alice Smith"
    assert data["totalSolved"] == 1
    assert len(data["solvedQuestions"]) == 1
    assert data["solvedQuestions"][0]["slug"] == "two-sum"
    assert len(data["recentSubmissions"]) == 1


def test_get_users_dashboard_pagination(setup_test_db):
    mock_db = setup_test_db
    mock_db.admin.insert_one({"email": "admin@zap.dev"})

    # Insert 15 users
    users = [
        {
            "id": f"u_{i}",
            "name": f"Student {i:02d}",
            "studentId": f"ID_{i:02d}",
            "collegeName": "Tech University",
            "email": f"student{i:02d}@tech.edu",
        }
        for i in range(1, 16)
    ]
    mock_db.users.insert_many(users)

    client = TestClient(app)
    # Page 1, limit 10
    admin_hdrs = _admin_headers(mock_db)
    res = client.get("/api/v1/admin/users?email=admin@zap.dev&page=1&limit=10", headers=admin_hdrs)
    assert res.status_code == 200
    data = res.json()
    assert data["page"] == 1
    assert data["limit"] == 10
    # 15 seeded students + 1 real admin user document in users collection.
    assert data["totalUsers"] == 16
    assert data["totalPages"] == 2
    assert len(data["users"]) == 10

    # Page 2, limit 10
    res2 = client.get("/api/v1/admin/users?email=admin@zap.dev&page=2&limit=10", headers=admin_hdrs)
    assert res2.status_code == 200
    data2 = res2.json()
    assert data2["page"] == 2
    assert len(data2["users"]) == 6
    assert data2["collegeCounts"] == {"Tech University": 15, "Test University": 1}


def test_admin_overview_and_enriched_user_details_and_college_counts(setup_test_db):
    mock_db = setup_test_db
    mock_db.admin.insert_one({"email": "admin@zap.dev"})

    # Seed users across multiple colleges (12 total so pagination < total)
    users = [
        {"id": f"mit-{i}", "name": f"MIT Student {i}", "studentId": f"MIT{i}", "collegeName": "MIT", "email": f"mit{i}@mit.edu", "createdAt": "2026-10-01T10:00:00Z"}
        for i in range(4)
    ] + [
        {"id": f"stan-{i}", "name": f"Stanford Student {i}", "studentId": f"ST{i}", "collegeName": "Stanford", "email": f"stan{i}@stanford.edu", "createdAt": "2026-10-02T10:00:00Z"}
        for i in range(3)
    ]
    mock_db.users.insert_many(users)

    # Seed questions
    mock_db.questions.insert_many([
        {"id": "q1", "slug": "two-sum", "title": "Two Sum", "difficulty": "EASY", "status": "PUBLISHED"},
        {"id": "q2", "slug": "lru-cache", "title": "LRU Cache", "difficulty": "MEDIUM", "status": "DRAFT"},
        {"id": "q3", "slug": "n-queens", "title": "N Queens", "difficulty": "HARD", "status": "ARCHIVED"},
    ])

    # Seed MCQs
    mock_db.mcq_questions.insert_many([
        {"id": "m1", "category": "DSA", "status": "PUBLISHED"},
        {"id": "m2", "category": "OS", "status": "DRAFT"},
        {"id": "m3", "category": "GENERAL", "status": "ARCHIVED"},
    ])

    # Seed Contests
    mock_db.contests.insert_many([
        {"id": "c1", "status": "PUBLISHED"},
        {"id": "c2", "status": "PUBLISHED"},
        {"id": "c3", "status": "DRAFT"},
    ])

    # Seed activity and submission for mit-0
    mock_db.user_activities.insert_one({
        "userId": "mit-0",
        "totalSolved": 1,
        "solvedQuestionIds": ["q1"],
        "problems": {"q1": {"solvedAt": "2026-10-12T10:00:00Z"}},
        "updatedAt": "2026-10-20T15:30:00Z",
    })
    mock_db.submissions.insert_many([
        {
            "id": "sub-1",
            "userId": "mit-0",
            "questionId": "q1",
            "language": "python",
            "mode": "SUBMIT",
            "status": "COMPLETED",
            "verdict": "ACCEPTED",
            "executionTimeMs": 37,
            "timeSpentSeconds": 245,
            "createdAt": "2026-10-12T10:00:00Z",
        },
        {
            "id": "sub-2",
            "userId": "stan-0",
            "questionId": "q2",
            "language": "cpp",
            "mode": "SUBMIT",
            "status": "COMPLETED",
            "verdict": "WRONG_ANSWER",
            "executionTimeMs": 55,
            "timeSpentSeconds": 100,
            "createdAt": "2026-10-13T10:00:00Z",
        },
    ])

    client = TestClient(app)

    # Unauthorized overview returns 403
    unauth = client.get("/api/v1/admin/overview?email=admin@zap.dev", headers=_student_headers(mock_db, "student@mit.edu"))
    assert unauth.status_code == 403

    # Authorized overview returns exact global counts
    admin_hdrs = _admin_headers(mock_db)
    ov_res = client.get("/api/v1/admin/overview", headers=admin_hdrs)
    assert ov_res.status_code == 200
    ov = ov_res.json()
    # 7 seeded students + 1 student caller + 1 admin user in users collection.
    assert ov["users"] == {
        "totalStudents": 9,
        "totalColleges": 3,
        "totalSolvedQuestions": 1,
        "totalSubmissions": 2,
    }
    assert ov["questions"] == {
        "total": 3,
        "published": 1,
        "draft": 1,
        "archived": 1,
        "easy": 1,
        "medium": 1,
        "hard": 1,
    }
    assert ov["mcq"]["total"] == 3
    assert ov["mcq"]["published"] == 1
    assert ov["mcq"]["draft"] == 1
    assert ov["mcq"]["archived"] == 1
    assert ov["mcq"]["byCategory"]["DSA"] == 1
    assert ov["mcq"]["byCategory"]["OS"] == 1
    assert ov["mcq"]["byCategory"]["GENERAL"] == 1
    assert ov["contests"] == {
        "total": 3,
        "published": 2,
        "draft": 1,
        "archived": 0,
    }

    # Verify HTTP-created Question (Enum fields) counts cleanly in overview too
    q_http = client.post("/api/v1/questions", json={
        "slug": "http-created-q",
        "title": "HTTP Created Question",
        "difficulty": "HARD",
        "status": "DRAFT",
        "statement": "Test enum normalization",
        "testCases": [],
    }, headers=admin_hdrs)
    assert q_http.status_code == 201
    ov_after = client.get("/api/v1/admin/overview", headers=admin_hdrs).json()
    assert ov_after["questions"]["total"] == 4
    assert ov_after["questions"]["draft"] == 2
    assert ov_after["questions"]["hard"] == 2

    # collegeCounts reflects full DB counts even when paginated to 2 rows or filtered to Stanford
    users_res = client.get("/api/v1/admin/users?email=admin@zap.dev&page=1&limit=2&college=Stanford", headers=admin_hdrs)
    assert users_res.status_code == 200
    users_data = users_res.json()
    assert len(users_data["users"]) == 2
    assert users_data["collegeCounts"] == {"MIT": 4, "Stanford": 3, "Test University": 2}

    # User detail includes lastActiveAt and enriched recentSubmissions
    detail_res = client.get("/api/v1/admin/users/mit-0?email=admin@zap.dev", headers=admin_hdrs)
    assert detail_res.status_code == 200
    detail = detail_res.json()
    assert detail["lastActiveAt"] is not None
    assert detail["lastActiveAt"].startswith("2026-10-20T15:30:00")
    assert len(detail["recentSubmissions"]) == 1
    rs = detail["recentSubmissions"][0]
    assert rs["questionTitle"] == "Two Sum"
    assert rs["questionSlug"] == "two-sum"
    assert rs["executionTimeMs"] == 37
    assert rs["timeSpentSeconds"] == 245


def test_only_the_admin_collection_makes_an_admin():
    db = mongomock.MongoClient()["who_is_admin"]
    db.admin.insert_one({"email": "Boss@zap.dev"})
    db.admins.insert_one({"email": "old-list@zap.dev"})
    db.users.insert_one({"email": "role@zap.dev", "role": "admin", "isAdmin": True})
    service = AdminService(db)

    assert service.is_admin("boss@zap.dev")
    assert not service.is_admin("old-list@zap.dev")
    assert not service.is_admin("role@zap.dev")


def test_admin_answer_is_remembered_for_a_short_time(monkeypatch):
    db = mongomock.MongoClient()["remembered_admin"]
    db.admin.insert_one({"email": "boss@zap.dev"})
    clock = [1000.0]
    monkeypatch.setattr(admin_service.time, "monotonic", lambda: clock[0])

    assert AdminService(db).is_admin("boss@zap.dev")
    db.admin.delete_many({})
    assert AdminService(db).is_admin("boss@zap.dev")
    clock[0] += admin_service.ADMIN_CHECK_TTL_SECONDS + 1
    assert not AdminService(db).is_admin("boss@zap.dev")
