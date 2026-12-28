import time
import mongomock
import pytest
from fastapi.testclient import TestClient

from app.attendance.models import VerifyQrRequest
from app.attendance.qr_crypto import compare_face_signatures, sign_qr_token
from app.attendance.service import AttendanceError, AttendanceService
from app.config import get_settings
from app.db.mongodb import clear_database_cache, ensure_indexes, set_test_database
from app.main import app


def _make_face_sig(seed: float) -> list[float]:
    # Distinct 128-D normalized unit vectors for deterministic matching/mismatching
    vec = [0.01] * 128
    idx = int(seed) % 128
    vec[idx] = 1.0
    vec[(idx + 17) % 128] = 0.8
    return vec


@pytest.fixture(autouse=True)
def setup_attendance_db(monkeypatch):
    # The face check is off by default. These tests also cover it, for when it comes back.
    monkeypatch.setattr(get_settings(), "ENABLE_FACE_AUTH", True)
    mock_db = mongomock.MongoClient()["zap_platform_prod"]
    ensure_indexes(mock_db)
    set_test_database(mock_db, "production")
    mock_db.admin.insert_one({"email": "faculty@codezap.in", "role": "admin"})
    mock_db.users.insert_many(
        [
            {
                "_id": "u1",
                "id": "u1",
                "name": "Aarav Sharma",
                "studentId": "22CS014",
                "collegeName": "Test Institute",
                "email": "aarav@college.edu",
                "faceEnrolled": True,
                "faceSignature": _make_face_sig(1),
            },
            {
                "_id": "u2",
                "id": "u2",
                "name": "Diya Nair",
                "studentId": "22CS029",
                "collegeName": "Test Institute",
                "email": "diya@college.edu",
                "faceEnrolled": True,
                "faceSignature": _make_face_sig(25),
            },
            {
                "_id": "u3",
                "id": "u3",
                "name": "Rohan Kulkarni",
                "studentId": "22CS041",
                "collegeName": "Test Institute",
                "email": "rohan@college.edu",
                "faceEnrolled": True,
                "faceSignature": _make_face_sig(60),
            },
            {
                "_id": "u4",
                "id": "u4",
                "name": "Existing Unenrolled User",
                "studentId": "22CS099",
                "collegeName": "Test Institute",
                "email": "unenrolled@college.edu",
                "faceEnrolled": False,
            },
        ]
    )
    yield mock_db
    clear_database_cache()


def _two_step_mark(client: TestClient, qr_token: str, user_id: str, face_sig: list[float]):
    step1 = client.post(
        "/api/v1/attendance/verify-qr",
        json={"qrToken": qr_token, "userId": user_id},
    )
    assert step1.status_code == 200, step1.text
    challenge_token = step1.json()["qrChallengeToken"]
    return client.post(
        "/api/v1/attendance/mark",
        json={"qrChallengeToken": challenge_token, "faceSignature": face_sig, "userId": user_id},
    )


def test_face_enrollment_stores_signature_on_users_table(setup_attendance_db):
    client = TestClient(app)

    status_before = client.get("/api/v1/auth/face/status?user_id=u4")
    assert status_before.status_code == 200
    assert status_before.json()["faceEnrolled"] is False

    sig = _make_face_sig(90)
    enroll_res = client.post(
        "/api/v1/auth/face/enroll",
        json={"userId": "u4", "faceSignature": sig},
    )
    assert enroll_res.status_code == 200
    assert enroll_res.json()["faceEnrolled"] is True

    # Verify stored directly as faceSignature in users collection
    user_doc = setup_attendance_db.users.find_one({"id": "u4"})
    assert user_doc is not None
    assert user_doc["faceEnrolled"] is True
    assert len(user_doc["faceSignature"]) == 128

    # Admin can reset face signature
    reset_res = client.post("/api/v1/admin/attendance/users/u4/reset-face?email=faculty@codezap.in")
    assert reset_res.status_code == 200
    assert reset_res.json()["faceEnrolled"] is False


