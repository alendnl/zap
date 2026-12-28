import pytest
from fastapi.testclient import TestClient
import mongomock
from app.main import app
from app.db.mongodb import set_test_database
from app.admin.service import AdminService
from app.mcq.service import MCQService
from app.questions.service import QuestionService
from app.questions.models import QuestionCreate
from tests.conftest import auth_headers, create_user_and_token
from tests.seed_helpers import seed_test_mcqs, seed_test_sample_contest

client = TestClient(app)


@pytest.fixture(autouse=True)
def setup_mock_db():
    mock_client = mongomock.MongoClient()
    mock_db = mock_client["test_zap_platform"]
    set_test_database(mock_db)

    # Seed mock questions
    q_service = QuestionService(mock_db)
    for i in range(5):
        q_service.create_question(
            QuestionCreate(
                slug=f"problem-{i}",
                title=f"Algorithm Problem {i}",
                difficulty="EASY" if i % 2 == 0 else "MEDIUM",
                tags=["array", "algo"],
                statement=f"Statement for problem {i}",
                examples=[{"input": "1", "output": "1"}],
                constraints=["1 <= n <= 100"],
            )
        )

    # Seed mock MCQs and sample contest (test-only; app no longer auto-seeds)
    seed_test_mcqs(mock_db, force=True)
    seed_test_sample_contest(mock_db, force=True)

    # Seed admin user and real session
    _, token = create_user_and_token(mock_db, email="superadmin@zap.dev", name="Super Admin", is_admin=True)
    client.headers.update(auth_headers(token))

    yield
    client.headers.pop("Authorization", None)
    set_test_database(None)


def _user_headers(
    *,
    user_id: str | None = None,
    email: str | None = None,
    name: str = "Contest User",
    college: str = "Test University",
    is_admin: bool = False,
) -> dict[str, str]:
    from app.db.mongodb import get_database
    from app.auth.service import AuthService

    db = get_database()
    em = (email or f"{user_id or 'anon'}@college.edu").strip().lower()
    existing = db.users.find_one({"email": em})
    if existing:
        uid = str(existing.get("id", existing.get("_id")))
        return auth_headers(AuthService(db).create_session(uid))
    _, tok = create_user_and_token(
        db,
        email=em,
        name=name,
        college_name=college,
        is_admin=is_admin,
        user_id=user_id,
    )
    return auth_headers(tok)


def save_submit(start: dict, student_id: str, question: int, verdict: str, passed: int, total: int) -> None:
    """A finished Submit of this contest session in the database. Marks come only from these."""
    from app.db.mongodb import get_database
    from app.submissions.models import Submission

    submit = Submission(
        id=f"sub-{student_id}-{question}", userId=student_id, contestId=start["contest"]["id"],
        questionId=start["codingQuestions"][question]["id"], language="python", mode="SUBMIT",
        sourceCode="print(1)", status="COMPLETED", verdict=verdict,
        tests={"total": total, "passed": passed, "failed": total - passed},
    )
    get_database().submissions.insert_one({**submit.model_dump(mode="json"), "_id": submit.id})


def test_list_contests_returns_seeded_contest():
    res = client.get("/api/v1/contests?summary=true")
    assert res.status_code == 200
    contests = res.json()
    assert len(contests) >= 1

    sample = contests[0]
    assert sample["slug"] == "zap-grand-assessment-1"
    assert sample["hasMcq"] is True
    assert sample["hasCoding"] is True
    assert sample["mcqQuestionsCount"] == 25
    assert sample["codingQuestionsCount"] == 3


def test_get_single_contest():
    res = client.get("/api/v1/contests/zap-grand-assessment-1")
    assert res.status_code == 200
    data = res.json()
    assert data["title"] == "ZAP Grand Assessment #1: Core CS & Programming"
    assert data["durationMinutes"] == 90
    assert data["mcqConfig"]["enabled"] is True
    assert data["codingConfig"]["enabled"] is True


def test_start_contest_masks_mcq_answers():
    res = client.post("/api/v1/contests/zap-grand-assessment-1/start?student_id=student-123")
    assert res.status_code == 200
    data = res.json()
    assert "sessionId" in data
    assert "mcqQuestions" in data
    assert "codingQuestions" in data
    assert len(data["mcqQuestions"]) == 25
    assert len(data["codingQuestions"]) == 3

    # Security verification: isCorrect and explanation must not be in payload
    first_mcq = data["mcqQuestions"][0]
    assert "explanation" not in first_mcq
    for opt in first_mcq["options"]:
        assert "isCorrect" not in opt
        assert "explanation" not in opt


def test_create_and_delete_contest_with_admin():
    admin_email = "superadmin@zap.dev"

    # Non-admin attempt should be 403
    payload = {
        "title": "Placement Mock Test",
        "slug": "placement-mock-test",
        "description": "Custom created placement test for campus drive",
        "durationMinutes": 60,
        "hasMcq": True,
        "hasCoding": True,
        "mcqConfig": {
            "enabled": True,
            "mode": "RANDOM",
            "randomRules": [{"category": "DSA", "count": 5}],
            "totalQuestions": 5,
            "pointsPerQuestion": 1
        },
        "codingConfig": {
            "enabled": True,
            "mode": "RANDOM",
            "randomRules": [{"difficulty": "EASY", "count": 2}],
            "totalQuestions": 2,
            "pointsPerQuestion": 10
        },
        "status": "PUBLISHED",
        "totalPoints": 25
    }

    fail_res = client.post("/api/v1/contests", json=payload, headers=_user_headers(email="student@college.edu"))
    assert fail_res.status_code == 403

    # Admin attempt should succeed
    succ_res = client.post("/api/v1/contests", json=payload, headers={"X-Admin-Email": admin_email})
    assert succ_res.status_code == 201
    created = succ_res.json()
    assert created["slug"] == "placement-mock-test"
    contest_id = created["id"]

    # Delete contest
    del_res = client.delete(f"/api/v1/contests/{contest_id}", headers={"X-Admin-Email": admin_email})
    assert del_res.status_code == 204


def test_submit_contest_calculates_score():
    hdrs = _user_headers(user_id="student-123", email="student123@college.edu", name="Alex Rivera")
    start_res = client.post("/api/v1/contests/zap-grand-assessment-1/start?student_id=student-123", headers=hdrs)
    assert start_res.status_code == 200
    mcqs = start_res.json()["mcqQuestions"]
    codings = start_res.json()["codingQuestions"]
    save_submit(start_res.json(), "student-123", 0, "WRONG_ANSWER", 0, 4)

    # Answer first MCQ with its first option
    mcq_answers = {}
    for q in mcqs[:5]:
        mcq_answers[q["id"]] = q["options"][0]["id"]

    submit_payload = {
        "studentId": "student-123",
        "studentEmail": "student123@college.edu",
        "studentName": "Alex Rivera",
        "mcqAnswers": mcq_answers,
        "codingSubmissions": {codings[0]["id"]: "sub-abc-123"},
        "timeSpentSeconds": 1800
    }

    sub_res = client.post("/api/v1/contests/zap-grand-assessment-1/submit", json=submit_payload, headers=hdrs)
    assert sub_res.status_code == 200
    result = sub_res.json()

    assert "submissionId" in result
    assert result["studentId"] == "student-123"
    assert result["codingProblemsAttempted"] == 1
    assert result["codingTotalCount"] == 3
    assert len(result["codingBreakdown"]) == 3
    assert result["mcqTotalCount"] == 25
    assert len(result["mcqBreakdown"]) == 25
    # Verification that answers are revealed post-submission
    assert "correctOptionId" in result["mcqBreakdown"][0]
    assert "isCorrect" in result["mcqBreakdown"][0]


def test_contest_percentage_scoring_unattempted_and_partial():
    student_id = "student-pct-test"
    student_email = "pct@college.edu"
    hdrs = _user_headers(user_id=student_id, email=student_email)

    # Start contest session
    start_res = client.post(
        f"/api/v1/contests/zap-grand-assessment-1/start?student_id={student_id}&student_email={student_email}",
        headers=hdrs,
    )
    assert start_res.status_code == 200
    mcqs = start_res.json()["mcqQuestions"]
    codings = start_res.json()["codingQuestions"]
    assert len(mcqs) == 25
    assert len(codings) == 3

    # We will answer 13 MCQs correctly, leave 12 unattempted
    from app.db.mongodb import get_database
    db = get_database()
    mcq_coll = db["mcq_questions"]
    mcq_answers = {}
    for q in mcqs[:13]:
        doc = mcq_coll.find_one({"_id": q["id"]}) or mcq_coll.find_one({"id": q["id"]})
        if doc and doc.get("options"):
            correct_opt = next((opt["id"] for opt in doc["options"] if opt.get("isCorrect")), None)
            if correct_opt:
                mcq_answers[q["id"]] = correct_opt

    # Coding questions:
    # Q1: 5/5 passed (100%)
    # Q2: 2/4 passed (50%)
    # Q3: not attempted (0%)
    save_submit(start_res.json(), student_id, 0, "ACCEPTED", 5, 5)
    save_submit(start_res.json(), student_id, 1, "WRONG_ANSWER", 2, 4)
    coding_state = {
        codings[0]["id"]: {
            "code": {"python": "def solution(): return 1"},
            "lastLanguage": "python",
            "status": "ACCEPTED",
            "bestVerdict": "ACCEPTED",
            "passedTestCases": 5,
            "totalTestCases": 5,
            "passPercentage": 100.0,
        },
        codings[1]["id"]: {
            "code": {"python": "def solution(): return 0"},
            "lastLanguage": "python",
            "status": "SUBMITTED",
            "bestVerdict": "WRONG_ANSWER",
            "passedTestCases": 2,
            "totalTestCases": 4,
            "passPercentage": 50.0,
        },
        codings[2]["id"]: {
            "code": {},
            "lastLanguage": "python",
            "status": "UNATTEMPTED",
            "bestVerdict": None,
            "passedTestCases": 0,
            "totalTestCases": 0,
            "passPercentage": 0.0,
        }
    }

    submit_payload = {
        "studentId": student_id,
        "studentEmail": student_email,
        "mcqAnswers": mcq_answers,
        "codingSubmissions": {},
        "codingState": coding_state,
        "timeSpentSeconds": 1500,
    }

    sub_res = client.post("/api/v1/contests/zap-grand-assessment-1/submit", json=submit_payload, headers=hdrs)
    assert sub_res.status_code == 200
    res = sub_res.json()

    # 1. MCQ evaluation: 13 / 25 = 52.0%
    assert res["mcqTotalCount"] == 25
    assert res["mcqCorrectCount"] == 13
    assert res["mcqPercentage"] == 52.0
    assert res["mcqScore"] == 52.0
    assert len(res["mcqBreakdown"]) == 25

    # Check unattempted MCQs:
    unattempted_mcqs = [item for item in res["mcqBreakdown"] if item["selectedOptionId"] is None]
    assert len(unattempted_mcqs) == 12
    for item in unattempted_mcqs:
        assert item["isCorrect"] is False
        assert item["pointsAwarded"] == 0

    # 2. Coding evaluation:
    assert res["codingTotalCount"] == 3
    assert res["codingProblemsAttempted"] == 2
    assert len(res["codingBreakdown"]) == 3

    # Q1: 100%
    q1_breakdown = next(item for item in res["codingBreakdown"] if item["questionId"] == codings[0]["id"])
    assert q1_breakdown["score"] == 100.0
    assert q1_breakdown["status"] == "ACCEPTED"
    assert q1_breakdown["passedTestCases"] == 5
    assert q1_breakdown["totalTestCases"] == 5

    # Q2: 50%
    q2_breakdown = next(item for item in res["codingBreakdown"] if item["questionId"] == codings[1]["id"])
    assert q2_breakdown["score"] == 50.0
    assert q2_breakdown["status"] == "PARTIAL"
    assert q2_breakdown["passedTestCases"] == 2
    assert q2_breakdown["totalTestCases"] == 4

    # Q3: 0%
    q3_breakdown = next(item for item in res["codingBreakdown"] if item["questionId"] == codings[2]["id"])
    assert q3_breakdown["score"] == 0.0
    assert q3_breakdown["status"] == "UNATTEMPTED"
    assert q3_breakdown["passedTestCases"] == 0


