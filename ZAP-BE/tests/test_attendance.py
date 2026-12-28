import time
import mongomock
import pytest
from fastapi.testclient import TestClient

from app.attendance.models import VerifyQrRequest
from app.attendance.qr_crypto import compare_face_signatures, sign_qr_token
from app.attendance.service import AttendanceError, AttendanceService
from app.auth.service import AuthService
from app.config import get_settings
from app.db.mongodb import clear_database_cache, ensure_indexes, set_test_database
from app.main import app
from tests.conftest import auth_headers, create_user_and_token


def _make_face_sig(seed: float) -> list[float]:
    vec = [0.01] * 128
    idx = int(seed) % 128
    vec[idx] = 1.0
    vec[(idx + 17) % 128] = 0.8
    return vec


@pytest.fixture(autouse=True)
def setup_attendance_db(monkeypatch):
    monkeypatch.setattr(get_settings(), "ENABLE_FACE_AUTH", True)
    mock_db = mongomock.MongoClient()["zap_platform_prod"]
    ensure_indexes(mock_db)
    set_test_database(mock_db, "production")
    create_user_and_token(mock_db, email="faculty@codezap.in", name="Faculty", is_admin=True, user_id="faculty-1")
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


def _hdrs(db, user_id: str) -> dict[str, str]:
    return auth_headers(AuthService(db).create_session(user_id))


def _two_step_mark(client: TestClient, db, qr_token: str, user_id: str, face_sig: list[float]):
    hdrs = _hdrs(db, user_id)
    step1 = client.post(
        "/api/v1/attendance/verify-qr",
        json={"qrToken": qr_token, "userId": user_id},
        headers=hdrs,
    )
    assert step1.status_code == 200, step1.text
    challenge_token = step1.json()["qrChallengeToken"]
    return client.post(
        "/api/v1/attendance/mark",
        json={"qrChallengeToken": challenge_token, "faceSignature": face_sig, "userId": user_id},
        headers=hdrs,
    )


def test_face_enrollment_stores_signature_on_users_table(setup_attendance_db):
    client = TestClient(app)
    u4_hdrs = _hdrs(setup_attendance_db, "u4")
    faculty_hdrs = _hdrs(setup_attendance_db, "faculty-1")

    status_before = client.get("/api/v1/auth/face/status?user_id=u4", headers=u4_hdrs)
    assert status_before.status_code == 200
    assert status_before.json()["faceEnrolled"] is False

    sig = _make_face_sig(90)
    enroll_res = client.post(
        "/api/v1/auth/face/enroll",
        json={"userId": "u4", "faceSignature": sig},
        headers=u4_hdrs,
    )
    assert enroll_res.status_code == 200
    assert enroll_res.json()["faceEnrolled"] is True

    user_doc = setup_attendance_db.users.find_one({"id": "u4"})
    assert user_doc is not None
    assert user_doc["faceEnrolled"] is True
    assert len(user_doc["faceSignature"]) == 128

    reset_res = client.post("/api/v1/admin/attendance/users/u4/reset-face", headers=faculty_hdrs)
    assert reset_res.status_code == 200
    assert reset_res.json()["faceEnrolled"] is False


def test_rolling_interval_strictly_5_to_20(setup_attendance_db):
    client = TestClient(app)
    faculty_hdrs = _hdrs(setup_attendance_db, "faculty-1")
    bad = client.post(
        "/api/v1/admin/attendance/sessions",
        json={
            "classBatch": "CSE-A",
            "subject": "DSA",
            "sessionDate": "2026-12-08",
            "rollingIntervalSeconds": 30,
            "maxCapacity": 180,
        },
        headers=faculty_hdrs,
    )
    assert bad.status_code == 422

    for sec in (5, 10, 15, 20):
        ok = client.post(
            "/api/v1/admin/attendance/sessions",
            json={
                "classBatch": "CSE-A",
                "subject": "DSA",
                "sessionDate": "2026-12-08",
                "rollingIntervalSeconds": sec,
                "maxCapacity": 180,
            },
            headers=faculty_hdrs,
        )
        assert ok.status_code == 201
        assert ok.json()["rollingIntervalSeconds"] == sec