def test_rolling_interval_strictly_5_to_20():
    client = TestClient(app)
    bad = client.post(
        "/api/v1/admin/attendance/sessions?email=faculty@codezap.in",
        json={
            "classBatch": "CSE-A",
            "subject": "DSA",
            "sessionDate": "2026-12-08",
            "rollingIntervalSeconds": 30,
            "maxCapacity": 180,
        },
    )
    assert bad.status_code == 422

    for sec in (5, 10, 15, 20):
        ok = client.post(
            "/api/v1/admin/attendance/sessions?email=faculty@codezap.in",
            json={
                "classBatch": "CSE-A",
                "subject": "DSA",
                "sessionDate": "2026-12-08",
                "rollingIntervalSeconds": sec,
                "maxCapacity": 180,
            },
        )
        assert ok.status_code == 201
        assert ok.json()["rollingIntervalSeconds"] == sec


def test_non_admin_cannot_create_session():
    client = TestClient(app)
    res = client.post(
        "/api/v1/admin/attendance/sessions?email=aarav@college.edu",
        json={
            "classBatch": "CSE-A",
            "subject": "DSA",
            "sessionDate": "2026-12-08",
            "rollingIntervalSeconds": 10,
            "maxCapacity": 50,
        },
    )
    assert res.status_code == 403


def test_two_step_qr_does_not_mark_until_face_confirmed(setup_attendance_db):
    client = TestClient(app)
    created = client.post(
        "/api/v1/admin/attendance/sessions?email=faculty@codezap.in",
        json={
            "classBatch": "CSE-A (2026)",
            "subject": "Algorithms",
            "sessionDate": "2026-12-08",
            "rollingIntervalSeconds": 5,
            "maxCapacity": 180,
        },
    ).json()
    session_id = created["id"]

    # Unenrolled user blocked at Step 1
    qr_token = client.get(
        f"/api/v1/admin/attendance/sessions/{session_id}/qr?email=faculty@codezap.in"
    ).json()["qrToken"]
    unenrolled = client.post(
        "/api/v1/attendance/verify-qr",
        json={"qrToken": qr_token, "userId": "u4"},
    )
    assert unenrolled.status_code == 412

    # Step 1 validates QR, returns challengeToken, and DOES NOT mark attendance yet
    step1 = client.post(
        "/api/v1/attendance/verify-qr",
        json={"qrToken": qr_token, "userId": "u1"},
    )
    assert step1.status_code == 200
    step1_data = step1.json()
    assert step1_data["valid"] is True
    assert step1_data["alreadyMarked"] is False
    assert step1_data["markedCount"] == 0
    assert setup_attendance_db.attendance_records.count_documents({}) == 0

    # Even if rolling QR epochs advance / original QR expires, Step 2 succeeds with challengeToken
    setup_attendance_db.attendance_sessions.update_one(
        {"id": session_id},
        {"$set": {"epochs": {"999999999": "abcd1234"}}},
    )

    mark1 = client.post(
        "/api/v1/attendance/mark",
        json={
            "qrChallengeToken": step1_data["qrChallengeToken"],
            "faceSignature": _make_face_sig(1),
            "userId": "u1",
        },
    )
    assert mark1.status_code == 200
    body1 = mark1.json()
    assert body1["marked"] is True
    assert body1["alreadyMarked"] is False
    assert body1["markedCount"] == 1
    assert body1["record"]["studentName"] == "Aarav Sharma"
    assert body1["record"]["email"] == "aarav@college.edu"
    assert body1["record"]["studentId"] == "22CS014"
    assert body1["record"]["verificationMethod"] == "QR+FACE"
    assert body1["record"]["faceMatchScore"] >= 90.0

    # Duplicate Step 1 detects alreadyMarked cleanly
    qr_token_2 = client.get(
        f"/api/v1/admin/attendance/sessions/{session_id}/qr?email=faculty@codezap.in"
    ).json()["qrToken"]
    dup_step1 = client.post(
        "/api/v1/attendance/verify-qr",
        json={"qrToken": qr_token_2, "email": "aarav@college.edu"},
    )
    assert dup_step1.status_code == 200
    assert dup_step1.json()["alreadyMarked"] is True


