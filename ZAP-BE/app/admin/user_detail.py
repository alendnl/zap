"""Admin single-user detail view: one $in question lookup and max 15 slim recent submissions."""
from __future__ import annotations

from typing import Any, Dict, List, Optional, Set

from app.admin.models import (
    SolvedDifficultyBreakdown,
    SolvedQuestionBrief,
    UserDetailActivityResponse,
)
from app.admin.overview import NOT_RUN_FILTER, get_collection, parse_iso_dt

RECENT_SUBMISSIONS_LIMIT = 15
_SUBMISSION_PROJECTION: Dict[str, int] = {
    "_id": 1,
    "id": 1,
    "questionId": 1,
    "language": 1,
    "mode": 1,
    "status": 1,
    "verdict": 1,
    "executionTimeMs": 1,
    "timeSpentSeconds": 1,
    "createdAt": 1,
}


def _load_questions_by_ids(questions_coll: Any, question_ids: Set[str]) -> Dict[str, Dict[str, Any]]:
    result: Dict[str, Dict[str, Any]] = {}
    if questions_coll is None or not question_ids:
        return result
    ids_list = sorted(question_ids)
    try:
        for q in questions_coll.find(
            {"$or": [{"id": {"$in": ids_list}}, {"slug": {"$in": ids_list}}]},
            {"_id": 1, "id": 1, "slug": 1, "title": 1, "difficulty": 1},
        ):
            qid = str(q.get("id") or q.get("_id") or "")
            qslug = str(q.get("slug") or "")
            if qid:
                result[qid] = q
            if qslug:
                result[qslug] = q
    except Exception:
        pass
    return result


def get_user_details(db: Any, user_id: str) -> Optional[UserDetailActivityResponse]:
    users_coll = get_collection(db, "users")
    if users_coll is None:
        return None

    user_doc = users_coll.find_one({
        "$or": [
            {"_id": user_id},
            {"id": user_id},
            {"email": user_id.lower()},
            {"studentId": user_id},
        ]
    })
    if not user_doc:
        return None

    uid = str(user_doc.get("id") or user_doc.get("_id") or "")
    email = str(user_doc.get("email") or "")
    student_id = str(user_doc.get("studentId") or "")
    created_at = str(user_doc.get("createdAt") or "")

    activities_coll = get_collection(db, "user_activities")
    activity_doc = None
    if activities_coll is not None:
        activity_doc = activities_coll.find_one({
            "$or": [
                {"userId": uid},
                {"userId": email.lower()},
                {"userId": student_id},
                {"_id": uid},
            ]
        })

    submissions_coll = get_collection(db, "submissions")
    subs: List[Dict[str, Any]] = []
    if submissions_coll is not None:
        try:
            subs = list(
                submissions_coll.find(
                    {
                        "$or": [
                            {"userId": uid},
                            {"userId": email.lower()},
                            {"userEmail": email.lower()},
                            {"userId": student_id},
                        ],
                        **NOT_RUN_FILTER,
                    },
                    _SUBMISSION_PROJECTION,
                )
                .sort("createdAt", -1)
                .limit(RECENT_SUBMISSIONS_LIMIT)
            )
        except Exception:
            subs = []

    problems_map = (activity_doc.get("problems") or {}) if activity_doc else {}
    solved_ids: Set[str] = {
        str(q) for q in ((activity_doc.get("solvedQuestionIds") or []) if activity_doc else []) if q
    }
    for s in subs:
        if str(s.get("verdict")).upper() == "ACCEPTED" and s.get("questionId"):
            solved_ids.add(str(s["questionId"]))

    needed_qids = set(solved_ids) | {str(s["questionId"]) for s in subs if s.get("questionId")}
    questions_map = _load_questions_by_ids(get_collection(db, "questions"), needed_qids)

    solved_briefs: List[SolvedQuestionBrief] = []
    for qid in solved_ids:
        qinfo = questions_map.get(qid)
        prob_summary = problems_map.get(qid, {})
        solved_at = prob_summary.get("solvedAt") or prob_summary.get("lastAttemptedAt")
        if qinfo:
            solved_briefs.append(
                SolvedQuestionBrief(
                    id=str(qinfo.get("id") or qinfo.get("_id") or qid),
                    title=str(qinfo.get("title") or qid),
                    slug=str(qinfo.get("slug") or qid),
                    difficulty=str(qinfo.get("difficulty") or "MEDIUM").upper(),
                    solvedAt=solved_at,
                )
            )
        else:
            solved_briefs.append(
                SolvedQuestionBrief(
                    id=qid,
                    title=f"Problem {qid}",
                    slug=qid,
                    difficulty="MEDIUM",
                    solvedAt=solved_at,
                )
            )

    easy_cnt = sum(1 for q in solved_briefs if q.difficulty == "EASY")
    med_cnt = sum(1 for q in solved_briefs if q.difficulty == "MEDIUM")
    hard_cnt = sum(1 for q in solved_briefs if q.difficulty == "HARD")

    total_solved = len(solved_ids)
    total_attempts = len(problems_map) if problems_map else total_solved
    total_subs = len(subs)
    acc_count = sum(1 for s in subs if str(s.get("verdict")).upper() == "ACCEPTED")
    accuracy = round((acc_count / total_subs * 100.0), 1) if total_subs > 0 else 0.0

    raw_timestamps: List[Any] = []
    if activity_doc and activity_doc.get("updatedAt"):
        raw_timestamps.append(activity_doc["updatedAt"])
    raw_timestamps.extend(s["createdAt"] for s in subs if s.get("createdAt"))
    if created_at:
        raw_timestamps.append(created_at)
    parsed_dts = [dt for dt in (parse_iso_dt(ts) for ts in raw_timestamps) if dt is not None]
    last_active_at = max(parsed_dts) if parsed_dts else None

    formatted_subs = [
        {
            "id": str(s.get("id") or s.get("_id") or ""),
            "questionId": str(s.get("questionId") or ""),
            "questionTitle": str(questions_map[str(s["questionId"])].get("title"))
            if s.get("questionId") and str(s["questionId"]) in questions_map and questions_map[str(s["questionId"])].get("title")
            else None,
            "questionSlug": str(questions_map[str(s["questionId"])].get("slug"))
            if s.get("questionId") and str(s["questionId"]) in questions_map and questions_map[str(s["questionId"])].get("slug")
            else None,
            "language": str(s.get("language") or ""),
            "mode": str(s.get("mode") or "SUBMIT"),
            "status": str(s.get("status") or ""),
            "verdict": s.get("verdict"),
            "executionTimeMs": s.get("executionTimeMs"),
            "timeSpentSeconds": s.get("timeSpentSeconds"),
            "createdAt": str(s.get("createdAt") or ""),
        }
        for s in subs
    ]

    return UserDetailActivityResponse(
        id=uid,
        name=str(user_doc.get("name") or "Unknown Student"),
        email=email,
        studentId=student_id,
        collegeName=str(user_doc.get("collegeName") or "Unassigned"),
        createdAt=created_at,
        lastActiveAt=last_active_at,
        totalSolved=total_solved,
        totalAttempted=max(total_attempts, total_solved),
        totalSubmissions=total_subs,
        accuracyRate=accuracy,
        solvedBreakdown=SolvedDifficultyBreakdown(easy=easy_cnt, medium=med_cnt, hard=hard_cnt),
        solvedQuestions=solved_briefs,
        recentSubmissions=formatted_subs,
    )