def test_contest_session_sync_and_resume():
    student_id = "student-resume-test"
    student_email = "resume@college.edu"

    # 1. Start contest session
    start_res = client.post(
        f"/api/v1/contests/zap-grand-assessment-1/start?student_id={student_id}&student_email={student_email}"
    )
    assert start_res.status_code == 200
    data = start_res.json()
    assert data["alreadySubmitted"] is False
    q1_id = data["mcqQuestions"][0]["id"]
    code_q1_id = data["codingQuestions"][0]["id"]

    # 2. Sync live progress: answers, coding state, and proctoring
    sync_payload = {
        "studentId": student_id,
        "studentEmail": student_email,
        "mcqAnswers": {q1_id: "opt-1"},
        "reviewedQuestionIds": [q1_id],
        "codingState": {
            code_q1_id: {
                "code": {"python": "def solution(): pass"},
                "lastLanguage": "python",
                "status": "ATTEMPTED",
                "bestVerdict": "WRONG_ANSWER",
                "lastSubmissionId": "sub-test-123",
            }
        },
        "proctoring": {
            "tabSwitchCount": 2,
            "copyPasteAttempts": 1,
            "fullscreenExitCount": 1,
            "violationsLog": [
                {"type": "TAB_SWITCH", "timestamp": "2026-11-16T00:00:00Z", "details": "Tab blurred"}
            ]
        },
        "timeSpentSeconds": 120,
    }

    sync_res = client.post("/api/v1/contests/zap-grand-assessment-1/sync", json=sync_payload)
    assert sync_res.status_code == 200
    assert sync_res.json()["ok"] is True

    # 3. Simulate page reload / resume session: start again
    resume_res = client.post(
        f"/api/v1/contests/zap-grand-assessment-1/start?student_id={student_id}&student_email={student_email}"
    )
    assert resume_res.status_code == 200
    resume_data = resume_res.json()
    assert resume_data["alreadySubmitted"] is False
    assert resume_data["mcqAnswers"].get(q1_id) == "opt-1"
    assert q1_id in resume_data["reviewedQuestionIds"]
    assert resume_data["codingState"][code_q1_id]["status"] == "ATTEMPTED"
    assert resume_data["proctoring"]["tabSwitchCount"] == 2
    assert resume_data["proctoring"]["copyPasteAttempts"] == 1
    assert resume_data["proctoring"]["fullscreenExitCount"] == 1

    # 4. Final submit
    submit_payload = {
        "studentId": student_id,
        "studentEmail": student_email,
        "mcqAnswers": {q1_id: "opt-1"},
        "codingSubmissions": {code_q1_id: "sub-test-123"},
        "timeSpentSeconds": 240,
    }
    submit_res = client.post("/api/v1/contests/zap-grand-assessment-1/submit", json=submit_payload)
    assert submit_res.status_code == 200

    # 5. Single attempt check: calling start again must return alreadySubmitted: True
    post_submit_start = client.post(
        f"/api/v1/contests/zap-grand-assessment-1/start?student_id={student_id}&student_email={student_email}"
    )
    assert post_submit_start.status_code == 200
    assert post_submit_start.json()["alreadySubmitted"] is True
    assert post_submit_start.json()["submission"] is not None


def test_get_contest_analytics():
    admin_email = "superadmin@zap.dev"

    # Non-admin access should be 403
    unauth_res = client.get("/api/v1/contests/zap-grand-assessment-1/analytics?email=student@college.edu", headers=_user_headers(email="student@college.edu"))
    assert unauth_res.status_code == 403

    # Admin access should succeed and return analytics
    res = client.get(
        "/api/v1/contests/zap-grand-assessment-1/analytics",
        headers={"X-Admin-Email": admin_email}
    )
    assert res.status_code == 200
    data = res.json()

    assert "contest" in data
    assert "totalCandidates" in data
    assert "completedCount" in data
    assert "completionRate" in data
    assert "averageScore" in data
    assert "scoreDistribution" in data
    assert "mcqStats" in data
    assert "codingStats" in data
    assert "proctoringStats" in data
    assert "submissions" in data
    assert len(data["scoreDistribution"]) == 5
    assert data["proctoringStats"]["cleanRate"] >= 0.0

    # Verify owner/superadmin email alendnl@gmail.com succeeds
    owner_res = client.get(
        "/api/v1/contests/zap-grand-assessment-1/analytics",
        headers={"X-Admin-Email": "alendnl@gmail.com"}
    )
    assert owner_res.status_code == 200


def test_create_contest_with_short_description_and_reset_candidate():
    admin_email = "superadmin@zap.dev"

    # 1. Create a contest with short description like "random"
    create_payload = {
        "title": "Short Description Contest",
        "slug": "test-2",
        "description": "random",  # previously failed min_length=10
        "durationMinutes": 90,
        "hasMcq": True,
        "hasCoding": False,
        "mcqConfig": {
            "enabled": True,
            "mode": "RANDOM",
            "randomRules": [{"category": "DSA", "difficulty": "ALL", "count": 2}],
            "totalQuestions": 2,
            "pointsPerQuestion": 1,
        },
        "status": "PUBLISHED",
        "totalPoints": 2,
    }

    create_res = client.post(
        "/api/v1/contests",
        json=create_payload,
        headers={"X-Admin-Email": admin_email}
    )
    assert create_res.status_code == 201
    contest_data = create_res.json()
    assert contest_data["slug"] == "test-2"
    assert contest_data["description"] == "random"

    # 2. Student starts and submits this contest
    student_id = "candidate-xyz"
    student_email = "candidate@college.edu"
    hdrs = _user_headers(user_id=student_id, email=student_email, name="Alice")

    start_res = client.post(
        f"/api/v1/contests/test-2/start?student_id={student_id}&student_email={student_email}&student_name=Alice",
        headers=hdrs,
    )
    assert start_res.status_code == 200
    assert start_res.json()["alreadySubmitted"] is False

    submit_payload = {
        "studentId": student_id,
        "studentEmail": student_email,
        "mcqAnswers": {},
        "timeSpentSeconds": 50,
    }
    submit_res = client.post("/api/v1/contests/test-2/submit", json=submit_payload, headers=hdrs)
    assert submit_res.status_code == 200

    # Verify student is now locked as alreadySubmitted: True
    post_res = client.post(
        f"/api/v1/contests/test-2/start?student_id={student_id}&student_email={student_email}",
        headers=hdrs,
    )
    assert post_res.status_code == 200
    assert post_res.json()["alreadySubmitted"] is True

    # 3. Admin resets the candidate's contest data
    # Non-admin reset should fail
    unauth_reset = TestClient(app).delete(
        f"/api/v1/contests/test-2/submissions/{student_id}"
    )
    assert unauth_reset.status_code == 401

    admin_reset = client.delete(
        f"/api/v1/contests/test-2/submissions/{student_id}",
        headers={"X-Admin-Email": admin_email}
    )
    assert admin_reset.status_code == 200
    assert admin_reset.json()["ok"] is True

    # 4. Student can now re-enter the contest freshly (alreadySubmitted is False again!)
    re_start_res = client.post(
        f"/api/v1/contests/test-2/start?student_id={student_id}&student_email={student_email}",
        headers=hdrs,
    )
    assert re_start_res.status_code == 200
    assert re_start_res.json()["alreadySubmitted"] is False


def test_get_single_candidate_submission_and_pagination():
    admin_email = "superadmin@zap.dev"

    # Start and submit for a candidate in zap-grand-assessment-1
    student_id = "candidate-perf-01"
    student_email = "candidate01@college.edu"

    student_hdrs = _user_headers(user_id=student_id, email=student_email, name="Performance Student")
    client.post(
        f"/api/v1/contests/zap-grand-assessment-1/start?student_id={student_id}&student_email={student_email}&student_name=Performance+Student",
        headers=student_hdrs,
    )

    submit_payload = {
        "studentId": student_id,
        "studentEmail": student_email,
        "studentName": "Performance Student",
        "mcqAnswers": {},
        "codingSubmissions": {},
        "timeSpentSeconds": 120,
    }
    client.post("/api/v1/contests/zap-grand-assessment-1/submit", json=submit_payload, headers=student_hdrs)

    # 1. Fetch single candidate submission drilldown
    res_single = client.get(
        f"/api/v1/contests/zap-grand-assessment-1/submissions/{student_id}",
        headers={"X-Admin-Email": admin_email}
    )
    assert res_single.status_code == 200
    sub_data = res_single.json()
    assert sub_data["studentId"] == student_id
    assert sub_data["studentEmail"] == student_email
    assert "status" in sub_data

    # 2. Test paginated analytics
    res_paged = client.get(
        "/api/v1/contests/zap-grand-assessment-1/analytics?page=1&limit=10",
        headers={"X-Admin-Email": admin_email}
    )
    assert res_paged.status_code == 200
    paged_data = res_paged.json()
    assert paged_data["page"] == 1
    assert paged_data["limit"] == 10
    assert paged_data["totalPages"] >= 1
    assert isinstance(paged_data["submissions"], list)
    assert len(paged_data["submissions"]) <= 10

    # 3. Test analytics with include_submissions=false
    res_no_subs = client.get(
        "/api/v1/contests/zap-grand-assessment-1/analytics?include_submissions=false",
        headers={"X-Admin-Email": admin_email}
    )
    assert res_no_subs.status_code == 200
    no_subs_data = res_no_subs.json()
    assert no_subs_data["submissions"] == []
    assert "scoreDistribution" in no_subs_data
    assert "totalCandidates" in no_subs_data

    # 4. Test dedicated contest submissions pagination endpoint
    unauth_subs = TestClient(app).get(
        "/api/v1/contests/zap-grand-assessment-1/submissions?page=1&limit=10"
    )
    assert unauth_subs.status_code == 401

    res_subs = client.get(
        "/api/v1/contests/zap-grand-assessment-1/submissions?page=1&limit=10&sort_by=rank_asc",
        headers={"X-Admin-Email": admin_email}
    )
    assert res_subs.status_code == 200
    subs_resp = res_subs.json()
    assert "submissions" in subs_resp
    assert "totalSubmissions" in subs_resp
    assert subs_resp["page"] == 1
    assert subs_resp["limit"] == 10
    assert subs_resp["totalPages"] >= 1
    assert isinstance(subs_resp["submissions"], list)
    assert len(subs_resp["submissions"]) <= 10
    if len(subs_resp["submissions"]) > 0:
        first = subs_resp["submissions"][0]
        assert "studentId" in first
        assert "studentEmail" in first
        assert "totalScore" in first
        assert "proctoring" in first


