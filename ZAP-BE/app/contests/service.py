"""Contest CRUD facade delegating to papers, sessions, finish, candidates, and statistics."""
from __future__ import annotations

import logging
import re
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.contests import candidates, finish, papers, sessions, statistics, submits
from app.contests.candidates import format_candidate_submission_item as _format_candidate_submission_item
from app.contests.finish import ContestNotEnded, format_title as _format_title
from app.contests.models import (
    CodingSectionConfig,
    Contest,
    ContestAnalyticsResponse,
    ContestCreate,
    ContestResultUpdate,
    ContestSessionSyncRequest,
    ContestStartResponse,
    ContestStatus,
    ContestSubmissionsResponse,
    ContestSubmitRequest,
    ContestSubmitResponse,
    ContestSummary,
    ContestUpdate,
    MCQSectionConfig,
    ProctoringConfig,
)
from app.contests.statistics import accumulate_problem_languages as _accumulate_problem_languages

logger = logging.getLogger(__name__)

__all__ = [
    "ContestNotEnded",
    "ContestService",
    "slugify",
    "_build_contest_summary",
    "_format_title",
    "_format_candidate_submission_item",
    "_accumulate_problem_languages",
]


def slugify(text: str) -> str:
    slug = text.lower().strip()
    slug = re.sub(r"[^\w\s-]", "", slug)
    slug = re.sub(r"[\s_-]+", "-", slug)
    return slug.strip("-")


def _safe_get(obj: Any, key: str, default: Any = None) -> Any:
    if obj is None:
        return default
    if isinstance(obj, dict):
        return obj.get(key, default)
    return getattr(obj, key, default)


def _enum_str(val: Any) -> Optional[str]:
    if val is None:
        return None
    return val.value if hasattr(val, "value") else str(val)


def _build_contest_summary(
    raw: Any, fallback_mcq_count: int = 0, fallback_coding_count: int = 0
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
            str(e).strip().lower() for e in (_safe_get(raw, "targetEmails") or []) if str(e).strip()
        ],
        proctoringConfig=proc_cfg,
        mcqMode=mcq_mode,
        codingMode=coding_mode,
        createdAt=_safe_get(raw, "createdAt", "") or "",
        updatedAt=_safe_get(raw, "updatedAt", "") or "",
    )


