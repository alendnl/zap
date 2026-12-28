"""Paginated admin users list powered by cached overview numbers and one aggregation."""
from __future__ import annotations

import re
from typing import Any, Dict, List, Optional

from app.admin.models import (
    AdminUsersOverview,
    AdminUsersResponse,
    SolvedDifficultyBreakdown,
    UserAdminStats,
)
from app.admin.overview import (
    get_cached_overview,
    get_collection,
    get_question_difficulty_map,
    to_users_overview,
)

USER_SORT_SPECS: Dict[str, Dict[str, int]] = {
    "solved_desc": {"totalSolved": -1, "name": 1, "_id": 1},
    "accuracy_desc": {"accuracyRate": -1, "totalSolved": -1, "_id": 1},
    "name_asc": {"name": 1, "_id": 1},
    "recent_joined": {"createdAt": -1, "_id": 1},
}
_SORT_BEFORE_LOOKUP = {"name_asc", "recent_joined"}

_ACTIVITY_LOOKUP_STAGES: List[Dict[str, Any]] = [
    {"$addFields": {"_emailLower": {"$toLower": {"$ifNull": ["$email", ""]}}}},
    {
        "$lookup": {
            "from": "user_activities",
            "localField": "id",
            "foreignField": "userId",
            "as": "_actById",
        }
    },
    {
        "$lookup": {
            "from": "user_activities",
            "localField": "_emailLower",
            "foreignField": "userId",
            "as": "_actByEmail",
        }
    },
    {
        "$addFields": {
            "_activity": {
                "$ifNull": [
                    {"$arrayElemAt": ["$_actById", 0]},
                    {"$arrayElemAt": ["$_actByEmail", 0]},
                ]
            }
        }
    },
    {
        "$addFields": {
            "totalSolved": {"$ifNull": ["$_activity.totalSolved", 0]},
            "totalAttempted": {"$ifNull": ["$_activity.totalAttempted", 0]},
            "accuracyRate": {
                "$cond": [
                    {"$gt": [{"$ifNull": ["$_activity.totalAttempted", 0]}, 0]},
                    {
                        "$multiply": [
                            {
                                "$divide": [
                                    {"$ifNull": ["$_activity.totalSolved", 0]},
                                    "$_activity.totalAttempted",
                                ]
                            },
                            100,
                        ]
                    },
                    0.0,
                ]
            },
            "lastActiveAt": {"$ifNull": ["$_activity.updatedAt", "$createdAt"]},
            "solvedQuestionIds": {"$ifNull": ["$_activity.solvedQuestionIds", []]},
            "attemptedQuestionIds": {"$ifNull": ["$_activity.attemptedQuestionIds", []]},
        }
    },
]

_FINAL_PROJECTION: Dict[str, int] = {
    "_id": 1,
    "id": 1,
    "name": 1,
    "email": 1,
    "studentId": 1,
    "collegeName": 1,
    "createdAt": 1,
    "totalSolved": 1,
    "totalAttempted": 1,
    "accuracyRate": 1,
    "lastActiveAt": 1,
    "solvedQuestionIds": 1,
    "attemptedQuestionIds": 1,
}


def _build_match_filter(college: Optional[str], search: Optional[str]) -> Dict[str, Any]:
    match_filter: Dict[str, Any] = {}
    if college and college.strip() and college.strip().upper() != "ALL":
        match_filter["collegeName"] = {"$regex": f"^{re.escape(college.strip())}$", "$options": "i"}
    if search and search.strip():
        sq = re.escape(search.strip())
        match_filter["$or"] = [
            {"name": {"$regex": sq, "$options": "i"}},
            {"email": {"$regex": sq, "$options": "i"}},
            {"studentId": {"$regex": sq, "$options": "i"}},
            {"collegeName": {"$regex": sq, "$options": "i"}},
        ]
    return match_filter