def test_contest_delta_sync_lifecycle():
    """Verifies that granular delta syncs update answers, review tags, coding states,
    and proctoring without sending the full payload or erasing untouched questions/languages.
    """
    student_id = "student-delta-sync-test"
    student_email = "delta_sync@college.edu"

    # 1. Start contest session
    start_res = client.post(
        f"/api/v1/contests/zap-grand-assessment-1/start?student_id={student_id}&student_email={student_email}"
    )
    assert start_res.status_code == 200
    data = start_res.json()
    assert len(data["mcqQuestions"]) >= 2
    assert len(data["codingQuestions"]) >= 1
    q1_id = data["mcqQuestions"][0]["id"]
    q2_id = data["mcqQuestions"][1]["id"]
    code_q1_id = data["codingQuestions"][0]["id"]

    # 2. First-time sync: Initial full sync payload
    init_payload = {
        "studentId": student_id,
        "studentEmail": student_email,
        "isDelta": False,
        "mcqAnswers": {},
        "reviewedQuestionIds": [],
        "codingState": {},
        "timeSpentSeconds": 10,
    }
    sync_res = client.post("/api/v1/contests/zap-grand-assessment-1/sync", json=init_payload)
    assert sync_res.status_code == 200

    # 3. Delta sync: Answering MCQ Question 1 only (no coding, no proctoring, no MCQ 2)
    mcq1_delta = {
        "studentId": student_id,
        "studentEmail": student_email,
        "timeSpentSeconds": 15,
        "isDelta": True,
        "mcqDelta": {
            "questionId": q1_id,
            "selectedOptionId": "opt-A",
        },
    }
    sync_res = client.post("/api/v1/contests/zap-grand-assessment-1/sync", json=mcq1_delta)
    assert sync_res.status_code == 200
    assert sync_res.json()["ok"] is True

    # 4. Delta sync: Answering MCQ Question 2 only (ensure MCQ 1 is preserved!)
    mcq2_delta = {
        "studentId": student_id,
        "studentEmail": student_email,
        "timeSpentSeconds": 25,
        "isDelta": True,
        "mcqDelta": {
            "questionId": q2_id,
            "selectedOptionId": "opt-B",
        },
    }
    sync_res = client.post("/api/v1/contests/zap-grand-assessment-1/sync", json=mcq2_delta)
    assert sync_res.status_code == 200

    # Check session resume to verify both Q1 and Q2 are retained
    resume_res = client.post(
        f"/api/v1/contests/zap-grand-assessment-1/start?student_id={student_id}&student_email={student_email}"
    )
    assert resume_res.status_code == 200
    resume_data = resume_res.json()
    assert resume_data["mcqAnswers"].get(q1_id) == "opt-A"
    assert resume_data["mcqAnswers"].get(q2_id) == "opt-B"

    # 5. Delta sync: Review toggle
    review_delta = {
        "studentId": student_id,
        "studentEmail": student_email,
        "timeSpentSeconds": 30,
        "isDelta": True,
        "reviewDelta": {
            "questionId": q1_id,
            "isReviewed": True,
        },
    }
    sync_res = client.post("/api/v1/contests/zap-grand-assessment-1/sync", json=review_delta)
    assert sync_res.status_code == 200

    # 6. Delta sync: Clear MCQ Question 1 (selectedOptionId is None)
    clear_delta = {
        "studentId": student_id,
        "studentEmail": student_email,
        "timeSpentSeconds": 35,
        "isDelta": True,
        "mcqDelta": {
            "questionId": q1_id,
            "selectedOptionId": None,
        },
    }
    sync_res = client.post("/api/v1/contests/zap-grand-assessment-1/sync", json=clear_delta)
    assert sync_res.status_code == 200

    # Verify Q1 is cleared while Q2 remains and review flag is set
    resume_res = client.post(
        f"/api/v1/contests/zap-grand-assessment-1/start?student_id={student_id}&student_email={student_email}"
    )
    resume_data = resume_res.json()
    assert q1_id not in resume_data["mcqAnswers"]
    assert resume_data["mcqAnswers"].get(q2_id) == "opt-B"
    assert q1_id in resume_data["reviewedQuestionIds"]

    # 7. Delta sync: Coding Question 1 in Python only (no other languages, no MCQs)
    coding_python_delta = {
        "studentId": student_id,
        "studentEmail": student_email,
        "timeSpentSeconds": 50,
        "isDelta": True,
        "codingDelta": {
            "questionId": code_q1_id,
            "language": "python",
            "code": "def solution(): return 42",
            "lastLanguage": "python",
            "status": "ATTEMPTED",
        },
    }
    sync_res = client.post("/api/v1/contests/zap-grand-assessment-1/sync", json=coding_python_delta)
    assert sync_res.status_code == 200

    # 8. Delta sync: Coding Question 1 in Java (ensure Python code is NOT wiped out!)
    coding_java_delta = {
        "studentId": student_id,
        "studentEmail": student_email,
        "timeSpentSeconds": 60,
        "isDelta": True,
        "codingDelta": {
            "questionId": code_q1_id,
            "language": "java",
            "code": "class Solution { public int solution() { return 42; } }",
            "lastLanguage": "java",
            "status": "ATTEMPTED",
        },
    }
    sync_res = client.post("/api/v1/contests/zap-grand-assessment-1/sync", json=coding_java_delta)
    assert sync_res.status_code == 200

    # Verify coding state has BOTH languages and correct lastLanguage
    resume_res = client.post(
        f"/api/v1/contests/zap-grand-assessment-1/start?student_id={student_id}&student_email={student_email}"
    )
    resume_data = resume_res.json()
    q_state = resume_data["codingState"][code_q1_id]
    assert q_state["code"]["python"] == "def solution(): return 42"
    assert q_state["code"]["java"] == "class Solution { public int solution() { return 42; } }"
    assert q_state["lastLanguage"] == "java"

    # 9. Delta sync: Proctoring violation only
    proctoring_delta = {
        "studentId": student_id,
        "studentEmail": student_email,
        "timeSpentSeconds": 70,
        "isDelta": True,
        "proctoringDelta": {
            "tabSwitchCount": 1,
            "newViolation": {
                "type": "TAB_SWITCH",
                "timestamp": "2026-11-20T10:00:00Z",
                "details": "User switched application",
            },
        },
    }
    sync_res = client.post("/api/v1/contests/zap-grand-assessment-1/sync", json=proctoring_delta)
    assert sync_res.status_code == 200

    resume_res = client.post(
        f"/api/v1/contests/zap-grand-assessment-1/start?student_id={student_id}&student_email={student_email}"
    )
    resume_data = resume_res.json()
    assert resume_data["proctoring"]["tabSwitchCount"] == 1
    assert len(resume_data["proctoring"]["violationsLog"]) == 1
    assert resume_data["proctoring"]["violationsLog"][0]["type"] == "TAB_SWITCH"
    # Ensure coding and MCQ state were NOT affected by proctoring delta
    assert resume_data["mcqAnswers"].get(q2_id) == "opt-B"
    assert resume_data["codingState"][code_q1_id]["code"]["python"] == "def solution(): return 42"


def test_auto_submit_on_timeout_preserves_and_evaluates_synced_backend_data():
    """Verifies that when time runs out and auto-submit occurs (even with partial/empty payload),
    the backend calculates scores based on whatever data was already synced in the database."""
    student_id = "cand-timeout-1"
    student_email = "timeout1@test.com"
    hdrs = _user_headers(user_id=student_id, email=student_email)

    # 1. Start contest session
    start_res = client.post(
        f"/api/v1/contests/zap-grand-assessment-1/start?student_id={student_id}&student_email={student_email}",
        headers=hdrs,
    )
    assert start_res.status_code == 200
    start_data = start_res.json()
    first_mcq = start_data["mcqQuestions"][0]
    q_id = first_mcq["id"]
    opt_id = first_mcq["options"][0]["id"]

    first_coding = start_data["codingQuestions"][0]
    code_qid = first_coding["id"]

    # 2. Candidate answers an MCQ and submits code
    save_submit(start_data, student_id, 0, "ACCEPTED", 5, 5)
    client.post(
        "/api/v1/contests/zap-grand-assessment-1/sync",
        json={
            "studentId": student_id,
            "studentEmail": student_email,
            "isDelta": True,
            "mcqDelta": {"questionId": q_id, "selectedOptionId": opt_id},
            "codingDelta": {
                "questionId": code_qid,
                "language": "python",
                "code": "print('hello')",
                "status": "ACCEPTED",
                "bestVerdict": "ACCEPTED",
                "passedTestCases": 5,
                "totalTestCases": 5,
                "passPercentage": 100.0,
            },
            "timeSpentSeconds": 120,
        },
        headers=hdrs,
    )

    # 3. Time expires! Auto-submit payload sends isAutoSubmitted=True and empty local answers
    auto_submit_payload = {
        "studentId": student_id,
        "studentEmail": student_email,
        "isAutoSubmitted": True,
        "timeSpentSeconds": 5400,  # 90 minutes
        "mcqAnswers": {},          # Client didn't send answers; backend MUST merge from DB
        "codingState": {},
    }
    submit_res = client.post(
        "/api/v1/contests/zap-grand-assessment-1/submit",
        json=auto_submit_payload,
        headers=hdrs,
    )
    assert submit_res.status_code == 200
    res_data = submit_res.json()

    assert res_data["isAutoSubmitted"] is True
    assert res_data["codingScore"] == 33.3  # 1 accepted problem out of 3 total = 33.3%
    assert res_data["codingProblemsAttempted"] == 1
    code_item = next(item for item in res_data["codingBreakdown"] if item["questionId"] == code_qid)
    assert code_item["score"] == 100.0
    assert code_item["status"] == "ACCEPTED"

    # Check breakdown matches synced MCQ
    mcq_item = next((item for item in res_data["mcqBreakdown"] if item["questionId"] == q_id), None)
    assert mcq_item is not None
    assert mcq_item["selectedOptionId"] == opt_id


