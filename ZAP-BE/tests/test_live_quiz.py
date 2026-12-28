from datetime import timedelta
import mongomock
import pytest
from fastapi.testclient import TestClient

from app.config import get_settings
from app.db.mongodb import clear_database_cache, set_test_database
from app.live_quiz.service import calculate_question_score, utcnow
from app.main import app
from tests.conftest import auth_headers, create_user_and_token


@pytest.fixture(autouse=True)
def setup_live_quiz_db():
    mock_db = mongomock.MongoClient()["zap_platform_prod"]
    set_test_database(mock_db, "production")
    _, admin_token = create_user_and_token(mock_db, email="admin@codezap.in", name="Admin", is_admin=True)
    _, student_token = create_user_and_token(mock_db, email="student@college.edu", name="Student", user_id="stu-1")
    settings = get_settings()
    orig_flag = settings.ENABLE_LIVE_QUIZ
    settings.ENABLE_LIVE_QUIZ = True
    yield mock_db, auth_headers(admin_token), auth_headers(student_token)
    settings.ENABLE_LIVE_QUIZ = orig_flag
    clear_database_cache()


client = TestClient(app)


def _sample_quiz_payload(num_questions: int = 2):
    questions = [
        {
            "question": f"Sample Question {i + 1}?",
            "options": ["Option A", "Option B", "Option C", "Option D"],
            "correctIndex": i % 4,
            "timeLimitSeconds": 60,
            "explanation": f"Explanation {i + 1}",
        }
        for i in range(num_questions)
    ]
    return {
        "title": "DSA Speed Quiz #1",
        "description": "Real-time speed & accuracy quiz",
        "defaultTimeLimitSeconds": 60,
        "questions": questions,
    }


def test_scoring_formula_speed_and_accuracy():
    assert calculate_question_score(False, 500, 60000) == 0.0
    assert calculate_question_score(True, 0, 60000) == 10.0
    assert calculate_question_score(True, 30000, 60000) == 7.5
    assert calculate_question_score(True, 60000, 60000) == 5.0


def test_feature_flag_disables_all_quiz_routes(setup_live_quiz_db):
    _, admin_headers, student_headers = setup_live_quiz_db
    settings = get_settings()
    settings.ENABLE_LIVE_QUIZ = False

    cfg = client.get("/api/v1/live-quiz/config", headers=student_headers)
    assert cfg.status_code == 200
    assert cfg.json() == {"enabled": False}

    res = client.get("/api/v1/live-quiz", headers=student_headers)
    assert res.status_code == 503

    admin_res = client.get("/api/v1/admin/live-quiz", headers=admin_headers)
    assert admin_res.status_code == 503


def test_admin_auth_required(setup_live_quiz_db):
    _, _, student_headers = setup_live_quiz_db
    res = client.post(
        "/api/v1/admin/live-quiz",
        json=_sample_quiz_payload(),
        headers=student_headers,
    )
    assert res.status_code == 403