def _build_users_pipeline(
    match_filter: Dict[str, Any],
    sort_by: str,
    skip_num: int,
    limit_num: int,
) -> List[Dict[str, Any]]:
    sort_spec = USER_SORT_SPECS.get(sort_by, USER_SORT_SPECS["solved_desc"])
    pipeline: List[Dict[str, Any]] = [{"$match": match_filter}]
    if sort_by in _SORT_BEFORE_LOOKUP:
        # Sort and slice before joining activities when ordering does not depend on activity metrics.
        pipeline.extend([
            {"$sort": sort_spec},
            {"$skip": skip_num},
            {"$limit": limit_num},
            *_ACTIVITY_LOOKUP_STAGES,
            {"$project": _FINAL_PROJECTION},
        ])
    else:
        pipeline.extend([
            *_ACTIVITY_LOOKUP_STAGES,
            {"$sort": sort_spec},
            {"$skip": skip_num},
            {"$limit": limit_num},
            {"$project": _FINAL_PROJECTION},
        ])
    return pipeline


def _row_to_user_stats(row: Dict[str, Any], difficulty_map: Dict[str, str]) -> UserAdminStats:
    uid = str(row.get("id") or row.get("_id") or "")
    solved_qids = list(dict.fromkeys(str(q) for q in (row.get("solvedQuestionIds") or []) if q))
    attempted_qids = set(str(q) for q in (row.get("attemptedQuestionIds") or []) if q) | set(solved_qids)

    easy_cnt = med_cnt = hard_cnt = 0
    for qid in solved_qids:
        diff = difficulty_map.get(qid, "MEDIUM")
        if diff == "EASY":
            easy_cnt += 1
        elif diff == "HARD":
            hard_cnt += 1
        else:
            med_cnt += 1

    total_solved = len(solved_qids) or int(row.get("totalSolved") or 0)
    total_attempted = len(attempted_qids) or int(row.get("totalAttempted") or 0)
    if total_attempted > 0:
        accuracy = round((total_solved / total_attempted) * 100.0, 1)
    elif total_solved > 0:
        accuracy = 100.0
    else:
        accuracy = float(row.get("accuracyRate") or 0.0)

    created_at = str(row.get("createdAt") or "")
    raw_last_active = row.get("lastActiveAt")
    last_active = str(raw_last_active) if raw_last_active else (created_at or None)

    return UserAdminStats(
        id=uid,
        name=str(row.get("name") or "Unknown Student").strip(),
        email=str(row.get("email") or "").strip(),
        studentId=str(row.get("studentId") or "").strip(),
        collegeName=str(row.get("collegeName") or "Unassigned College").strip(),
        createdAt=created_at,
        totalSolved=total_solved,
        totalAttempted=total_attempted,
        totalSubmissions=total_attempted,
        accuracyRate=accuracy,
        solvedBreakdown=SolvedDifficultyBreakdown(easy=easy_cnt, medium=med_cnt, hard=hard_cnt),
        lastActiveAt=last_active,
    )


def get_users_dashboard(
    db: Any,
    college: Optional[str] = None,
    search: Optional[str] = None,
    page: Optional[int] = 1,
    limit: Optional[int] = 10,
    sort_by: Optional[str] = "solved_desc",
) -> AdminUsersResponse:
    users_coll = get_collection(db, "users")
    page_num = max(1, page or 1)
    limit_num = max(1, min(100, limit or 10))
    if users_coll is None:
        return AdminUsersResponse(
            overview=AdminUsersOverview(),
            users=[],
            colleges=[],
            collegeCounts={},
            totalUsers=0,
            page=page_num,
            limit=limit_num,
            totalPages=1,
        )

    match_filter = _build_match_filter(college, search)
    sort_key = sort_by if sort_by in USER_SORT_SPECS else "solved_desc"
    skip_num = (page_num - 1) * limit_num

    total_users_count = int(users_coll.count_documents(match_filter))
    total_pages = max(1, (total_users_count + limit_num - 1) // limit_num)
    paged_rows = list(users_coll.aggregate(_build_users_pipeline(match_filter, sort_key, skip_num, limit_num)))

    cached = get_cached_overview(db)
    difficulty_map = get_question_difficulty_map(db)
    users = [_row_to_user_stats(row, difficulty_map) for row in paged_rows]

    return AdminUsersResponse(
        overview=to_users_overview(cached),
        users=users,
        colleges=list(cached.colleges),
        collegeCounts=dict(cached.college_counts),
        totalUsers=total_users_count,
        page=page_num,
        limit=limit_num,
        totalPages=total_pages,
    )
