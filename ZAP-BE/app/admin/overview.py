"""Platform-wide admin overview numbers and question difficulty map (60 s single-flight caches)."""
from __future__ import annotations

import time
from dataclasses import dataclass
from datetime import datetime, timezone
from threading import Lock
from typing import Any, Callable, Dict, List, Optional, Tuple, TypeVar

from app.admin.models import (
    AdminOverviewContests,
    AdminOverviewMCQ,
    AdminOverviewQuestions,
    AdminOverviewResponse,
    AdminOverviewUsers,
    AdminUsersOverview,
    CollegeMetric,
)
from app.mcq.service import _normalize_agg_key, compute_mcq_counts

OVERVIEW_CACHE_TTL_SECONDS = 60.0
QUESTION_DIFFICULTY_TTL_SECONDS = 60.0
# Run clicks are scratch executions, not submissions.
NOT_RUN_FILTER: Dict[str, Any] = {"mode": {"$ne": "RUN"}}

T = TypeVar("T")

_cache_lock = Lock()
_overview_cache: Dict[Tuple[str, int], Tuple[float, "CachedOverview"]] = {}
_overview_locks: Dict[Tuple[str, int], Lock] = {}
_difficulty_cache: Dict[Tuple[str, int], Tuple[float, Dict[str, str]]] = {}
_difficulty_locks: Dict[Tuple[str, int], Lock] = {}


@dataclass(frozen=True)
class CachedOverview:
    overview: AdminOverviewResponse
    colleges: List[str]
    college_counts: Dict[str, int]
    top_colleges: List[CollegeMetric]
    calculated_at: str


def db_scope(db: Any) -> Tuple[str, int]:
    return (str(getattr(db, "name", "") or ""), id(db))


def get_collection(db: Any, name: str):
    if db is None:
        return None
    if hasattr(db, name):
        return getattr(db, name)
    if hasattr(db, "__getitem__"):
        try:
            return db[name]
        except Exception:
            return None
    return None


def parse_iso_dt(value: Any) -> Optional[datetime]:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if isinstance(value, str):
        try:
            dt = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
            return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
        except ValueError:
            return None
    return None


def clear_admin_question_map() -> None:
    with _cache_lock:
        _difficulty_cache.clear()


def clear_admin_caches() -> None:
    with _cache_lock:
        _overview_cache.clear()
        _difficulty_cache.clear()


def _single_flight_get(
    cache: Dict[Tuple[str, int], Tuple[float, T]],
    locks: Dict[Tuple[str, int], Lock],
    key: Tuple[str, int],
    ttl: float,
    compute: Callable[[], T],
) -> T:
    now = time.monotonic()
    with _cache_lock:
        entry = cache.get(key)
        if entry is not None and entry[0] > now:
            return entry[1]
        key_lock = locks.setdefault(key, Lock())

    # Only one caller per db key computes on a miss; concurrent callers wait and reuse.
    with key_lock:
        now = time.monotonic()
        with _cache_lock:
            entry = cache.get(key)
            if entry is not None and entry[0] > now:
                return entry[1]
        value = compute()
        with _cache_lock:
            cache[key] = (time.monotonic() + ttl, value)
        return value


def _group_upper_counts(coll: Any, field_name: str) -> Dict[str, int]:
    counts: Dict[str, int] = {}
    if coll is None:
        return counts
    try:
        pipe = [
            {"$group": {"_id": {"$toUpper": {"$ifNull": [f"${field_name}", ""]}}, "count": {"$sum": 1}}}
        ]
        for row in coll.aggregate(pipe):
            key = _normalize_agg_key(row.get("_id"))
            if key:
                counts[key] = counts.get(key, 0) + int(row.get("count", 0))
    except Exception:
        pass
    return counts