def test_start_session_auto_finalizes_expired_contest():
    """Verifies that if a candidate reopens an expired session, the backend automatically
    calculates and finalizes their submission in the DB, returning alreadySubmitted=True."""
    student_id = "cand-expired-start"
    student_email = "expired_start@test.com"
    hdrs = _user_headers(user_id=student_id, email=student_email)

    # Start contest session
    start_res = client.post(
        f"/api/v1/contests/zap-grand-assessment-1/start?student_id={student_id}&student_email={student_email}",
        headers=hdrs,
    )
    assert start_res.status_code == 200
    start_data = start_res.json()
    q_id = start_data["mcqQuestions"][0]["id"]
    opt_id = start_data["mcqQuestions"][0]["options"][0]["id"]

    # Sync an answer
    client.post(
        "/api/v1/contests/zap-grand-assessment-1/sync",
        json={
            "studentId": student_id,
            "studentEmail": student_email,
            "isDelta": True,
            "mcqDelta": {"questionId": q_id, "selectedOptionId": opt_id},
        },
    )

    # Age the session in MongoDB to 2 hours ago (duration is 90 mins)
    from app.db.mongodb import get_database
    db = get_database()
    from datetime import datetime, timezone, timedelta
    past_time = (datetime.now(timezone.utc) - timedelta(minutes=120)).isoformat()
    db.contest_submissions.update_one(
        {"studentId": student_id},
        {"$set": {"startedAt": past_time}}
    )

    # Re-calling start must auto-finalize
    resume_res = client.post(
        f"/api/v1/contests/zap-grand-assessment-1/start?student_id={student_id}&student_email={student_email}",
        headers=hdrs,
    )
    assert resume_res.status_code == 200
    resume_data = resume_res.json()

    assert resume_data["alreadySubmitted"] is True
    assert resume_data["submission"] is not None
    assert resume_data["submission"]["isAutoSubmitted"] is True
    assert resume_data["submission"]["status"] == "SUBMITTED"


def test_sync_auto_finalizes_expired_session():
    """Verifies that if an expired session attempts to sync, the backend incorporates the final delta,
    finalizes the submission, and returns status: SUBMITTED with timeExpired: True."""
    student_id = "cand-expired-sync"
    student_email = "expired_sync@test.com"
    hdrs = _user_headers(user_id=student_id, email=student_email)

    start_res = client.post(
        f"/api/v1/contests/zap-grand-assessment-1/start?student_id={student_id}&student_email={student_email}",
        headers=hdrs,
    )
    assert start_res.status_code == 200
    start_data = start_res.json()
    q_id = start_data["mcqQuestions"][0]["id"]
    opt_id = start_data["mcqQuestions"][0]["options"][0]["id"]

    # Age session in MongoDB to 2 hours ago
    from app.db.mongodb import get_database
    db = get_database()
    from datetime import datetime, timezone, timedelta
    past_time = (datetime.now(timezone.utc) - timedelta(minutes=150)).isoformat()
    db.contest_submissions.update_one(
        {"studentId": student_id},
        {"$set": {"startedAt": past_time}}
    )

    # Calling sync on expired session
    sync_res = client.post(
        "/api/v1/contests/zap-grand-assessment-1/sync",
        json={
            "studentId": student_id,
            "studentEmail": student_email,
            "isDelta": True,
            "mcqDelta": {"questionId": q_id, "selectedOptionId": opt_id},
        },
        headers=hdrs,
    )
    assert sync_res.status_code == 200
    sync_data = sync_res.json()

    assert sync_data["status"] == "SUBMITTED"
    assert sync_data["alreadySubmitted"] is True
    assert sync_data["timeExpired"] is True
    assert sync_data["submission"] is not None
    assert sync_data["submission"]["isAutoSubmitted"] is True


def test_admin_submissions_and_analytics_auto_finalizes_expired_candidates():
    """Verifies that admin viewing candidate submissions or analytics automatically finalizes
    any abandoned/timed-out in-progress sessions so numbers and ranks are 100% accurate."""
    student_id = "cand-abandoned-expired"
    student_email = "abandoned@test.com"
    hdrs = _user_headers(user_id=student_id, email=student_email)

    start_res = client.post(
        f"/api/v1/contests/zap-grand-assessment-1/start?student_id={student_id}&student_email={student_email}",
        headers=hdrs,
    )
    assert start_res.status_code == 200

    # Age session in MongoDB to 3 hours ago
    from app.db.mongodb import get_database
    db = get_database()
    from datetime import datetime, timezone, timedelta
    past_time = (datetime.now(timezone.utc) - timedelta(minutes=180)).isoformat()
    db.contest_submissions.update_one(
        {"studentId": student_id},
        {"$set": {"startedAt": past_time}}
    )

    # Query candidate submissions list as admin
    headers = {"X-Admin-Email": "superadmin@zap.dev"}
    subs_res = client.get("/api/v1/contests/zap-grand-assessment-1/submissions", headers=headers)
    assert subs_res.status_code == 200
    subs_data = subs_res.json()

    cand = next((s for s in subs_data["submissions"] if s["studentId"] == student_id), None)
    assert cand is not None
    assert cand["status"] == "SUBMITTED"
    assert cand.get("isAutoSubmitted") is True


def test_contest_lifecycle_states_draft_published_archived():
    """Verifies admin can create/transition contests between DRAFT, PUBLISHED, and ARCHIVED,
    and student access/listing reflects the current state."""
    admin_headers = {"X-Admin-Email": "superadmin@zap.dev"}

    # 1. Admin creates a DRAFT contest
    create_res = client.post(
        "/api/v1/contests",
        headers=admin_headers,
        json={
            "title": "Lifecycle State Test Contest",
            "slug": "lifecycle-state-test-contest",
            "description": "Testing DRAFT -> PUBLISHED -> ARCHIVED transitions",
            "durationMinutes": 30,
            "hasMcq": True,
            "hasCoding": False,
            "mcqConfig": {
                "enabled": True,
                "mode": "RANDOM",
                "randomRules": [{"category": "DSA", "difficulty": "ALL", "count": 2}],
                "totalQuestions": 2,
                "pointsPerQuestion": 1,
            },
            "status": "DRAFT",
            "totalPoints": 2,
        },
    )
    assert create_res.status_code == 201
    contest_id = create_res.json()["id"]
    assert create_res.json()["status"] == "DRAFT"

    # 2. Listed under DRAFT, excluded from PUBLISHED
    draft_list = client.get("/api/v1/contests?status=DRAFT").json()
    assert any(c["id"] == contest_id for c in draft_list)
    pub_list = client.get("/api/v1/contests?status=PUBLISHED").json()
    assert not any(c["id"] == contest_id for c in pub_list)

    # 3. Student cannot start, sync, or submit a DRAFT contest
    assert client.post(
        f"/api/v1/contests/{contest_id}/start?student_id=cand-draft-1"
    ).status_code == 403
    assert client.post(
        f"/api/v1/contests/{contest_id}/sync",
        json={"studentId": "cand-draft-1", "timeSpentSeconds": 10},
    ).status_code == 403
    assert client.post(
        f"/api/v1/contests/{contest_id}/submit",
        json={"studentId": "cand-draft-1", "mcqAnswers": {}},
    ).status_code == 403

    # 4. Admin transitions state to PUBLISHED
    pub_res = client.put(
        f"/api/v1/contests/{contest_id}",
        headers=admin_headers,
        json={"status": "PUBLISHED"},
    )
    assert pub_res.status_code == 200
    assert pub_res.json()["status"] == "PUBLISHED"

    pub_list_after = client.get("/api/v1/contests?status=PUBLISHED").json()
    assert any(c["id"] == contest_id for c in pub_list_after)

    # 5. Student A starts & submits; Student B starts (stays IN_PROGRESS)
    assert client.post(
        f"/api/v1/contests/{contest_id}/start?student_id=cand-pub-submitted",
        headers=_user_headers(user_id="cand-pub-submitted"),
    ).status_code == 200
    assert client.post(
        f"/api/v1/contests/{contest_id}/submit",
        json={"studentId": "cand-pub-submitted", "mcqAnswers": {}},
        headers=_user_headers(user_id="cand-pub-submitted"),
    ).status_code == 200
    assert client.post(
        f"/api/v1/contests/{contest_id}/start?student_id=cand-pub-inprog",
        headers=_user_headers(user_id="cand-pub-inprog"),
    ).status_code == 200

    # 6. Admin transitions state to ARCHIVED
    arch_res = client.put(
        f"/api/v1/contests/{contest_id}",
        headers=admin_headers,
        json={"status": "ARCHIVED"},
    )
    assert arch_res.status_code == 200
    assert arch_res.json()["status"] == "ARCHIVED"

    arch_list = client.get("/api/v1/contests?status=ARCHIVED").json()
    assert any(c["id"] == contest_id for c in arch_list)
    pub_list_final = client.get("/api/v1/contests?status=PUBLISHED").json()
    assert not any(c["id"] == contest_id for c in pub_list_final)

    # 7. New student and unsubmitted student are blocked; already-submitted student can view results
    assert client.post(
        f"/api/v1/contests/{contest_id}/start?student_id=cand-arch-new",
        headers=_user_headers(user_id="cand-arch-new"),
    ).status_code == 403
    assert client.post(
        f"/api/v1/contests/{contest_id}/start?student_id=cand-pub-inprog",
        headers=_user_headers(user_id="cand-pub-inprog"),
    ).status_code == 403
    assert client.post(
        f"/api/v1/contests/{contest_id}/sync",
        json={"studentId": "cand-pub-inprog", "timeSpentSeconds": 20},
        headers=_user_headers(user_id="cand-pub-inprog"),
    ).status_code == 403
    assert client.post(
        f"/api/v1/contests/{contest_id}/submit",
        json={"studentId": "cand-arch-new", "mcqAnswers": {}},
        headers=_user_headers(user_id="cand-arch-new"),
    ).status_code == 403

    view_res = client.post(
        f"/api/v1/contests/{contest_id}/start?student_id=cand-pub-submitted",
        headers=_user_headers(user_id="cand-pub-submitted"),
    )
    assert view_res.status_code == 200
    assert view_res.json()["alreadySubmitted"] is True

    # Cleanup
    assert client.delete(f"/api/v1/contests/{contest_id}", headers=admin_headers).status_code == 204


