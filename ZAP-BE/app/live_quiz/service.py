from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Optional
import uuid

from pymongo.database import Database

from app.live_quiz.models import (
    CreateLiveQuizRequest,
    JoinLiveQuizRequest,
    LeaderboardEntry,
    LiveQuizAdminDetail,
    LiveQuizQuestionPublic,
    LiveQuizQuestionRevealed,
    LiveQuizStatus,
    LiveQuizStudentStateResponse,
    LiveQuizSummary,
    StudentAnswerState,
    SubmitLiveQuizAnswerRequest,
    UpdateLiveQuizRequest,
)

QUIZZES_COLLECTION = "live_quizzes"
PARTICIPANTS_COLLECTION = "live_quiz_participants"
RESPONSES_COLLECTION = "live_quiz_responses"

SUBMISSION_GRACE_SECONDS = 1.5


class LiveQuizError(Exception):
    def __init__(self, status_code: int, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.message = message


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def ensure_utc(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def calculate_question_score(is_correct: bool, response_ms: int, total_ms: int) -> float:
    """Speed + accuracy scoring on a 10-point scale: 5.0 base + up to 5.0 speed bonus (0 if wrong)."""
    if not is_correct:
        return 0.0
    if total_ms <= 0:
        return 5.0
    clamped_ms = max(0, min(response_ms, total_ms))
    remaining_ratio = (total_ms - clamped_ms) / total_ms
    return round(5.0 + 5.0 * remaining_ratio, 2)


class LiveQuizService:
    """Self-contained service for admin-controlled real-time quizzes."""

    def __init__(self, db: Database) -> None:
        self.db = db
        self.quizzes = db[QUIZZES_COLLECTION]
        self.participants = db[PARTICIPANTS_COLLECTION]
        self.responses = db[RESPONSES_COLLECTION]
        self._ensure_indexes()

    def _ensure_indexes(self) -> None:
        try:
            self.quizzes.create_index("id", unique=True)
            self.quizzes.create_index([("status", 1), ("updatedAt", -1)])
            self.participants.create_index([("quizId", 1), ("studentId", 1)], unique=True)
            self.participants.create_index(
                [("quizId", 1), ("totalScore", -1), ("totalResponseMs", 1), ("correctCount", -1)]
            )
            self.responses.create_index(
                [("quizId", 1), ("questionIndex", 1), ("studentId", 1)], unique=True
            )
        except Exception:
            # Index creation may fail in read-only or mock DBs; queries still function.
            pass

    def _get_quiz_or_404(self, quiz_id: str) -> dict[str, Any]:
        doc = self.quizzes.find_one({"id": quiz_id})
        if not doc:
            raise LiveQuizError(404, f"Quiz '{quiz_id}' not found.")
        return self._auto_close_if_expired(doc)

    def _auto_close_if_expired(self, doc: dict[str, Any]) -> dict[str, Any]:
        if doc.get("status") != LiveQuizStatus.QUESTION_ACTIVE.value:
            return doc
        ends_at = ensure_utc(doc.get("questionEndsAt"))
        now = utcnow()
        if ends_at and now >= ends_at:
            self.quizzes.update_one(
                {
                    "id": doc["id"],
                    "status": LiveQuizStatus.QUESTION_ACTIVE.value,
                    "currentQuestionIndex": doc.get("currentQuestionIndex", 0),
                },
                {"$set": {"status": LiveQuizStatus.QUESTION_LEADERBOARD.value, "updatedAt": now}},
            )
            doc["status"] = LiveQuizStatus.QUESTION_LEADERBOARD.value
            doc["updatedAt"] = now
        return doc

    def _participant_count(self, quiz_id: str) -> int:
        return int(self.participants.count_documents({"quizId": quiz_id}))

    def _to_summary(self, doc: dict[str, Any]) -> LiveQuizSummary:
        return LiveQuizSummary(
            id=doc["id"],
            title=doc["title"],
            description=doc.get("description", ""),
            status=LiveQuizStatus(doc["status"]),
            questionCount=len(doc.get("questions", [])),
            currentQuestionIndex=int(doc.get("currentQuestionIndex", -1)),
            participantCount=self._participant_count(doc["id"]),
            createdBy=doc.get("createdBy", ""),
            createdAt=ensure_utc(doc["createdAt"]) or utcnow(),
            updatedAt=ensure_utc(doc["updatedAt"]) or utcnow(),
        )

    def _build_leaderboard(
        self,
        quiz_id: str,
        limit: int = 10,
        question_index: Optional[int] = None,
    ) -> list[LeaderboardEntry]:
        cursor = (
            self.participants.find({"quizId": quiz_id})
            .sort([
                ("totalScore", -1),
                ("totalResponseMs", 1),
                ("correctCount", -1),
                ("joinedAt", 1),
            ])
            .limit(limit)
        )
        rows = list(cursor)
        q_resp_map: dict[str, dict[str, Any]] = {}
        if question_index is not None and question_index >= 0 and rows:
            sids = [r["studentId"] for r in rows]
            for resp in self.responses.find(
                {"quizId": quiz_id, "questionIndex": question_index, "studentId": {"$in": sids}}
            ):
                q_resp_map[resp["studentId"]] = resp

        entries: list[LeaderboardEntry] = []
        for idx, r in enumerate(rows, start=1):
            q_resp = q_resp_map.get(r["studentId"])
            entries.append(
                LeaderboardEntry(
                    rank=idx,
                    studentId=r["studentId"],
                    studentName=r.get("studentName", "Student"),
                    studentEmail=r.get("studentEmail", ""),
                    collegeName=r.get("collegeName"),
                    totalScore=round(float(r.get("totalScore", 0.0)), 2),
                    correctCount=int(r.get("correctCount", 0)),
                    totalResponseMs=int(r.get("totalResponseMs", 0)),
                    questionScore=round(float(q_resp.get("pointsEarned", 0.0)), 2) if q_resp else 0.0,
                    questionResponseMs=int(q_resp["responseTimeMs"]) if q_resp else None,
                    questionCorrect=bool(q_resp.get("isCorrect")) if q_resp else None,
                )
            )
        return entries

    def _get_student_rank(self, quiz_id: str, participant: dict[str, Any]) -> int:
        score = float(participant.get("totalScore", 0.0))
        resp_ms = int(participant.get("totalResponseMs", 0))
        ahead = self.participants.count_documents(
            {
                "quizId": quiz_id,
                "$or": [
                    {"totalScore": {"$gt": score}},
                    {"totalScore": score, "totalResponseMs": {"$lt": resp_ms}},
                ],
            }
        )
        return int(ahead) + 1

    # ── Admin CRUD & Lifecycle Controls ───────────────────────────────────────

    def create_quiz(self, payload: CreateLiveQuizRequest, admin_email: str) -> LiveQuizAdminDetail:
        now = utcnow()
        quiz_id = f"quiz-{uuid.uuid4().hex[:10]}"
        questions_data = [
            {
                "index": idx,
                "question": q.question,
                "options": q.options,
                "correctIndex": q.correctIndex,
                "timeLimitSeconds": q.timeLimitSeconds or payload.defaultTimeLimitSeconds,
                "explanation": q.explanation,
            }
            for idx, q in enumerate(payload.questions)
        ]
        doc = {
            "id": quiz_id,
            "title": payload.title.strip(),
            "description": payload.description.strip(),
            "defaultTimeLimitSeconds": payload.defaultTimeLimitSeconds,
            "status": LiveQuizStatus.DRAFT.value,
            "currentQuestionIndex": -1,
            "questionStartedAt": None,
            "questionEndsAt": None,
            "questions": questions_data,
            "createdBy": admin_email,
            "createdAt": now,
            "updatedAt": now,
        }
        self.quizzes.insert_one(doc)
        return self.get_admin_quiz(quiz_id)

    def update_quiz(self, quiz_id: str, payload: UpdateLiveQuizRequest) -> LiveQuizAdminDetail:
        doc = self._get_quiz_or_404(quiz_id)
        if doc["status"] not in (LiveQuizStatus.DRAFT.value, LiveQuizStatus.WAITING.value):
            raise LiveQuizError(409, "Cannot edit quiz questions once the quiz has started.")

        updates: dict[str, Any] = {"updatedAt": utcnow()}
        if payload.title is not None:
            updates["title"] = payload.title.strip()
        if payload.description is not None:
            updates["description"] = payload.description.strip()
        if payload.defaultTimeLimitSeconds is not None:
            updates["defaultTimeLimitSeconds"] = payload.defaultTimeLimitSeconds
        if payload.questions is not None:
            default_t = payload.defaultTimeLimitSeconds or doc.get("defaultTimeLimitSeconds", 60)
            updates["questions"] = [
                {
                    "index": idx,
                    "question": q.question,
                    "options": q.options,
                    "correctIndex": q.correctIndex,
                    "timeLimitSeconds": q.timeLimitSeconds or default_t,
                    "explanation": q.explanation,
                }
                for idx, q in enumerate(payload.questions)
            ]
        self.quizzes.update_one({"id": quiz_id}, {"$set": updates})
        return self.get_admin_quiz(quiz_id)

    def delete_quiz(self, quiz_id: str) -> None:
        self._get_quiz_or_404(quiz_id)
        self.quizzes.delete_one({"id": quiz_id})
        self.participants.delete_many({"quizId": quiz_id})
        self.responses.delete_many({"quizId": quiz_id})

    def list_admin_quizzes(self) -> list[LiveQuizSummary]:
        docs = list(self.quizzes.find({}).sort("updatedAt", -1).limit(50))
        return [self._to_summary(self._auto_close_if_expired(d)) for d in docs]

    def get_admin_quiz(self, quiz_id: str) -> LiveQuizAdminDetail:
        doc = self._get_quiz_or_404(quiz_id)
        now = utcnow()
        q_idx = int(doc.get("currentQuestionIndex", -1))
        status_val = LiveQuizStatus(doc["status"])

        answered_count = 0
        if q_idx >= 0:
            answered_count = int(
                self.responses.count_documents({"quizId": quiz_id, "questionIndex": q_idx})
            )

        top10: list[LeaderboardEntry] = []
        final_top3: list[LeaderboardEntry] = []
        final_next3: list[LeaderboardEntry] = []

        if status_val in (
            LiveQuizStatus.QUESTION_LEADERBOARD,
            LiveQuizStatus.FINAL_LEADERBOARD,
        ):
            top10 = self._build_leaderboard(quiz_id, limit=10, question_index=q_idx)
        if status_val == LiveQuizStatus.FINAL_LEADERBOARD:
            final_top3 = top10[:3]
            final_next3 = top10[3:6]

        questions = [
            LiveQuizQuestionRevealed(
                index=idx,
                question=q["question"],
                options=q["options"],
                correctIndex=q["correctIndex"],
                timeLimitSeconds=q.get("timeLimitSeconds", 60),
                explanation=q.get("explanation"),
            )
            for idx, q in enumerate(doc.get("questions", []))
        ]

        return LiveQuizAdminDetail(
            id=doc["id"],
            title=doc["title"],
            description=doc.get("description", ""),
            status=status_val,
            questionCount=len(questions),
            currentQuestionIndex=q_idx,
            participantCount=self._participant_count(quiz_id),
            createdBy=doc.get("createdBy", ""),
            createdAt=ensure_utc(doc["createdAt"]) or now,
            updatedAt=ensure_utc(doc["updatedAt"]) or now,
            defaultTimeLimitSeconds=int(doc.get("defaultTimeLimitSeconds", 60)),
            questions=questions,
            questionStartedAt=ensure_utc(doc.get("questionStartedAt")),
            questionEndsAt=ensure_utc(doc.get("questionEndsAt")),
            serverNow=now,
            answeredCurrentCount=answered_count,
            leaderboardTop10=top10,
            finalTop3=final_top3,
            finalNext3=final_next3,
        )

    def open_lobby(self, quiz_id: str) -> LiveQuizAdminDetail:
        doc = self._get_quiz_or_404(quiz_id)
        if doc["status"] not in (LiveQuizStatus.DRAFT.value, LiveQuizStatus.WAITING.value):
            raise LiveQuizError(409, "Quiz is already active or finished. Reset it first to reopen lobby.")
        self.quizzes.update_one(
            {"id": quiz_id},
            {"$set": {"status": LiveQuizStatus.WAITING.value, "updatedAt": utcnow()}},
        )
        return self.get_admin_quiz(quiz_id)

    def start_quiz(self, quiz_id: str) -> LiveQuizAdminDetail:
        doc = self._get_quiz_or_404(quiz_id)
        if not doc.get("questions"):
            raise LiveQuizError(400, "Quiz has no questions.")
        if doc["status"] not in (LiveQuizStatus.DRAFT.value, LiveQuizStatus.WAITING.value):
            raise LiveQuizError(409, "Quiz has already started.")
        return self._activate_question(doc, 0)

    def close_current_question(self, quiz_id: str) -> LiveQuizAdminDetail:
        doc = self._get_quiz_or_404(quiz_id)
        if doc["status"] == LiveQuizStatus.QUESTION_LEADERBOARD.value:
            return self.get_admin_quiz(quiz_id)
        if doc["status"] != LiveQuizStatus.QUESTION_ACTIVE.value:
            raise LiveQuizError(409, "No active question to close.")
        now = utcnow()
        self.quizzes.update_one(
            {"id": quiz_id},
            {"$set": {"status": LiveQuizStatus.QUESTION_LEADERBOARD.value, "updatedAt": now}},
        )
        return self.get_admin_quiz(quiz_id)

    def next_question(self, quiz_id: str) -> LiveQuizAdminDetail:
        doc = self._get_quiz_or_404(quiz_id)
        if doc["status"] not in (
            LiveQuizStatus.QUESTION_ACTIVE.value,
            LiveQuizStatus.QUESTION_LEADERBOARD.value,
        ):
            raise LiveQuizError(409, "Quiz is not currently running.")
        next_idx = int(doc.get("currentQuestionIndex", -1)) + 1
        if next_idx >= len(doc.get("questions", [])):
            raise LiveQuizError(409, "No more questions remaining. Finish quiz to show final leaderboard.")
        return self._activate_question(doc, next_idx)

    def finish_quiz(self, quiz_id: str) -> LiveQuizAdminDetail:
        doc = self._get_quiz_or_404(quiz_id)
        if doc["status"] in (LiveQuizStatus.DRAFT.value,):
            raise LiveQuizError(409, "Cannot finish a draft quiz that has not started.")
        now = utcnow()
        self.quizzes.update_one(
            {"id": quiz_id},
            {"$set": {"status": LiveQuizStatus.FINAL_LEADERBOARD.value, "updatedAt": now}},
        )
        return self.get_admin_quiz(quiz_id)

    def reset_quiz(self, quiz_id: str) -> LiveQuizAdminDetail:
        """Reset quiz back to WAITING lobby and clear prior responses/scores for a fresh run."""
        self._get_quiz_or_404(quiz_id)
        now = utcnow()
        self.responses.delete_many({"quizId": quiz_id})
        self.participants.update_many(
            {"quizId": quiz_id},
            {"$set": {"totalScore": 0, "correctCount": 0, "totalResponseMs": 0}},
        )
        self.quizzes.update_one(
            {"id": quiz_id},
            {
                "$set": {
                    "status": LiveQuizStatus.WAITING.value,
                    "currentQuestionIndex": -1,
                    "questionStartedAt": None,
                    "questionEndsAt": None,
                    "updatedAt": now,
                }
            },
        )
        return self.get_admin_quiz(quiz_id)

    def _activate_question(self, doc: dict[str, Any], q_idx: int) -> LiveQuizAdminDetail:
        questions = doc.get("questions", [])
        q = questions[q_idx]
        time_limit = int(q.get("timeLimitSeconds", doc.get("defaultTimeLimitSeconds", 60)))
        now = utcnow()
        ends_at = now + timedelta(seconds=time_limit)
        self.quizzes.update_one(
            {"id": doc["id"]},
            {
                "$set": {
                    "status": LiveQuizStatus.QUESTION_ACTIVE.value,
                    "currentQuestionIndex": q_idx,
                    "questionStartedAt": now,
                    "questionEndsAt": ends_at,
                    "updatedAt": now,
                }
            },
        )
        return self.get_admin_quiz(doc["id"])

    # ── Student Endpoints ─────────────────────────────────────────────────────

    def list_student_quizzes(self) -> list[LiveQuizSummary]:
        docs = list(
            self.quizzes.find(
                {"status": {"$nin": [LiveQuizStatus.DRAFT.value, LiveQuizStatus.ARCHIVED.value]}}
            )
            .sort("updatedAt", -1)
            .limit(30)
        )
        return [self._to_summary(self._auto_close_if_expired(d)) for d in docs]

    def join_quiz(self, quiz_id: str, payload: JoinLiveQuizRequest) -> LiveQuizStudentStateResponse:
        doc = self._get_quiz_or_404(quiz_id)
        if doc["status"] in (LiveQuizStatus.DRAFT.value, LiveQuizStatus.ARCHIVED.value):
            raise LiveQuizError(403, "This quiz is not open for participants yet.")
        now = utcnow()
        self.participants.update_one(
            {"quizId": quiz_id, "studentId": payload.studentId},
            {
                "$setOnInsert": {
                    "quizId": quiz_id,
                    "studentId": payload.studentId,
                    "totalScore": 0,
                    "correctCount": 0,
                    "totalResponseMs": 0,
                    "joinedAt": now,
                },
                "$set": {
                    "studentEmail": payload.studentEmail,
                    "studentName": payload.studentName,
                    "collegeName": payload.collegeName,
                    "lastSeenAt": now,
                },
            },
            upsert=True,
        )
        return self.get_student_state(quiz_id, payload.studentId)

    def submit_answer(
        self, quiz_id: str, payload: SubmitLiveQuizAnswerRequest
    ) -> StudentAnswerState:
        doc = self._get_quiz_or_404(quiz_id)
        if doc["status"] != LiveQuizStatus.QUESTION_ACTIVE.value:
            raise LiveQuizError(409, "Question is closed and no longer accepting answers.")

        q_idx = int(doc.get("currentQuestionIndex", -1))
        if payload.questionIndex != q_idx:
            raise LiveQuizError(409, "Submitted answer does not match the active question.")

        questions = doc.get("questions", [])
        if q_idx < 0 or q_idx >= len(questions):
            raise LiveQuizError(400, "Invalid active question index.")

        question = questions[q_idx]
        if payload.selectedIndex >= len(question["options"]):
            raise LiveQuizError(400, "Selected option index out of range.")

        now = utcnow()
        started_at = ensure_utc(doc.get("questionStartedAt")) or now
        ends_at = ensure_utc(doc.get("questionEndsAt")) or now
        if now > ends_at + timedelta(seconds=SUBMISSION_GRACE_SECONDS):
            self._auto_close_if_expired(doc)
            raise LiveQuizError(409, "Time is up for this question.")

        existing = self.responses.find_one(
            {"quizId": quiz_id, "questionIndex": q_idx, "studentId": payload.studentId}
        )
        if existing:
            raise LiveQuizError(409, "Your answer for this question is already locked.")

        total_ms = max(1000, int(question.get("timeLimitSeconds", 60)) * 1000)
        elapsed_ms = int(max(0.0, (now - started_at).total_seconds() * 1000))
        elapsed_ms = min(elapsed_ms, total_ms)

        is_correct = payload.selectedIndex == int(question["correctIndex"])
        points = calculate_question_score(is_correct, elapsed_ms, total_ms)

        self.responses.insert_one(
            {
                "quizId": quiz_id,
                "questionIndex": q_idx,
                "studentId": payload.studentId,
                "selectedIndex": payload.selectedIndex,
                "submittedAt": now,
                "responseTimeMs": elapsed_ms,
                "isCorrect": is_correct,
                "pointsEarned": points,
            }
        )
        self.participants.update_one(
            {"quizId": quiz_id, "studentId": payload.studentId},
            {
                "$inc": {
                    "totalScore": points,
                    "correctCount": 1 if is_correct else 0,
                    "totalResponseMs": elapsed_ms,
                },
                "$set": {"lastSeenAt": now},
            },
        )
        # Do not expose correctness or points until question closes.
        return StudentAnswerState(
            questionIndex=q_idx,
            selectedIndex=payload.selectedIndex,
            submittedAt=now,
            responseTimeMs=elapsed_ms,
            isCorrect=None,
            pointsEarned=None,
        )

    def get_student_state(
        self, quiz_id: str, student_id: str
    ) -> LiveQuizStudentStateResponse:
        doc = self._get_quiz_or_404(quiz_id)
        now = utcnow()
        status_val = LiveQuizStatus(doc["status"])
        q_idx = int(doc.get("currentQuestionIndex", -1))
        questions = doc.get("questions", [])

        participant = self.participants.find_one({"quizId": quiz_id, "studentId": student_id})
        my_total_score = round(float(participant.get("totalScore", 0.0)), 2) if participant else 0.0
        my_correct_count = int(participant.get("correctCount", 0)) if participant else 0
        my_rank = self._get_student_rank(quiz_id, participant) if participant else None

        active_q: Optional[LiveQuizQuestionPublic] = None
        revealed_q: Optional[LiveQuizQuestionRevealed] = None
        my_answer: Optional[StudentAnswerState] = None
        top10: list[LeaderboardEntry] = []
        final_top3: list[LeaderboardEntry] = []
        final_next3: list[LeaderboardEntry] = []

        if 0 <= q_idx < len(questions):
            q_raw = questions[q_idx]
            resp = self.responses.find_one(
                {"quizId": quiz_id, "questionIndex": q_idx, "studentId": student_id}
            )
            reveal_answer = status_val in (
                LiveQuizStatus.QUESTION_LEADERBOARD,
                LiveQuizStatus.FINAL_LEADERBOARD,
            )
            if resp:
                my_answer = StudentAnswerState(
                    questionIndex=q_idx,
                    selectedIndex=int(resp["selectedIndex"]),
                    submittedAt=ensure_utc(resp["submittedAt"]) or now,
                    responseTimeMs=int(resp["responseTimeMs"]),
                    isCorrect=bool(resp["isCorrect"]) if reveal_answer else None,
                    pointsEarned=round(float(resp["pointsEarned"]), 2) if reveal_answer else None,
                )

            if status_val == LiveQuizStatus.QUESTION_ACTIVE:
                active_q = LiveQuizQuestionPublic(
                    index=q_idx,
                    question=q_raw["question"],
                    options=q_raw["options"],
                    timeLimitSeconds=int(q_raw.get("timeLimitSeconds", 60)),
                )
            elif reveal_answer:
                revealed_q = LiveQuizQuestionRevealed(
                    index=q_idx,
                    question=q_raw["question"],
                    options=q_raw["options"],
                    correctIndex=int(q_raw["correctIndex"]),
                    timeLimitSeconds=int(q_raw.get("timeLimitSeconds", 60)),
                    explanation=q_raw.get("explanation"),
                )

        if status_val in (
            LiveQuizStatus.QUESTION_LEADERBOARD,
            LiveQuizStatus.FINAL_LEADERBOARD,
        ):
            top10 = self._build_leaderboard(quiz_id, limit=10, question_index=q_idx)
        if status_val == LiveQuizStatus.FINAL_LEADERBOARD:
            final_top3 = top10[:3]
            final_next3 = top10[3:6]

        return LiveQuizStudentStateResponse(
            quizId=doc["id"],
            title=doc["title"],
            description=doc.get("description", ""),
            status=status_val,
            questionCount=len(questions),
            currentQuestionIndex=q_idx,
            participantCount=self._participant_count(quiz_id),
            serverNow=now,
            questionStartedAt=ensure_utc(doc.get("questionStartedAt")),
            questionEndsAt=ensure_utc(doc.get("questionEndsAt")),
            activeQuestion=active_q,
            revealedQuestion=revealed_q,
            myAnswer=my_answer,
            myRank=my_rank,
            myTotalScore=my_total_score,
            myCorrectCount=my_correct_count,
            leaderboardTop10=top10,
            finalTop3=final_top3,
            finalNext3=final_next3,
        )
