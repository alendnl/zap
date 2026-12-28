import logging
import random
import uuid
import re
from datetime import datetime, timedelta, timezone
from typing import Optional, List, Dict, Any, Tuple
from app.contests.models import (
    Contest,
    ContestCreate,
    ContestUpdate,
    ContestSummary,
    ContestStatus,
    SelectionMode,
    MCQSectionConfig,
    CodingSectionConfig,
    MCQRandomRule,
    CodingRandomRule,
    ContestStartResponse,
    ContestSubmitRequest,
    ContestSubmitResponse,
    ContestResultUpdate,
    MCQReviewItem,
    CodingReviewItem,
    ProctoringViolation,
    ProctoringTelemetry,
    ProctoringConfig,
    CodingProblemState,
    ContestSessionSyncRequest,
    ScoreBucket,
    QuestionAccuracyStat,
    ProblemAcceptanceStat,
    ProctoringSummaryStats,
    ContestAnalyticsResponse,
    ContestSubmissionsResponse,
    CandidateSubmissionItem,
)
from app.mcq.service import MCQService
from app.contests import submits
from app.questions.limits import limits_by_language
from app.questions.service import QuestionService

logger = logging.getLogger(__name__)

# Copies of the questions. Most of a session's size, and not part of a result.
_WITHOUT_QUESTIONS = {"mcqQuestions": 0, "codingQuestions": 0}


class ContestNotEnded(Exception):
    """The page thought the time was up. clock has the real end."""

    def __init__(self, clock: Dict[str, str]):
        super().__init__("The contest is still running.")
        self.clock = clock


def slugify(text: str) -> str:
    slug = text.lower().strip()
    slug = re.sub(r"[^\w\s-]", "", slug)
    slug = re.sub(r"[\s_-]+", "-", slug)
    return slug.strip("-")


def _safe_get(obj: Any, key: str, default: Any = None) -> Any:
    """Helper to safely retrieve a property from either a dict or an object."""
    if obj is None:
        return default
    if isinstance(obj, dict):
        return obj.get(key, default)
    return getattr(obj, key, default)


def _enum_str(val: Any) -> Optional[str]:
    if val is None:
        return None
    return val.value if hasattr(val, "value") else str(val)


def _infractions_count(doc: Dict[str, Any]) -> int:
    proc = doc.get("proctoring") or {}
    if not isinstance(proc, dict):
        return (
            (getattr(proc, "tabSwitchCount", 0) or 0)
            + (getattr(proc, "copyPasteAttempts", 0) or 0)
            + (getattr(proc, "fullscreenExitCount", 0) or 0)
        )
    return (
        int(proc.get("tabSwitchCount") or 0)
        + int(proc.get("copyPasteAttempts") or 0)
        + int(proc.get("fullscreenExitCount") or 0)
    )


def _build_contest_summary(
    raw: Any,
    fallback_mcq_count: int = 0,
    fallback_coding_count: int = 0,
) -> ContestSummary:
    has_mcq = bool(_safe_get(raw, "hasMcq", True))
    mcq_cfg = _safe_get(raw, "mcqConfig")
    mcq_mode = _enum_str(_safe_get(mcq_cfg, "mode")) if (has_mcq and mcq_cfg) else None
    if has_mcq and mcq_cfg:
        q_ids = _safe_get(mcq_cfg, "questionIds", []) or []
        mcq_count = len(q_ids) if mcq_mode == "MANUAL" else int(_safe_get(mcq_cfg, "totalQuestions", 25) or 0)
    else:
        mcq_count = fallback_mcq_count

    has_coding = bool(_safe_get(raw, "hasCoding", True))
    coding_cfg = _safe_get(raw, "codingConfig")
    coding_mode = _enum_str(_safe_get(coding_cfg, "mode")) if (has_coding and coding_cfg) else None
    if has_coding and coding_cfg:
        c_ids = _safe_get(coding_cfg, "questionIds", []) or []
        coding_count = len(c_ids) if coding_mode == "MANUAL" else int(_safe_get(coding_cfg, "totalQuestions", 3) or 0)
    else:
        coding_count = fallback_coding_count

    raw_proc = _safe_get(raw, "proctoringConfig")
    if isinstance(raw_proc, dict):
        proc_cfg = ProctoringConfig(**raw_proc)
    elif isinstance(raw_proc, ProctoringConfig):
        proc_cfg = raw_proc
    else:
        proc_cfg = ProctoringConfig()

    return ContestSummary(
        id=str(_safe_get(raw, "id", "")),
        title=_safe_get(raw, "title", ""),
        slug=_safe_get(raw, "slug", ""),
        description=_safe_get(raw, "description", ""),
        durationMinutes=int(_safe_get(raw, "durationMinutes", 90) or 90),
        hasMcq=has_mcq,
        hasCoding=has_coding,
        mcqQuestionsCount=mcq_count,
        codingQuestionsCount=coding_count,
        totalPoints=int(_safe_get(raw, "totalPoints", 55) or 0),
        status=_safe_get(raw, "status", ContestStatus.PUBLISHED),
        revealPoolAfterCompletion=bool(_safe_get(raw, "revealPoolAfterCompletion", False)),
        startTime=_safe_get(raw, "startTime") or None,
        endTime=_safe_get(raw, "endTime") or None,
        targetCollege=_safe_get(raw, "targetCollege") or None,
        targetEmails=[
            str(e).strip().lower()
            for e in (_safe_get(raw, "targetEmails") or [])
            if str(e).strip()
        ],
        proctoringConfig=proc_cfg,
        mcqMode=mcq_mode,
        codingMode=coding_mode,
        createdAt=_safe_get(raw, "createdAt", "") or "",
        updatedAt=_safe_get(raw, "updatedAt", "") or "",
    )


def _format_title(question: Any) -> Dict[str, Any]:
    return {"title": question.title, "difficulty": getattr(question.difficulty, "value", str(question.difficulty))}


def _format_candidate_submission_item(s: Dict[str, Any], rank: Optional[int]) -> CandidateSubmissionItem:
    proc = s.get("proctoring") or {}
    sub_id = str(s.get("id") or s.get("_id") or "")
    return CandidateSubmissionItem(
        id=sub_id,
        submissionId=str(s.get("submissionId") or sub_id),
        contestId=str(s.get("contestId") or ""),
        studentId=s.get("studentId"),
        studentName=s.get("studentName"),
        studentEmail=s.get("studentEmail"),
        status=s.get("status"),
        isAutoSubmitted=bool(s.get("isAutoSubmitted", False)),
        startedAt=s.get("startedAt"),
        submittedAt=s.get("submittedAt"),
        updatedAt=s.get("updatedAt"),
        totalScore=float(s.get("totalScore") or 0),
        maxTotalScore=float(s.get("maxTotalScore") if s.get("maxTotalScore") is not None else 100),
        percentage=float(s.get("percentage") or 0.0),
        mcqScore=float(s.get("mcqScore") or 0),
        maxMcqScore=float(s.get("maxMcqScore") or 0),
        mcqCorrectCount=int(s.get("mcqCorrectCount") or 0),
        mcqTotalCount=int(s.get("mcqTotalCount") or 0),
        codingScore=float(s.get("codingScore") or 0),
        maxCodingScore=float(s.get("maxCodingScore") or 0),
        codingProblemsAttempted=int(s.get("codingProblemsAttempted") or 0),
        codingTotalCount=int(s.get("codingTotalCount") or 0),
        timeSpentSeconds=int(s.get("timeSpentSeconds") or 0),
        rank=rank,
        checking=bool(s.get("pendingSubmits")),
        systemErrors=s.get("systemErrors") or [],
        proctoring=ProctoringTelemetry(
            tabSwitchCount=int(proc.get("tabSwitchCount") or 0),
            copyPasteAttempts=int(proc.get("copyPasteAttempts") or 0),
            fullscreenExitCount=int(proc.get("fullscreenExitCount") or 0),
        ),
    )


def _accumulate_problem_languages(
    cb_entries: List[Dict[str, Any]],
    cs_entries: List[Dict[str, Any]],
    lang_counts_by_qid: Dict[str, Dict[str, int]],
) -> None:
    """Update per-problem language usage counts from a candidate's codingBreakdown and codingState."""
    breakdown_status_map = {
        str(b.get("qid")): str(b.get("status") or "")
        for b in cb_entries
        if b.get("qid")
    }
    for entry in cs_entries:
        qid = str(entry.get("qid") or "")
        if not qid:
            continue
        state_status = str(entry.get("status") or "")
        cb_status = breakdown_status_map.get(qid, "")
        code_langs = entry.get("codeLangs") or []
        nonempty_langs = [str(c.get("k")).strip().lower() for c in code_langs if c.get("hasCode") and c.get("k")]
        was_attempted = (
            (cb_status not in ("", "UNATTEMPTED"))
            or (state_status not in ("", "UNATTEMPTED"))
            or bool(entry.get("subId"))
            or bool(nonempty_langs)
        )
        if not was_attempted:
            continue
        raw_lang = entry.get("lang")
        chosen_lang = str(raw_lang).strip().lower() if raw_lang else (nonempty_langs[0] if nonempty_langs else "")
        if chosen_lang:
            bucket = lang_counts_by_qid.setdefault(qid, {})
            bucket[chosen_lang] = bucket.get(chosen_lang, 0) + 1