def test_admin_edit_contest_full_payload_and_validation():
    """Verifies admin can edit an existing contest's details, sections, slug, and points."""
    admin_headers = {"X-Admin-Email": "superadmin@zap.dev"}

    # Create two contests so we can also verify slug collision handling on edit
    c1_res = client.post(
        "/api/v1/contests",
        headers=admin_headers,
        json={
            "title": "Editable Contest One",
            "slug": "editable-contest-one",
            "description": "Initial description",
            "durationMinutes": 60,
            "hasMcq": True,
            "hasCoding": False,
            "mcqConfig": {
                "enabled": True,
                "mode": "RANDOM",
                "randomRules": [{"category": "DSA", "difficulty": "ALL", "count": 5}],
                "totalQuestions": 5,
                "pointsPerQuestion": 2,
            },
            "status": "DRAFT",
            "totalPoints": 10,
        },
    )
    assert c1_res.status_code == 201
    c1_id = c1_res.json()["id"]

    c2_res = client.post(
        "/api/v1/contests",
        headers=admin_headers,
        json={
            "title": "Other Contest Slug Target",
            "slug": "other-contest-slug-target",
            "description": "Second contest",
            "durationMinutes": 45,
            "hasMcq": True,
            "hasCoding": False,
            "status": "DRAFT",
            "totalPoints": 5,
        },
    )
    assert c2_res.status_code == 201
    c2_id = c2_res.json()["id"]

    # Unauthenticated cannot edit
    unauth_res = TestClient(app).put(
        f"/api/v1/contests/{c1_id}",
        json={"title": "Hacked Title"},
    )
    assert unauth_res.status_code == 401

    # Invalid duration is rejected by Pydantic
    invalid_res = client.put(
        f"/api/v1/contests/{c1_id}",
        headers=admin_headers,
        json={"durationMinutes": 1},
    )
    assert invalid_res.status_code == 422

    # Admin updates c1: title, slug (with spaces -> slugified), description, duration, sections, totalPoints, status
    edit_res = client.put(
        f"/api/v1/contests/{c1_id}",
        headers=admin_headers,
        json={
            "title": "Editable Contest One Updated",
            "slug": "Editable Contest One Updated",
            "description": "Updated instructions and syllabus",
            "durationMinutes": 120,
            "hasMcq": True,
            "hasCoding": True,
            "mcqConfig": {
                "enabled": True,
                "mode": "MANUAL",
                "questionIds": ["mcq-1", "mcq-2"],
                "randomRules": [],
                "totalQuestions": 2,
                "pointsPerQuestion": 3,
            },
            "codingConfig": {
                "enabled": True,
                "mode": "RANDOM",
                "questionIds": [],
                "randomRules": [{"difficulty": "MEDIUM", "tag": "ALL", "count": 2}],
                "totalQuestions": 2,
                "pointsPerQuestion": 15,
            },
            "status": "PUBLISHED",
            "totalPoints": 36,
        },
    )
    assert edit_res.status_code == 200
    updated = edit_res.json()
    assert updated["id"] == c1_id
    assert updated["title"] == "Editable Contest One Updated"
    assert updated["slug"] == "editable-contest-one-updated"
    assert updated["description"] == "Updated instructions and syllabus"
    assert updated["durationMinutes"] == 120
    assert updated["hasCoding"] is True
    assert updated["mcqConfig"]["mode"] == "MANUAL"
    assert updated["mcqConfig"]["questionIds"] == ["mcq-1", "mcq-2"]
    assert updated["codingConfig"]["totalQuestions"] == 2
    assert updated["totalPoints"] == 36
    assert updated["status"] == "PUBLISHED"

    # Editing slug to collide with c2's slug automatically disambiguates instead of overwriting
    collide_res = client.put(
        f"/api/v1/contests/{c1_id}",
        headers=admin_headers,
        json={"slug": "other-contest-slug-target"},
    )
    assert collide_res.status_code == 200
    assert collide_res.json()["slug"].startswith("other-contest-slug-target-")
    assert collide_res.json()["slug"] != "other-contest-slug-target"

    # Editing unknown contest returns 404
    missing_res = client.put(
        "/api/v1/contests/nonexistent-contest-xyz",
        headers=admin_headers,
        json={"title": "Missing Contest"},
    )
    assert missing_res.status_code == 404

    # Cleanup
    assert client.delete(f"/api/v1/contests/{c1_id}", headers=admin_headers).status_code == 204
    assert client.delete(f"/api/v1/contests/{c2_id}", headers=admin_headers).status_code == 204


def test_per_contest_proctoring_config_and_session_immutability():
    """Verifies per-contest proctoring configuration defaults, updates, and session-level
    immutability so mid-contest admin changes do not alter already-started candidate sessions.
    """
    admin_headers = {"X-Admin-Email": "alendnl@gmail.com"}

    # 1. Creating a contest without proctoringConfig defaults all 3 controls to True
    default_res = client.post(
        "/api/v1/contests",
        headers=admin_headers,
        json={
            "title": "Proctor Default Contest",
            "slug": "proctor-default-contest",
            "description": "Default proctoring check",
            "durationMinutes": 45,
            "hasMcq": False,
            "hasCoding": False,
            "status": "PUBLISHED",
            "totalPoints": 0,
        },
    )
    assert default_res.status_code == 201
    default_contest = default_res.json()
    assert default_contest["proctoringConfig"] == {
        "tabSwitchEnabled": True,
        "copyPasteInterceptionEnabled": True,
        "fullscreenExitEnabled": True,
        "onScreenKeyboardEnabled": False,
        "syntaxHelperEnabled": False,
    }

    # 2. Creating a second contest with custom proctoringConfig only affects that contest
    custom_res = client.post(
        "/api/v1/contests",
        headers=admin_headers,
        json={
            "title": "Proctor Custom Contest",
            "slug": "proctor-custom-contest",
            "description": "Custom proctoring check",
            "durationMinutes": 45,
            "hasMcq": False,
            "hasCoding": False,
            "proctoringConfig": {
                "tabSwitchEnabled": False,
                "copyPasteInterceptionEnabled": True,
                "fullscreenExitEnabled": False,
                "onScreenKeyboardEnabled": True,
                "syntaxHelperEnabled": True,
            },
            "status": "PUBLISHED",
            "totalPoints": 0,
        },
    )
    assert custom_res.status_code == 201
    custom_contest = custom_res.json()
    custom_id = custom_contest["id"]
    assert custom_contest["proctoringConfig"] == {
        "tabSwitchEnabled": False,
        "copyPasteInterceptionEnabled": True,
        "fullscreenExitEnabled": False,
        "onScreenKeyboardEnabled": True,
        "syntaxHelperEnabled": True,
    }

    # Verify default contest remained untouched
    check_default = client.get(f"/api/v1/contests/{default_contest['id']}").json()
    assert check_default["proctoringConfig"]["tabSwitchEnabled"] is True

    # 3. Student A starts the custom contest -> receives the initial proctoringConfig
    start_a = client.post(
        f"/api/v1/contests/{custom_id}/start?student_id=proc-student-a&student_email=proca@test.edu"
    )
    assert start_a.status_code == 200
    start_a_data = start_a.json()
    assert start_a_data["proctoringConfig"] == {
        "tabSwitchEnabled": False,
        "copyPasteInterceptionEnabled": True,
        "fullscreenExitEnabled": False,
        "onScreenKeyboardEnabled": True,
        "syntaxHelperEnabled": True,
    }
    assert start_a_data["contest"]["proctoringConfig"] == start_a_data["proctoringConfig"]

    # 4. Admin updates custom contest's proctoringConfig mid-contest
    update_res = client.put(
        f"/api/v1/contests/{custom_id}",
        headers=admin_headers,
        json={
            "proctoringConfig": {
                "tabSwitchEnabled": True,
                "copyPasteInterceptionEnabled": False,
                "fullscreenExitEnabled": True,
            }
        },
    )
    assert update_res.status_code == 200
    assert update_res.json()["proctoringConfig"] == {
        "tabSwitchEnabled": True,
        "copyPasteInterceptionEnabled": False,
        "fullscreenExitEnabled": True,
        "onScreenKeyboardEnabled": False,
        "syntaxHelperEnabled": False,
    }

    # 5. Student A resumes -> still locked to the rules from when they started
    resume_a = client.post(
        f"/api/v1/contests/{custom_id}/start?student_id=proc-student-a&student_email=proca@test.edu"
    )
    assert resume_a.status_code == 200
    resume_a_data = resume_a.json()
    assert resume_a_data["proctoringConfig"] == {
        "tabSwitchEnabled": False,
        "copyPasteInterceptionEnabled": True,
        "fullscreenExitEnabled": False,
        "onScreenKeyboardEnabled": True,
        "syntaxHelperEnabled": True,
    }
    assert resume_a_data["contest"]["proctoringConfig"] == resume_a_data["proctoringConfig"]

    # 6. Student B starts fresh -> receives the updated proctoringConfig
    start_b = client.post(
        f"/api/v1/contests/{custom_id}/start?student_id=proc-student-b&student_email=procb@test.edu",
        headers=_user_headers(user_id="proc-student-b", email="procb@test.edu"),
    )
    assert start_b.status_code == 200
    assert start_b.json()["proctoringConfig"] == {
        "tabSwitchEnabled": True,
        "copyPasteInterceptionEnabled": False,
        "fullscreenExitEnabled": True,
        "onScreenKeyboardEnabled": False,
        "syntaxHelperEnabled": False,
    }

    # Cleanup
    assert client.delete(f"/api/v1/contests/{default_contest['id']}", headers=admin_headers).status_code == 204
    assert client.delete(f"/api/v1/contests/{custom_id}", headers=admin_headers).status_code == 204