def test_face_mismatch_or_cancel_requires_restart_from_step1():
    client = TestClient(app)
    created = client.post(
        "/api/v1/admin/attendance/sessions?email=faculty@codezap.in",
        json={
            "classBatch": "CSE-A",
            "subject": "Security",
            "sessionDate": "2026-12-08",
            "rollingIntervalSeconds": 10,
            "maxCapacity": 50,
        },
    ).json()
    session_id = created["id"]
    qr_token = client.get(
        f"/api/v1/admin/attendance/sessions/{session_id}/qr?email=faculty@codezap.in"
    ).json()["qrToken"]

    step1 = client.post(
        "/api/v1/attendance/verify-qr",
        json={"qrToken": qr_token, "userId": "u1"},
    ).json()
    challenge = step1["qrChallengeToken"]

    # Wrong face fails Step 2 and invalidates the challenge
    mismatch = client.post(
        "/api/v1/attendance/mark",
        json={
            "qrChallengeToken": challenge,
            "faceSignature": _make_face_sig(25),  # Diya's face on Aarav's account!
            "userId": "u1",
        },
    )
    assert mismatch.status_code == 403

    # Retrying Step 2 with even the correct face using the failed challenge must fail (must re-scan QR!)
    retry_old_challenge = client.post(
        "/api/v1/attendance/mark",
        json={
            "qrChallengeToken": challenge,
            "faceSignature": _make_face_sig(1),
            "userId": "u1",
        },
    )
    assert retry_old_challenge.status_code == 409

    # Cancelling Step 2 also forces restart from Step 1
    qr_token2 = client.get(
        f"/api/v1/admin/attendance/sessions/{session_id}/qr?email=faculty@codezap.in"
    ).json()["qrToken"]
    step1_b = client.post(
        "/api/v1/attendance/verify-qr",
        json={"qrToken": qr_token2, "userId": "u1"},
    ).json()
    client.post(
        "/api/v1/attendance/cancel-challenge",
        json={"qrChallengeToken": step1_b["qrChallengeToken"], "userId": "u1"},
    )
    after_cancel = client.post(
        "/api/v1/attendance/mark",
        json={
            "qrChallengeToken": step1_b["qrChallengeToken"],
            "faceSignature": _make_face_sig(1),
            "userId": "u1",
        },
    )
    assert after_cancel.status_code == 409


def test_fcfs_capacity_limit_enforced():
    client = TestClient(app)
    created = client.post(
        "/api/v1/admin/attendance/sessions?email=faculty@codezap.in",
        json={
            "classBatch": "CSE-B",
            "subject": "OS",
            "sessionDate": "2026-12-08",
            "rollingIntervalSeconds": 15,
            "maxCapacity": 2,
        },
    ).json()
    session_id = created["id"]
    qr_token = client.get(
        f"/api/v1/admin/attendance/sessions/{session_id}/qr?email=faculty@codezap.in"
    ).json()["qrToken"]

    assert _two_step_mark(client, qr_token, "u1", _make_face_sig(1)).status_code == 200
    assert _two_step_mark(client, qr_token, "u2", _make_face_sig(25)).status_code == 200

    # 3rd student must be rejected (first-come, first-served cap = 2)
    third_step1 = client.post(
        "/api/v1/attendance/verify-qr",
        json={"qrToken": qr_token, "userId": "u3"},
    )
    assert third_step1.status_code == 409
    assert "full" in third_step1.json()["detail"].lower()