class ContestService:
    def __init__(self, db):
        self.db = db
        self._memory_contests: Dict[str, Dict[str, Any]] = {}
        self._memory_submissions: Dict[str, Dict[str, Any]] = {}

    @staticmethod
    def _build_summary(raw: Any, fallback_mcq_count: int = 0, fallback_coding_count: int = 0) -> ContestSummary:
        return _build_contest_summary(raw, fallback_mcq_count, fallback_coding_count)

    def _get_contests_coll(self):
        if self.db is not None and hasattr(self.db, "contests"):
            return self.db.contests
        return None

    def _get_submissions_coll(self):
        if self.db is not None and hasattr(self.db, "contest_submissions"):
            return self.db.contest_submissions
        return None

    def _get_submitted_contest_ids(self, student_id: Optional[str], student_email: Optional[str]) -> set:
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
            for doc in sub_coll.find({"status": "SUBMITTED", "$or": id_conditions}, {"contestId": 1}):
                if doc.get("contestId"):
                    completed_ids.add(str(doc["contestId"]))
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
        return None if (not cleaned or cleaned.upper() == "ALL") else cleaned

    @staticmethod
    def _colleges_match(target_college: Optional[str], student_college: Optional[str]) -> bool:
        norm_target = ContestService._normalize_college(target_college)
        if not norm_target:
            return True
        norm_student = ContestService._normalize_college(student_college)
        return bool(norm_student and norm_target.lower() == norm_student.lower())

    @staticmethod
    def _emails_match(target_emails: Optional[List[str]], student_email: Optional[str]) -> bool:
        allowed = {str(e).strip().lower() for e in (target_emails or []) if str(e).strip()}
        if not allowed:
            return True
        return bool(student_email and student_email.strip().lower() in allowed)

    def _resolve_student_email(self, student_id: Optional[str], student_email: Optional[str]) -> Optional[str]:
        if student_email and student_email.strip():
            return student_email.strip().lower()
        if self.db is not None and hasattr(self.db, "users") and student_id and student_id.strip() and student_id.strip() != "student-anonymous":
            sid = student_id.strip()
            user_doc = self.db.users.find_one({"$or": [{"id": sid}, {"_id": sid}, {"studentId": sid}]}, {"email": 1})
            if isinstance(user_doc, dict) and user_doc.get("email"):
                return str(user_doc["email"]).strip().lower()
        return None

    def _resolve_student_college(
        self, student_id: Optional[str], student_email: Optional[str], student_college: Optional[str]
    ) -> Optional[str]:
        """The college read at sign-in, or else the one in the user's record."""
        known = self._normalize_college(student_college)
        if known:
            return known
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
                    return self._normalize_college(user_doc.get("collegeName"))
        return None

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
        raw_statuses = [s.strip().upper() for s in (status or "").split(",") if s.strip()]
        is_all = not raw_statuses or "ALL" in raw_statuses
        query: Dict[str, Any] = {}
        if not is_all:
            query["status"] = raw_statuses[0] if len(raw_statuses) == 1 else {"$in": raw_statuses}

        results = []
        if coll is not None:
            for doc in coll.find(query).sort("createdAt", -1):
                doc["id"] = str(doc.get("id") or doc.get("_id"))
                doc.pop("_id", None)
                results.append(doc)
        else:
            for doc in self._memory_contests.values():
                if not is_all and str(doc.get("status", "")).upper() not in raw_statuses:
                    continue
                clean = dict(doc)
                clean["id"] = str(clean.get("id") or clean.get("_id"))
                clean.pop("_id", None)
                results.append(clean)

        filter_completed = bool(student_id or student_email) or (len(raw_statuses) > 1 and "COMPLETED" in raw_statuses)
        if filter_completed:
            submitted_ids = self._get_submitted_contest_ids(student_id, student_email)
            results = [
                r for r in results
                if str(r.get("status", "")).upper() != ContestStatus.COMPLETED.value or str(r.get("id", "")) in submitted_ids
            ]

        if not is_admin:
            resolved_college = self._resolve_student_college(student_id, student_email, student_college)
            resolved_email = self._resolve_student_email(student_id, student_email)
            results = [
                r for r in results
                if self._colleges_match(r.get("targetCollege"), resolved_college)
                and self._emails_match(r.get("targetEmails"), resolved_email)
            ]

        return [_build_contest_summary(r) for r in results] if summary else [Contest(**r) for r in results]

    def get_contest(self, contest_id_or_slug: str) -> Optional[Contest]:
        key = (contest_id_or_slug or "").strip()
        if not key:
            return None
        coll = self._get_contests_coll()
        if coll is not None:
            doc = coll.find_one({"$or": [{"_id": key}, {"id": key}, {"slug": key}, {"slug": key.lower()}]})
            if doc:
                doc["id"] = str(doc.get("id") or doc.get("_id"))
                doc.pop("_id", None)
                return Contest(**doc)
            return None
        for doc in self._memory_contests.values():
            if doc.get("id") == key or doc.get("slug") == key or (doc.get("slug") and doc["slug"].lower() == key.lower()):
                clean = dict(doc)
                clean["id"] = str(clean.get("id") or clean.get("_id"))
                clean.pop("_id", None)
                return Contest(**clean)
        return None

    def create_contest(self, payload: ContestCreate, created_by: str = "admin") -> Contest:
        slug = slugify(payload.slug) if payload.slug else slugify(payload.title)
        payload.slug = slug or f"contest-{uuid.uuid4().hex[:6]}"
        if self.get_contest(payload.slug):
            payload.slug = f"{payload.slug}-{uuid.uuid4().hex[:4]}"

        now = datetime.now(timezone.utc).isoformat()
        contest = Contest(**payload.model_dump(), id=f"contest-{uuid.uuid4().hex[:8]}", createdBy=created_by, createdAt=now, updatedAt=now)
        doc = contest.model_dump()
        doc["_id"] = contest.id
        coll = self._get_contests_coll()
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
            norm_slug = slugify(update_data["slug"]) or existing.slug
            colliding = self.get_contest(norm_slug)
            update_data["slug"] = f"{norm_slug}-{uuid.uuid4().hex[:4]}" if (colliding and colliding.id != existing.id) else norm_slug
        update_data["updatedAt"] = datetime.now(timezone.utc).isoformat()
        if "status" in update_data:
            if update_data["status"] not in submits.CLOSED:
                update_data["endedAt"] = None
            elif existing.status.value not in submits.CLOSED:
                update_data["endedAt"] = update_data["updatedAt"]

        coll = self._get_contests_coll()
        if coll is not None:
            coll.update_one({"$or": [{"_id": existing.id}, {"id": existing.id}]}, {"$set": update_data})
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
            papers.delete_contest_papers(self.db, existing.id)
        else:
            self._memory_contests.pop(existing.id, None)
            for k in [k for k, v in self._memory_submissions.items() if v.get("contestId") == existing.id]:
                self._memory_submissions.pop(k, None)
        return True

    # ---- Delegated operations (public API preserved) ----

    def _resolve_mcq_questions(self, config: MCQSectionConfig) -> List[Dict[str, Any]]:
        return papers.resolve_mcq_questions(self.db, config)

    def _resolve_coding_questions(self, config: CodingSectionConfig) -> List[Dict[str, Any]]:
        return papers.resolve_coding_questions(self.db, config)

    def _resolve_coding_question_pool(self, config: CodingSectionConfig) -> List[Dict[str, Any]]:
        return papers.resolve_coding_question_pool(self.db, config)

    def _format_coding_question(self, question: Any) -> Dict[str, Any]:
        return papers.format_coding_question(question)

    def _is_session_expired(self, contest: Contest, session_doc: Dict[str, Any]) -> bool:
        return finish.is_session_expired(contest, session_doc)

    def _finish(self, contest: Contest, session_doc: Optional[Dict[str, Any]], submit_data: Optional[ContestSubmitRequest]) -> ContestSubmitResponse:
        return finish.finish_session(self, contest, session_doc, submit_data)

    def start_contest_session(
        self,
        contest_id_or_slug: str,
        student_id: str,
        student_email: Optional[str] = None,
        student_name: Optional[str] = None,
        student_college: Optional[str] = None,
        is_admin: bool = False,
    ) -> ContestStartResponse:
        return sessions.start_contest_session(
            self, contest_id_or_slug, student_id, student_email, student_name, student_college, is_admin
        )

    def sync_contest_session(self, contest_id_or_slug: str, sync_data: ContestSessionSyncRequest) -> Dict[str, Any]:
        return sessions.sync_contest_session(self, contest_id_or_slug, sync_data)

    def submit_contest(self, contest_id_or_slug: str, submit_data: ContestSubmitRequest) -> ContestSubmitResponse:
        return finish.submit_contest(self, contest_id_or_slug, submit_data)

    def get_result(self, contest_id: str, session_id: str, waiting_for: List[str]) -> ContestResultUpdate:
        return finish.get_result(self, contest_id, session_id, waiting_for)

    def get_candidate_submission(self, contest_id_or_slug: str, student_id_or_sub_id: str) -> Optional[Dict[str, Any]]:
        return candidates.get_candidate_submission(self, contest_id_or_slug, student_id_or_sub_id)

    def delete_contest_submission(self, contest_id_or_slug: str, student_id_or_sub_id: str) -> bool:
        return candidates.delete_contest_submission(self, contest_id_or_slug, student_id_or_sub_id)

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
        return candidates.get_contest_submissions(self, contest_id_or_slug, page, limit, search, status, integrity, sort_by)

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
        return statistics.get_contest_analytics(
            self, contest_id_or_slug, page, limit, search, status, integrity, sort_by, include_submissions
        )