def _compute_question_counts(questions_coll: Any) -> AdminOverviewQuestions:
    q_total = 0
    q_status: Dict[str, int] = {}
    q_diff: Dict[str, int] = {}
    if questions_coll is not None:
        try:
            q_total = int(questions_coll.count_documents({}))
            q_facet = list(
                questions_coll.aggregate([
                    {
                        "$facet": {
                            "statuses": [
                                {"$group": {"_id": {"$toUpper": {"$ifNull": ["$status", ""]}}, "count": {"$sum": 1}}}
                            ],
                            "difficulties": [
                                {"$group": {"_id": {"$toUpper": {"$ifNull": ["$difficulty", ""]}}, "count": {"$sum": 1}}}
                            ],
                        }
                    }
                ])
            )
            if q_facet:
                for row in q_facet[0].get("statuses", []):
                    k = _normalize_agg_key(row.get("_id"))
                    if k:
                        q_status[k] = q_status.get(k, 0) + int(row.get("count", 0))
                for row in q_facet[0].get("difficulties", []):
                    k = _normalize_agg_key(row.get("_id"))
                    if k:
                        q_diff[k] = q_diff.get(k, 0) + int(row.get("count", 0))
        except Exception:
            pass
    return AdminOverviewQuestions(
        total=q_total,
        published=q_status.get("PUBLISHED", 0),
        draft=q_status.get("DRAFT", 0),
        archived=q_status.get("ARCHIVED", 0),
        easy=q_diff.get("EASY", 0),
        medium=q_diff.get("MEDIUM", 0),
        hard=q_diff.get("HARD", 0),
    )


def _compute_top_colleges(users_coll: Any, activities_coll: Any) -> List[CollegeMetric]:
    if users_coll is None:
        return []
    solved_by_key: Dict[str, int] = {}
    if activities_coll is not None:
        try:
            for act in activities_coll.find({}, {"userId": 1, "totalSolved": 1}):
                key = str(act.get("userId") or "").strip().lower()
                if key:
                    solved_by_key[key] = int(act.get("totalSolved") or 0)
        except Exception:
            pass

    stats: Dict[str, Tuple[int, int]] = {}
    try:
        for u in users_coll.find({"collegeName": {"$exists": True, "$nin": [None, ""]}}, {"id": 1, "email": 1, "collegeName": 1}):
            cname = str(u.get("collegeName") or "").strip()
            if not cname:
                continue
            uid = str(u.get("id") or u.get("_id") or "").strip().lower()
            email = str(u.get("email") or "").strip().lower()
            solved = solved_by_key.get(uid) if uid in solved_by_key else solved_by_key.get(email, 0)
            prev_students, prev_solved = stats.get(cname, (0, 0))
            stats[cname] = (prev_students + 1, prev_solved + solved)
    except Exception:
        return []

    ranked = sorted(stats.items(), key=lambda item: (-item[1][1], -item[1][0], item[0].lower()))[:5]
    return [
        CollegeMetric(collegeName=cname, studentCount=scount, totalSolved=tsolved)
        for cname, (scount, tsolved) in ranked
    ]


