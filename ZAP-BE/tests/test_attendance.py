import time
import mongomock
import pytest
from fastapi.testclient import TestClient

from app.attendance.qr_crypto import sign_qr_token
from app.attendance.service import AttendanceService
from app.db.mongodb import clear_database_cache, ensure_indexes, set_test_database
from app.main import app


@pytest.fixture(autouse=True)
def setup_attendance_db():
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
            },
            {
                "_id": "u2",
                "id": "u2",
                "name": "Diya Nair",
                "studentId": "22CS029",
                "collegeName": "Test Institute",
                "email": "diya@college.edu",
            },
            {
                "_id": "u3",
                "id": "u3",
                "name": "Rohan Kulkarni",
                "studentId": "22CS041",
                "collegeName": "Test Institute",
                "email": "rohan@college.edu",
            },
        ]
    )
    yield mock_db
    clear_database_cache()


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


def test_instant_mark_fetches_profile_and_prevents_duplicates(setup_attendance_db):
    client = TestClient(app)
    created = client.post(
        "/api/v1/admin/attendance/sessions?email=faculty@codezap.in",
        json={
            "classBatch": "CSE-A (2026)",
            "subject": "Algorithms",
            "sessionDate": "2026-12-08",
            "rollingIntervalSeconds": 10,
            "maxCapacity": 180,
        },
    ).json()
    session_id = created["id"]

    qr_res = client.get(f"/api/v1/admin/attendance/sessions/{session_id}/qr?email=faculty@codezap.in")
    assert qr_res.status_code == 200
    qr_token = qr_res.json()["qrToken"]

    # First mark succeeds and populates name/email/studentId from users collection
    mark1 = client.post(
        "/api/v1/attendance/mark",
        json={"qrToken": qr_token, "userId": "u1"},
    )
    assert mark1.status_code == 200
    body1 = mark1.json()
    assert body1["marked"] is True
    assert body1["alreadyMarked"] is False
    assert body1["markedCount"] == 1
    assert body1["record"]["studentName"] == "Aarav Sharma"
    assert body1["record"]["email"] == "aarav@college.edu"
    assert body1["record"]["studentId"] == "22CS014"
    assert body1["record"]["fcfsRank"] == 1

    # Duplicate scan by same student does not double-count
    mark2 = client.post(
        "/api/v1/attendance/mark",
        json={"qrToken": qr_token, "email": "aarav@college.edu"},
    )
    assert mark2.status_code == 200
    body2 = mark2.json()
    assert body2["alreadyMarked"] is True
    assert body2["markedCount"] == 1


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

    assert client.post("/api/v1/attendance/mark", json={"qrToken": qr_token, "userId": "u1"}).status_code == 200
    assert client.post("/api/v1/attendance/mark", json={"qrToken": qr_token, "userId": "u2"}).status_code == 200

    # 3rd student must be rejected (first-come, first-served cap = 2)
    third = client.post("/api/v1/attendance/mark", json={"qrToken": qr_token, "userId": "u3"})
    assert third.status_code == 409
    assert "full" in third.json()["detail"].lower()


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
    bad_sig = client.post("/api/v1/attendance/mark", json={"qrToken": forged, "userId": "u1"})
    assert bad_sig.status_code == 403

    # Generate valid QR at t=1000, then mark at t=1015 (expired past 5s + grace)
    qr_at_1000 = service.get_rolling_qr(session_id, now_ts=1000.0)
    with pytest.raises(Exception) as exc:
        from app.attendance.models import MarkAttendanceRequest
        service.mark_attendance(MarkAttendanceRequest(qrToken=qr_at_1000.qrToken, userId="u1"), now_ts=1015.0)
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

    client.post("/api/v1/attendance/mark", json={"qrToken": qr_token, "userId": "u1"})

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

    after_close = client.post("/api/v1/attendance/mark", json={"qrToken": qr_token, "userId": "u2"})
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

    r1 = client.post("/api/v1/attendance/mark", json={"qrToken": qr_token, "userId": "u1"}).json()
    client.post("/api/v1/attendance/mark", json={"qrToken": qr_token, "userId": "u2"})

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
    r3 = client.post("/api/v1/attendance/mark", json={"qrToken": latest_qr_token, "userId": "u3"})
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