def test_expired_and_forged_qr_rejected(setup_attendance_db):
    service = AttendanceService(setup_attendance_db)
    client = TestClient(app)
    created = client.post(
        "/api/v1/admin/attendance/sessions?email=faculty@codezap.in",
        json={
            "classBatch": "CSE-A",
            "subject": "DBMS",
            "sessionDate": "2026-12-08",
            "rollingIntervalSeconds": 5,
            "maxCapacity": 100,
        },
    ).json()
    session_id = created["id"]

    # Forge token with wrong signature
    forged = sign_qr_token(session_id, int(time.time() // 5), "deadbeef", "wrong-secret")
    bad_sig = client.post("/api/v1/attendance/verify-qr", json={"qrToken": forged, "userId": "u1"})
    assert bad_sig.status_code == 403

    # Generate valid QR at t=1000, then verify at t=1015 (expired past 5s + grace)
    qr_at_1000 = service.get_rolling_qr(session_id, now_ts=1000.0)
    with pytest.raises(AttendanceError) as exc:
        service.verify_qr(VerifyQrRequest(qrToken=qr_at_1000.qrToken, userId="u1"), now_ts=1015.0)
    assert "expired" in str(exc.value).lower()


def test_admin_reports_student_history_and_close_session():
    client = TestClient(app)
    created = client.post(
        "/api/v1/admin/attendance/sessions?email=faculty@codezap.in",
        json={
            "classBatch": "IT-A",
            "subject": "Networks",
            "sessionDate": "2026-12-08",
            "rollingIntervalSeconds": 20,
            "maxCapacity": 60,
        },
    ).json()
    session_id = created["id"]
    qr_token = client.get(
        f"/api/v1/admin/attendance/sessions/{session_id}/qr?email=faculty@codezap.in"
    ).json()["qrToken"]

    assert _two_step_mark(client, qr_token, "u1", _make_face_sig(1)).status_code == 200

    records = client.get(
        "/api/v1/admin/attendance/records?email=faculty@codezap.in&subject=Networks&search=22CS014"
    )
    assert records.status_code == 200
    assert records.json()["total"] == 1

    reports = client.get("/api/v1/admin/attendance/reports?email=faculty@codezap.in&subject=Networks")
    assert reports.status_code == 200
    assert reports.json()["items"][0]["attendanceRate"] == 100.0

    history = client.get("/api/v1/attendance/my-history?email=aarav@college.edu&subject=Networks")
    assert history.status_code == 200
    assert history.json()["totalPresent"] == 1

    closed = client.post(f"/api/v1/admin/attendance/sessions/{session_id}/close?email=faculty@codezap.in")
    assert closed.status_code == 200
    assert closed.json()["status"] == "CLOSED"

    after_close = client.post("/api/v1/attendance/verify-qr", json={"qrToken": qr_token, "userId": "u2"})
    assert after_close.status_code == 410


def test_delete_single_and_delete_all_attendance_records():
    client = TestClient(app)
    created = client.post(
        "/api/v1/admin/attendance/sessions?email=faculty@codezap.in",
        json={
            "classBatch": "CSE-A",
            "subject": "Graphs",
            "sessionDate": "2026-12-08",
            "rollingIntervalSeconds": 10,
            "maxCapacity": 2,
        },
    ).json()
    session_id = created["id"]
    qr_token = client.get(
        f"/api/v1/admin/attendance/sessions/{session_id}/qr?email=faculty@codezap.in"
    ).json()["qrToken"]

    r1 = _two_step_mark(client, qr_token, "u1", _make_face_sig(1)).json()
    assert _two_step_mark(client, qr_token, "u2", _make_face_sig(25)).status_code == 200

    # Non-admin cannot delete
    forbidden = client.delete(
        f"/api/v1/admin/attendance/records/{r1['record']['id']}?email=aarav@college.edu"
    )
    assert forbidden.status_code == 403

    # Admin deletes single entry -> frees FCFS slot so u3 can mark
    deleted = client.delete(
        f"/api/v1/admin/attendance/records/{r1['record']['id']}?email=faculty@codezap.in"
    )
    assert deleted.status_code == 200
    assert deleted.json()["deletedCount"] == 1

    sessions = client.get("/api/v1/admin/attendance/sessions?email=faculty@codezap.in").json()
    assert sessions[0]["markedCount"] == 1

    latest_qr_token = client.get(
        f"/api/v1/admin/attendance/sessions/{session_id}/qr?email=faculty@codezap.in"
    ).json()["qrToken"]
    r3 = _two_step_mark(client, latest_qr_token, "u3", _make_face_sig(60))
    assert r3.status_code == 200

    # Deleting missing record returns 404
    missing = client.delete("/api/v1/admin/attendance/records/nonexistent?email=faculty@codezap.in")
    assert missing.status_code == 404

    # Delete all entries resets all records and markedCount
    deleted_all = client.delete("/api/v1/admin/attendance/records?email=faculty@codezap.in")
    assert deleted_all.status_code == 200
    assert deleted_all.json()["deletedCount"] == 2

    records_after = client.get("/api/v1/admin/attendance/records?email=faculty@codezap.in").json()
    assert records_after["total"] == 0
    sessions_after = client.get("/api/v1/admin/attendance/sessions?email=faculty@codezap.in").json()
    assert sessions_after[0]["markedCount"] == 0


def test_face_check_is_off_by_default_and_then_takes_no_face_data(monkeypatch, setup_attendance_db):
    assert type(get_settings()).model_fields["ENABLE_FACE_AUTH"].default is False

    monkeypatch.setattr(get_settings(), "ENABLE_FACE_AUTH", False)
    before = setup_attendance_db.users.find_one({"id": "u1"})
    response = TestClient(app).post(
        "/api/v1/auth/face/enroll", json={"userId": "u1", "faceSignature": _make_face_sig(90)}
    )
    assert response.status_code == 403
    assert setup_attendance_db.users.find_one({"id": "u1"}) == before


def test_attendance_config_and_qr_only_mode(monkeypatch, setup_attendance_db):
    client = TestClient(app)

    on_cfg = client.get("/api/v1/attendance/config")
    assert on_cfg.status_code == 200
    assert on_cfg.json()["faceAuthEnabled"] is True

    monkeypatch.setattr(get_settings(), "ENABLE_FACE_AUTH", False)
    off_cfg = client.get("/api/v1/attendance/config")
    assert off_cfg.status_code == 200
    assert off_cfg.json()["faceAuthEnabled"] is False

    setup_attendance_db.users.insert_one(
        {
            "_id": "u_no_face",
            "name": "No Face Student",
            "email": "noface@college.edu",
            "rollNo": "22CS099",
            "faceEnrolled": False,
        }
    )

    created = client.post(
        "/api/v1/admin/attendance/sessions?email=faculty@codezap.in",
        json={
            "classBatch": "CSE-A",
            "subject": "OS",
            "sessionDate": "2026-12-08",
            "rollingIntervalSeconds": 20,
            "maxCapacity": 50,
        },
    ).json()
    qr_token = client.get(
        f"/api/v1/admin/attendance/sessions/{created['id']}/qr?email=faculty@codezap.in"
    ).json()["qrToken"]

    marked = client.post(
        "/api/v1/attendance/mark",
        json={"qrToken": qr_token, "userId": "u_no_face"},
    )
    assert marked.status_code == 200
    body = marked.json()
    assert body["marked"] is True
    assert body["record"]["verificationMethod"] == "QR_ONLY"


def test_strict_face_distance_and_cosine_rejection():
    base = [0.0] * 128
    base[0] = 1.0

    # Euclidean distance = 0.50 (previously passed 0.55, must fail <= 0.42)
    other = list(base)
    other[1] = 0.5
    matched, dist, cos = compare_face_signatures(base, other)
    assert matched is False
    assert dist > 0.42

    # Very close vector should pass both Euclidean <= 0.42 and cosine >= 0.90
    close = list(base)
    close[1] = 0.15
    matched_ok, dist_ok, cos_ok = compare_face_signatures(base, close)
    assert matched_ok is True
    assert dist_ok <= 0.42
    assert cos_ok >= 0.90