def _compute_overview(db: Any) -> CachedOverview:
    users_coll = get_collection(db, "users")
    activities_coll = get_collection(db, "user_activities")
    submissions_coll = get_collection(db, "submissions")
    questions_coll = get_collection(db, "questions")
    mcq_coll = get_collection(db, "mcq_questions")
    contests_coll = get_collection(db, "contests")

    college_counts: Dict[str, int] = {}
    total_students = 0
    if users_coll is not None:
        try:
            college_pipe = [
                {"$match": {"collegeName": {"$exists": True, "$nin": [None, ""]}}},
                {"$group": {"_id": "$collegeName", "count": {"$sum": 1}}},
            ]
            for doc in users_coll.aggregate(college_pipe):
                cname = str(doc.get("_id") or "").strip()
                if cname:
                    college_counts[cname] = college_counts.get(cname, 0) + int(doc.get("count", 0))
            total_students = int(users_coll.count_documents({}))
        except Exception:
            pass
    sorted_colleges = sorted(college_counts.keys(), key=lambda s: s.lower())

    total_submissions = 0
    accepted_subs = 0
    if submissions_coll is not None:
        try:
            total_submissions = int(submissions_coll.count_documents(NOT_RUN_FILTER))
            accepted_subs = int(
                submissions_coll.count_documents({**NOT_RUN_FILTER, "verdict": {"$in": ["ACCEPTED", "accepted"]}})
            )
        except Exception:
            pass

    total_solved = 0
    if activities_coll is not None:
        try:
            act_sum = list(activities_coll.aggregate([{"$group": {"_id": None, "total": {"$sum": "$totalSolved"}}}]))
            if act_sum and act_sum[0].get("total"):
                total_solved = int(act_sum[0]["total"])
        except Exception:
            pass
    total_solved = max(total_solved, accepted_subs)

    top_colleges = _compute_top_colleges(users_coll, activities_coll)
    questions = _compute_question_counts(questions_coll)
    mcq_counts = compute_mcq_counts(mcq_coll)
    c_total = int(contests_coll.count_documents({})) if contests_coll is not None else 0
    c_status = _group_upper_counts(contests_coll, "status")
    calculated_at = datetime.now(timezone.utc).isoformat()

    overview = AdminOverviewResponse(
        users=AdminOverviewUsers(
            totalStudents=total_students,
            totalColleges=len(college_counts),
            totalSolvedQuestions=total_solved,
            totalSubmissions=total_submissions,
        ),
        questions=questions,
        mcq=AdminOverviewMCQ(
            total=mcq_counts.total,
            published=mcq_counts.byStatus.get("PUBLISHED", 0),
            draft=mcq_counts.byStatus.get("DRAFT", 0),
            archived=mcq_counts.byStatus.get("ARCHIVED", 0),
            byCategory=mcq_counts.byCategory,
        ),
        contests=AdminOverviewContests(
            total=c_total,
            published=c_status.get("PUBLISHED", 0),
            draft=c_status.get("DRAFT", 0),
            archived=c_status.get("ARCHIVED", 0),
        ),
        calculatedAt=calculated_at,
    )
    return CachedOverview(
        overview=overview,
        colleges=sorted_colleges,
        college_counts=college_counts,
        top_colleges=top_colleges,
        calculated_at=calculated_at,
    )


def get_cached_overview(db: Any) -> CachedOverview:
    return _single_flight_get(
        _overview_cache,
        _overview_locks,
        db_scope(db),
        OVERVIEW_CACHE_TTL_SECONDS,
        lambda: _compute_overview(db),
    )


def to_users_overview(cached: CachedOverview) -> AdminUsersOverview:
    return AdminUsersOverview(
        totalStudents=cached.overview.users.totalStudents,
        totalColleges=cached.overview.users.totalColleges,
        totalSolvedQuestions=cached.overview.users.totalSolvedQuestions,
        totalSubmissions=cached.overview.users.totalSubmissions,
        topColleges=list(cached.top_colleges),
        calculatedAt=cached.calculated_at,
    )


def _load_difficulty_map(db: Any) -> Dict[str, str]:
    questions_coll = get_collection(db, "questions")
    result: Dict[str, str] = {}
    if questions_coll is None:
        return result
    try:
        for q in questions_coll.find({}, {"_id": 1, "id": 1, "slug": 1, "difficulty": 1}):
            diff = str(q.get("difficulty") or "MEDIUM").upper()
            qid = str(q.get("id") or q.get("_id") or "")
            qslug = str(q.get("slug") or "")
            if qid:
                result[qid] = diff
            if qslug:
                result[qslug] = diff
    except Exception:
        pass
    return result


def get_question_difficulty_map(db: Any) -> Dict[str, str]:
    return _single_flight_get(
        _difficulty_cache,
        _difficulty_locks,
        db_scope(db),
        QUESTION_DIFFICULTY_TTL_SECONDS,
        lambda: _load_difficulty_map(db),
    )