def test_non_admin_cannot_create_session(setup_attendance_db):
    client = TestClient(app)
    res = client.post(
        "/api/v1/admin/attendance/sessions?email=faculty@codezap.in",
        json={
            "classBatch": "CSE-A",
            "subject": "DSA",
            "sessionDate": "2026-12-08",
            "rollingIntervalSeconds": 10,
            "maxCapacity": 50,
        },
        headers=_hdrs(setup_attendance_db, "u1"),
    )
    assert res.status_code == 403


def test_two_step_qr_does_not_mark_until_face_confirmed(setup_attendance_db):
    client = TestClient(app)
    faculty_hdrs = _hdrs(setup_attendance_db, "faculty-1")
    u1_hdrs = _hdrs(setup_attendance_db, "u1")
    u4_hdrs = _hdrs(setup_attendance_db, "u4")
    created = client.post(
        "/api/v1/admin/attendance/sessions",
        json={
            "classBatch": "CSE-A (2026)",
            "subject": "Algorithms",
            "sessionDate": "2026-12-08",
            "rollingIntervalSeconds": 5,
            "maxCapacity": 180,
        },
        headers=faculty_hdrs,
    ).json()
    session_id = created["id"]

    qr_token = client.get(
        f"/api/v1/admin/attendance/sessions/{session_id}/qr",
        headers=faculty_hdrs,
    ).json()["qrToken"]
    unenrolled = client.post(
        "/api/v1/attendance/verify-qr",
        json={"qrToken": qr_token, "userId": "u4"},
        headers=u4_hdrs,
    )
    assert unenrolled.status_code == 412

    step1 = client.post(
        "/api/v1/attendance/verify-qr",
        json={"qrToken": qr_token, "userId": "u1"},
        headers=u1_hdrs,
    )
    assert step1.status_code == 200
    step1_data = step1.json()
    assert step1_data["valid"] is True
    assert step1_data["alreadyMarked"] is False
    assert step1_data["markedCount"] == 0
    assert setup_attendance_db.attendance_records.count_documents({}) == 0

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
        headers=u1_hdrs,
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

    qr_token_2 = client.get(
        f"/api/v1/admin/attendance/sessions/{session_id}/qr",
        headers=faculty_hdrs,
    ).json()["qrToken"]
    dup_step1 = client.post(
        "/api/v1/attendance/verify-qr",
        json={"qrToken": qr_token_2, "email": "aarav@college.edu"},
        headers=u1_hdrs,
    )
    assert dup_step1.status_code == 200
    assert dup_step1.json()["alreadyMarked"] is True


