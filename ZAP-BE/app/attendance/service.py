from __future__ import annotations

from datetime import datetime, timedelta, timezone
import math
import secrets
import time
from typing import Any, Optional
import uuid

from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.config import get_settings

from app.attendance.models import (
    AttendanceAttemptLog,
    AttendanceDashboardOverview,
    AttendanceRecord,
    AttendanceRecordsPage,
    AttendanceSessionSummary,
    CancelChallengeRequest,
    CreateAttendanceSessionRequest,
    DeleteAttendanceRecordsResponse,
    MarkAttendanceRequest,
    MarkAttendanceResponse,
    RollingQrPayload,
    StudentAttendanceAggregate,
    StudentAttendanceHistoryResponse,
    StudentReportsResponse,
    VerifyQrRequest,
    VerifyQrResponse,
)
from app.attendance.qr_crypto import (
    compare_face_signatures,
    current_epoch_info,
    generate_epoch_nonce,
    parse_and_verify_challenge_token,
    parse_qr_token,
    sign_challenge_token,
    sign_qr_token,
    verify_qr_token_timing_and_sig,
)


class AttendanceError(Exception):
    def __init__(self, message: str, status_code: int = 400, code: str = "ATTENDANCE_ERROR"):
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.code = code


class AttendanceService:
    def __init__(self, db):
        self.db = db

    def _sessions_coll(self):
        if self.db is None or not hasattr(self.db, "attendance_sessions"):
            raise AttendanceError("Database unavailable for attendance sessions.", 503, "DB_UNAVAILABLE")
        return self.db.attendance_sessions

    def _records_coll(self):
        if self.db is None or not hasattr(self.db, "attendance_records"):
            raise AttendanceError("Database unavailable for attendance records.", 503, "DB_UNAVAILABLE")
        return self.db.attendance_records

    def _attempts_coll(self):
        if self.db is None or not hasattr(self.db, "attendance_attempt_logs"):
            return None
        return self.db.attendance_attempt_logs

    def _users_coll(self):
        if self.db is None or not hasattr(self.db, "users"):
            return None
        return self.db.users

    def _challenges_coll(self):
        if self.db is None or not hasattr(self.db, "attendance_challenges"):
            raise AttendanceError("Database unavailable for attendance verification.", 503, "DB_UNAVAILABLE")
        return self.db.attendance_challenges

    @staticmethod
    def _to_session_summary(doc: dict[str, Any]) -> AttendanceSessionSummary:
        return AttendanceSessionSummary(
            id=doc["id"],
            classBatch=doc["classBatch"],
            subject=doc["subject"],
            sessionDate=doc["sessionDate"],
            rollingIntervalSeconds=doc["rollingIntervalSeconds"],
            maxCapacity=doc["maxCapacity"],
            markedCount=int(doc.get("markedCount", 0)),
            status=doc.get("status", "ACTIVE"),
            createdByEmail=doc.get("createdByEmail", ""),
            createdAt=doc["createdAt"],
            closedAt=doc.get("closedAt"),
        )

    @staticmethod
    def _to_record(doc: dict[str, Any]) -> AttendanceRecord:
        return AttendanceRecord(
            id=doc["id"],
            sessionId=doc["sessionId"],
            classBatch=doc["classBatch"],
            subject=doc["subject"],
            sessionDate=doc["sessionDate"],
            studentName=doc["studentName"],
            email=doc["email"],
            studentId=doc["studentId"],
            fcfsRank=int(doc.get("fcfsRank", 1)),
            epoch=int(doc.get("epoch", 0)),
            status=doc.get("status", "PRESENT"),
            verificationMethod=doc.get("verificationMethod", "QR+FACE"),
            faceMatchScore=doc.get("faceMatchScore"),
            markedAt=doc["markedAt"],
        )

    def _log_attempt(
        self,
        session_id: str,
        email: str,
        student_name: str,
        student_id: str,
        reason: str,
        epoch: Optional[int] = None,
    ) -> None:
        coll = self._attempts_coll()
        if coll is None:
            return
        try:
            coll.insert_one(
                {
                    "id": str(uuid.uuid4()),
                    "sessionId": session_id,
                    "email": email,
                    "studentName": student_name,
                    "studentId": student_id,
                    "reason": reason,
                    "epoch": epoch,
                    "attemptedAt": datetime.now(timezone.utc).isoformat(),
                }
            )
        except Exception:
            # Attempt audit logging must never block the primary response path.
            pass

    def create_session(
        self,
        req: CreateAttendanceSessionRequest,
        admin_email: str,
    ) -> AttendanceSessionSummary:
        sessions = self._sessions_coll()
        now_iso = datetime.now(timezone.utc).isoformat()
        session_id = str(uuid.uuid4())
        interval = int(req.rollingIntervalSeconds)
        epoch, _, _ = current_epoch_info(interval)
        nonce = generate_epoch_nonce()

        doc = {
            "_id": session_id,
            "id": session_id,
            "classBatch": req.classBatch.strip(),
            "subject": req.subject.strip(),
            "sessionDate": req.sessionDate.strip(),
            "rollingIntervalSeconds": interval,
            "maxCapacity": int(req.maxCapacity),
            "markedCount": 0,
            "status": "ACTIVE",
            "secret": secrets.token_hex(32),
            "epochs": {str(epoch): nonce},
            "createdByEmail": admin_email.strip().lower(),
            "createdAt": now_iso,
            "closedAt": None,
        }
        sessions.insert_one(doc)
        return self._to_session_summary(doc)

    def list_sessions(
        self,
        class_batch: Optional[str] = None,
        subject: Optional[str] = None,
        status: Optional[str] = None,
        limit: int = 50,
    ) -> list[AttendanceSessionSummary]:
        sessions = self._sessions_coll()
        query: dict[str, Any] = {}
        if class_batch and class_batch.upper() != "ALL":
            query["classBatch"] = class_batch.strip()
        if subject and subject.upper() != "ALL":
            query["subject"] = subject.strip()
        if status and status.upper() != "ALL":
            query["status"] = status.strip().upper()

        cursor = (
            sessions.find(query, {"secret": 0, "epochs": 0, "_id": 0})
            .sort("createdAt", -1)
            .limit(limit)
        )
        return [self._to_session_summary(doc) for doc in cursor]

    def get_rolling_qr(self, session_id: str, now_ts: Optional[float] = None) -> RollingQrPayload:
        sessions = self._sessions_coll()
        doc = sessions.find_one({"id": session_id})
        if not doc:
            raise AttendanceError("Attendance session not found.", 404, "SESSION_NOT_FOUND")

        interval = int(doc["rollingIntervalSeconds"])
        epoch, seconds_remaining, expires_at = current_epoch_info(interval, now_ts=now_ts)
        epochs_map: dict[str, str] = dict(doc.get("epochs") or {})

        if str(epoch) not in epochs_map:
            nonce = generate_epoch_nonce()
            epochs_map[str(epoch)] = nonce
            # Retain only the latest 3 epochs to bound document growth.
            sorted_keys = sorted(epochs_map.keys(), key=lambda k: int(k))[-3:]
            pruned = {k: epochs_map[k] for k in sorted_keys}
            sessions.update_one({"id": session_id}, {"$set": {"epochs": pruned}})
        else:
            nonce = epochs_map[str(epoch)]

        qr_token = sign_qr_token(session_id, epoch, nonce, doc["secret"])
        return RollingQrPayload(
            sessionId=session_id,
            qrToken=qr_token,
            epoch=epoch,
            rollingIntervalSeconds=interval,
            secondsRemaining=seconds_remaining,
            expiresAt=expires_at,
            markedCount=int(doc.get("markedCount", 0)),
            maxCapacity=int(doc["maxCapacity"]),
            status=doc.get("status", "ACTIVE"),
        )

    def close_session(self, session_id: str) -> AttendanceSessionSummary:
        sessions = self._sessions_coll()
        now_iso = datetime.now(timezone.utc).isoformat()
        updated = sessions.find_one_and_update(
            {"id": session_id},
            {"$set": {"status": "CLOSED", "closedAt": now_iso}},
            return_document=ReturnDocument.AFTER,
        )
        if not updated:
            raise AttendanceError("Attendance session not found.", 404, "SESSION_NOT_FOUND")
        return self._to_session_summary(updated)

    def _resolve_student_profile(
        self,
        user_id: Optional[str] = None,
        email: Optional[str] = None,
    ) -> dict[str, Any]:
        users = self._users_coll()
        if users is None:
            raise AttendanceError("User directory unavailable.", 503, "DB_UNAVAILABLE")

        clauses: list[dict[str, str]] = []
        if user_id and user_id.strip():
            uid = user_id.strip()
            clauses.extend([{"id": uid}, {"_id": uid}])
        if email and email.strip():
            clauses.append({"email": email.strip().lower()})

        if not clauses:
            raise AttendanceError("Sign in with your student account before scanning.", 401, "AUTH_REQUIRED")

        user_doc = users.find_one({"$or": clauses})
        if not user_doc:
            raise AttendanceError(
                "Student profile not found. Please sign in again.",
                401,
                "PROFILE_NOT_FOUND",
            )

        sig = user_doc.get("faceSignature")
        has_sig = isinstance(sig, list) and len(sig) >= 64
        return {
            "name": str(user_doc.get("name") or "").strip(),
            "email": str(user_doc.get("email") or "").strip().lower(),
            "studentId": str(user_doc.get("studentId") or "").strip(),
            "faceSignature": sig if has_sig else None,
        }

    def verify_qr(
        self,
        req: VerifyQrRequest,
        now_ts: Optional[float] = None,
    ) -> VerifyQrResponse:
        """Step 1 of 2FA: validate rolling QR within TTL without marking attendance yet."""
        student = self._resolve_student_profile(user_id=req.userId, email=req.email)
        if get_settings().ENABLE_FACE_AUTH and not student["faceSignature"]:
            raise AttendanceError(
                "Face signature not registered. Complete face registration before marking attendance.",
                412,
                "FACE_NOT_ENROLLED",
            )

        parsed = parse_qr_token(req.qrToken)
        if not parsed:
            raise AttendanceError("Invalid QR code format. Scan a valid ZAP attendance QR.", 400, "INVALID_QR")

        session_id, epoch, nonce, sig = parsed
        sessions = self._sessions_coll()
        records = self._records_coll()
        challenges = self._challenges_coll()

        session_doc = sessions.find_one({"id": session_id})
        if not session_doc:
            self._log_attempt(session_id, student["email"], student["name"], student["studentId"], "SESSION_NOT_FOUND", epoch)
            raise AttendanceError("Attendance session not found.", 404, "SESSION_NOT_FOUND")

        if session_doc.get("status") != "ACTIVE":
            self._log_attempt(session_id, student["email"], student["name"], student["studentId"], "SESSION_CLOSED", epoch)
            raise AttendanceError("This attendance session has already ended.", 410, "SESSION_CLOSED")

        ok, reason = verify_qr_token_timing_and_sig(
            session_id=session_id,
            epoch=epoch,
            nonce=nonce,
            sig=sig,
            secret=session_doc["secret"],
            interval_seconds=int(session_doc["rollingIntervalSeconds"]),
            stored_epochs=session_doc.get("epochs") or {},
            now_ts=now_ts,
        )
        if not ok:
            self._log_attempt(session_id, student["email"], student["name"], student["studentId"], reason, epoch)
            if reason == "EXPIRED_QR":
                raise AttendanceError(
                    "QR code expired. Scan the latest QR code shown on screen.",
                    410,
                    "EXPIRED_QR",
                )
            raise AttendanceError("QR verification failed. Please scan the live classroom QR.", 403, reason)

        existing = records.find_one({"sessionId": session_id, "email": student["email"]}, {"_id": 0})
        if existing:
            return VerifyQrResponse(
                valid=True,
                alreadyMarked=True,
                sessionId=session_id,
                classBatch=session_doc["classBatch"],
                subject=session_doc["subject"],
                sessionDate=session_doc["sessionDate"],
                epoch=epoch,
                markedCount=int(session_doc.get("markedCount", 0)),
                maxCapacity=int(session_doc["maxCapacity"]),
                message=f"Already marked present (#{existing.get('fcfsRank', 1)}/{session_doc['maxCapacity']}).",
                record=self._to_record(existing),
            )

        max_cap = int(session_doc["maxCapacity"])
        current_count = int(session_doc.get("markedCount", 0))
        if current_count >= max_cap:
            self._log_attempt(session_id, student["email"], student["name"], student["studentId"], "CAPACITY_FULL", epoch)
            raise AttendanceError(
                f"Session capacity full ({max_cap}/{max_cap}). First-come, first-served limit reached.",
                409,
                "CAPACITY_FULL",
            )

        # Invalidate any older pending challenges for this student/session so only the latest scan is valid.
        challenges.update_many(
            {"sessionId": session_id, "email": student["email"], "status": "PENDING"},
            {"$set": {"status": "SUPERSEDED"}},
        )

        challenge_id = str(uuid.uuid4())
        now_iso = datetime.now(timezone.utc).isoformat()
        challenges.insert_one(
            {
                "_id": challenge_id,
                "id": challenge_id,
                "sessionId": session_id,
                "email": student["email"],
                "qrEpoch": epoch,
                "status": "PENDING",
                "createdAt": now_iso,
            }
        )
        challenge_token = sign_challenge_token(
            challenge_id=challenge_id,
            session_id=session_id,
            email=student["email"],
            qr_epoch=epoch,
            secret=session_doc["secret"],
        )

        return VerifyQrResponse(
            valid=True,
            alreadyMarked=False,
            qrChallengeToken=challenge_token,
            challengeId=challenge_id,
            sessionId=session_id,
            classBatch=session_doc["classBatch"],
            subject=session_doc["subject"],
            sessionDate=session_doc["sessionDate"],
            epoch=epoch,
            markedCount=current_count,
            maxCapacity=max_cap,
            message="QR verified! Complete face recognition to mark attendance.",
        )

    def cancel_challenge(self, req: CancelChallengeRequest) -> None:
        """Invalidate an in-progress Step 1 challenge when Step 2 is aborted or dismissed."""
        student = self._resolve_student_profile(user_id=req.userId, email=req.email)
        parts = req.qrChallengeToken.strip().split(":")
        if len(parts) != 6:
            return
        challenge_id = parts[1]
        challenges = self._challenges_coll()
        challenges.update_one(
            {"id": challenge_id, "email": student["email"], "status": "PENDING"},
            {"$set": {"status": "CANCELLED"}},
        )

    def mark_attendance(
        self,
        req: MarkAttendanceRequest,
        now_ts: Optional[float] = None,
    ) -> MarkAttendanceResponse:
        """
        When ENABLE_FACE_AUTH is True: Step 2 of 2FA (verify Step-1 challenge + live faceSignature).
        When ENABLE_FACE_AUTH is False: Single-step rolling QR mark via req.qrToken.
        """
        face_auth_enabled = get_settings().ENABLE_FACE_AUTH
        student = self._resolve_student_profile(user_id=req.userId, email=req.email)
        sessions = self._sessions_coll()
        records = self._records_coll()

        if not face_auth_enabled:
            if not req.qrToken:
                raise AttendanceError("QR token is required.", 400, "INVALID_QR")
            parsed_qr = parse_qr_token(req.qrToken)
            if not parsed_qr:
                raise AttendanceError("Invalid QR code format. Scan a valid ZAP attendance QR.", 400, "INVALID_QR")
            session_id, epoch, nonce, sig = parsed_qr
            session_doc = sessions.find_one({"id": session_id})
            if not session_doc:
                raise AttendanceError("Attendance session not found.", 404, "SESSION_NOT_FOUND")
            if session_doc.get("status") != "ACTIVE":
                raise AttendanceError("This attendance session has already ended.", 410, "SESSION_CLOSED")

            ok, reason = verify_qr_token_timing_and_sig(
                session_id=session_id,
                epoch=epoch,
                nonce=nonce,
                sig=sig,
                secret=session_doc["secret"],
                interval_seconds=int(session_doc["rollingIntervalSeconds"]),
                stored_epochs=session_doc.get("epochs") or {},
                now_ts=now_ts,
            )
            if not ok:
                self._log_attempt(session_id, student["email"], student["name"], student["studentId"], reason, epoch)
                if reason == "EXPIRED_QR":
                    raise AttendanceError("QR code expired. Scan the latest QR code shown on screen.", 410, "EXPIRED_QR")
                raise AttendanceError("QR verification failed. Please scan the live classroom QR.", 403, reason)

            verification_method = "QR_ONLY"
            confidence = None
        else:
            stored_sig = student["faceSignature"]
            if not stored_sig:
                raise AttendanceError(
                    "Face signature not registered. Please add your face from the Profile menu first.",
                    412,
                    "FACE_NOT_ENROLLED",
                )
            if not req.qrChallengeToken or not req.faceSignature:
                raise AttendanceError(
                    "Two-step verification requires both QR verification and Face Recognition.",
                    400,
                    "TWO_STEP_REQUIRED",
                )

            parts = req.qrChallengeToken.strip().split(":")
            if len(parts) != 6:
                raise AttendanceError(
                    "Invalid or missing QR verification step. Please scan the QR code again.",
                    400,
                    "INVALID_CHALLENGE",
                )
            session_id = parts[2]
            challenges = self._challenges_coll()

            session_doc = sessions.find_one({"id": session_id})
            if not session_doc:
                raise AttendanceError("Attendance session not found.", 404, "SESSION_NOT_FOUND")

            if session_doc.get("status") != "ACTIVE":
                self._log_attempt(session_id, student["email"], student["name"], student["studentId"], "SESSION_CLOSED")
                raise AttendanceError("This attendance session has already ended.", 410, "SESSION_CLOSED")

            parsed = parse_and_verify_challenge_token(
                token=req.qrChallengeToken,
                expected_email=student["email"],
                secret=session_doc["secret"],
            )
            if not parsed:
                raise AttendanceError(
                    "QR verification token invalid. Please scan the QR code again from Step 1.",
                    403,
                    "INVALID_CHALLENGE",
                )
            challenge_id, _, epoch = parsed

            challenge_doc = challenges.find_one({"id": challenge_id, "email": student["email"]})
            if not challenge_doc or challenge_doc.get("status") != "PENDING":
                raise AttendanceError(
                    "Verification session interrupted. Please scan the QR code again from Step 1.",
                    409,
                    "CHALLENGE_NOT_PENDING",
                )

            matched, _dist, confidence = compare_face_signatures(stored_sig, req.faceSignature)
            if not matched:
                challenges.update_one(
                    {"id": challenge_id, "status": "PENDING"},
                    {"$set": {"status": "FAILED"}},
                )
                self._log_attempt(
                    session_id,
                    student["email"],
                    student["name"],
                    student["studentId"],
                    "FACE_MISMATCH",
                    epoch,
                )
                raise AttendanceError(
                    "Face recognition failed. Please start again by scanning the QR code.",
                    403,
                    "FACE_MISMATCH",
                )

            claimed = challenges.find_one_and_update(
                {"id": challenge_id, "email": student["email"], "status": "PENDING"},
                {"$set": {"status": "COMPLETED", "completedAt": datetime.now(timezone.utc).isoformat()}},
                return_document=ReturnDocument.AFTER,
            )
            if not claimed:
                raise AttendanceError(
                    "Verification session already used or cancelled. Please scan the QR code again.",
                    409,
                    "CHALLENGE_CONSUMED",
                )
            verification_method = "QR+FACE"

        # Duplicate check before consuming an FCFS capacity slot.
        existing = records.find_one({"sessionId": session_id, "email": student["email"]}, {"_id": 0})
        if existing:
            return MarkAttendanceResponse(
                marked=True,
                alreadyMarked=True,
                message=f"Already marked present (#{existing.get('fcfsRank', 1)}/{session_doc['maxCapacity']}).",
                record=self._to_record(existing),
                markedCount=int(session_doc.get("markedCount", 0)),
                maxCapacity=int(session_doc["maxCapacity"]),
            )

        max_cap = int(session_doc["maxCapacity"])
        updated_session = sessions.find_one_and_update(
            {
                "id": session_id,
                "status": "ACTIVE",
                "markedCount": {"$lt": max_cap},
            },
            {"$inc": {"markedCount": 1}},
            return_document=ReturnDocument.AFTER,
        )
        if not updated_session:
            self._log_attempt(session_id, student["email"], student["name"], student["studentId"], "CAPACITY_FULL", epoch)
            raise AttendanceError(
                f"Session capacity full ({max_cap}/{max_cap}). First-come, first-served limit reached.",
                409,
                "CAPACITY_FULL",
            )

        fcfs_rank = int(updated_session.get("markedCount", 1))
        now_iso = datetime.now(timezone.utc).isoformat()
        rec_id = str(uuid.uuid4())
        rec_doc = {
            "_id": rec_id,
            "id": rec_id,
            "sessionId": session_id,
            "classBatch": session_doc["classBatch"],
            "subject": session_doc["subject"],
            "sessionDate": session_doc["sessionDate"],
            "studentName": student["name"],
            "email": student["email"],
            "studentId": student["studentId"],
            "fcfsRank": fcfs_rank,
            "epoch": epoch,
            "status": "PRESENT",
            "verificationMethod": verification_method,
            "faceMatchScore": confidence,
            "markedAt": now_iso,
        }

        try:
            records.insert_one(rec_doc)
        except DuplicateKeyError:
            sessions.update_one({"id": session_id, "markedCount": {"$gt": 0}}, {"$inc": {"markedCount": -1}})
            existing = records.find_one({"sessionId": session_id, "email": student["email"]}, {"_id": 0})
            latest_session = sessions.find_one({"id": session_id}) or updated_session
            if existing:
                return MarkAttendanceResponse(
                    marked=True,
                    alreadyMarked=True,
                    message=f"Already marked present (#{existing.get('fcfsRank', 1)}/{max_cap}).",
                    record=self._to_record(existing),
                    markedCount=int(latest_session.get("markedCount", fcfs_rank - 1)),
                    maxCapacity=max_cap,
                )
            raise AttendanceError("Duplicate attendance submission.", 409, "DUPLICATE")

        return MarkAttendanceResponse(
            marked=True,
            alreadyMarked=False,
            message=f"QR & Face verified! Attendance marked present (Slot #{fcfs_rank} of {max_cap}).",
            record=self._to_record(rec_doc),
            markedCount=fcfs_rank,
            maxCapacity=max_cap,
        )

    def _build_records_query(
        self,
        class_batch: Optional[str] = None,
        subject: Optional[str] = None,
        session_id: Optional[str] = None,
        date_range: Optional[str] = None,
        exact_date: Optional[str] = None,
        search: Optional[str] = None,
    ) -> dict[str, Any]:
        query: dict[str, Any] = {}
        if class_batch and class_batch.upper() != "ALL":
            query["classBatch"] = class_batch.strip()
        if subject and subject.upper() != "ALL":
            query["subject"] = subject.strip()
        if session_id and session_id.upper() != "ALL":
            query["sessionId"] = session_id.strip()

        if exact_date and exact_date.strip():
            query["sessionDate"] = exact_date.strip()
        elif date_range and date_range.lower() != "all":
            today = datetime.now(timezone.utc).date()
            if date_range.lower() == "today":
                query["sessionDate"] = today.isoformat()
            elif date_range.lower() == "7d":
                query["sessionDate"] = {"$gte": (today - timedelta(days=6)).isoformat()}
            elif date_range.lower() == "30d":
                query["sessionDate"] = {"$gte": (today - timedelta(days=29)).isoformat()}

        if search and search.strip():
            needle = search.strip()
            regex = {"$regex": needle, "$options": "i"}
            query["$or"] = [
                {"studentName": regex},
                {"email": regex},
                {"studentId": regex},
            ]
        return query

    def get_dashboard_overview(self) -> AttendanceDashboardOverview:
        sessions = self._sessions_coll()
        records = self._records_coll()
        attempts = self._attempts_coll()

        total_records = records.count_documents({})
        total_sessions = sessions.count_documents({})
        active_sessions = sessions.count_documents({"status": "ACTIVE"})
        unique_emails = records.distinct("email")
        rejected_attempts = attempts.count_documents({}) if attempts is not None else 0

        batches = sorted({b for b in sessions.distinct("classBatch") if isinstance(b, str) and b.strip()})
        subjects = sorted({s for s in sessions.distinct("subject") if isinstance(s, str) and s.strip()})

        return AttendanceDashboardOverview(
            totalRecords=total_records,
            totalSessions=total_sessions,
            activeSessions=active_sessions,
            uniqueStudents=len(unique_emails),
            rejectedAttempts=rejected_attempts,
            batches=batches,
            subjects=subjects,
        )

    def list_records(
        self,
        class_batch: Optional[str] = None,
        subject: Optional[str] = None,
        session_id: Optional[str] = None,
        date_range: Optional[str] = None,
        exact_date: Optional[str] = None,
        search: Optional[str] = None,
        page: int = 1,
        limit: int = 10,
    ) -> AttendanceRecordsPage:
        records = self._records_coll()
        query = self._build_records_query(
            class_batch=class_batch,
            subject=subject,
            session_id=session_id,
            date_range=date_range,
            exact_date=exact_date,
            search=search,
        )
        total = records.count_documents(query)
        total_pages = max(1, math.ceil(total / limit))
        safe_page = min(max(1, page), total_pages)
        skip = (safe_page - 1) * limit

        docs = list(
            records.find(query, {"_id": 0})
            .sort("markedAt", -1)
            .skip(skip)
            .limit(limit)
        )
        return AttendanceRecordsPage(
            items=[self._to_record(d) for d in docs],
            total=total,
            page=safe_page,
            limit=limit,
            totalPages=total_pages,
        )

    def list_attempt_logs(
        self,
        session_id: Optional[str] = None,
        limit: int = 50,
    ) -> list[AttendanceAttemptLog]:
        attempts = self._attempts_coll()
        if attempts is None:
            return []
        query: dict[str, Any] = {}
        if session_id and session_id.upper() != "ALL":
            query["sessionId"] = session_id.strip()
        docs = list(attempts.find(query, {"_id": 0}).sort("attemptedAt", -1).limit(limit))
        return [AttendanceAttemptLog(**d) for d in docs]

    def get_student_reports(
        self,
        class_batch: Optional[str] = None,
        subject: Optional[str] = None,
        date_range: Optional[str] = None,
        exact_date: Optional[str] = None,
        search: Optional[str] = None,
        page: int = 1,
        limit: int = 10,
    ) -> StudentReportsResponse:
        sessions = self._sessions_coll()
        records = self._records_coll()

        session_query: dict[str, Any] = {}
        if class_batch and class_batch.upper() != "ALL":
            session_query["classBatch"] = class_batch.strip()
        if subject and subject.upper() != "ALL":
            session_query["subject"] = subject.strip()
        if exact_date and exact_date.strip():
            session_query["sessionDate"] = exact_date.strip()
        elif date_range and date_range.lower() != "all":
            today = datetime.now(timezone.utc).date()
            if date_range.lower() == "today":
                session_query["sessionDate"] = today.isoformat()
            elif date_range.lower() == "7d":
                session_query["sessionDate"] = {"$gte": (today - timedelta(days=6)).isoformat()}
            elif date_range.lower() == "30d":
                session_query["sessionDate"] = {"$gte": (today - timedelta(days=29)).isoformat()}

        total_matching_sessions = sessions.count_documents(session_query)

        rec_query = self._build_records_query(
            class_batch=class_batch,
            subject=subject,
            date_range=date_range,
            exact_date=exact_date,
            search=search,
        )
        all_docs = list(records.find(rec_query, {"_id": 0}))

        grouped: dict[str, dict[str, Any]] = {}
        for doc in all_docs:
            email = doc["email"]
            entry = grouped.get(email)
            if not entry:
                entry = {
                    "email": email,
                    "studentName": doc["studentName"],
                    "studentId": doc["studentId"],
                    "sessionIds": set(),
                    "subjects": set(),
                    "lastMarkedAt": doc["markedAt"],
                }
                grouped[email] = entry
            entry["sessionIds"].add(doc["sessionId"])
            entry["subjects"].add(doc["subject"])
            if doc["markedAt"] > entry["lastMarkedAt"]:
                entry["lastMarkedAt"] = doc["markedAt"]

        aggregates: list[StudentAttendanceAggregate] = []
        denom = max(1, total_matching_sessions)
        for entry in grouped.values():
            attended = len(entry["sessionIds"])
            rate = round(min(100.0, (attended / denom) * 100.0), 1)
            aggregates.append(
                StudentAttendanceAggregate(
                    email=entry["email"],
                    studentName=entry["studentName"],
                    studentId=entry["studentId"],
                    attendedCount=attended,
                    totalMatchingSessions=total_matching_sessions,
                    attendanceRate=rate,
                    subjects=sorted(entry["subjects"]),
                    lastMarkedAt=entry["lastMarkedAt"],
                )
            )

        aggregates.sort(key=lambda item: (-item.attendedCount, item.studentName.lower()))
        total = len(aggregates)
        total_pages = max(1, math.ceil(total / limit))
        safe_page = min(max(1, page), total_pages)
        start = (safe_page - 1) * limit
        page_items = aggregates[start : start + limit]

        return StudentReportsResponse(
            items=page_items,
            total=total,
            page=safe_page,
            limit=limit,
            totalPages=total_pages,
        )

    def get_student_history(
        self,
        email: Optional[str] = None,
        user_id: Optional[str] = None,
        subject: Optional[str] = None,
        month: Optional[str] = None,
        search: Optional[str] = None,
    ) -> StudentAttendanceHistoryResponse:
        users = self._users_coll()
        target_email = (email or "").strip().lower()
        if not target_email and user_id and users is not None:
            user_doc = users.find_one({"$or": [{"id": user_id.strip()}, {"_id": user_id.strip()}]})
            if user_doc:
                target_email = str(user_doc.get("email") or "").strip().lower()

        if not target_email:
            return StudentAttendanceHistoryResponse(items=[], subjects=[], totalPresent=0)

        records = self._records_coll()
        base_docs = list(records.find({"email": target_email}, {"_id": 0}).sort("markedAt", -1))
        subjects = sorted({str(d.get("subject") or "").strip() for d in base_docs if d.get("subject")})

        filtered: list[AttendanceRecord] = []
        needle = (search or "").strip().lower()
        for doc in base_docs:
            if subject and subject.upper() != "ALL" and doc.get("subject") != subject.strip():
                continue
            if month and month.upper() != "ALL" and not str(doc.get("sessionDate", "")).startswith(month.strip()):
                continue
            if needle:
                haystack = f"{doc.get('subject', '')} {doc.get('classBatch', '')} {doc.get('sessionDate', '')}".lower()
                if needle not in haystack:
                    continue
            filtered.append(self._to_record(doc))

        return StudentAttendanceHistoryResponse(
            items=filtered,
            subjects=subjects,
            totalPresent=len(base_docs),
        )

    def delete_record(self, record_id: str) -> DeleteAttendanceRecordsResponse:
        records = self._records_coll()
        sessions = self._sessions_coll()

        existing = records.find_one({"id": record_id})
        if not existing:
            raise AttendanceError("Attendance record not found.", 404, "RECORD_NOT_FOUND")

        records.delete_one({"id": record_id})
        session_id = existing.get("sessionId")
        if session_id:
            remaining = records.count_documents({"sessionId": session_id})
            sessions.update_one({"id": session_id}, {"$set": {"markedCount": remaining}})

        return DeleteAttendanceRecordsResponse(
            deletedCount=1,
            message="Attendance record deleted.",
        )

    def delete_all_records(
        self,
        class_batch: Optional[str] = None,
        subject: Optional[str] = None,
        session_id: Optional[str] = None,
    ) -> DeleteAttendanceRecordsResponse:
        records = self._records_coll()
        sessions = self._sessions_coll()

        query = self._build_records_query(
            class_batch=class_batch,
            subject=subject,
            session_id=session_id,
        )

        if not query:
            res = records.delete_many({})
            sessions.update_many({}, {"$set": {"markedCount": 0}})
        else:
            affected_sessions = records.distinct("sessionId", query)
            res = records.delete_many(query)
            for sid in affected_sessions:
                if sid:
                    remaining = records.count_documents({"sessionId": sid})
                    sessions.update_one({"id": sid}, {"$set": {"markedCount": remaining}})

        return DeleteAttendanceRecordsResponse(
            deletedCount=int(res.deleted_count),
            message=f"Deleted {res.deleted_count} attendance record(s).",
        )