def test_contest_additive_summary_coding_limits_server_now_and_mcq_review():
    admin_headers = {"X-Admin-Email": "superadmin@zap.dev"}

    # Create a coding question with custom supportedLanguages and executionLimits
    q_res = client.post("/api/v1/questions", json={
        "slug": "contest-custom-limits-q",
        "title": "Custom Limits Problem",
        "difficulty": "HARD",
        "statement": "Solve with custom limits.",
        "supportedLanguages": ["python", "cpp"],
        "executionLimits": {"timeMs": 3500, "memoryMb": 512, "outputKb": 2048},
        "testCases": [{"visibility": "PUBLIC", "input": "1", "expectedOutput": "1", "enabled": True}],
    })
    assert q_res.status_code == 201
    coding_q_id = q_res.json()["id"]

    # Create an MCQ with codeSnippet, codeLanguage, imageUrl
    mcq_res = client.post("/api/v1/mcq/questions", json={
        "title": "Code + Image MCQ",
        "category": "DSA",
        "difficulty": "MEDIUM",
        "questionType": "code",
        "statement": "What does this snippet output?",
        "codeSnippet": "print(2 + 2)",
        "codeLanguage": "python",
        "imageUrl": "https://cdn.example.com/diagram.png",
        "options": [
            {"id": "opt-a", "type": "text", "text": "3", "isCorrect": False},
            {"id": "opt-b", "type": "text", "text": "4", "isCorrect": True},
        ],
        "points": 2,
    })
    assert mcq_res.status_code == 201
    mcq_q_id = mcq_res.json()["id"]

    # Create contest with startTime, endTime, proctoringConfig, MANUAL mcq & coding
    c_res = client.post("/api/v1/contests", headers=admin_headers, json={
        "title": "Additive Fields Contest",
        "slug": "additive-fields-contest",
        "description": "Test summary, coding limits, serverNow, and MCQ review fields",
        "durationMinutes": 60,
        "startTime": "2026-12-01T09:00:00Z",
        "endTime": "2026-12-30T18:00:00Z",
        "hasMcq": True,
        "hasCoding": True,
        "mcqConfig": {
            "enabled": True,
            "mode": "MANUAL",
            "questionIds": [mcq_q_id],
            "totalQuestions": 1,
            "pointsPerQuestion": 2,
        },
        "codingConfig": {
            "enabled": True,
            "mode": "MANUAL",
            "questionIds": [coding_q_id],
            "totalQuestions": 1,
            "pointsPerQuestion": 10,
        },
        "proctoringConfig": {
            "tabSwitchEnabled": True,
            "copyPasteInterceptionEnabled": False,
            "fullscreenExitEnabled": True,
            "onScreenKeyboardEnabled": False,
        },
        "status": "PUBLISHED",
        "totalPoints": 12,
    })
    assert c_res.status_code == 201
    contest_id = c_res.json()["id"]

    # 1. Verify ContestSummary fields in list_contests
    list_res = client.get("/api/v1/contests?summary=true")
    assert list_res.status_code == 200
    summary = next(c for c in list_res.json() if c["id"] == contest_id)
    assert summary["startTime"].startswith("2026-12-01T09:00:00")
    assert summary["endTime"].startswith("2026-12-30T18:00:00")
    assert summary["proctoringConfig"]["copyPasteInterceptionEnabled"] is False
    assert summary["mcqMode"] == "MANUAL"
    assert summary["codingMode"] == "MANUAL"

    # 2. Verify ContestStartResponse.serverNow + ContestCodingQuestion limits/languages
    start_res = client.post(
        f"/api/v1/contests/{contest_id}/start?student_id=cand-add-1&student_email=add1@test.edu"
    )
    assert start_res.status_code == 200
    start_data = start_res.json()
    assert start_data["serverNow"] is not None
    assert len(start_data["codingQuestions"]) == 1
    cq = start_data["codingQuestions"][0]
    assert cq["supportedLanguages"] == ["python", "cpp"]
    assert cq["executionLimits"] == {"timeMs": 3500, "memoryMb": 512, "outputKb": 2048}

    # Resume also returns serverNow
    resume_res = client.post(
        f"/api/v1/contests/{contest_id}/start?student_id=cand-add-1&student_email=add1@test.edu"
    )
    assert resume_res.status_code == 200
    assert resume_res.json()["serverNow"] is not None

    # 3. Verify MCQReviewItem enrichment on submit (selecting wrong option "opt-a")
    sub_res = client.post(f"/api/v1/contests/{contest_id}/submit", json={
        "studentId": "cand-add-1",
        "studentEmail": "add1@test.edu",
        "mcqAnswers": {mcq_q_id: "opt-a"},
        "codingState": {
            coding_q_id: {
                "code": {"cpp": "int main(){return 0;}"},
                "lastLanguage": "cpp",
                "status": "ACCEPTED",
                "bestVerdict": "ACCEPTED",
                "passedTestCases": 1,
                "totalTestCases": 1,
                "passPercentage": 100.0,
            }
        },
        "timeSpentSeconds": 120,
    })
    assert sub_res.status_code == 200
    sub_data = sub_res.json()
    assert len(sub_data["mcqBreakdown"]) == 1
    rev = sub_data["mcqBreakdown"][0]
    assert rev["codeSnippet"] == "print(2 + 2)"
    assert rev["codeLanguage"] == "python"
    assert rev["imageUrl"] == "https://cdn.example.com/diagram.png"
    assert rev["selectedOptionId"] == "opt-a"
    assert rev["selectedOptionLabel"] == "A"
    assert rev["selectedOptionText"] == "3"
    assert rev["correctOptionId"] == "opt-b"
    assert rev["correctOptionLabel"] == "B"
    assert rev["correctOptionText"] == "4"
    assert rev["isCorrect"] is False

    # Post-submit start also sets serverNow
    post_start = client.post(
        f"/api/v1/contests/{contest_id}/start?student_id=cand-add-1&student_email=add1@test.edu"
    )
    assert post_start.status_code == 200
    assert post_start.json()["alreadySubmitted"] is True
    assert post_start.json()["serverNow"] is not None

    client.delete(f"/api/v1/contests/{contest_id}", headers=admin_headers)
    client.delete(f"/api/v1/mcq/questions/{mcq_q_id}")
    client.delete(f"/api/v1/questions/{coding_q_id}")


def test_contest_submissions_integrity_infractions_sort_rank_and_languages_used():
    admin_headers = {"X-Admin-Email": "superadmin@zap.dev"}

    # Grab two coding questions + one MCQ
    qs = client.get("/api/v1/questions?summary=true").json()
    q1_id, q2_id = qs[0]["id"], qs[1]["id"]

    c_res = client.post("/api/v1/contests", headers=admin_headers, json={
        "title": "Integrity & Languages Contest",
        "slug": "integrity-languages-contest",
        "description": "Verify integrity filter, infractions_desc sum sort, rank, and languagesUsed",
        "durationMinutes": 60,
        "hasMcq": False,
        "hasCoding": True,
        "codingConfig": {
            "enabled": True,
            "mode": "MANUAL",
            "questionIds": [q1_id, q2_id],
            "totalQuestions": 2,
            "pointsPerQuestion": 10,
        },
        "status": "PUBLISHED",
        "totalPoints": 20,
    })
    assert c_res.status_code == 201
    contest_id = c_res.json()["id"]

    # Candidate A: Score 100%, 0 infractions (CLEAN), uses python on q1, java on q2
    # Candidate B: Score 50%, 3 tab switches + 0 copy + 0 fs = 3 infractions (FLAGGED), uses cpp on q1, q2 UNATTEMPTED
    # Candidate C: Score 0%, 0 tab switches + 5 copy + 1 fs = 6 infractions (FLAGGED), uses node on q1, q2 UNATTEMPTED
    candidates = [
        (
            "cand-a",
            "a@test.edu",
            "Candidate A",
            {
                q1_id: {"code": {"python": "print(1)"}, "lastLanguage": "python", "status": "ACCEPTED", "bestVerdict": "ACCEPTED", "passedTestCases": 1, "totalTestCases": 1},
                q2_id: {"code": {"java": "class Solution{}"}, "lastLanguage": "java", "status": "ACCEPTED", "bestVerdict": "ACCEPTED", "passedTestCases": 1, "totalTestCases": 1},
            },
            {"tabSwitchCount": 0, "copyPasteAttempts": 0, "fullscreenExitCount": 0, "violationsLog": []},
            100,
        ),
        (
            "cand-b",
            "b@test.edu",
            "Candidate B",
            {
                q1_id: {"code": {"cpp": "int main(){}"}, "lastLanguage": "cpp", "status": "ACCEPTED", "bestVerdict": "ACCEPTED", "passedTestCases": 1, "totalTestCases": 1},
                q2_id: {"code": {}, "lastLanguage": "python", "status": "UNATTEMPTED", "passedTestCases": 0, "totalTestCases": 0},
            },
            {"tabSwitchCount": 3, "copyPasteAttempts": 0, "fullscreenExitCount": 0, "violationsLog": []},
            200,
        ),
        (
            "cand-c",
            "c@test.edu",
            "Candidate C",
            {
                q1_id: {"code": {"node": "console.log(1)"}, "lastLanguage": "node", "status": "SUBMITTED", "bestVerdict": "WRONG_ANSWER", "passedTestCases": 0, "totalTestCases": 1},
                q2_id: {"code": {}, "lastLanguage": "python", "status": "UNATTEMPTED", "passedTestCases": 0, "totalTestCases": 0},
            },
            {"tabSwitchCount": 0, "copyPasteAttempts": 5, "fullscreenExitCount": 1, "violationsLog": []},
            300,
        ),
    ]

    for sid, semail, sname, cstate, proc, tspent in candidates:
        c_hdrs = _user_headers(user_id=sid, email=semail, name=sname)
        assert client.post(
            f"/api/v1/contests/{contest_id}/start?student_id={sid}&student_email={semail}&student_name={sname}",
            headers=c_hdrs,
        ).status_code == 200
        assert client.post(
            f"/api/v1/contests/{contest_id}/submit",
            json={
                "studentId": sid,
                "studentEmail": semail,
                "studentName": sname,
                "mcqAnswers": {},
                "codingState": cstate,
                "proctoring": proc,
                "timeSpentSeconds": tspent,
            },
            headers=c_hdrs,
        ).status_code == 200

    # 1. Default rank_asc across pagination
    page1 = client.get(
        f"/api/v1/contests/{contest_id}/submissions?page=1&limit=2&sort_by=rank_asc",
        headers=admin_headers,
    ).json()
    assert page1["totalSubmissions"] == 3
    assert [(s["studentId"], s["rank"]) for s in page1["submissions"]] == [("cand-a", 1), ("cand-b", 2)]

    page2 = client.get(
        f"/api/v1/contests/{contest_id}/submissions?page=2&limit=2&sort_by=rank_asc",
        headers=admin_headers,
    ).json()
    assert [(s["studentId"], s["rank"]) for s in page2["submissions"]] == [("cand-c", 3)]

    # 2. sort_by=infractions_desc sorts by total sum (6 > 3 > 0) and preserves true score rank!
    inf_sorted = client.get(
        f"/api/v1/contests/{contest_id}/submissions?sort_by=infractions_desc",
        headers=admin_headers,
    ).json()
    assert [(s["studentId"], s["rank"]) for s in inf_sorted["submissions"]] == [
        ("cand-c", 3),
        ("cand-b", 2),
        ("cand-a", 1),
    ]

    # 3. integrity=CLEAN filter
    clean_res = client.get(
        f"/api/v1/contests/{contest_id}/submissions?integrity=CLEAN",
        headers=admin_headers,
    ).json()
    assert clean_res["totalSubmissions"] == 1
    assert [(s["studentId"], s["rank"]) for s in clean_res["submissions"]] == [("cand-a", 1)]

    # 4. integrity=FLAGGED + infractions_desc on /analytics
    analytics_flagged = client.get(
        f"/api/v1/contests/{contest_id}/analytics?integrity=FLAGGED&sort_by=infractions_desc",
        headers=admin_headers,
    ).json()
    assert analytics_flagged["totalSubmissions"] == 2
    assert [(s["studentId"], s["rank"]) for s in analytics_flagged["submissions"]] == [
        ("cand-c", 3),
        ("cand-b", 2),
    ]

    # 5. ProblemAcceptanceStat.languagesUsed populated from codingState (and excludes UNATTEMPTED)
    probs_by_id = {p["questionId"]: p for p in analytics_flagged["codingStats"]["problems"]}
    assert probs_by_id[q1_id]["languagesUsed"] == {"python": 1, "cpp": 1, "node": 1}
    assert probs_by_id[q2_id]["languagesUsed"] == {"java": 1}

    client.delete(f"/api/v1/contests/{contest_id}", headers=admin_headers)