def test_face_mismatch_or_cancel_requires_restart_from_step1(setup_attendance_db):
    client = TestClient(app)
    faculty_hdrs = _hdrs(setup_attendance_db, "faculty-1")
    u1_hdrs = _hdrs(setup_attendance_db, "u1")
    created = client.post(
        "/api/v1/admin/attendance/sessions",
        json={
            "classBatch": "CSE-A",
            "subject": "Security",
            "sessionDate": "2026-12-08",
            "rollingIntervalSeconds": 10,
            "maxCapacity": 50,
        },
        headers=faculty_hdrs,
    ).json()
    session_id = created["id"]
    qr_token = client.get(
        f"/api/v1/admin/attendance/sessions/{session_id}/qr",
        headers=faculty_hdrs,
    ).json()["qrToken"]

    step1 = client.post(
        "/api/v1/attendance/verify-qr",
        json={"qrToken": qr_token, "userId": "u1"},
        headers=u1_hdrs,
    ).json()
    challenge = step1["qrChallengeToken"]

    mismatch = client.post(
        "/api/v1/attendance/mark",
        json={
            "qrChallengeToken": challenge,
            "faceSignature": _make_face_sig(25),
            "userId": "u1",
        },
        headers=u1_hdrs,
    )
    assert mismatch.status_code == 403

    retry_old_challenge = client.post(
        "/api/v1/attendance/mark",
        json={
            "qrChallengeToken": challenge,
            "faceSignature": _make_face_sig(1),
            "userId": "u1",
        },
        headers=u1_hdrs,
    )
    assert retry_old_challenge.status_code == 409

    qr_token2 = client.get(
        f"/api/v1/admin/attendance/sessions/{session_id}/qr",
        headers=faculty_hdrs,
    ).json()["qrToken"]
    step1_b = client.post(
        "/api/v1/attendance/verify-qr",
        json={"qrToken": qr_token2, "userId": "u1"},
        headers=u1_hdrs,
    ).json()
    client.post(
        "/api/v1/attendance/cancel-challenge",
        json={"qrChallengeToken": step1_b["qrChallengeToken"], "userId": "u1"},
        headers=u1_hdrs,
    )
    after_cancel = client.post(
        "/api/v1/attendance/mark",
        json={
            "qrChallengeToken": step1_b["qrChallengeToken"],
            "faceSignature": _make_face_sig(1),
            "userId": "u1",
        },
        headers=u1_hdrs,
    )
    assert after_cancel.status_code == 409


def test_fcfs_capacity_limit_enforced(setup_attendance_db):
    client = TestClient(app)
    faculty_hdrs = _hdrs(setup_attendance_db, "faculty-1")
    created = client.post(
        "/api/v1/admin/attendance/sessions",
        json={
            "classBatch": "CSE-B",
            "subject": "OS",
            "sessionDate": "2026-12-08",
            "rollingIntervalSeconds": 15,
            "maxCapacity": 2,
        },
        headers=faculty_hdrs,
    ).json()
    session_id = created["id"]
    qr_token = client.get(
        f"/api/v1/admin/attendance/sessions/{session_id}/qr",
        headers=faculty_hdrs,
    ).json()["qrToken"]

    assert _two_step_mark(client, setup_attendance_db, qr_token, "u1", _make_face_sig(1)).status_code == 200
    assert _two_step_mark(client, setup_attendance_db, qr_token, "u2", _make_face_sig(25)).status_code == 200

    third_step1 = client.post(
        "/api/v1/attendance/verify-qr",
        json={"qrToken": qr_token, "userId": "u3"},
        headers=_hdrs(setup_attendance_db, "u3"),
    )
    assert third_step1.status_code == 409
    assert "full" in third_step1.json()["detail"].lower()