def test_full_live_quiz_lifecycle_and_top10_top6_leaderboards(setup_live_quiz_db):
    mock_db, admin_headers, stu1_headers = setup_live_quiz_db
    student_headers_map = {"stu-1": stu1_headers}
    for i in range(2, 13):
        _, tok = create_user_and_token(
            mock_db,
            email=f"stu{i}@college.edu",
            name=f"Student {i}",
            user_id=f"stu-{i}",
            college_name="Test College",
        )
        student_headers_map[f"stu-{i}"] = auth_headers(tok)

    # 1. Admin creates quiz
    create_res = client.post(
        "/api/v1/admin/live-quiz",
        json=_sample_quiz_payload(2),
        headers=admin_headers,
    )
    assert create_res.status_code == 201
    quiz = create_res.json()
    quiz_id = quiz["id"]
    assert quiz["status"] == "DRAFT"
    assert quiz["questionCount"] == 2

    # Draft quiz is not visible to students
    assert client.get("/api/v1/live-quiz", headers=stu1_headers).json() == []

    # 2. Admin opens lobby -> WAITING
    lobby_res = client.post(f"/api/v1/admin/live-quiz/{quiz_id}/open-lobby", headers=admin_headers)
    assert lobby_res.status_code == 200
    assert lobby_res.json()["status"] == "WAITING"

    # 12 students join the waiting room with their own sessions
    for i in range(1, 13):
        sid = f"stu-{i}"
        join_res = client.post(
            f"/api/v1/live-quiz/{quiz_id}/join",
            json={
                "studentId": sid,
                "studentEmail": f"stu{i}@college.edu",
                "studentName": f"Student {i}",
                "collegeName": "Test College",
            },
            headers=student_headers_map[sid],
        )
        assert join_res.status_code == 200
        assert join_res.json()["status"] == "WAITING"
        assert join_res.json()["participantCount"] == i

    # 3. Admin starts quiz -> Q0 active
    start_res = client.post(f"/api/v1/admin/live-quiz/{quiz_id}/start", headers=admin_headers)
    assert start_res.status_code == 200
    assert start_res.json()["status"] == "QUESTION_ACTIVE"
    assert start_res.json()["currentQuestionIndex"] == 0

    # Student state must NOT expose correctIndex or explanation while active
    s1_state = client.get(f"/api/v1/live-quiz/{quiz_id}/state?studentId=stu-1", headers=stu1_headers).json()
    assert s1_state["activeQuestion"]["question"] == "Sample Question 1?"
    assert "correctIndex" not in s1_state["activeQuestion"]
    assert "explanation" not in s1_state["activeQuestion"]

    # First, stu-1 answers fast and correctly (correctIndex = 0)
    ans1 = client.post(
        f"/api/v1/live-quiz/{quiz_id}/answer",
        json={"studentId": "stu-1", "questionIndex": 0, "selectedIndex": 0},
        headers=stu1_headers,
    )
    assert ans1.status_code == 200
    assert ans1.json()["isCorrect"] is None

    # Lock-on-click: second attempt by stu-1 is rejected
    dup = client.post(
        f"/api/v1/live-quiz/{quiz_id}/answer",
        json={"studentId": "stu-1", "questionIndex": 0, "selectedIndex": 1},
        headers=stu1_headers,
    )
    assert dup.status_code == 409

    # Shift questionStartedAt 20s earlier so stu-2..stu-11 have slower response times
    mock_db.live_quizzes.update_one(
        {"id": quiz_id},
        {"$set": {"questionStartedAt": utcnow() - timedelta(seconds=20)}},
    )
    for i in range(2, 12):
        sid = f"stu-{i}"
        selected = 0 if i <= 10 else 2
        r = client.post(
            f"/api/v1/live-quiz/{quiz_id}/answer",
            json={"studentId": sid, "questionIndex": 0, "selectedIndex": selected},
            headers=student_headers_map[sid],
        )
        assert r.status_code == 200

    # 4. Admin clicks Submit / Close Question -> QUESTION_LEADERBOARD (Top 10)
    close_res = client.post(
        f"/api/v1/admin/live-quiz/{quiz_id}/close-question",
        headers=admin_headers,
    )
    assert close_res.status_code == 200
    close_data = close_res.json()
    assert close_data["status"] == "QUESTION_LEADERBOARD"
    assert len(close_data["leaderboardTop10"]) == 10
    assert close_data["leaderboardTop10"][0]["studentId"] == "stu-1"
    assert close_data["leaderboardTop10"][0]["totalScore"] > close_data["leaderboardTop10"][1]["totalScore"]

    # Student 1 now sees revealed answer and earned points
    s1_lb = client.get(f"/api/v1/live-quiz/{quiz_id}/state?studentId=stu-1", headers=stu1_headers).json()
    assert s1_lb["revealedQuestion"]["correctIndex"] == 0
    assert s1_lb["myAnswer"]["isCorrect"] is True
    assert s1_lb["myAnswer"]["pointsEarned"] > 9.0
    assert s1_lb["myRank"] == 1

    # 5. Admin advances to Q2 and finishes quiz -> FINAL_LEADERBOARD (Top 3 + Next 3)
    next_res = client.post(f"/api/v1/admin/live-quiz/{quiz_id}/next-question", headers=admin_headers)
    assert next_res.status_code == 200
    assert next_res.json()["currentQuestionIndex"] == 1

    finish_res = client.post(f"/api/v1/admin/live-quiz/{quiz_id}/finish", headers=admin_headers)
    assert finish_res.status_code == 200
    fin = finish_res.json()
    assert fin["status"] == "FINAL_LEADERBOARD"
    assert len(fin["finalTop3"]) == 3
    assert len(fin["finalNext3"]) == 3
    assert [e["rank"] for e in fin["finalTop3"]] == [1, 2, 3]
    assert [e["rank"] for e in fin["finalNext3"]] == [4, 5, 6]

    # 6. Admin resets quiz -> WAITING with zeroed scores
    reset_res = client.post(f"/api/v1/admin/live-quiz/{quiz_id}/reset", headers=admin_headers)
    assert reset_res.status_code == 200
    assert reset_res.json()["status"] == "WAITING"
    s1_reset = client.get(f"/api/v1/live-quiz/{quiz_id}/state?studentId=stu-1", headers=stu1_headers).json()
    assert s1_reset["myTotalScore"] == 0


def test_auto_expiry_transitions_to_question_leaderboard(setup_live_quiz_db):
    mock_db, admin_headers, stu1_headers = setup_live_quiz_db
    quiz_id = client.post(
        "/api/v1/admin/live-quiz",
        json=_sample_quiz_payload(1),
        headers=admin_headers,
    ).json()["id"]
    client.post(f"/api/v1/admin/live-quiz/{quiz_id}/start", headers=admin_headers)

    mock_db.live_quizzes.update_one(
        {"id": quiz_id},
        {"$set": {"questionEndsAt": utcnow() - timedelta(seconds=5)}},
    )

    state = client.get(f"/api/v1/live-quiz/{quiz_id}/state?studentId=stu-1", headers=stu1_headers).json()
    assert state["status"] == "QUESTION_LEADERBOARD"

    late = client.post(
        f"/api/v1/live-quiz/{quiz_id}/answer",
        json={"studentId": "stu-1", "questionIndex": 0, "selectedIndex": 0},
        headers=stu1_headers,
    )
    assert late.status_code == 409