def test_contest_hidden_only_coding_scoring_and_question_timestamps():
    from app.db.mongodb import get_database
    from app.submissions.models import Submission

    admin_headers = {"X-Admin-Email": "superadmin@zap.dev"}
    contest_id = "hidden-score-ts-contest"
    client.delete(f"/api/v1/contests/{contest_id}", headers=admin_headers)

    q_list = client.get("/api/v1/questions?summary=true").json()
    q1_id = q_list[0]["id"]
    q2_id = q_list[1]["id"]

    mcq_list = client.get("/api/v1/mcq/questions?limit=5", headers=admin_headers).json()
    m1_id = mcq_list[0]["id"]
    m2_id = mcq_list[1]["id"]

    create_payload = {
        "id": contest_id,
        "slug": contest_id,
        "title": "Hidden Test Scoring & Timestamp Contest",
        "description": "Tests hidden-only scoring and per-question submission timestamps.",
        "durationMinutes": 60,
        "status": "PUBLISHED",
        "hasMcq": True,
        "hasCoding": True,
        "mcqConfig": {"enabled": True, "totalQuestions": 2, "questionIds": [m1_id, m2_id]},
        "codingConfig": {"enabled": True, "totalQuestions": 2, "questionIds": [q1_id, q2_id]},
    }
    res = client.post("/api/v1/contests", json=create_payload, headers=admin_headers)
    assert res.status_code == 201, res.text
    saved_contest_id = res.json()["id"]

    student_id = "student-hidden-ts"
    student_email = "hidden.ts@college.edu"

    # Two submissions, saved after the start:
    # q1: 2 PUBLIC passed + 4 HIDDEN (1 passed, 3 failed) -> total 6, passed 3 in tests, but hidden-only = 1/4 = 25.0%
    # q2: 2 PUBLIC passed + 2 HIDDEN (0 passed, 2 failed) -> total 4, passed 2 in tests, but hidden-only = 0/2 = 0.0%
    sub_1_id = "sub-hidden-partial-1"
    sub_2_id = "sub-hidden-zero-2"
    def make_submits():
        return [
            Submission(**{
                "id": sub_1_id,
                "userId": student_id,
                "contestId": saved_contest_id,
                "questionId": q1_id,
                "language": "python",
                "mode": "SUBMIT",
                "sourceCode": "print(1)",
                "status": "COMPLETED",
                "verdict": "WRONG_ANSWER",
                "tests": {"total": 6, "passed": 3, "failed": 3},
                "testResults": [
                    {"id": "pub-1", "visibility": "PUBLIC", "passed": True, "status": "PASSED"},
                    {"id": "pub-2", "visibility": "PUBLIC", "passed": True, "status": "PASSED"},
                    {"id": "hid-1", "visibility": "HIDDEN", "passed": True, "status": "PASSED"},
                    {"id": "hid-2", "visibility": "HIDDEN", "passed": False, "status": "FAILED"},
                    {"id": "hid-3", "visibility": "HIDDEN", "passed": False, "status": "FAILED"},
                    {"id": "hid-4", "visibility": "HIDDEN", "passed": False, "status": "FAILED"},
                ],
                "submittedAt": "2026-12-07T10:15:00+00:00",
            }),
            Submission(**{
                "id": sub_2_id,
                "userId": student_id,
                "contestId": saved_contest_id,
                "questionId": q2_id,
                "language": "python",
                "mode": "SUBMIT",
                "sourceCode": "print(0)",
                "status": "COMPLETED",
                "verdict": "WRONG_ANSWER",
                "tests": {"total": 4, "passed": 2, "failed": 2},
                "testResults": [
                    {"id": "pub-1", "visibility": "PUBLIC", "passed": True, "status": "PASSED"},
                    {"id": "pub-2", "visibility": "PUBLIC", "passed": True, "status": "PASSED"},
                    {"id": "hid-1", "visibility": "HIDDEN", "passed": False, "status": "FAILED"},
                    {"id": "hid-2", "visibility": "HIDDEN", "passed": False, "status": "FAILED"},
                ],
                "submittedAt": "2026-12-07T10:25:00+00:00",
            }),
        ]

    try:
        # 1. Start session
        s_hdrs = _user_headers(user_id=student_id, email=student_email)
        start_res = client.post(
            f"/api/v1/contests/{contest_id}/start?student_id={student_id}&student_email={student_email}",
            headers=s_hdrs,
        )
        assert start_res.status_code == 200
        for submit in make_submits():
            get_database().submissions.insert_one({**submit.model_dump(mode="json"), "_id": submit.id})
        started_mcqs = {q["id"]: q for q in start_res.json()["mcqQuestions"]}
        m1_opt = started_mcqs[m1_id]["options"][0]["id"]
        m2_opt = started_mcqs[m2_id]["options"][0]["id"]

        # 2. Sync MCQ1 with explicit submittedAt timestamp
        m1_ts = "2026-12-07T10:05:30+00:00"
        sync_res = client.post(
            f"/api/v1/contests/{contest_id}/sync",
            json={
                "studentId": student_id,
                "studentEmail": student_email,
                "isDelta": True,
                "mcqDelta": {"questionId": m1_id, "selectedOptionId": m1_opt, "submittedAt": m1_ts},
            },
            headers=s_hdrs,
        )
        assert sync_res.status_code == 200

        # 3. Resume session and verify mcqSubmittedAt is preserved
        resume_res = client.post(
            f"/api/v1/contests/{contest_id}/start?student_id={student_id}&student_email={student_email}",
            headers=s_hdrs,
        )
        assert resume_res.status_code == 200
        assert resume_res.json()["mcqSubmittedAt"] == {m1_id: m1_ts}

        # 4. Submit contest (m2 submitted directly without explicit timestamp -> backend records now;
        #    codingSubmissions point to sub_1_id and sub_2_id)
        submit_res = client.post(
            f"/api/v1/contests/{contest_id}/submit",
            json={
                "studentId": student_id,
                "studentEmail": student_email,
                "mcqAnswers": {m1_id: m1_opt, m2_id: m2_opt},
                "codingSubmissions": {q1_id: sub_1_id, q2_id: sub_2_id},
                "timeSpentSeconds": 1800,
            },
            headers=s_hdrs,
        )
        assert submit_res.status_code == 200, submit_res.text
        data = submit_res.json()

        # Verify MCQ per-question submission timestamps
        mcq_by_id = {item["questionId"]: item for item in data["mcqBreakdown"]}
        assert mcq_by_id[m1_id]["submittedAt"] == m1_ts
        assert mcq_by_id[m2_id]["submittedAt"] is not None

        # Verify coding hidden-only scoring & timestamps
        coding_by_id = {item["questionId"]: item for item in data["codingBreakdown"]}
        c1 = coding_by_id[q1_id]
        assert c1["passedTestCases"] == 1
        assert c1["totalTestCases"] == 4
        assert c1["score"] == 25.0
        assert c1["percentage"] == 25.0
        assert c1["status"] == "PARTIAL"
        assert c1["submittedAt"] == "2026-12-07T10:15:00+00:00"

        c2 = coding_by_id[q2_id]
        assert c2["passedTestCases"] == 0
        assert c2["totalTestCases"] == 2
        assert c2["score"] == 0.0
        assert c2["percentage"] == 0.0
        assert c2["submittedAt"] == "2026-12-07T10:25:00+00:00"

        # Average coding score = (25.0 + 0.0) / 2 = 12.5
        assert data["codingScore"] == 12.5
    finally:
        client.delete(f"/api/v1/contests/{contest_id}", headers=admin_headers)


def test_random_coding_custom_pool_selection():
    """When CodingRandomRule.questionIds is provided, random sampling draws only from that pool."""
    admin_headers = {"X-Admin-Email": "superadmin@zap.dev"}
    q_list = client.get("/api/v1/questions?summary=true", headers=admin_headers).json()
    assert len(q_list) >= 2
    pool_ids = [q_list[0]["id"], q_list[1]["id"]]

    contest_id = "contest-random-pool-test"
    client.delete(f"/api/v1/contests/{contest_id}", headers=admin_headers)

    payload = {
        "title": "Random Custom Pool Contest",
        "slug": contest_id,
        "description": "Tests random coding selection from an admin-curated DB problem pool.",
        "durationMinutes": 45,
        "status": "PUBLISHED",
        "hasMcq": False,
        "hasCoding": True,
        "codingConfig": {
            "enabled": True,
            "mode": "RANDOM",
            "questionIds": [],
            "randomRules": [
                {"difficulty": "EASY", "tag": "ALL", "count": 1, "questionIds": pool_ids},
                {"difficulty": "MEDIUM", "tag": "ALL", "count": 0, "questionIds": []},
                {"difficulty": "HARD", "tag": "ALL", "count": 0, "questionIds": []},
            ],
            "totalQuestions": 1,
            "pointsPerQuestion": 100,
        },
    }

    created_id = None
    try:
        create_res = client.post("/api/v1/contests", json=payload, headers=admin_headers)
        assert create_res.status_code == 201, create_res.text
        created = create_res.json()
        created_id = created["id"]
        assert created["codingConfig"]["randomRules"][0]["questionIds"] == pool_ids

        enter_res = client.post(
            f"/api/v1/contests/{created_id}/start?student_id=student-random-pool&student_name=Pool+Tester",
        )
        assert enter_res.status_code == 200, enter_res.text
        session = enter_res.json()
        resolved_coding = session.get("codingQuestions") or []
        assert len(resolved_coding) == 1
        assert resolved_coding[0]["id"] in pool_ids
    finally:
        if created_id:
            client.delete(f"/api/v1/contests/{created_id}", headers=admin_headers)


def test_completed_contest_visibility_and_pool_reveal():
    """COMPLETED contests are only visible to students who submitted, and reveal pool only when enabled."""
    admin_headers = {"X-Admin-Email": "superadmin@zap.dev"}
    q_list_res = client.get("/api/v1/questions?status=PUBLISHED&summary=true")
    assert q_list_res.status_code == 200
    all_q = q_list_res.json()
    if len(all_q) < 2:
        return
    pool_ids = [q["id"] for q in all_q[:2]]

    payload = {
        "title": "Completed Pool Review Contest",
        "slug": "completed-pool-review-test",
        "description": "Verify COMPLETED visibility and pool reveal.",
        "durationMinutes": 60,
        "hasMcq": False,
        "hasCoding": True,
        "status": "PUBLISHED",
        "revealPoolAfterCompletion": True,
        "totalPoints": 100,
        "codingConfig": {
            "enabled": True,
            "mode": "RANDOM",
            "questionIds": [],
            "randomRules": [
                {"difficulty": "ALL", "tag": "ALL", "count": 1, "questionIds": pool_ids},
            ],
            "totalQuestions": 1,
            "pointsPerQuestion": 100,
        },
    }

    created_id = None
    try:
        create_res = client.post("/api/v1/contests", json=payload, headers=admin_headers)
        assert create_res.status_code == 201, create_res.text
        created_id = create_res.json()["id"]

        # Participant starts and submits while PUBLISHED
        s1_id = "participant-1"
        s1_email = "participant1@college.edu"
        s1_hdrs = _user_headers(user_id=s1_id, email=s1_email, name="P1")
        start_res = client.post(
            f"/api/v1/contests/{created_id}/start?student_id={s1_id}&student_email={s1_email}&student_name=P1",
            headers=s1_hdrs,
        )
        assert start_res.status_code == 200
        sub_res = client.post(
            f"/api/v1/contests/{created_id}/submit",
            json={"studentId": s1_id, "studentEmail": s1_email, "mcqAnswers": {}, "timeSpentSeconds": 10},
            headers=s1_hdrs,
        )
        assert sub_res.status_code == 200

        # Admin marks contest as COMPLETED
        upd_res = client.put(
            f"/api/v1/contests/{created_id}",
            json={"status": "COMPLETED", "revealPoolAfterCompletion": True},
            headers=admin_headers,
        )
        assert upd_res.status_code == 200

        # Participant sees COMPLETED contest in list and receives full pool on start
        p_list = client.get(
            f"/api/v1/contests?status=PUBLISHED,COMPLETED&summary=true&student_id={s1_id}&student_email={s1_email}",
            headers=s1_hdrs,
        )
        assert p_list.status_code == 200
        assert any(c["id"] == created_id for c in p_list.json())

        p_start = client.post(
            f"/api/v1/contests/{created_id}/start?student_id={s1_id}&student_email={s1_email}",
            headers=s1_hdrs,
        )
        assert p_start.status_code == 200
        p_data = p_start.json()
        assert p_data["alreadySubmitted"] is True
        assert {q["id"] for q in p_data["codingQuestionPool"]} == set(pool_ids)

        # Non-participant does NOT see COMPLETED contest and is blocked on start
        other_list = client.get(
            "/api/v1/contests?status=PUBLISHED,COMPLETED&summary=true&student_id=non-participant&student_email=other@college.edu"
        )
        assert other_list.status_code == 200
        assert all(c["id"] != created_id for c in other_list.json())

        other_start = client.post(
            f"/api/v1/contests/{created_id}/start?student_id=non-participant&student_email=other@college.edu"
        )
        assert other_start.status_code == 403
    finally:
        if created_id:
            client.delete(f"/api/v1/contests/{created_id}", headers=admin_headers)