def test_expired_and_forged_qr_rejected(setup_attendance_db):
    service = AttendanceService(setup_attendance_db)
    client = TestClient(app)
    faculty_hdrs = _hdrs(setup_attendance_db, "faculty-1")
    created = client.post(
        "/api/v1/admin/attendance/sessions",
        json={
            "classBatch": "CSE-A",
            "subject": "DBMS",
            "sessionDate": "2026-12-08",
            "rollingIntervalSeconds": 5,
            "maxCapacity": 100,
        },
        headers=faculty_hdrs,
    ).json()
    session_id = created["id"]

    forged = sign_qr_token(session_id, int(time.time() // 5), "deadbeef", "wrong-secret")
    bad_sig = client.post(
        "/api/v1/attendance/verify-qr",
        json={"qrToken": forged, "userId": "u1"},
        headers=_hdrs(setup_attendance_db, "u1"),
    )
    assert bad_sig.status_code == 403

    qr_at_1000 = service.get_rolling_qr(session_id, now_ts=1000.0)
    with pytest.raises(AttendanceError) as exc:
        service.verify_qr(VerifyQrRequest(qrToken=qr_at_1000.qrToken, userId="u1"), now_ts=1015.0)
    assert "expired" in str(exc.value).lower()


def test_admin_reports_student_history_and_close_session(setup_attendance_db):
    client = TestClient(app)
    faculty_hdrs = _hdrs(setup_attendance_db, "faculty-1")
    created = client.post(
        "/api/v1/admin/attendance/sessions",
        json={
            "classBatch": "IT-A",
            "subject": "Networks",
            "sessionDate": "2026-12-08",
            "rollingIntervalSeconds": 20,
            "maxCapacity": 60,
        },
        headers=faculty_hdrs,
    ).json()
    session_id = created["id"]
    qr_token = client.get(
        f"/api/v1/admin/attendance/sessions/{session_id}/qr",
        headers=faculty_hdrs,
    ).json()["qrToken"]

    assert _two_step_mark(client, setup_attendance_db, qr_token, "u1", _make_face_sig(1)).status_code == 200

    records = client.get(
        "/api/v1/admin/attendance/records?subject=Networks&search=22CS014",
        headers=faculty_hdrs,
    )
    assert records.status_code == 200
    assert records.json()["total"] == 1

    reports = client.get("/api/v1/admin/attendance/reports?subject=Networks", headers=faculty_hdrs)
    assert reports.status_code == 200
    assert reports.json()["items"][0]["attendanceRate"] == 100.0

    history = client.get("/api/v1/attendance/my-history?subject=Networks", headers=_hdrs(setup_attendance_db, "u1"))
    assert history.status_code == 200
    assert history.json()["totalPresent"] == 1

    closed = client.post(f"/api/v1/admin/attendance/sessions/{session_id}/close", headers=faculty_hdrs)
    assert closed.status_code == 200
    assert closed.json()["status"] == "CLOSED"

    after_close = client.post(
        "/api/v1/attendance/verify-qr",
        json={"qrToken": qr_token, "userId": "u2"},
        headers=_hdrs(setup_attendance_db, "u2"),
    )
    assert after_close.status_code == 410


def test_delete_single_and_delete_all_attendance_records(setup_attendance_db):
    client = TestClient(app)
    faculty_hdrs = _hdrs(setup_attendance_db, "faculty-1")
    created = client.post(
        "/api/v1/admin/attendance/sessions",
        json={
            "classBatch": "CSE-A",
            "subject": "Graphs",
            "sessionDate": "2026-12-08",
            "rollingIntervalSeconds": 10,
            "maxCapacity": 2,
        },
        headers=faculty_hdrs,
    ).json()
    session_id = created["id"]
    qr_token = client.get(
        f"/api/v1/admin/attendance/sessions/{session_id}/qr",
        headers=faculty_hdrs,
    ).json()["qrToken"]

    r1 = _two_step_mark(client, setup_attendance_db, qr_token, "u1", _make_face_sig(1)).json()
    assert _two_step_mark(client, setup_attendance_db, qr_token, "u2", _make_face_sig(25)).status_code == 200

    forbidden = client.delete(
        f"/api/v1/admin/attendance/records/{r1['record']['id']}?email=faculty@codezap.in",
        headers=_hdrs(setup_attendance_db, "u1"),
    )
    assert forbidden.status_code == 403

    deleted = client.delete(
        f"/api/v1/admin/attendance/records/{r1['record']['id']}",
        headers=faculty_hdrs,
    )
    assert deleted.status_code == 200
    assert deleted.json()["deletedCount"] == 1

    sessions = client.get("/api/v1/admin/attendance/sessions", headers=faculty_hdrs).json()
    assert sessions[0]["markedCount"] == 1

    latest_qr_token = client.get(
        f"/api/v1/admin/attendance/sessions/{session_id}/qr",
        headers=faculty_hdrs,
    ).json()["qrToken"]
    r3 = _two_step_mark(client, setup_attendance_db, latest_qr_token, "u3", _make_face_sig(60))
    assert r3.status_code == 200

    missing = client.delete("/api/v1/admin/attendance/records/nonexistent", headers=faculty_hdrs)
    assert missing.status_code == 404

    deleted_all = client.delete("/api/v1/admin/attendance/records", headers=faculty_hdrs)
    assert deleted_all.status_code == 200
    assert deleted_all.json()["deletedCount"] == 2

    records_after = client.get("/api/v1/admin/attendance/records", headers=faculty_hdrs).json()
    assert records_after["total"] == 0
    sessions_after = client.get("/api/v1/admin/attendance/sessions", headers=faculty_hdrs).json()
    assert sessions_after[0]["markedCount"] == 0


def test_face_check_is_off_by_default_and_then_takes_no_face_data(monkeypatch, setup_attendance_db):
    assert type(get_settings()).model_fields["ENABLE_FACE_AUTH"].default is False

    monkeypatch.setattr(get_settings(), "ENABLE_FACE_AUTH", False)
    before = setup_attendance_db.users.find_one({"id": "u1"})
    response = TestClient(app).post(
        "/api/v1/auth/face/enroll",
        json={"userId": "u1", "faceSignature": _make_face_sig(90)},
        headers=_hdrs(setup_attendance_db, "u1"),
    )
    assert response.status_code == 403
    assert setup_attendance_db.users.find_one({"id": "u1"}) == before


def test_attendance_config_and_qr_only_mode(monkeypatch, setup_attendance_db):
    client = TestClient(app)
    faculty_hdrs = _hdrs(setup_attendance_db, "faculty-1")
    u1_hdrs = _hdrs(setup_attendance_db, "u1")

    on_cfg = client.get("/api/v1/attendance/config", headers=u1_hdrs)
    assert on_cfg.status_code == 200
    assert on_cfg.json()["faceAuthEnabled"] is True

    monkeypatch.setattr(get_settings(), "ENABLE_FACE_AUTH", False)
    off_cfg = client.get("/api/v1/attendance/config", headers=u1_hdrs)
    assert off_cfg.status_code == 200
    assert off_cfg.json()["faceAuthEnabled"] is False

    setup_attendance_db.users.insert_one(
        {
            "_id": "u_no_face",
            "id": "u_no_face",
            "name": "No Face Student",
            "studentId": "22CS099",
            "collegeName": "Test Institute",
            "email": "noface@college.edu",
            "rollNo": "22CS099",
            "faceEnrolled": False,
        }
    )

    created = client.post(
        "/api/v1/admin/attendance/sessions",
        json={
            "classBatch": "CSE-A",
            "subject": "OS",
            "sessionDate": "2026-12-08",
            "rollingIntervalSeconds": 20,
            "maxCapacity": 50,
        },
        headers=faculty_hdrs,
    ).json()
    qr_token = client.get(
        f"/api/v1/admin/attendance/sessions/{created['id']}/qr",
        headers=faculty_hdrs,
    ).json()["qrToken"]

    marked = client.post(
        "/api/v1/attendance/mark",
        json={"qrToken": qr_token, "userId": "u_no_face"},
        headers=_hdrs(setup_attendance_db, "u_no_face"),
    )
    assert marked.status_code == 200
    body = marked.json()
    assert body["marked"] is True
    assert body["record"]["verificationMethod"] == "QR_ONLY"


def test_strict_face_distance_and_cosine_rejection():
    base = [0.0] * 128
    base[0] = 1.0

    other = list(base)
    other[1] = 0.5
    matched, dist, cos = compare_face_signatures(base, other)
    assert matched is False
    assert dist > 0.42

    close = list(base)
    close[1] = 0.15
    matched_ok, dist_ok, cos_ok = compare_face_signatures(base, close)
    assert matched_ok is True
    assert dist_ok <= 0.42
    assert cos_ok >= 0.90