class ContestService:
    def __init__(self, db):
        self.db = db
        self._memory_contests: Dict[str, Dict[str, Any]] = {}
        self._memory_submissions: Dict[str, Dict[str, Any]] = {}

    def _get_contests_coll(self):
        if self.db is not None:
            if hasattr(self.db, "contests"):
                return self.db.contests
            if hasattr(self.db, "__getitem__"):
                try:
                    return self.db["contests"]
                except Exception:
                    pass
        return None

    def _get_submissions_coll(self):
        if self.db is not None:
            if hasattr(self.db, "contest_submissions"):
                return self.db.contest_submissions
            if hasattr(self.db, "__getitem__"):
                try:
                    return self.db["contest_submissions"]
                except Exception:
                    pass
        return None

    def seed_sample_contest(self, force: bool = False) -> Optional[Contest]:
        """Seeds the standard 25 MCQ + 3 Coding question contest."""
        coll = self._get_contests_coll()
        if coll is not None and not force:
            doc = coll.find_one({"$or": [{"slug": "zap-grand-assessment-1"}, {"_id": "contest-grand-01"}]})
            if doc:
                doc["id"] = str(doc.get("id") or doc.get("_id"))
                doc.pop("_id", None)
                return Contest(**doc)
        elif coll is None and not force:
            doc = self._memory_contests.get("contest-grand-01")
            if doc:
                clean = dict(doc)
                clean["id"] = str(clean.get("id") or clean.get("_id"))
                clean.pop("_id", None)
                return Contest(**clean)

        # Fetch available MCQs from DB/memory
        mcq_service = MCQService(self.db)
        mcqs = mcq_service.list_questions(status="PUBLISHED", summary=True)
        mcq_ids = [q.id for q in mcqs[:25]] if mcqs else []

        # Fetch available coding questions from DB/memory
        q_service = QuestionService(self.db)
        questions = q_service.list_questions(status="PUBLISHED", summary=True)
        coding_ids = [q.id for q in questions[:3]] if questions else []

        sample_contest = Contest(
            id="contest-grand-01",
            title="ZAP Grand Assessment #1: Core CS & Programming",
            slug="zap-grand-assessment-1",
            description=(
                "Comprehensive full-stack technical evaluation featuring 25 core Computer Science "
                "multiple-choice questions (covering Data Structures, DBMS, Networks, and OOPS) "
                "and 3 hands-on algorithm coding challenges in Monaco multi-language judge."
            ),
            durationMinutes=90,
            hasMcq=True,
            hasCoding=True,
            mcqConfig=MCQSectionConfig(
                enabled=True,
                mode=SelectionMode.MANUAL if len(mcq_ids) >= 25 else SelectionMode.RANDOM,
                questionIds=mcq_ids,
                randomRules=[
                    MCQRandomRule(category="DSA", count=10),
                    MCQRandomRule(category="DBMS", count=5),
                    MCQRandomRule(category="NETWORKS", count=5),
                    MCQRandomRule(category="OOPS", count=5),
                ],
                totalQuestions=25,
                pointsPerQuestion=1,
            ),
            codingConfig=CodingSectionConfig(
                enabled=True,
                mode=SelectionMode.MANUAL if len(coding_ids) >= 3 else SelectionMode.RANDOM,
                questionIds=coding_ids,
                randomRules=[
                    CodingRandomRule(difficulty="EASY", count=1),
                    CodingRandomRule(difficulty="MEDIUM", count=1),
                    CodingRandomRule(difficulty="HARD", count=1),
                ],
                totalQuestions=3,
                pointsPerQuestion=10,
            ),
            status=ContestStatus.PUBLISHED,
            totalPoints=55,
            createdBy="system-seed",
        )

        coll = self._get_contests_coll()
        doc = sample_contest.model_dump()
        doc["_id"] = sample_contest.id
        if coll is not None:
            coll.update_one(
                {"$or": [{"_id": sample_contest.id}, {"slug": sample_contest.slug}]},
                {"$set": doc},
                upsert=True,
            )
        else:
            self._memory_contests[sample_contest.id] = doc

        return sample_contest

    def _get_submitted_contest_ids(self, student_id: Optional[str], student_email: Optional[str]) -> set:
        """Return contest IDs for which the student has a SUBMITTED session."""
        id_conditions = []
        if student_id and student_id.strip():
            id_conditions.append({"studentId": student_id.strip()})
        if student_email and student_email.strip():
            id_conditions.append({"studentEmail": student_email.strip().lower()})
        if not id_conditions:
            return set()

        sub_coll = self._get_submissions_coll()
        completed_ids = set()
        if sub_coll is not None:
            cursor = sub_coll.find(
                {"status": "SUBMITTED", "$or": id_conditions},
                {"contestId": 1},
            )
            for doc in cursor:
                cid = doc.get("contestId")
                if cid:
                    completed_ids.add(str(cid))
        else:
            norm_id = student_id.strip() if student_id else None
            norm_email = student_email.strip().lower() if student_email else None
            for s in self._memory_submissions.values():
                if s.get("status") != "SUBMITTED":
                    continue
                matches = (norm_id and s.get("studentId") == norm_id) or (
                    norm_email and str(s.get("studentEmail", "")).lower() == norm_email
                )
                if matches and s.get("contestId"):
                    completed_ids.add(str(s["contestId"]))
        return completed_ids

    @staticmethod
    def _normalize_college(value: Optional[str]) -> Optional[str]:
        if not value:
            return None
        cleaned = str(value).strip()
        if not cleaned or cleaned.upper() == "ALL":
            return None
        return cleaned

    @staticmethod
    def _colleges_match(target_college: Optional[str], student_college: Optional[str]) -> bool:
        norm_target = ContestService._normalize_college(target_college)
        if not norm_target:
            return True
        norm_student = ContestService._normalize_college(student_college)
        if not norm_student:
            return False
        return norm_target.lower() == norm_student.lower()

    @staticmethod
    def _emails_match(target_emails: Optional[List[str]], student_email: Optional[str]) -> bool:
        allowed = {str(e).strip().lower() for e in (target_emails or []) if str(e).strip()}
        if not allowed:
            return True
        if not student_email or not student_email.strip():
            return False
        return student_email.strip().lower() in allowed

    def _resolve_student_email(
        self,
        student_id: Optional[str],
        student_email: Optional[str],
    ) -> Optional[str]:
        """Resolve normalized student email from param or users collection."""
        if student_email and student_email.strip():
            return student_email.strip().lower()
        if self.db is not None and hasattr(self.db, "users") and student_id and student_id.strip() and student_id.strip() != "student-anonymous":
            sid = student_id.strip()
            user_doc = self.db.users.find_one(
                {"$or": [{"id": sid}, {"_id": sid}, {"studentId": sid}]},
                {"email": 1},
            )
            if isinstance(user_doc, dict) and user_doc.get("email"):
                return str(user_doc["email"]).strip().lower()
        return None

    def _resolve_student_college(
        self,
        student_id: Optional[str],
        student_email: Optional[str],
        student_college: Optional[str],
    ) -> Optional[str]:
        """Resolve authoritative student collegeName from users collection when available, else fallback to param."""
        if self.db is not None and hasattr(self.db, "users"):
            conditions = []
            if student_id and student_id.strip() and student_id.strip() != "student-anonymous":
                sid = student_id.strip()
                conditions.extend([{"id": sid}, {"_id": sid}, {"studentId": sid}])
            if student_email and student_email.strip():
                conditions.append({"email": student_email.strip().lower()})
            if conditions:
                user_doc = self.db.users.find_one({"$or": conditions}, {"collegeName": 1})
                if isinstance(user_doc, dict) and user_doc.get("collegeName"):
                    resolved = self._normalize_college(user_doc.get("collegeName"))
                    if resolved:
                        return resolved
        return self._normalize_college(student_college)

    def list_contests(
        self,
        status: Optional[str] = None,
        summary: bool = True,
        student_id: Optional[str] = None,
        student_email: Optional[str] = None,
        student_college: Optional[str] = None,
        is_admin: bool = False,
    ) -> List[Any]:
        coll = self._get_contests_coll()
        # Auto-seed sample contest if completely empty
        if coll is not None:
            count = coll.count_documents({})
            if count == 0:
                self.seed_sample_contest(force=False)
        else:
            if len(self._memory_contests) == 0:
                self.seed_sample_contest(force=False)

        raw_statuses = [s.strip().upper() for s in (status or "").split(",") if s.strip()]
        is_all = not raw_statuses or "ALL" in raw_statuses
        query: Dict[str, Any] = {}
        if not is_all:
            query["status"] = raw_statuses[0] if len(raw_statuses) == 1 else {"$in": raw_statuses}

        results = []
        if coll is not None:
            cursor = coll.find(query).sort("createdAt", -1)
            for doc in cursor:
                doc["id"] = str(doc.get("id") or doc.get("_id"))
                doc.pop("_id", None)
                results.append(doc)
        else:
            for doc in self._memory_contests.values():
                doc_status = str(doc.get("status", "")).upper()
                if not is_all and doc_status not in raw_statuses:
                    continue
                clean = dict(doc)
                clean["id"] = str(clean.get("id") or clean.get("_id"))
                clean.pop("_id", None)
                results.append(clean)

        # COMPLETED contests are only visible to students who already submitted them
        filter_completed_for_student = bool(student_id or student_email) or (len(raw_statuses) > 1 and "COMPLETED" in raw_statuses)
        if filter_completed_for_student:
            submitted_contest_ids = self._get_submitted_contest_ids(student_id, student_email)
            results = [
                r for r in results
                if str(r.get("status", "")).upper() != ContestStatus.COMPLETED.value
                or str(r.get("id", "")) in submitted_contest_ids
            ]

        # College- and email-restricted contests are only visible to matching logged-in students (or admins)
        if not is_admin:
            resolved_college = self._resolve_student_college(student_id, student_email, student_college)
            resolved_email = self._resolve_student_email(student_id, student_email)
            results = [
                r for r in results
                if self._colleges_match(r.get("targetCollege"), resolved_college)
                and self._emails_match(r.get("targetEmails"), resolved_email)
            ]

        if summary:
            return [_build_contest_summary(r) for r in results]

        return [Contest(**r) for r in results]

    def get_contest(self, contest_id_or_slug: str) -> Optional[Contest]:
        key = (contest_id_or_slug or "").strip()
        if not key:
            return None

        coll = self._get_contests_coll()
        if coll is not None:
            doc = coll.find_one({
                "$or": [
                    {"_id": key},
                    {"id": key},
                    {"slug": key},
                    {"slug": key.lower()},
                ]
            })
            if doc:
                doc["id"] = str(doc.get("id") or doc.get("_id"))
                doc.pop("_id", None)
                return Contest(**doc)
            if key.lower() in ["zap-grand-assessment-1", "contest-grand-01"]:
                return self.seed_sample_contest(force=False)
            return None

        for doc in self._memory_contests.values():
            if (
                doc.get("id") == key
                or doc.get("slug") == key
                or (doc.get("slug") and doc.get("slug").lower() == key.lower())
            ):
                clean = dict(doc)
                clean["id"] = str(clean.get("id") or clean.get("_id"))
                clean.pop("_id", None)
                return Contest(**clean)
        if key.lower() in ["zap-grand-assessment-1", "contest-grand-01"]:
            return self.seed_sample_contest(force=False)
        return None

    def create_contest(self, payload: ContestCreate, created_by: str = "admin") -> Contest:
        slug = slugify(payload.slug) if payload.slug else slugify(payload.title)
        if not slug:
            slug = f"contest-{uuid.uuid4().hex[:6]}"
        payload.slug = slug

        existing = self.get_contest(payload.slug)
        if existing:
            payload.slug = f"{payload.slug}-{uuid.uuid4().hex[:4]}"

        now = datetime.now(timezone.utc).isoformat()
        contest = Contest(
            **payload.model_dump(),
            id=f"contest-{uuid.uuid4().hex[:8]}",
            createdBy=created_by,
            createdAt=now,
            updatedAt=now,
        )

        coll = self._get_contests_coll()
        doc = contest.model_dump()
        doc["_id"] = contest.id
        if coll is not None:
            coll.insert_one(doc)
        else:
            self._memory_contests[contest.id] = doc

        return contest

    def update_contest(self, contest_id: str, payload: ContestUpdate) -> Optional[Contest]:
        existing = self.get_contest(contest_id)
        if not existing:
            return None

        raw_update = payload.model_dump(mode="json", exclude_unset=True)
        update_data = {k: v for k, v in raw_update.items() if v is not None}
        if "targetCollege" in raw_update:
            update_data["targetCollege"] = self._normalize_college(raw_update["targetCollege"])
        if "targetEmails" in raw_update:
            update_data["targetEmails"] = raw_update["targetEmails"] or []
        if "slug" in update_data:
            normalized_slug = slugify(update_data["slug"]) or existing.slug
            colliding = self.get_contest(normalized_slug)
            if colliding and colliding.id != existing.id:
                normalized_slug = f"{normalized_slug}-{uuid.uuid4().hex[:4]}"
            update_data["slug"] = normalized_slug
        update_data["updatedAt"] = datetime.now(timezone.utc).isoformat()
        if "status" in update_data:
            # Completing or archiving a contest ends it for everybody, opening it again does not.
            closed = update_data["status"] in submits.CLOSED
            if not closed:
                update_data["endedAt"] = None
            elif existing.status.value not in submits.CLOSED:
                update_data["endedAt"] = update_data["updatedAt"]

        coll = self._get_contests_coll()
        if coll is not None:
            coll.update_one(
                {"$or": [{"_id": existing.id}, {"id": existing.id}]},
                {"$set": update_data},
            )
        else:
            self._memory_contests[existing.id].update(update_data)

        return self.get_contest(existing.id)

    def delete_contest(self, contest_id: str) -> bool:
        existing = self.get_contest(contest_id)
        if not existing:
            return False

        coll = self._get_contests_coll()
        if coll is not None:
            coll.delete_one({"$or": [{"_id": existing.id}, {"id": existing.id}]})
            subs_coll = self._get_submissions_coll()
            if subs_coll is not None:
                subs_coll.delete_many({"contestId": existing.id})
        else:
            self._memory_contests.pop(existing.id, None)
            to_remove = [k for k, v in self._memory_submissions.items() if v.get("contestId") == existing.id]
            for k in to_remove:
                self._memory_submissions.pop(k, None)

        return True

    def get_candidate_submission(self, contest_id_or_slug: str, student_id_or_sub_id: str) -> Optional[Dict[str, Any]]:
        """Fetches the full submission details (including codingState and proctoring logs) for a single candidate."""
        contest = self.get_contest(contest_id_or_slug)
        if not contest:
            raise ValueError(f"Contest '{contest_id_or_slug}' not found")

        coll = self._get_submissions_coll()
        target = student_id_or_sub_id.strip()
        query = {
            "contestId": contest.id,
            "$or": [
                {"_id": target},
                {"id": target},
                {"submissionId": target},
                {"studentId": target},
                {"studentEmail": target.lower()},
            ],
        }

        if coll is not None:
            doc = coll.find_one(query)
            if doc and self._update_late_marks([doc])[1]:
                doc = coll.find_one({"_id": doc["_id"]})
            if doc:
                clean = dict(doc)
                clean["id"] = clean.get("id") or str(clean.get("_id"))
                clean.pop("_id", None)
                return clean
            return None
        else:
            for s in self._memory_submissions.values():
                if s.get("contestId") == contest.id:
                    sid = str(s.get("id") or s.get("_id") or s.get("submissionId") or "")
                    st_id = str(s.get("studentId") or "")
                    st_email = str(s.get("studentEmail") or "").lower()
                    if target in (sid, st_id, st_email):
                        clean = dict(s)
                        clean["id"] = clean.get("id") or str(clean.get("_id"))
                        clean.pop("_id", None)
                        return clean
            return None

    def delete_contest_submission(self, contest_id_or_slug: str, student_id_or_sub_id: str) -> bool:
        """Deletes/resets a particular candidate's contest submission and session so they can retake it."""
        contest = self.get_contest(contest_id_or_slug)
        if not contest:
            raise ValueError(f"Contest '{contest_id_or_slug}' not found")

        coll = self._get_submissions_coll()
        target = student_id_or_sub_id.strip()
        query = {
            "contestId": contest.id,
            "$or": [
                {"_id": target},
                {"id": target},
                {"studentId": target},
                {"studentEmail": target.lower()},
            ],
        }

        deleted = False
        if coll is not None:
            res = coll.delete_many(query)
            deleted = res.deleted_count > 0

        # Also clean memory submissions
        to_delete = [
            k for k, v in self._memory_submissions.items()
            if v.get("contestId") == contest.id and (
                v.get("id") == target or
                v.get("studentId") == target or
                v.get("studentEmail", "").lower() == target.lower() or
                k == target
            )
        ]
        for k in to_delete:
            self._memory_submissions.pop(k, None)
            deleted = True

        return deleted

    def _is_session_expired(self, contest: Contest, session_doc: Dict[str, Any]) -> bool:
        """Whether the server may finish this session. A few seconds after the end, so that what
        the student's page sent at the last moment still arrives."""
        end = submits.session_end(contest, session_doc)
        if end:
            return datetime.now(timezone.utc) > end + submits.GRACE
        return session_doc.get("timeSpentSeconds", 0) >= (contest.durationMinutes or 90) * 60

    def _clock(self, contest: Contest, session_doc: Dict[str, Any]) -> Dict[str, str]:
        """The student's end and the time now, both by the server's clock."""
        end = submits.session_end(contest, session_doc)
        clock = {"serverNow": datetime.now(timezone.utc).isoformat()}
        return {**clock, "endsAt": end.isoformat()} if end else clock

    def _auto_finalize_expired_sessions(self, contest: Contest) -> int:
        """Finishes every session of this contest whose time is over, and adds the results that
        have arrived since a session was finished. Returns how many finished sessions still wait
        for a result. One small read if there is nothing to do."""
        coll = self._get_submissions_coll()
        if coll is None:
            for s in list(self._memory_submissions.values()):
                if s.get("contestId") == contest.id and s.get("status") == "IN_PROGRESS" and self._is_session_expired(contest, s):
                    self._finish(contest, s, None)
            return 0

        open_sessions = list(coll.find(
            {"contestId": contest.id, "$or": [{"status": "IN_PROGRESS"}, {"pendingSubmits": {"$exists": True}}]},
            {"status": 1, "startedAt": 1, "timeSpentSeconds": 1, "pendingSubmits": 1},
        ))
        checking, _ = self._update_late_marks([s for s in open_sessions if s.get("pendingSubmits")])
        expired = [
            s["_id"] for s in open_sessions
            if s.get("status") == "IN_PROGRESS" and self._is_session_expired(contest, s)
        ]
        if contest.status == ContestStatus.DRAFT or not expired:
            return checking
        for doc in list(coll.find({"_id": {"$in": expired}})):
            try:
                checking += bool(self._finish(contest, doc, None).pendingSubmits)
            except Exception:
                # The others must still be finished, and this one is tried again at the next open.
                logger.exception("Could not finish contest session %s", doc["_id"])
        return checking

    def _update_late_marks(self, sessions: List[Dict[str, Any]]) -> Tuple[int, bool]:
        """Adds results that arrived after these sessions were finished. Needs only _id and
        pendingSubmits of each. Returns how many still wait, and whether any was changed.

        The number of reads does not depend on the number of students. A session is changed only
        if its pendingSubmits are still those that were read. They only ever get fewer, so an
        update that knows less cannot replace one that knows more."""
        coll = self._get_submissions_coll()
        sessions = [s for s in sessions if s.get("pendingSubmits")]
        still_waiting, changed = 0, False
        while sessions:
            ids = {i for s in sessions for i in s["pendingSubmits"]}
            news = submits.load(self.db, ids)
            never_saved = ids - set(news)
            finished = {i for i, submit in news.items() if submit["status"] in ("COMPLETED", "FAILED")}
            with_news = [s["_id"] for s in sessions if (finished | never_saved) & set(s["pendingSubmits"])]
            still_waiting += len(sessions) - len(with_news)
            if not with_news:
                break

            docs = list(coll.find(
                {"_id": {"$in": with_news}, "pendingSubmits": {"$exists": True}},
                {"submits": 1, "pendingSubmits": 1, "codingBreakdown": 1, "codingTotalCount": 1, "mcqPercentage": 1, "sections": 1},
            ))
            results = submits.load(self.db, {s["id"] for doc in docs for s in doc["submits"]})
            sessions = []
            for doc in docs:
                items = [CodingReviewItem(**item) for item in doc["codingBreakdown"]]
                pending = submits.mark_coding(items, doc["submits"], results)
                if pending == doc["pendingSubmits"]:
                    still_waiting += 1
                    continue
                fields, gone = self._marks_fields(items, pending)
                fields.update(submits.totals(
                    items, doc["codingTotalCount"], doc["mcqPercentage"], doc["sections"]["mcq"], doc["sections"]["coding"],
                ))
                if coll.update_one(
                    {"_id": doc["_id"], "pendingSubmits": doc["pendingSubmits"]},
                    {"$set": fields, **({"$unset": gone} if gone else {})},
                ).matched_count:
                    still_waiting += bool(pending)
                    changed = True
                else:
                    # Another request was faster. Look again whether it knew everything.
                    current = coll.find_one({"_id": doc["_id"]}, {"pendingSubmits": 1})
                    changed = True
                    if current and current.get("pendingSubmits"):
                        sessions.append(current)
        return still_waiting, changed

    @staticmethod
    def _marks_fields(items: List[CodingReviewItem], pending: List[str]) -> Tuple[Dict[str, Any], Dict[str, str]]:
        """What to set and what to remove in a session for these coding marks."""
        fields: Dict[str, Any] = {"codingBreakdown": [item.model_dump() for item in items]}
        optional = {"pendingSubmits": pending, "systemErrors": [i.questionId for i in items if i.systemError]}
        fields.update({name: value for name, value in optional.items() if value})
        return fields, {name: "" for name, value in optional.items() if not value}

    def _saved_result(self, query: Dict[str, Any], leave_out: Dict[str, int] = _WITHOUT_QUESTIONS) -> Optional[Dict[str, Any]]:
        """A finished session with all results that have arrived, or None."""
        coll = self._get_submissions_coll()
        query = {**query, "status": "SUBMITTED"}
        doc = coll.find_one(query, leave_out or None)
        if doc and self._update_late_marks([doc])[1]:
            doc = coll.find_one({"_id": doc["_id"]}, leave_out or None)
        if doc:
            doc.pop("_id", None)
        return doc

    def get_result(self, contest_id: str, session_id: str, waiting_for: List[str]) -> ContestResultUpdate:
        """For a page that waits for the Submits in waiting_for."""
        if self.db is not None:
            if waiting_for and not submits.may_have_news(self.db, waiting_for):
                return ContestResultUpdate(changed=False)
            doc = self._saved_result(
                {"_id": session_id, "contestId": contest_id}, {**_WITHOUT_QUESTIONS, "codingState": 0}
            )
            if doc:
                return ContestResultUpdate(changed=True, submission=ContestSubmitResponse(**doc))
        raise ValueError("This contest result does not exist.")

    def start_contest_session(
        self,
        contest_id_or_slug: str,
        student_id: str,
        student_email: Optional[str] = None,
        student_name: Optional[str] = None,
        student_college: Optional[str] = None,
        is_admin: bool = False,
    ) -> ContestStartResponse:
        """Resolves questions for this contest session, masking correct answers for security.
        Maintains persistent in-progress state and prevents re-attempting if already submitted.
        """
        contest = self.get_contest(contest_id_or_slug)
        if not contest:
            raise ValueError(f"Contest '{contest_id_or_slug}' not found")
        if contest.status == ContestStatus.DRAFT:
            raise PermissionError("This contest is currently in draft mode and is not available.")
        if contest.targetCollege and not is_admin:
            resolved_college = self._resolve_student_college(student_id, student_email, student_college)
            if not self._colleges_match(contest.targetCollege, resolved_college):
                raise PermissionError(
                    f"This contest is restricted to {contest.targetCollege} students."
                )
        if contest.targetEmails and not is_admin:
            resolved_email = self._resolve_student_email(student_id, student_email)
            if not self._emails_match(contest.targetEmails, resolved_email):
                raise PermissionError(
                    "This contest is restricted to invited participants only."
                )

        coll = self._get_submissions_coll()
        now = datetime.now(timezone.utc).isoformat()

        # Build student match conditions
        id_conditions = [{"studentId": student_id}]
        if student_email:
            id_conditions.append({"studentEmail": student_email.lower().strip()})
        query = {
            "contestId": contest.id,
            "$or": id_conditions
        }

        existing_doc = None
        if coll is not None:
            existing_doc = coll.find_one(query)
        else:
            for s in self._memory_submissions.values():
                if s.get("contestId") == contest.id and (
                    s.get("studentId") == student_id or
                    (student_email and s.get("studentEmail", "").lower() == student_email.lower().strip())
                ):
                    existing_doc = s
                    break

        if existing_doc:
            session_status = existing_doc.get("status", "IN_PROGRESS")
            raw_proc_cfg = existing_doc.get("proctoringConfig")
            # Keep the proctoring rules frozen to the snapshot captured when the candidate started.
            session_proctoring_config = (
                ProctoringConfig(**raw_proc_cfg)
                if isinstance(raw_proc_cfg, dict)
                else contest.proctoringConfig
            )
            session_contest = contest.model_copy(update={"proctoringConfig": session_proctoring_config})
            # If already finalized/submitted, return completed record
            if session_status == "SUBMITTED":
                if coll is not None and self._update_late_marks([existing_doc])[1]:
                    existing_doc = coll.find_one({"_id": existing_doc["_id"]}) or existing_doc
                clean_sub = dict(existing_doc)
                clean_sub.pop("_id", None)
                coding_pool = (
                    self._resolve_coding_question_pool(contest.codingConfig)
                    if (
                        contest.status == ContestStatus.COMPLETED
                        and contest.revealPoolAfterCompletion
                        and contest.hasCoding
                        and contest.codingConfig
                    )
                    else []
                )
                return ContestStartResponse(
                    contest=session_contest,
                    mcqQuestions=clean_sub.get("mcqQuestions", []),
                    codingQuestions=clean_sub.get("codingQuestions", []),
                    startedAt=clean_sub.get("startedAt", now),
                    serverNow=datetime.now(timezone.utc),
                    sessionId=existing_doc.get("id") or str(existing_doc.get("_id")),
                    alreadySubmitted=True,
                    submission=clean_sub,
                    mcqAnswers=clean_sub.get("mcqAnswers", {}),
                    reviewedQuestionIds=clean_sub.get("reviewedQuestionIds", []),
                    codingState=clean_sub.get("codingState", {}),
                    proctoring=clean_sub.get("proctoring"),
                    proctoringConfig=session_proctoring_config,
                    timeSpentSeconds=clean_sub.get("timeSpentSeconds", 0),
                    codingQuestionPool=coding_pool,
                )

            # Check if this session has expired (exceeded duration or window) -> Auto submit!
            if self._is_session_expired(contest, existing_doc):
                clean_sub = self._finish(contest, existing_doc, None).model_dump()
                return ContestStartResponse(
                    contest=session_contest,
                    mcqQuestions=clean_sub.get("mcqQuestions", existing_doc.get("mcqQuestions", [])),
                    codingQuestions=clean_sub.get("codingQuestions", existing_doc.get("codingQuestions", [])),
                    startedAt=existing_doc.get("startedAt", now),
                    serverNow=datetime.now(timezone.utc),
                    sessionId=existing_doc.get("id") or str(existing_doc.get("_id")),
                    alreadySubmitted=True,
                    submission=clean_sub,
                    mcqAnswers=clean_sub.get("mcqAnswers", {}),
                    reviewedQuestionIds=clean_sub.get("reviewedQuestionIds", []),
                    codingState=clean_sub.get("codingState", {}),
                    proctoring=clean_sub.get("proctoring"),
                    proctoringConfig=session_proctoring_config,
                    timeSpentSeconds=clean_sub.get("timeSpentSeconds", (contest.durationMinutes or 90) * 60),
                )

            if contest.status == ContestStatus.ARCHIVED:
                raise PermissionError("This contest has been archived and is no longer accepting attempts.")
            if contest.status == ContestStatus.COMPLETED:
                raise PermissionError("This contest has been completed and is no longer accepting attempts.")

            # Resuming IN_PROGRESS session
            return ContestStartResponse(
                contest=session_contest,
                mcqQuestions=existing_doc.get("mcqQuestions", []),
                codingQuestions=existing_doc.get("codingQuestions", []),
                startedAt=existing_doc.get("startedAt", now),
                serverNow=datetime.now(timezone.utc),
                sessionId=existing_doc.get("id") or str(existing_doc.get("_id")),
                alreadySubmitted=False,
                submission=None,
                mcqAnswers=existing_doc.get("mcqAnswers", {}),
                mcqSubmittedAt=existing_doc.get("mcqSubmittedAt", {}),
                reviewedQuestionIds=existing_doc.get("reviewedQuestionIds", []),
                codingState=existing_doc.get("codingState", {}),
                proctoring=existing_doc.get("proctoring"),
                proctoringConfig=session_proctoring_config,
                timeSpentSeconds=existing_doc.get("timeSpentSeconds", 0),
                endsAt=submits.session_end(contest, existing_doc),
            )

        if contest.status == ContestStatus.ARCHIVED:
            raise PermissionError("This contest has been archived and is no longer accepting attempts.")
        if contest.status == ContestStatus.COMPLETED:
            raise PermissionError("This contest has been completed and is no longer accepting attempts.")

        # First-time candidate entry: resolve questions and initialize session
        resolved_mcqs = []
        if contest.hasMcq and contest.mcqConfig and contest.mcqConfig.enabled:
            resolved_mcqs = self._resolve_mcq_questions(contest.mcqConfig)

        resolved_coding = []
        if contest.hasCoding and contest.codingConfig and contest.codingConfig.enabled:
            resolved_coding = self._resolve_coding_questions(contest.codingConfig)

        session_id = f"csub-{uuid.uuid4().hex[:12]}"
        init_proctoring = {
            "tabSwitchCount": 0,
            "copyPasteAttempts": 0,
            "fullscreenExitCount": 0,
            "violationsLog": [],
        }

        initial_doc = {
            "_id": session_id,
            "id": session_id,
            "contestId": contest.id,
            "studentId": student_id,
            "studentEmail": (student_email or "").strip().lower(),
            "studentName": student_name or "",
            "status": "IN_PROGRESS",
            "startedAt": now,
            "updatedAt": now,
            "mcqQuestions": resolved_mcqs,
            "codingQuestions": resolved_coding,
            "mcqAnswers": {},
            "reviewedQuestionIds": [],
            "codingState": {},
            "proctoring": init_proctoring,
            "proctoringConfig": contest.proctoringConfig.model_dump(),
            "timeSpentSeconds": 0,
        }

        if coll is not None:
            coll.insert_one(initial_doc)
        else:
            self._memory_submissions[session_id] = initial_doc

        return ContestStartResponse(
            contest=contest,
            mcqQuestions=resolved_mcqs,
            codingQuestions=resolved_coding,
            startedAt=now,
            serverNow=datetime.now(timezone.utc),
            sessionId=session_id,
            alreadySubmitted=False,
            mcqAnswers={},
            reviewedQuestionIds=[],
            codingState={},
            proctoring=ProctoringTelemetry(**init_proctoring),
            proctoringConfig=contest.proctoringConfig,
            timeSpentSeconds=0,
            endsAt=submits.session_end(contest, initial_doc),
        )

    def _apply_sync_to_doc_dict(
        self,
        doc: Dict[str, Any],
        sync_data: ContestSessionSyncRequest,
        now: str
    ) -> None:
        """Applies delta and full sync updates in-place to an in-memory contest submission document."""
        doc["updatedAt"] = now
        if sync_data.timeSpentSeconds is not None:
            doc["timeSpentSeconds"] = sync_data.timeSpentSeconds

        # 1. MCQ Delta
        if sync_data.mcqDelta:
            if "mcqAnswers" not in doc or not isinstance(doc["mcqAnswers"], dict):
                doc["mcqAnswers"] = {}
            if "mcqSubmittedAt" not in doc or not isinstance(doc["mcqSubmittedAt"], dict):
                doc["mcqSubmittedAt"] = {}
            if sync_data.mcqDelta.selectedOptionId:
                doc["mcqAnswers"][sync_data.mcqDelta.questionId] = sync_data.mcqDelta.selectedOptionId
                doc["mcqSubmittedAt"][sync_data.mcqDelta.questionId] = sync_data.mcqDelta.submittedAt or now
            else:
                doc["mcqAnswers"].pop(sync_data.mcqDelta.questionId, None)
                doc["mcqSubmittedAt"].pop(sync_data.mcqDelta.questionId, None)

        # 2. Review Delta
        if sync_data.reviewDelta:
            if "reviewedQuestionIds" not in doc or not isinstance(doc["reviewedQuestionIds"], list):
                doc["reviewedQuestionIds"] = []
            r_list = doc["reviewedQuestionIds"]
            qid = sync_data.reviewDelta.questionId
            if sync_data.reviewDelta.isReviewed:
                if qid not in r_list:
                    r_list.append(qid)
            else:
                if qid in r_list:
                    r_list.remove(qid)

        # 3. Coding Delta
        if sync_data.codingDelta:
            if "codingState" not in doc or not isinstance(doc["codingState"], dict):
                doc["codingState"] = {}
            cd = sync_data.codingDelta
            qid = cd.questionId
            if qid not in doc["codingState"] or not isinstance(doc["codingState"][qid], dict):
                doc["codingState"][qid] = {
                    "code": {},
                    "lastLanguage": cd.language,
                    "status": cd.status or "ATTEMPTED",
                    "passedTestCases": 0,
                    "totalTestCases": 0,
                    "passPercentage": 0.0,
                }
            target = doc["codingState"][qid]
            if "code" not in target or not isinstance(target["code"], dict):
                target["code"] = {}
            target["code"][cd.language] = cd.code
            target["lastLanguage"] = cd.lastLanguage or cd.language
            if cd.status is not None:
                target["status"] = cd.status
            if cd.bestVerdict is not None:
                target["bestVerdict"] = cd.bestVerdict
            if cd.lastSubmissionId is not None:
                target["lastSubmissionId"] = cd.lastSubmissionId
            if cd.passedTestCases is not None:
                target["passedTestCases"] = cd.passedTestCases
            if cd.totalTestCases is not None:
                target["totalTestCases"] = cd.totalTestCases
            if cd.passPercentage is not None:
                target["passPercentage"] = cd.passPercentage
            if cd.submittedAt is not None:
                target["submittedAt"] = cd.submittedAt
            if cd.timeSpentSeconds is not None:
                target["timeSpentSeconds"] = cd.timeSpentSeconds

        # 4. Proctoring Delta
        if sync_data.proctoringDelta:
            if "proctoring" not in doc or not isinstance(doc["proctoring"], dict):
                doc["proctoring"] = {
                    "tabSwitchCount": 0,
                    "copyPasteAttempts": 0,
                    "fullscreenExitCount": 0,
                    "violationsLog": [],
                }
            pd = sync_data.proctoringDelta
            if pd.tabSwitchCount is not None:
                doc["proctoring"]["tabSwitchCount"] = pd.tabSwitchCount
            if pd.copyPasteAttempts is not None:
                doc["proctoring"]["copyPasteAttempts"] = pd.copyPasteAttempts
            if pd.fullscreenExitCount is not None:
                doc["proctoring"]["fullscreenExitCount"] = pd.fullscreenExitCount
            if pd.newViolation is not None:
                v_dict = (
                    pd.newViolation.model_dump()
                    if hasattr(pd.newViolation, "model_dump")
                    else pd.newViolation
                )
                doc["proctoring"].setdefault("violationsLog", []).append(v_dict)

        # 5. Full/Bulk fields
        is_delta_mode = sync_data.isDelta if sync_data.isDelta is not None else False
        if sync_data.mcqAnswers is not None:
            if "mcqAnswers" not in doc or not isinstance(doc["mcqAnswers"], dict):
                doc["mcqAnswers"] = {}
            if is_delta_mode:
                doc["mcqAnswers"].update(sync_data.mcqAnswers)
            else:
                doc["mcqAnswers"] = dict(sync_data.mcqAnswers)

        if sync_data.mcqSubmittedAt is not None:
            if "mcqSubmittedAt" not in doc or not isinstance(doc["mcqSubmittedAt"], dict):
                doc["mcqSubmittedAt"] = {}
            if is_delta_mode:
                doc["mcqSubmittedAt"].update(sync_data.mcqSubmittedAt)
            else:
                doc["mcqSubmittedAt"] = dict(sync_data.mcqSubmittedAt)

        if sync_data.reviewedQuestionIds is not None:
            doc["reviewedQuestionIds"] = list(sync_data.reviewedQuestionIds)

        if sync_data.codingState is not None:
            if "codingState" not in doc or not isinstance(doc["codingState"], dict):
                doc["codingState"] = {}
            if is_delta_mode:
                for qid, state in sync_data.codingState.items():
                    s_dict = state.model_dump() if hasattr(state, "model_dump") else dict(state)
                    if qid not in doc["codingState"]:
                        doc["codingState"][qid] = s_dict
                    else:
                        if "code" in s_dict and isinstance(s_dict["code"], dict):
                            doc["codingState"][qid].setdefault("code", {}).update(s_dict["code"])
                        for k, v in s_dict.items():
                            if k != "code":
                                doc["codingState"][qid][k] = v
            else:
                serialized = {}
                for qid, state in sync_data.codingState.items():
                    serialized[qid] = state.model_dump() if hasattr(state, "model_dump") else dict(state)
                doc["codingState"] = serialized

        if sync_data.proctoring is not None:
            doc["proctoring"] = (
                sync_data.proctoring.model_dump()
                if hasattr(sync_data.proctoring, "model_dump")
                else dict(sync_data.proctoring)
            )

    def sync_contest_session(
        self,
        contest_id_or_slug: str,
        sync_data: ContestSessionSyncRequest
    ) -> Dict[str, Any]:
        """Saves live in-progress contest state, answers, code, and proctoring telemetry in real-time.
        Supports both granular deltas and full state updates without overwriting untouched data.
        """
        contest = self.get_contest(contest_id_or_slug)
        if not contest:
            raise ValueError(f"Contest '{contest_id_or_slug}' not found")
        if contest.status == ContestStatus.DRAFT:
            raise PermissionError("This contest is currently in draft mode and cannot be synced.")

        coll = self._get_submissions_coll()
        now = datetime.now(timezone.utc).isoformat()

        id_conditions = [{"studentId": sync_data.studentId}]
        if sync_data.studentEmail:
            id_conditions.append({"studentEmail": sync_data.studentEmail.lower().strip()})
        query = {
            "contestId": contest.id,
            "$or": id_conditions
        }

        existing = None
        if coll is not None:
            existing = coll.find_one(query, {"status": 1, "startedAt": 1, "timeSpentSeconds": 1})
            if existing and existing.get("status") == "SUBMITTED":
                return self._already_submitted(query)
            if existing and self._is_session_expired(contest, existing):
                # Too late: what this request brings is not saved.
                result = self._finish(contest, coll.find_one({"_id": existing["_id"]}), None)
                return {
                    "ok": True,
                    "status": "SUBMITTED",
                    "alreadySubmitted": True,
                    "timeExpired": True,
                    "submission": result.model_dump(),
                }
        if contest.status == ContestStatus.ARCHIVED:
            raise PermissionError("This contest has been archived and is no longer accepting updates.")
        if contest.status == ContestStatus.COMPLETED:
            raise PermissionError("This contest has been completed and is no longer accepting updates.")

        set_fields: Dict[str, Any] = {"updatedAt": now}
        unset_fields: Dict[str, Any] = {}
        add_to_set_fields: Dict[str, Any] = {}
        pull_fields: Dict[str, Any] = {}
        push_fields: Dict[str, Any] = {}

        if sync_data.timeSpentSeconds is not None:
            set_fields["timeSpentSeconds"] = sync_data.timeSpentSeconds

        # 1. MCQ Delta
        if sync_data.mcqDelta:
            qid = sync_data.mcqDelta.questionId
            opt = sync_data.mcqDelta.selectedOptionId
            if opt:
                set_fields[f"mcqAnswers.{qid}"] = opt
                set_fields[f"mcqSubmittedAt.{qid}"] = sync_data.mcqDelta.submittedAt or now
            else:
                unset_fields[f"mcqAnswers.{qid}"] = ""
                unset_fields[f"mcqSubmittedAt.{qid}"] = ""

        # 2. Review Delta
        if sync_data.reviewDelta:
            qid = sync_data.reviewDelta.questionId
            if sync_data.reviewDelta.isReviewed:
                add_to_set_fields["reviewedQuestionIds"] = qid
            else:
                pull_fields["reviewedQuestionIds"] = qid

        # 3. Coding Delta
        if sync_data.codingDelta:
            cd = sync_data.codingDelta
            qid = cd.questionId
            lang = cd.language
            set_fields[f"codingState.{qid}.code.{lang}"] = cd.code
            set_fields[f"codingState.{qid}.lastLanguage"] = cd.lastLanguage or lang
            if cd.status is not None:
                set_fields[f"codingState.{qid}.status"] = cd.status
            if cd.bestVerdict is not None:
                set_fields[f"codingState.{qid}.bestVerdict"] = cd.bestVerdict
            if cd.lastSubmissionId is not None:
                set_fields[f"codingState.{qid}.lastSubmissionId"] = cd.lastSubmissionId
            if cd.passedTestCases is not None:
                set_fields[f"codingState.{qid}.passedTestCases"] = cd.passedTestCases
            if cd.totalTestCases is not None:
                set_fields[f"codingState.{qid}.totalTestCases"] = cd.totalTestCases
            if cd.passPercentage is not None:
                set_fields[f"codingState.{qid}.passPercentage"] = cd.passPercentage
            if cd.submittedAt is not None:
                set_fields[f"codingState.{qid}.submittedAt"] = cd.submittedAt
            if cd.timeSpentSeconds is not None:
                set_fields[f"codingState.{qid}.timeSpentSeconds"] = cd.timeSpentSeconds

        # 4. Proctoring Delta
        if sync_data.proctoringDelta:
            pd = sync_data.proctoringDelta
            if pd.tabSwitchCount is not None:
                set_fields["proctoring.tabSwitchCount"] = pd.tabSwitchCount
            if pd.copyPasteAttempts is not None:
                set_fields["proctoring.copyPasteAttempts"] = pd.copyPasteAttempts
            if pd.fullscreenExitCount is not None:
                set_fields["proctoring.fullscreenExitCount"] = pd.fullscreenExitCount
            if pd.newViolation is not None:
                v_dict = (
                    pd.newViolation.model_dump()
                    if hasattr(pd.newViolation, "model_dump")
                    else pd.newViolation
                )
                push_fields["proctoring.violationsLog"] = v_dict

        # 5. Full/Bulk fields
        is_delta_mode = sync_data.isDelta if sync_data.isDelta is not None else False
        if sync_data.mcqAnswers is not None:
            if is_delta_mode:
                for qid, ans in sync_data.mcqAnswers.items():
                    set_fields[f"mcqAnswers.{qid}"] = ans
            else:
                set_fields["mcqAnswers"] = sync_data.mcqAnswers

        if sync_data.mcqSubmittedAt is not None:
            if is_delta_mode:
                for qid, ts in sync_data.mcqSubmittedAt.items():
                    set_fields[f"mcqSubmittedAt.{qid}"] = ts
            else:
                set_fields["mcqSubmittedAt"] = sync_data.mcqSubmittedAt

        if sync_data.reviewedQuestionIds is not None:
            set_fields["reviewedQuestionIds"] = sync_data.reviewedQuestionIds

        if sync_data.codingState is not None:
            if is_delta_mode:
                for qid, state in sync_data.codingState.items():
                    s_dict = state.model_dump() if hasattr(state, "model_dump") else state
                    if isinstance(s_dict, dict):
                        for lang, code in s_dict.get("code", {}).items():
                            set_fields[f"codingState.{qid}.code.{lang}"] = code
                        for f in ["lastLanguage", "status", "bestVerdict", "lastSubmissionId", "passedTestCases", "totalTestCases", "passPercentage", "submittedAt", "timeSpentSeconds"]:
                            if f in s_dict and s_dict[f] is not None:
                                set_fields[f"codingState.{qid}.{f}"] = s_dict[f]
            else:
                serialized_coding = {}
                for qid, state in sync_data.codingState.items():
                    if hasattr(state, "model_dump"):
                        serialized_coding[qid] = state.model_dump()
                    elif isinstance(state, dict):
                        serialized_coding[qid] = state
                set_fields["codingState"] = serialized_coding

        if sync_data.proctoring is not None:
            set_fields["proctoring"] = (
                sync_data.proctoring.model_dump()
                if hasattr(sync_data.proctoring, "model_dump")
                else sync_data.proctoring
            )

        mongo_update: Dict[str, Any] = {}
        if set_fields:
            mongo_update["$set"] = set_fields
        if unset_fields:
            mongo_update["$unset"] = unset_fields
        if add_to_set_fields:
            mongo_update["$addToSet"] = add_to_set_fields
        if pull_fields:
            mongo_update["$pull"] = pull_fields
        if push_fields:
            mongo_update["$push"] = push_fields

        if coll is not None:
            # Only update if still IN_PROGRESS (cannot overwrite once SUBMITTED!)
            res = coll.update_one(
                {**query, "status": "IN_PROGRESS"},
                mongo_update
            )
            if res.matched_count == 0:
                if coll.find_one({**query, "status": "SUBMITTED"}, {"_id": 1}):
                    return self._already_submitted(query)
                new_id = f"csub-{uuid.uuid4().hex[:12]}"
                new_doc = {
                    "_id": new_id,
                    "id": new_id,
                    "contestId": contest.id,
                    "studentId": sync_data.studentId,
                    "studentEmail": (sync_data.studentEmail or "").strip().lower(),
                    "studentName": sync_data.studentName or "",
                    "status": "IN_PROGRESS",
                    "startedAt": now,
                    "updatedAt": now,
                    "mcqQuestions": [],
                    "codingQuestions": [],
                    "mcqAnswers": {},
                    "reviewedQuestionIds": [],
                    "codingState": {},
                    "proctoring": {
                        "tabSwitchCount": 0,
                        "copyPasteAttempts": 0,
                        "fullscreenExitCount": 0,
                        "violationsLog": [],
                    },
                    "timeSpentSeconds": 0,
                }
                self._apply_sync_to_doc_dict(new_doc, sync_data, now)
                coll.insert_one(new_doc)
        else:
            found = False
            for s_id, s in self._memory_submissions.items():
                if s.get("contestId") == contest.id and (
                    s.get("studentId") == sync_data.studentId or
                    (sync_data.studentEmail and s.get("studentEmail", "").lower() == sync_data.studentEmail.lower().strip())
                ):
                    if s.get("status") == "SUBMITTED":
                        clean = dict(s)
                        clean.pop("_id", None)
                        return {"ok": False, "status": "ALREADY_SUBMITTED", "alreadySubmitted": True, "submission": clean}
                    if self._is_session_expired(contest, s):
                        clean_sub = self._finish(contest, s, None).model_dump()
                        return {
                            "ok": True,
                            "status": "SUBMITTED",
                            "alreadySubmitted": True,
                            "timeExpired": True,
                            "submission": clean_sub,
                        }
                    self._apply_sync_to_doc_dict(s, sync_data, now)
                    existing = s
                    found = True
                    break
            if not found:
                new_id = f"csub-{uuid.uuid4().hex[:12]}"
                new_doc = {
                    "_id": new_id,
                    "id": new_id,
                    "contestId": contest.id,
                    "studentId": sync_data.studentId,
                    "studentEmail": (sync_data.studentEmail or "").strip().lower(),
                    "studentName": sync_data.studentName or "",
                    "status": "IN_PROGRESS",
                    "startedAt": now,
                    "updatedAt": now,
                    "mcqQuestions": [],
                    "codingQuestions": [],
                    "mcqAnswers": {},
                    "reviewedQuestionIds": [],
                    "codingState": {},
                    "proctoring": {
                        "tabSwitchCount": 0,
                        "copyPasteAttempts": 0,
                        "fullscreenExitCount": 0,
                        "violationsLog": [],
                    },
                    "timeSpentSeconds": 0,
                }
                self._apply_sync_to_doc_dict(new_doc, sync_data, now)
                self._memory_submissions[new_id] = new_doc

        return {"ok": True, "status": "SYNCED", **self._clock(contest, existing or {"startedAt": now})}

    def _already_submitted(self, query: Dict[str, Any]) -> Dict[str, Any]:
        return {
            "ok": False, "status": "ALREADY_SUBMITTED", "alreadySubmitted": True, "submission": self._saved_result(query),
        }

    def _resolve_mcq_questions(self, config: MCQSectionConfig) -> List[Dict[str, Any]]:
        mcq_service = MCQService(self.db)
        selected_docs = []

        if config.mode == SelectionMode.MANUAL and config.questionIds:
            for qid in config.questionIds:
                q = mcq_service.get_question(qid)
                if q:
                    selected_docs.append(q.model_dump())
        else:
            # RANDOM mode based on categories / rules
            all_mcqs = mcq_service.list_questions(status="PUBLISHED", summary=False)
            by_category: Dict[str, List[Any]] = {}
            for q in all_mcqs:
                by_category.setdefault(q.category.upper(), []).append(q)

            if config.randomRules:
                for rule in config.randomRules:
                    cat = rule.category.upper()
                    pool = by_category.get(cat, []) if cat != "ALL" else all_mcqs
                    sample_size = min(len(pool), rule.count)
                    if sample_size > 0:
                        sampled = random.sample(pool, sample_size)
                        for item in sampled:
                            if item.id not in [x["id"] for x in selected_docs]:
                                selected_docs.append(item.model_dump())
            else:
                target_count = config.totalQuestions or 25
                sample_size = min(len(all_mcqs), target_count)
                sampled = random.sample(all_mcqs, sample_size) if sample_size > 0 else []
                selected_docs = [q.model_dump() for q in sampled]

        # Security: mask isCorrect and remove explanations during active contest session
        masked_mcqs = []
        for doc in selected_docs:
            clean = dict(doc)
            clean.pop("explanation", None)
            masked_options = []
            for opt in clean.get("options", []):
                opt_copy = dict(opt)
                opt_copy.pop("isCorrect", None)
                opt_copy.pop("explanation", None)
                masked_options.append(opt_copy)
            clean["options"] = masked_options
            masked_mcqs.append(clean)

        return masked_mcqs

    def _resolve_coding_questions(self, config: CodingSectionConfig) -> List[Dict[str, Any]]:
        q_service = QuestionService(self.db)
        selected_docs = []

        if config.mode == SelectionMode.MANUAL and config.questionIds:
            for qid in config.questionIds:
                q = q_service.get_question(qid, include_tests=False)
                if q:
                    selected_docs.append(self._format_coding_question(q))
        else:
            # RANDOM mode based on difficulty / tags
            all_questions = q_service.list_questions(status="PUBLISHED", summary=False, include_tests=False)
            by_difficulty: Dict[str, List[Any]] = {}
            for q in all_questions:
                diff = getattr(q.difficulty, "value", str(q.difficulty)).upper()
                by_difficulty.setdefault(diff, []).append(q)

            if config.randomRules:
                by_id = {q.id: q for q in all_questions}
                selected_ids = {x["id"] for x in selected_docs}
                for rule in config.randomRules:
                    if rule.count <= 0:
                        continue
                    custom_ids = getattr(rule, "questionIds", None) or []
                    if custom_ids:
                        # Sample only from admin-selected pool for this difficulty rule.
                        pool = []
                        seen_pool_ids = set()
                        for qid in custom_ids:
                            if qid in seen_pool_ids or qid in selected_ids:
                                continue
                            seen_pool_ids.add(qid)
                            q_obj = by_id.get(qid) or q_service.get_question(qid, include_tests=False)
                            if q_obj:
                                pool.append(q_obj)
                    else:
                        diff = rule.difficulty.upper()
                        raw_pool = by_difficulty.get(diff, []) if diff != "ALL" else all_questions
                        pool = [q for q in raw_pool if q.id not in selected_ids]

                    sample_size = min(len(pool), rule.count)
                    if sample_size > 0:
                        sampled = random.sample(pool, sample_size)
                        for item in sampled:
                            if item.id not in selected_ids:
                                selected_docs.append(self._format_coding_question(item))
                                selected_ids.add(item.id)
            else:
                target_count = config.totalQuestions or 3
                sample_size = min(len(all_questions), target_count)
                sampled = random.sample(all_questions, sample_size) if sample_size > 0 else []
                selected_docs = [self._format_coding_question(q) for q in sampled]

        return selected_docs

    def _resolve_coding_question_pool(self, config: CodingSectionConfig) -> List[Dict[str, Any]]:
        """Returns all coding questions in the configured contest pool (for post-completion review)."""
        q_service = QuestionService(self.db)
        pool_docs: List[Dict[str, Any]] = []
        seen_ids = set()

        def _append_qid(qid: str, by_id: Optional[Dict[str, Any]] = None) -> None:
            if not qid or qid in seen_ids:
                return
            q_obj = (by_id.get(qid) if by_id else None) or q_service.get_question(qid, include_tests=False)
            if q_obj:
                seen_ids.add(qid)
                pool_docs.append(self._format_coding_question(q_obj))

        if config.mode == SelectionMode.MANUAL and config.questionIds:
            for qid in config.questionIds:
                _append_qid(qid)
            return pool_docs

        all_questions = q_service.list_questions(status="PUBLISHED", summary=False, include_tests=False)
        by_id = {q.id: q for q in all_questions}
        if config.randomRules:
            for rule in config.randomRules:
                custom_ids = getattr(rule, "questionIds", None) or []
                if custom_ids:
                    for qid in custom_ids:
                        _append_qid(qid, by_id)
                elif rule.count > 0:
                    diff = rule.difficulty.upper()
                    for q in all_questions:
                        q_diff = getattr(q.difficulty, "value", str(q.difficulty)).upper()
                        if diff == "ALL" or q_diff == diff:
                            _append_qid(q.id, by_id)
        else:
            for q in all_questions:
                _append_qid(q.id, by_id)

        return pool_docs

    def _format_coding_question(self, question: Any) -> Dict[str, Any]:
        """Converts Question to candidate-facing contest format."""
        examples = []
        for ex in _safe_get(question, "examples", []) or []:
            if hasattr(ex, "model_dump"):
                examples.append(ex.model_dump())
            elif isinstance(ex, dict):
                examples.append(ex)

        supported_langs = _safe_get(question, "supportedLanguages") or ["python", "node", "java", "cpp", "c"]
        raw_limits = _safe_get(question, "executionLimits")
        if hasattr(raw_limits, "model_dump"):
            exec_limits = raw_limits.model_dump()
        elif isinstance(raw_limits, dict):
            exec_limits = {k: int(v) for k, v in raw_limits.items() if v is not None}
        else:
            exec_limits = None

        diff = _safe_get(question, "difficulty", "MEDIUM")
        return {
            "id": _safe_get(question, "id"),
            "slug": _safe_get(question, "slug", ""),
            "title": _safe_get(question, "title", ""),
            "difficulty": getattr(diff, "value", str(diff)),
            "tags": _safe_get(question, "tags", []) or [],
            "statement": _safe_get(question, "statement", ""),
            "examples": examples,
            "constraints": _safe_get(question, "constraints", []) or [],
            "starterCode": _safe_get(question, "starterCode", {}) or {},
            "points": 10,
            "supportedLanguages": list(supported_langs),
            "executionLimits": exec_limits,
            "languageLimits": limits_by_language({f: _safe_get(question, f) for f in ("languageLimits", "executionLimits")}),
        }

    def submit_contest(self, contest_id_or_slug: str, submit_data: ContestSubmitRequest) -> ContestSubmitResponse:
        """Evaluates student's contest answers, locks the session as SUBMITTED, and persists scorecard."""
        contest = self.get_contest(contest_id_or_slug)
        if not contest:
            raise ValueError(f"Contest '{contest_id_or_slug}' not found")
        if contest.status == ContestStatus.DRAFT:
            raise PermissionError("This contest is currently in draft mode and cannot be submitted.")

        coll = self._get_submissions_coll()
        id_conditions = [{"studentId": submit_data.studentId}]
        if submit_data.studentEmail:
            id_conditions.append({"studentEmail": submit_data.studentEmail.lower().strip()})
        query = {
            "contestId": contest.id,
            "$or": id_conditions
        }

        existing_doc = None
        if coll is not None:
            existing_doc = coll.find_one(query)
        else:
            for s in self._memory_submissions.values():
                if s.get("contestId") == contest.id and (
                    s.get("studentId") == submit_data.studentId or
                    (submit_data.studentEmail and s.get("studentEmail", "").lower() == submit_data.studentEmail.lower().strip())
                ):
                    existing_doc = s
                    break

        # Single attempt rule: If already finalized, return the locked scorecard
        if existing_doc and existing_doc.get("status") == "SUBMITTED":
            return self._locked_result(existing_doc)

        if contest.status == ContestStatus.ARCHIVED and not existing_doc:
            raise PermissionError("This contest has been archived and is no longer accepting submissions.")
        if contest.status == ContestStatus.COMPLETED and not existing_doc:
            raise PermissionError("This contest has been completed and is no longer accepting submissions.")

        if existing_doc and submit_data.onlyIfEnded:
            end = submits.session_end(contest, existing_doc)
            if end and datetime.now(timezone.utc) < end - timedelta(seconds=2):
                raise ContestNotEnded(self._clock(contest, existing_doc))
        return self._finish(contest, existing_doc, submit_data)

    def _locked_result(self, session_doc: Dict[str, Any]) -> ContestSubmitResponse:
        coll = self._get_submissions_coll()
        if coll is not None and session_doc.get("pendingSubmits"):
            session_doc = self._saved_result({"_id": session_doc["_id"]}) or session_doc
        return ContestSubmitResponse(**{k: v for k, v in session_doc.items() if k != "_id"})

    def _finish(
        self, contest: Contest, session_doc: Optional[Dict[str, Any]], submit_data: Optional[ContestSubmitRequest],
    ) -> ContestSubmitResponse:
        """Locks the session with its marks. Without submit_data, with what the server has saved.

        The session is locked only if it is still as it was read: every saved answer and every
        accepted Submit changes updatedAt. Otherwise the marks are worked out again. If another
        request has locked it, that result stands and is returned."""
        coll = self._get_submissions_coll()
        if session_doc is None and submit_data is None:
            raise ValueError("This contest attempt was reset.")
        for _ in range(20):
            response, doc = self._evaluate(contest, session_doc, submit_data)
            if coll is None:
                self._memory_submissions.setdefault(doc["_id"], {}).update(doc)
                return response
            if session_doc is None:
                coll.insert_one(doc)
                return response
            if coll.update_one(
                {"_id": session_doc["_id"], "status": {"$ne": "SUBMITTED"}, "updatedAt": session_doc.get("updatedAt")},
                {"$set": doc},
            ).matched_count:
                return response
            session_doc = coll.find_one({"_id": session_doc["_id"]})
            if not session_doc:
                raise ValueError("This contest attempt was reset.")
            if session_doc.get("status") == "SUBMITTED":
                return self._locked_result(session_doc)
        raise RuntimeError("The contest attempt kept changing while it was being finished.")

    def _evaluate(
        self, contest: Contest, existing_doc: Optional[Dict[str, Any]], submit_data: Optional[ContestSubmitRequest],
    ) -> Tuple[ContestSubmitResponse, Dict[str, Any]]:
        """The scorecard and the finished session to save. Changes nothing."""
        now_dt = datetime.now(timezone.utc)
        end = submits.session_end(contest, existing_doc) if existing_doc else None
        is_auto = submit_data is None or bool(submit_data.isAutoSubmitted) or bool(end and now_dt >= end)
        if submit_data is None:
            submit_data = ContestSubmitRequest(
                studentId=existing_doc.get("studentId") or "student-anonymous",
                studentEmail=existing_doc.get("studentEmail") or "",
            )
        elif end and now_dt > end + submits.GRACE:
            # Too late for answers and code. What was saved before the end counts.
            submit_data = submit_data.model_copy(
                update={"mcqAnswers": {}, "mcqSubmittedAt": None, "codingState": None}
            )

        # Merge MCQ answers: whatever was synced in DB coalesced with any incoming answers
        now = now_dt.isoformat()
        existing_mcq_answers = existing_doc.get("mcqAnswers", {}) if existing_doc else {}
        merged_mcq_answers = dict(existing_mcq_answers)
        if submit_data.mcqAnswers:
            merged_mcq_answers.update(submit_data.mcqAnswers)

        existing_mcq_submitted_at = existing_doc.get("mcqSubmittedAt", {}) if existing_doc else {}
        merged_mcq_submitted_at = dict(existing_mcq_submitted_at)
        if getattr(submit_data, "mcqSubmittedAt", None):
            merged_mcq_submitted_at.update(submit_data.mcqSubmittedAt)
        for qid in merged_mcq_answers:
            if qid not in merged_mcq_submitted_at:
                merged_mcq_submitted_at[qid] = now

        # Merge Coding State: whatever was synced in DB coalesced with any incoming coding state
        existing_coding_state = existing_doc.get("codingState", {}) if existing_doc else {}
        merged_coding_state = dict(existing_coding_state)
        if submit_data.codingState:
            for qid, cs in submit_data.codingState.items():
                cs_dict = cs.model_dump() if hasattr(cs, "model_dump") else (dict(cs) if isinstance(cs, dict) else cs)
                if qid in merged_coding_state and isinstance(merged_coding_state[qid], dict):
                    merged_coding_state[qid].update(cs_dict)
                else:
                    merged_coding_state[qid] = cs_dict

        # 1. Resolve complete set of MCQs for this contest session
        contest_mcqs = []
        if existing_doc and existing_doc.get("mcqQuestions"):
            contest_mcqs = existing_doc.get("mcqQuestions", [])
        elif contest.hasMcq and contest.mcqConfig and contest.mcqConfig.enabled:
            contest_mcqs = self._resolve_mcq_questions(contest.mcqConfig)

        # Fallback if still empty but answers provided
        if not contest_mcqs and merged_mcq_answers:
            contest_mcqs = [{"id": qid} for qid in merged_mcq_answers.keys()]

        mcq_ids = [mq.get("id") if isinstance(mq, dict) else getattr(mq, "id", str(mq)) for mq in contest_mcqs]
        mcq_by_id = MCQService(self.db).get_questions(mcq_ids) if mcq_ids else {}
        mcq_breakdown: List[MCQReviewItem] = []
        mcq_correct_count = 0
        mcq_total_count = len(contest_mcqs)
        if mcq_total_count == 0 and contest.hasMcq and contest.mcqConfig:
            mcq_total_count = contest.mcqConfig.totalQuestions or 25

        for qid, mq in zip(mcq_ids, contest_mcqs):
            q_db = mcq_by_id.get(qid)

            title = q_db.title if q_db else mq.get("title", f"Question {qid}")
            category = q_db.category if q_db else mq.get("category", "General")
            difficulty = getattr(q_db.difficulty, "value", str(q_db.difficulty)) if q_db else mq.get("difficulty", "MEDIUM")
            statement = q_db.statement if q_db else mq.get("statement", "")
            code_snippet = q_db.codeSnippet if q_db else mq.get("codeSnippet")
            code_language = q_db.codeLanguage if q_db else mq.get("codeLanguage")
            image_url = q_db.imageUrl if q_db else mq.get("imageUrl")
            explanation = q_db.explanation if q_db else mq.get("explanation")
            options = [opt.model_dump() for opt in q_db.options] if q_db else mq.get("options", [])
            points = q_db.points if q_db else mq.get("points", 1)

            selected_opt = merged_mcq_answers.get(qid)
            correct_opt_id = ""
            correct_opt_label: Optional[str] = None
            correct_opt_text: Optional[str] = None
            selected_opt_label: Optional[str] = None
            selected_opt_text: Optional[str] = None

            for idx, opt in enumerate(options):
                opt_dict = opt if isinstance(opt, dict) else opt.model_dump()
                opt_id = opt_dict.get("id")
                opt_label = opt_dict.get("label") or (chr(65 + idx) if idx < 26 else str(idx + 1))
                opt_text = opt_dict.get("text") or opt_dict.get("code") or opt_dict.get("imageUrl") or None
                if opt_dict.get("isCorrect") and not correct_opt_id:
                    correct_opt_id = opt_id or ""
                    correct_opt_label = opt_label
                    correct_opt_text = opt_text
                if selected_opt and opt_id == selected_opt:
                    selected_opt_label = opt_label
                    selected_opt_text = opt_text

            is_attempted = bool(selected_opt)
            is_correct = bool(is_attempted and correct_opt_id and selected_opt == correct_opt_id)

            pts = points if is_correct else 0
            if is_correct:
                mcq_correct_count += 1

            mcq_breakdown.append(
                MCQReviewItem(
                    questionId=qid,
                    title=title,
                    category=category,
                    difficulty=difficulty,
                    statement=statement,
                    codeSnippet=code_snippet,
                    codeLanguage=code_language,
                    imageUrl=image_url,
                    selectedOptionId=selected_opt,
                    selectedOptionLabel=selected_opt_label,
                    selectedOptionText=selected_opt_text,
                    correctOptionId=correct_opt_id,
                    correctOptionLabel=correct_opt_label,
                    correctOptionText=correct_opt_text,
                    isCorrect=is_correct,
                    pointsAwarded=pts,
                    explanation=explanation,
                    options=options,
                    submittedAt=merged_mcq_submitted_at.get(qid),
                )
            )

        mcq_percentage = round((mcq_correct_count / max(1, mcq_total_count)) * 100, 1) if mcq_total_count > 0 else 0.0

        # 2. Resolve complete set of Coding questions for this contest session
        contest_coding = []
        if existing_doc and existing_doc.get("codingQuestions"):
            contest_coding = existing_doc.get("codingQuestions", [])
        elif contest.hasCoding and contest.codingConfig and contest.codingConfig.enabled:
            contest_coding = self._resolve_coding_questions(contest.codingConfig)

        session_doc = existing_doc or {}
        accepted_submits, submit_results = submits.find_submits(
            self.db, contest, session_doc, contest_coding,
            [
                submit_data.studentId, session_doc.get("studentId"),
                (submit_data.studentEmail or "").lower().strip(), session_doc.get("studentEmail"),
            ],
        )

        # Fallback if empty but submissions or state provided
        if not contest_coding:
            coding_keys = dict.fromkeys([s["questionId"] for s in accepted_submits] + list(merged_coding_state))
            contest_coding = [{"id": k} for k in coding_keys]

        coding_breakdown: List[CodingReviewItem] = []
        coding_total_count = len(contest_coding)
        if coding_total_count == 0 and contest.hasCoding and contest.codingConfig:
            coding_total_count = contest.codingConfig.totalQuestions or 3

        for cq in contest_coding:
            qid = cq["id"]
            if not cq.get("title"):
                question = QuestionService(self.db).get_question(qid, include_tests=False)
                cq = _format_title(question) if question else {"title": qid}
            # What the browser reports is only shown. Marks come from the Submits, below.
            c_state = merged_coding_state.get(qid)
            is_attempted = _safe_get(c_state, "status", "UNATTEMPTED") not in ["UNATTEMPTED", "", None]
            coding_breakdown.append(
                CodingReviewItem(
                    questionId=qid,
                    title=cq["title"],
                    difficulty=cq.get("difficulty") or "MEDIUM",
                    status="ATTEMPTED" if is_attempted else "UNATTEMPTED",
                    submittedAt=_safe_get(c_state, "submittedAt"),
                    timeSpentSeconds=_safe_get(c_state, "timeSpentSeconds"),
                )
            )
        pending_submits = submits.mark_coding(coding_breakdown, accepted_submits, submit_results)

        # Calculate section percentages & overall percentage without raw-point mixing
        has_mcq_section = contest.hasMcq and mcq_total_count > 0
        has_coding_section = contest.hasCoding and coding_total_count > 0
        scores = submits.totals(
            coding_breakdown, coding_total_count, mcq_percentage, has_mcq_section, has_coding_section
        )

        sub_id = (existing_doc.get("id") or str(existing_doc.get("_id"))) if existing_doc else f"csub-{uuid.uuid4().hex[:12]}"

        # Resolve accurate timeSpentSeconds: never exceed duration limit, but reflect elapsed
        time_spent = submit_data.timeSpentSeconds or (existing_doc.get("timeSpentSeconds", 0) if existing_doc else 0)
        if existing_doc and existing_doc.get("startedAt"):
            started = submits.parse_time(existing_doc["startedAt"])
            # It decides ties, so it is the same whoever finishes the contest after the end.
            available = max(0, int((end - started).total_seconds()))
            time_spent = min(available, max(time_spent, int((now_dt - started).total_seconds())))
        max_duration_sec = (contest.durationMinutes or 90) * 60
        time_spent = min(time_spent, max_duration_sec)

        # Resolve proctoring telemetry
        proctoring_val = submit_data.proctoring
        if not proctoring_val and existing_doc and existing_doc.get("proctoring"):
            if isinstance(existing_doc["proctoring"], dict):
                proctoring_val = ProctoringTelemetry(**existing_doc["proctoring"])
            else:
                proctoring_val = existing_doc["proctoring"]

        coding_state_to_save = {}
        for k, v in merged_coding_state.items():
            if hasattr(v, "model_dump"):
                coding_state_to_save[k] = v.model_dump()
            elif isinstance(v, dict):
                coding_state_to_save[k] = v

        response = ContestSubmitResponse(
            submissionId=sub_id,
            contestId=contest.id,
            studentId=submit_data.studentId,
            studentEmail=submit_data.studentEmail or (existing_doc.get("studentEmail", "") if existing_doc else ""),
            **scores,
            maxTotalScore=100.0,
            mcqScore=mcq_percentage,
            maxMcqScore=100.0,
            mcqCorrectCount=mcq_correct_count,
            mcqTotalCount=mcq_total_count,
            mcqPercentage=mcq_percentage,
            maxCodingScore=100.0,
            codingTotalCount=coding_total_count,
            timeSpentSeconds=time_spent,
            submittedAt=now,
            mcqBreakdown=mcq_breakdown,
            codingBreakdown=coding_breakdown,
            proctoring=proctoring_val,
            codingState=coding_state_to_save,
            isAutoSubmitted=is_auto,
            pendingSubmits=pending_submits,
        )

        doc = response.model_dump(exclude={"pendingSubmits"})
        doc.update(self._marks_fields(coding_breakdown, pending_submits)[0])
        doc["submits"] = accepted_submits
        doc["sections"] = {"mcq": has_mcq_section, "coding": has_coding_section}
        doc["_id"] = sub_id
        doc["status"] = "SUBMITTED"
        doc["updatedAt"] = now
        doc["isAutoSubmitted"] = is_auto
        doc["mcqAnswers"] = merged_mcq_answers
        doc["mcqSubmittedAt"] = merged_mcq_submitted_at
        doc["codingSubmissions"] = {i.questionId: i.submissionId for i in coding_breakdown if i.submissionId}
        if existing_doc:
            if "mcqQuestions" in existing_doc and "mcqQuestions" not in doc:
                doc["mcqQuestions"] = existing_doc["mcqQuestions"]
            if "codingQuestions" in existing_doc and "codingQuestions" not in doc:
                doc["codingQuestions"] = existing_doc["codingQuestions"]
            if "startedAt" in existing_doc:
                doc["startedAt"] = existing_doc["startedAt"]

        return response, doc

    def _compute_contest_rank_map(self, coll, contest_id: str) -> Dict[str, int]:
        """Lightweight rank lookup sorted by totalScore DESC, timeSpentSeconds ASC."""
        rank_map: Dict[str, int] = {}
        try:
            cursor = coll.find(
                {"contestId": contest_id},
                {"_id": 1, "id": 1},
            ).sort([("totalScore", -1), ("timeSpentSeconds", 1)])
            for idx, rdoc in enumerate(cursor):
                rid = str(rdoc.get("id") or rdoc.get("_id") or "")
                if rid:
                    rank_map[rid] = idx + 1
        except Exception:
            pass
        return rank_map

    def get_contest_submissions(
        self,
        contest_id_or_slug: str,
        page: Optional[int] = 1,
        limit: Optional[int] = 10,
        search: Optional[str] = None,
        status: Optional[str] = None,
        integrity: Optional[str] = None,
        sort_by: Optional[str] = "rank_asc",
    ) -> ContestSubmissionsResponse:
        """Retrieves paginated, lightweight candidate submissions directly from the DB layer.
        Excludes full question catalogs and code states to keep the payload minimal.
        """
        contest = self.get_contest(contest_id_or_slug)
        if not contest:
            raise ValueError(f"Contest '{contest_id_or_slug}' not found")

        # Finish sessions whose time is over, and add results that arrived late
        checking_count = self._auto_finalize_expired_sessions(contest)

        coll = self._get_submissions_coll()
        page_num = max(1, page or 1)
        limit_num = max(1, min(100, limit or 10))
        skip_num = (page_num - 1) * limit_num

        norm_status = status.strip().upper() if status else None
        norm_integrity = integrity.strip().upper() if integrity else None
        clean_search = search.strip() if search else ""
        is_unfiltered_rank_sort = (
            not clean_search
            and (not norm_status or norm_status == "ALL")
            and (not norm_integrity or norm_integrity == "ALL")
            and sort_by in (None, "", "rank_asc", "score_desc")
        )

        if coll is not None:
            candidate_filter: dict = {"contestId": contest.id}
            if norm_status == "SYSTEM_ERROR":
                candidate_filter["systemErrors"] = {"$exists": True}
            elif norm_status and norm_status != "ALL":
                candidate_filter["status"] = norm_status
            if clean_search:
                sq = re.escape(clean_search)
                candidate_filter["$or"] = [
                    {"studentName": {"$regex": sq, "$options": "i"}},
                    {"studentEmail": {"$regex": sq, "$options": "i"}},
                    {"studentId": {"$regex": sq, "$options": "i"}},
                ]

            candidate_projection = {
                "_id": 1,
                "id": 1,
                "submissionId": 1,
                "contestId": 1,
                "studentId": 1,
                "studentName": 1,
                "studentEmail": 1,
                "status": 1,
                "startedAt": 1,
                "submittedAt": 1,
                "updatedAt": 1,
                "isAutoSubmitted": 1,
                "totalScore": 1,
                "maxTotalScore": 1,
                "percentage": 1,
                "mcqScore": 1,
                "maxMcqScore": 1,
                "mcqCorrectCount": 1,
                "mcqTotalCount": 1,
                "codingScore": 1,
                "maxCodingScore": 1,
                "codingProblemsAttempted": 1,
                "codingTotalCount": 1,
                "timeSpentSeconds": 1,
                "pendingSubmits": 1,
                "systemErrors": 1,
                "proctoring.tabSwitchCount": 1,
                "proctoring.copyPasteAttempts": 1,
                "proctoring.fullscreenExitCount": 1,
            }

            if norm_integrity in ("CLEAN", "FLAGGED") or sort_by == "infractions_desc":
                pipeline: List[Dict[str, Any]] = [
                    {"$match": candidate_filter},
                    {
                        "$addFields": {
                            "_totalInfractions": {
                                "$add": [
                                    {"$ifNull": ["$proctoring.tabSwitchCount", 0]},
                                    {"$ifNull": ["$proctoring.copyPasteAttempts", 0]},
                                    {"$ifNull": ["$proctoring.fullscreenExitCount", 0]},
                                ]
                            }
                        }
                    },
                ]
                if norm_integrity == "CLEAN":
                    pipeline.append({"$match": {"_totalInfractions": 0}})
                elif norm_integrity == "FLAGGED":
                    pipeline.append({"$match": {"_totalInfractions": {"$gt": 0}}})

                sort_dict: Dict[str, int] = {"totalScore": -1, "timeSpentSeconds": 1}
                if sort_by == "score_asc":
                    sort_dict = {"totalScore": 1, "timeSpentSeconds": 1}
                elif sort_by == "time_asc":
                    sort_dict = {"timeSpentSeconds": 1}
                elif sort_by == "infractions_desc":
                    sort_dict = {"_totalInfractions": -1, "totalScore": -1, "timeSpentSeconds": 1}

                pipeline.append({
                    "$facet": {
                        "meta": [{"$count": "total"}],
                        "items": [
                            {"$sort": sort_dict},
                            {"$skip": skip_num},
                            {"$limit": limit_num},
                            {"$project": candidate_projection},
                        ],
                    }
                })
                agg_res = list(coll.aggregate(pipeline))
                meta = agg_res[0].get("meta", []) if agg_res else []
                total_subs_count = int(meta[0].get("total", 0)) if meta else 0
                raw_docs = agg_res[0].get("items", []) if agg_res else []
            else:
                try:
                    total_subs_count = coll.count_documents(candidate_filter)
                except Exception:
                    total_subs_count = 0

                sort_spec = [("totalScore", -1), ("timeSpentSeconds", 1)]
                if sort_by == "score_asc":
                    sort_spec = [("totalScore", 1), ("timeSpentSeconds", 1)]
                elif sort_by == "time_asc":
                    sort_spec = [("timeSpentSeconds", 1)]

                raw_docs = list(
                    coll.find(candidate_filter, candidate_projection)
                    .sort(sort_spec)
                    .skip(skip_num)
                    .limit(limit_num)
                )

            total_pages = max(1, (total_subs_count + limit_num - 1) // limit_num)
            rank_map = {} if is_unfiltered_rank_sort else self._compute_contest_rank_map(coll, contest.id)

            lightweight_submissions = []
            for idx, s in enumerate(raw_docs):
                sid = str(s.get("id") or s.get("_id") or "")
                rank = (skip_num + idx + 1) if is_unfiltered_rank_sort else rank_map.get(sid, skip_num + idx + 1)
                lightweight_submissions.append(_format_candidate_submission_item(s, rank=rank))

            return ContestSubmissionsResponse(
                submissions=lightweight_submissions,
                totalSubmissions=total_subs_count,
                page=page_num,
                limit=limit_num,
                totalPages=total_pages,
                checkingCount=checking_count,
            )
        else:
            all_contest_subs = []
            for s in self._memory_submissions.values():
                if s.get("contestId") == contest.id:
                    clean = dict(s)
                    clean["id"] = clean.get("id") or str(clean.get("_id"))
                    clean.pop("_id", None)
                    all_contest_subs.append(clean)

            rank_map: Dict[str, int] = {}
            if not is_unfiltered_rank_sort:
                ranked = sorted(
                    all_contest_subs,
                    key=lambda s: (-s.get("totalScore", 0), s.get("timeSpentSeconds", 999999))
                )
                for idx, rdoc in enumerate(ranked):
                    rid = str(rdoc.get("id") or "")
                    if rid:
                        rank_map[rid] = idx + 1

            raw_submissions = all_contest_subs
            if norm_status and norm_status != "ALL":
                raw_submissions = [s for s in raw_submissions if s.get("status") == norm_status]
            if clean_search:
                sq = clean_search.lower()
                raw_submissions = [
                    s for s in raw_submissions
                    if sq in (s.get("studentName") or "").lower()
                    or sq in (s.get("studentEmail") or "").lower()
                    or sq in (s.get("studentId") or "").lower()
                ]
            if norm_integrity == "CLEAN":
                raw_submissions = [s for s in raw_submissions if _infractions_count(s) == 0]
            elif norm_integrity == "FLAGGED":
                raw_submissions = [s for s in raw_submissions if _infractions_count(s) > 0]

            if sort_by == "score_asc":
                sorted_submissions = sorted(
                    raw_submissions,
                    key=lambda s: (s.get("totalScore", 0), s.get("timeSpentSeconds", 999999))
                )
            elif sort_by == "time_asc":
                sorted_submissions = sorted(
                    raw_submissions,
                    key=lambda s: s.get("timeSpentSeconds", 999999)
                )
            elif sort_by == "infractions_desc":
                sorted_submissions = sorted(
                    raw_submissions,
                    key=lambda s: (-_infractions_count(s), -s.get("totalScore", 0), s.get("timeSpentSeconds", 999999))
                )
            else:
                sorted_submissions = sorted(
                    raw_submissions,
                    key=lambda s: (-s.get("totalScore", 0), s.get("timeSpentSeconds", 999999))
                )

            total_subs_count = len(sorted_submissions)
            total_pages = max(1, (total_subs_count + limit_num - 1) // limit_num)
            subs_slice = sorted_submissions[skip_num : skip_num + limit_num]

            lightweight_submissions = []
            for idx, s in enumerate(subs_slice):
                sid = str(s.get("id") or "")
                rank = (skip_num + idx + 1) if is_unfiltered_rank_sort else rank_map.get(sid, skip_num + idx + 1)
                lightweight_submissions.append(_format_candidate_submission_item(s, rank=rank))

            return ContestSubmissionsResponse(
                submissions=lightweight_submissions,
                totalSubmissions=total_subs_count,
                page=page_num,
                limit=limit_num,
                totalPages=total_pages,
                checkingCount=checking_count,
            )

    def get_contest_analytics(
        self,
        contest_id_or_slug: str,
        page: Optional[int] = 1,
        limit: Optional[int] = 10,
        search: Optional[str] = None,
        status: Optional[str] = None,
        integrity: Optional[str] = None,
        sort_by: Optional[str] = "rank_asc",
        include_submissions: bool = True,
    ) -> ContestAnalyticsResponse:
        """Calculates comprehensive analytics for a contest: overall KPIs, score distribution,
        per-question accuracy, coding problem acceptance rates, and proctoring violations.
        Optionally includes initial page of candidate submissions.
        """
        import statistics

        contest = self.get_contest(contest_id_or_slug)
        if not contest:
            raise ValueError(f"Contest '{contest_id_or_slug}' not found")

        # Finish sessions whose time is over, and add results that arrived late
        checking_count = self._auto_finalize_expired_sessions(contest)

        coll = self._get_submissions_coll()
        page_num = max(1, page or 1)
        limit_num = max(1, min(100, limit or 10))

        if include_submissions:
            sub_res = self.get_contest_submissions(
                contest_id_or_slug=contest.id,
                page=page_num,
                limit=limit_num,
                search=search,
                status=status,
                integrity=integrity,
                sort_by=sort_by,
            )
            lightweight_submissions = sub_res.submissions
            total_subs_count = sub_res.totalSubmissions
            total_pages = sub_res.totalPages
        else:
            lightweight_submissions = []
            total_subs_count = 0
            total_pages = 1

        if coll is not None:
            # Fast cohort overview aggregations across all candidates for this contest
            totals_agg = []
            try:
                totals_agg = list(coll.aggregate([
                    {"$match": {"contestId": contest.id}},
                    {
                        "$group": {
                            "_id": None,
                            "totalCandidates": {"$sum": 1},
                            "completedCount": {"$sum": {"$cond": [{"$eq": ["$status", "SUBMITTED"]}, 1, 0]}},
                            "inProgressCount": {"$sum": {"$cond": [{"$eq": ["$status", "IN_PROGRESS"]}, 1, 0]}},
                            "avgScore": {"$avg": {"$cond": [{"$eq": ["$status", "SUBMITTED"]}, "$totalScore", "$$REMOVE"]}},
                            "maxScore": {"$max": {"$cond": [{"$eq": ["$status", "SUBMITTED"]}, "$totalScore", "$$REMOVE"]}},
                            "minScore": {"$min": {"$cond": [{"$eq": ["$status", "SUBMITTED"]}, "$totalScore", "$$REMOVE"]}},
                            "avgPercentage": {"$avg": {"$cond": [{"$eq": ["$status", "SUBMITTED"]}, "$percentage", "$$REMOVE"]}},
                            "avgTime": {"$avg": {"$cond": [{"$eq": ["$status", "SUBMITTED"]}, "$timeSpentSeconds", "$$REMOVE"]}},
                            "totalTabSwitches": {"$sum": "$proctoring.tabSwitchCount"},
                            "totalCopyPaste": {"$sum": "$proctoring.copyPasteAttempts"},
                            "totalFullscreenExits": {"$sum": "$proctoring.fullscreenExitCount"},
                            "scores": {"$push": {"$cond": [{"$eq": ["$status", "SUBMITTED"]}, "$totalScore", "$$REMOVE"]}},
                            "percentages": {"$push": {"$cond": [{"$eq": ["$status", "SUBMITTED"]}, "$percentage", "$$REMOVE"]}},
                        }
                    }
                ]))
            except Exception:
                pass

            total_candidates = 0
            completed_count = 0
            in_progress_count = 0
            completion_rate = 0.0
            average_score = 0.0
            median_score = 0.0
            highest_score = 0.0
            lowest_score = 0.0
            average_percentage = 0.0
            average_time = 0
            scores: List[float] = []
            percentages: List[float] = []
            total_tab_switches = 0
            total_copy_paste = 0
            total_fullscreen_exits = 0

            if totals_agg and totals_agg[0]:
                t_doc = totals_agg[0]
                total_candidates = t_doc.get("totalCandidates", 0)
                completed_count = t_doc.get("completedCount", 0)
                in_progress_count = t_doc.get("inProgressCount", 0)
                completion_rate = round((completed_count / max(1, total_candidates)) * 100, 1) if total_candidates > 0 else 0.0
                average_score = round(float(t_doc.get("avgScore") or 0.0), 1)
                highest_score = float(t_doc.get("maxScore") or 0.0)
                lowest_score = float(t_doc.get("minScore") or 0.0)
                average_percentage = round(float(t_doc.get("avgPercentage") or 0.0), 1)
                average_time = int(t_doc.get("avgTime") or 0)
                scores = [float(s) for s in t_doc.get("scores", []) if s is not None]
                median_score = round(statistics.median(scores), 1) if scores else 0.0
                percentages = [float(p) for p in t_doc.get("percentages", []) if p is not None]
                total_tab_switches = int(t_doc.get("totalTabSwitches") or 0)
                total_copy_paste = int(t_doc.get("totalCopyPaste") or 0)
                total_fullscreen_exits = int(t_doc.get("totalFullscreenExits") or 0)

            # Score Distribution Buckets (0-20%, 21-40%, 41-60%, 61-80%, 81-100%)
            bucket_counts = {"0-20%": 0, "21-40%": 0, "41-60%": 0, "61-80%": 0, "81-100%": 0}
            for pct in percentages:
                if pct <= 20:
                    bucket_counts["0-20%"] += 1
                elif pct <= 40:
                    bucket_counts["21-40%"] += 1
                elif pct <= 60:
                    bucket_counts["41-60%"] += 1
                elif pct <= 80:
                    bucket_counts["61-80%"] += 1
                else:
                    bucket_counts["81-100%"] += 1

            score_distribution = [
                ScoreBucket(
                    range=label,
                    count=cnt,
                    percentage=round((cnt / max(1, completed_count)) * 100, 1) if completed_count > 0 else 0.0
                )
                for label, cnt in bucket_counts.items()
            ]

            # Proctoring infractions & risk counts
            clean_candidates = 0
            flagged_candidates = 0
            high_risk_candidates = 0
            try:
                proc_docs = list(coll.aggregate([
                    {"$match": {"contestId": contest.id}},
                    {
                        "$project": {
                            "infr": {
                                "$add": [
                                    {"$ifNull": ["$proctoring.tabSwitchCount", 0]},
                                    {"$ifNull": ["$proctoring.copyPasteAttempts", 0]},
                                    {"$ifNull": ["$proctoring.fullscreenExitCount", 0]}
                                ]
                            }
                        }
                    },
                    {
                        "$group": {
                            "_id": None,
                            "cleanCount": {"$sum": {"$cond": [{"$eq": ["$infr", 0]}, 1, 0]}},
                            "flaggedCount": {"$sum": {"$cond": [{"$gt": ["$infr", 0]}, 1, 0]}},
                            "highRiskCount": {"$sum": {"$cond": [{"$gte": ["$infr", 3]}, 1, 0]}}
                        }
                    }
                ]))
                if proc_docs and proc_docs[0]:
                    clean_candidates = proc_docs[0].get("cleanCount", 0)
                    flagged_candidates = proc_docs[0].get("flaggedCount", 0)
                    high_risk_candidates = proc_docs[0].get("highRiskCount", 0)
            except Exception:
                pass

            total_infractions = total_tab_switches + total_copy_paste + total_fullscreen_exits
            clean_rate = round((clean_candidates / max(1, total_candidates)) * 100, 1) if total_candidates > 0 else 100.0

            proctoring_stats = ProctoringSummaryStats(
                totalTabSwitches=total_tab_switches,
                totalCopyPasteAttempts=total_copy_paste,
                totalFullscreenExits=total_fullscreen_exits,
                totalInfractions=total_infractions,
                cleanCandidatesCount=clean_candidates,
                flaggedCandidatesCount=flagged_candidates,
                highRiskCandidatesCount=high_risk_candidates,
                cleanRate=clean_rate,
            )

            # MCQ Question accuracy
            mcq_question_stats = []
            try:
                mcq_agg = list(coll.aggregate([
                    {"$match": {"contestId": contest.id, "status": "SUBMITTED"}},
                    {"$unwind": "$mcqBreakdown"},
                    {
                        "$group": {
                            "_id": "$mcqBreakdown.questionId",
                            "title": {"$first": "$mcqBreakdown.title"},
                            "category": {"$first": "$mcqBreakdown.category"},
                            "difficulty": {"$first": "$mcqBreakdown.difficulty"},
                            "totalAttempts": {"$sum": 1},
                            "correctCount": {
                                "$sum": {"$cond": [{"$eq": ["$mcqBreakdown.isCorrect", True]}, 1, 0]}
                            }
                        }
                    }
                ]))
                for item in mcq_agg:
                    qid = str(item["_id"])
                    tot = item.get("totalAttempts", 0)
                    corr = item.get("correctCount", 0)
                    acc = round((corr / max(1, tot)) * 100, 1) if tot > 0 else 0.0
                    mcq_question_stats.append(
                        QuestionAccuracyStat(
                            questionId=qid,
                            title=item.get("title") or f"Question {qid}",
                            category=item.get("category") or "General",
                            difficulty=item.get("difficulty") or "MEDIUM",
                            totalAttempts=tot,
                            correctCount=corr,
                            accuracyRate=acc,
                        )
                    )
            except Exception:
                pass

            # Coding problem accuracy
            coding_problem_stats = []
            lang_counts_by_qid: Dict[str, Dict[str, int]] = {}
            try:
                lang_agg = list(coll.aggregate([
                    {"$match": {"contestId": contest.id, "status": "SUBMITTED"}},
                    {
                        "$project": {
                            "_id": 0,
                            "cb": {
                                "$map": {
                                    "input": {"$ifNull": ["$codingBreakdown", []]},
                                    "as": "b",
                                    "in": {"qid": "$$b.questionId", "status": "$$b.status"},
                                }
                            },
                            "cs": {
                                "$map": {
                                    "input": {"$objectToArray": {"$ifNull": ["$codingState", {}]}},
                                    "as": "item",
                                    "in": {
                                        "qid": "$$item.k",
                                        "lang": "$$item.v.lastLanguage",
                                        "status": "$$item.v.status",
                                        "subId": "$$item.v.lastSubmissionId",
                                        "codeLangs": {
                                            "$map": {
                                                "input": {"$objectToArray": {"$ifNull": ["$$item.v.code", {}]}},
                                                "as": "c",
                                                "in": {
                                                    "k": "$$c.k",
                                                    "hasCode": {"$ne": [{"$ifNull": ["$$c.v", ""]}, ""]},
                                                },
                                            }
                                        },
                                    },
                                }
                            },
                        }
                    },
                ]))
                for doc in lang_agg:
                    _accumulate_problem_languages(
                        doc.get("cb") or [],
                        doc.get("cs") or [],
                        lang_counts_by_qid,
                    )
            except Exception:
                pass

            try:
                coding_agg = list(coll.aggregate([
                    {"$match": {"contestId": contest.id, "status": "SUBMITTED"}},
                    {"$unwind": "$codingBreakdown"},
                    {
                        "$group": {
                            "_id": "$codingBreakdown.questionId",
                            "title": {"$first": "$codingBreakdown.title"},
                            "difficulty": {"$first": "$codingBreakdown.difficulty"},
                            "attemptedCount": {"$sum": 1},
                            "acceptedCount": {
                                "$sum": {"$cond": [{"$eq": ["$codingBreakdown.status", "ACCEPTED"]}, 1, 0]}
                            }
                        }
                    }
                ]))
                for item in coding_agg:
                    qid = str(item["_id"])
                    tot = item.get("attemptedCount", 0)
                    acc = item.get("acceptedCount", 0)
                    acc_rate = round((acc / max(1, tot)) * 100, 1) if tot > 0 else 0.0
                    coding_problem_stats.append(
                        ProblemAcceptanceStat(
                            questionId=qid,
                            title=item.get("title") or qid,
                            difficulty=item.get("difficulty") or "MEDIUM",
                            attemptedCount=tot,
                            acceptedCount=acc,
                            acceptanceRate=acc_rate,
                            languagesUsed=lang_counts_by_qid.get(qid, {}),
                        )
                    )
            except Exception:
                pass

        else:
            # In-memory fallback for testing without a remote database
            raw_submissions = []
            for s in self._memory_submissions.values():
                if s.get("contestId") == contest.id:
                    clean = dict(s)
                    clean["id"] = clean.get("id") or str(clean.get("_id"))
                    clean.pop("_id", None)
                    raw_submissions.append(clean)

            total_candidates = len(raw_submissions)
            completed_subs = [s for s in raw_submissions if s.get("status") == "SUBMITTED"]
            in_progress_subs = [s for s in raw_submissions if s.get("status") == "IN_PROGRESS"]

            completed_count = len(completed_subs)
            in_progress_count = len(in_progress_subs)
            completion_rate = round((completed_count / max(1, total_candidates)) * 100, 1) if total_candidates > 0 else 0.0

            scores = [s.get("totalScore", 0) for s in completed_subs]
            percentages = [s.get("percentage", 0.0) for s in completed_subs]
            times = [s.get("timeSpentSeconds", 0) for s in completed_subs if s.get("timeSpentSeconds")]

            average_score = round(sum(scores) / len(scores), 1) if scores else 0.0
            median_score = round(statistics.median(scores), 1) if scores else 0.0
            highest_score = max(scores) if scores else 0.0
            lowest_score = min(scores) if scores else 0.0
            average_percentage = round(sum(percentages) / len(percentages), 1) if percentages else 0.0
            average_time = int(sum(times) / len(times)) if times else 0

            bucket_counts = {"0-20%": 0, "21-40%": 0, "41-60%": 0, "61-80%": 0, "81-100%": 0}
            for pct in percentages:
                if pct <= 20:
                    bucket_counts["0-20%"] += 1
                elif pct <= 40:
                    bucket_counts["21-40%"] += 1
                elif pct <= 60:
                    bucket_counts["41-60%"] += 1
                elif pct <= 80:
                    bucket_counts["61-80%"] += 1
                else:
                    bucket_counts["81-100%"] += 1

            score_distribution = [
                ScoreBucket(
                    range=label,
                    count=cnt,
                    percentage=round((cnt / max(1, completed_count)) * 100, 1) if completed_count > 0 else 0.0
                )
                for label, cnt in bucket_counts.items()
            ]

            mcq_stats_map: Dict[str, Dict[str, Any]] = {}
            for sub in completed_subs:
                for item in sub.get("mcqBreakdown", []):
                    qid = item.get("questionId")
                    if not qid:
                        continue
                    if qid not in mcq_stats_map:
                        mcq_stats_map[qid] = {
                            "questionId": qid,
                            "title": item.get("title", f"Question {qid}"),
                            "category": item.get("category", "General"),
                            "difficulty": item.get("difficulty", "MEDIUM"),
                            "totalAttempts": 0,
                            "correctCount": 0,
                        }
                    mcq_stats_map[qid]["totalAttempts"] += 1
                    if item.get("isCorrect"):
                        mcq_stats_map[qid]["correctCount"] += 1

            mcq_question_stats = []
            for qid, qstat in mcq_stats_map.items():
                tot = qstat["totalAttempts"]
                corr = qstat["correctCount"]
                acc = round((corr / max(1, tot)) * 100, 1) if tot > 0 else 0.0
                mcq_question_stats.append(
                    QuestionAccuracyStat(
                        questionId=qid,
                        title=qstat["title"],
                        category=qstat["category"],
                        difficulty=qstat["difficulty"],
                        totalAttempts=tot,
                        correctCount=corr,
                        accuracyRate=acc,
                    )
                )

            coding_stats_map: Dict[str, Dict[str, Any]] = {}
            mem_lang_counts: Dict[str, Dict[str, int]] = {}
            for sub in completed_subs:
                cb_entries = [
                    {"qid": item.get("questionId"), "status": item.get("status")}
                    for item in sub.get("codingBreakdown", [])
                ]
                cs_entries = []
                for qid, st in (sub.get("codingState") or {}).items():
                    if isinstance(st, dict):
                        code_dict = st.get("code") or {}
                        cs_entries.append({
                            "qid": qid,
                            "lang": st.get("lastLanguage"),
                            "status": st.get("status"),
                            "subId": st.get("lastSubmissionId"),
                            "codeLangs": [{"k": k, "hasCode": bool(v)} for k, v in code_dict.items()],
                        })
                _accumulate_problem_languages(cb_entries, cs_entries, mem_lang_counts)

                for item in sub.get("codingBreakdown", []):
                    qid = item.get("questionId")
                    if not qid:
                        continue
                    if qid not in coding_stats_map:
                        coding_stats_map[qid] = {
                            "questionId": qid,
                            "title": item.get("title", qid),
                            "difficulty": item.get("difficulty", "MEDIUM"),
                            "attemptedCount": 0,
                            "acceptedCount": 0,
                        }
                    coding_stats_map[qid]["attemptedCount"] += 1
                    if item.get("status") == "ACCEPTED":
                        coding_stats_map[qid]["acceptedCount"] += 1

            coding_problem_stats = []
            for qid, cstat in coding_stats_map.items():
                tot = cstat["attemptedCount"]
                acc = cstat["acceptedCount"]
                acc_rate = round((acc / max(1, tot)) * 100, 1) if tot > 0 else 0.0
                coding_problem_stats.append(
                    ProblemAcceptanceStat(
                        questionId=qid,
                        title=cstat["title"],
                        difficulty=cstat["difficulty"],
                        attemptedCount=tot,
                        acceptedCount=acc,
                        acceptanceRate=acc_rate,
                        languagesUsed=mem_lang_counts.get(qid, {}),
                    )
                )

            total_tab_switches = 0
            total_copy_paste = 0
            total_fullscreen_exits = 0
            clean_candidates = 0
            flagged_candidates = 0
            high_risk_candidates = 0

            for sub in raw_submissions:
                proc = sub.get("proctoring") or {}
                tabs = proc.get("tabSwitchCount", 0)
                copy_paste = proc.get("copyPasteAttempts", 0)
                fs = proc.get("fullscreenExitCount", 0)
                infr = tabs + copy_paste + fs

                total_tab_switches += tabs
                total_copy_paste += copy_paste
                total_fullscreen_exits += fs

                if infr == 0:
                    clean_candidates += 1
                else:
                    flagged_candidates += 1
                    if infr >= 3:
                        high_risk_candidates += 1

            total_infractions = total_tab_switches + total_copy_paste + total_fullscreen_exits
            clean_rate = round((clean_candidates / max(1, total_candidates)) * 100, 1) if total_candidates > 0 else 100.0

            proctoring_stats = ProctoringSummaryStats(
                totalTabSwitches=total_tab_switches,
                totalCopyPasteAttempts=total_copy_paste,
                totalFullscreenExits=total_fullscreen_exits,
                totalInfractions=total_infractions,
                cleanCandidatesCount=clean_candidates,
                flaggedCandidatesCount=flagged_candidates,
                highRiskCandidatesCount=high_risk_candidates,
                cleanRate=clean_rate,
            )

        contest_summary = _build_contest_summary(
            contest,
            fallback_mcq_count=len(mcq_question_stats),
            fallback_coding_count=len(coding_problem_stats),
        )

        return ContestAnalyticsResponse(
            contest=contest_summary,
            totalCandidates=total_candidates,
            completedCount=completed_count,
            inProgressCount=in_progress_count,
            completionRate=completion_rate,
            averageScore=average_score,
            medianScore=median_score,
            highestScore=highest_score,
            lowestScore=lowest_score,
            averagePercentage=average_percentage,
            averageTimeSpentSeconds=average_time,
            scoreDistribution=score_distribution,
            mcqStats={
                "totalQuestions": len(mcq_question_stats),
                "questions": [q.model_dump() for q in mcq_question_stats],
            },
            codingStats={
                "totalProblems": len(coding_problem_stats),
                "problems": [p.model_dump() for p in coding_problem_stats],
            },
            proctoringStats=proctoring_stats,
            submissions=lightweight_submissions,
            totalSubmissions=total_subs_count,
            page=page_num,
            limit=limit_num,
            totalPages=total_pages,
            checkingCount=checking_count,
        )