def test_contest_target_college_visibility_and_access():
    """College-restricted contests are visible & enterable only by students of that college (and admins)."""
    from app.db.mongodb import get_database

    admin_headers = {"X-Admin-Email": "superadmin@zap.dev"}
    db = get_database()
    db.users.insert_many([
        {
            "id": "stu-karpagam",
            "email": "karpagam@student.edu",
            "name": "Karpagam Student",
            "collegeName": "Karpagam College of Engineering",
        },
        {
            "id": "stu-sona",
            "email": "sona@student.edu",
            "name": "Sona Student",
            "collegeName": "Sona College of Technology",
        },
    ])

    q_list_res = client.get("/api/v1/questions?status=PUBLISHED&summary=true")
    assert q_list_res.status_code == 200
    all_q = q_list_res.json()
    q_ids = [q["id"] for q in all_q[:1]]

    payload = {
        "title": "Karpagam Campus Drive 2026",
        "slug": "karpagam-campus-drive-2026",
        "description": "Exclusive assessment for Karpagam students.",
        "durationMinutes": 60,
        "hasMcq": False,
        "hasCoding": True,
        "status": "PUBLISHED",
        "targetCollege": "  Karpagam College of Engineering  ",
        "totalPoints": 100,
        "codingConfig": {
            "enabled": True,
            "mode": "MANUAL",
            "questionIds": q_ids,
            "randomRules": [],
            "totalQuestions": len(q_ids),
            "pointsPerQuestion": 100,
        },
    }

    created_id = None
    try:
        create_res = client.post("/api/v1/contests", json=payload, headers=admin_headers)
        assert create_res.status_code == 201, create_res.text
        created = create_res.json()
        created_id = created["id"]
        assert created["targetCollege"] == "Karpagam College of Engineering"

        # 1. Admin without student context sees the college-restricted contest
        admin_list = client.get("/api/v1/contests?summary=true", headers=admin_headers)
        assert admin_list.status_code == 200
        matching_admin = [c for c in admin_list.json() if c["id"] == created_id]
        assert len(matching_admin) == 1
        assert matching_admin[0]["targetCollege"] == "Karpagam College of Engineering"

        # 2. Other student without matching college does NOT see college-restricted contest
        anon_hdrs = _user_headers(user_id="stu-other-college", email="othercollege@student.edu", college="Other College")
        anon_list = client.get("/api/v1/contests?status=PUBLISHED&summary=true", headers=anon_hdrs)
        assert anon_list.status_code == 200
        assert all(c["id"] != created_id for c in anon_list.json())

        # 3. Sona student does NOT see Karpagam contest (even if student_college param omitted, resolved from db.users)
        sona_hdrs = _user_headers(user_id="stu-sona", email="sona@student.edu", college="Sona College")
        sona_list = client.get(
            "/api/v1/contests?status=PUBLISHED&summary=true&student_id=stu-sona&student_email=sona@student.edu",
            headers=sona_hdrs,
        )
        assert sona_list.status_code == 200
        assert all(c["id"] != created_id for c in sona_list.json())

        # 4. Karpagam student DOES see Karpagam contest
        karpagam_hdrs = _user_headers(user_id="stu-karpagam", email="karpagam@student.edu", college="Karpagam College of Engineering")
        karpagam_list = client.get(
            "/api/v1/contests?status=PUBLISHED&summary=true&student_id=stu-karpagam&student_email=karpagam@student.edu",
            headers=karpagam_hdrs,
        )
        assert karpagam_list.status_code == 200
        assert any(c["id"] == created_id for c in karpagam_list.json())

        # 5. Case-insensitive query param fallback works when user is not in db.users
        case_list = client.get(
            "/api/v1/contests?status=PUBLISHED&summary=true&student_college=karpagam%20college%20of%20engineering"
        )
        assert case_list.status_code == 200
        assert any(c["id"] == created_id for c in case_list.json())

        # 6. Sona student & other-college student are blocked (403) from starting the contest
        sona_start = client.post(
            f"/api/v1/contests/{created_id}/start?student_id=stu-sona&student_email=sona@student.edu",
            headers=sona_hdrs,
        )
        assert sona_start.status_code == 403

        anon_start = client.post(f"/api/v1/contests/{created_id}/start", headers=anon_hdrs)
        assert anon_start.status_code == 403

        # 7. Karpagam student CAN start the contest
        karpagam_start = client.post(
            f"/api/v1/contests/{created_id}/start?student_id=stu-karpagam&student_email=karpagam@student.edu",
            headers=karpagam_hdrs,
        )
        assert karpagam_start.status_code == 200

        # 8. Admin clears targetCollege back to None ("All Colleges") -> visible to Sona student too
        clear_res = client.put(
            f"/api/v1/contests/{created_id}",
            json={"targetCollege": None},
            headers=admin_headers,
        )
        assert clear_res.status_code == 200
        assert clear_res.json()["targetCollege"] is None

        sona_list_after = client.get(
            "/api/v1/contests?status=PUBLISHED&summary=true&student_id=stu-sona&student_email=sona@student.edu",
            headers=sona_hdrs,
        )
        assert sona_list_after.status_code == 200
        assert any(c["id"] == created_id for c in sona_list_after.json())
    finally:
        if created_id:
            client.delete(f"/api/v1/contests/{created_id}", headers=admin_headers)


def test_contest_target_emails_visibility_and_access():
    """Email-restricted contests are visible & enterable only by invited email IDs (and admins)."""
    admin_headers = {"X-Admin-Email": "superadmin@zap.dev"}
    q_list_res = client.get("/api/v1/questions?status=PUBLISHED&summary=true")
    assert q_list_res.status_code == 200
    q_ids = [q["id"] for q in q_list_res.json()[:1]]

    payload = {
        "title": "Invite Only Assessment 2026",
        "slug": "invite-only-assessment-2026",
        "description": "Restricted to specific invited email addresses.",
        "durationMinutes": 45,
        "hasMcq": False,
        "hasCoding": True,
        "status": "PUBLISHED",
        "targetEmails": ["  Alice@College.EDU ", "bob@gmail.com", "alice@college.edu"],
        "totalPoints": 100,
        "codingConfig": {
            "enabled": True,
            "mode": "MANUAL",
            "questionIds": q_ids,
            "randomRules": [],
            "totalQuestions": len(q_ids),
            "pointsPerQuestion": 100,
        },
    }

    created_id = None
    try:
        create_res = client.post("/api/v1/contests", json=payload, headers=admin_headers)
        assert create_res.status_code == 201, create_res.text
        created = create_res.json()
        created_id = created["id"]
        assert created["targetEmails"] == ["alice@college.edu", "bob@gmail.com"]

        # 1. Admin without student context sees the invite-only contest
        admin_list = client.get("/api/v1/contests?summary=true", headers=admin_headers)
        assert admin_list.status_code == 200
        matching_admin = [c for c in admin_list.json() if c["id"] == created_id]
        assert len(matching_admin) == 1
        assert matching_admin[0]["targetEmails"] == ["alice@college.edu", "bob@gmail.com"]

        # 2. Unlisted student does NOT see the contest
        unlisted_hdrs = _user_headers(user_id="stu-unlisted", email="unlisted@college.edu")
        anon_list = client.get("/api/v1/contests?status=PUBLISHED&summary=true", headers=unlisted_hdrs)
        assert anon_list.status_code == 200
        assert all(c["id"] != created_id for c in anon_list.json())

        # 3. Uninvited student does NOT see the contest and gets 403 on start
        charlie_hdrs = _user_headers(user_id="stu-charlie", email="charlie@college.edu")
        charlie_list = client.get(
            "/api/v1/contests?status=PUBLISHED&summary=true&student_id=stu-charlie&student_email=charlie@college.edu",
            headers=charlie_hdrs,
        )
        assert charlie_list.status_code == 200
        assert all(c["id"] != created_id for c in charlie_list.json())

        charlie_start = client.post(
            f"/api/v1/contests/{created_id}/start?student_id=stu-charlie&student_email=charlie@college.edu",
            headers=charlie_hdrs,
        )
        assert charlie_start.status_code == 403

        # 4. Invited user (case-insensitive) DOES see and CAN start the contest
        alice_list = client.get(
            "/api/v1/contests?status=PUBLISHED&summary=true&student_id=stu-alice&student_email=ALICE@college.edu"
        )
        assert alice_list.status_code == 200
        assert any(c["id"] == created_id for c in alice_list.json())

        alice_start = client.post(
            f"/api/v1/contests/{created_id}/start?student_id=stu-alice&student_email=ALICE@college.edu"
        )
        assert alice_start.status_code == 200

        # 5. Admin clears targetEmails -> visible to everyone again
        clear_res = client.put(
            f"/api/v1/contests/{created_id}",
            json={"targetEmails": []},
            headers=admin_headers,
        )
        assert clear_res.status_code == 200
        assert clear_res.json()["targetEmails"] == []

        charlie_list_after = client.get(
            "/api/v1/contests?status=PUBLISHED&summary=true&student_id=stu-charlie&student_email=charlie@college.edu"
        )
        assert charlie_list_after.status_code == 200
        assert any(c["id"] == created_id for c in charlie_list_after.json())
    finally:
        if created_id:
            client.delete(f"/api/v1/contests/{created_id}", headers=admin_headers)












