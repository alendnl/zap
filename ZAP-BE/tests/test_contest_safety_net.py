"""Golden safety-net test for Task 6 (Part A/B/C).

Builds a contest with 32 varied candidate attempts (finished, running, late results,
system error, MCQ-only, coding-only, flagged, high-risk, auto-submitted) and verifies
all contest endpoints return identical normalized JSON after splitting service.py and
adding contest_papers / batched sync support.

To regenerate intentionally (only before a refactor):
    UPDATE_CONTEST_SNAPSHOT=1 MONGODB_URI=mongodb://localhost:27017 .venv/bin/pytest ZAP-BE/tests/test_contest_safety_net.py
"""
import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

import mongomock
import pytest
from fastapi.testclient import TestClient

from app.db.mongodb import clear_database_cache, ensure_indexes, set_test_database
from app.main import app
from app.mcq.models import DifficultyLevel as McqDifficulty, MCQOption, MCQQuestionCreate
from app.mcq.service import MCQService
from app.questions.models import DifficultyLevel, QuestionCreate
from app.questions.service import QuestionService
from tests.conftest import auth_headers, create_user_and_token

SNAPSHOT_PATH = Path(__file__).parent / "fixtures" / "contest_safety_net.json"
FIXED_START = datetime(2026, 12, 20, 10, 0, 0, tzinfo=timezone.utc)
VOLATILE_KEYS = {"serverNow", "receivedAt", "updatedAt", "createdAt", "endsAt", "startedAt"}


def _normalize(obj):
    if isinstance(obj, dict):
        return {k: _normalize(v) for k, v in sorted(obj.items()) if k not in VOLATILE_KEYS}
    if isinstance(obj, list):
        return [_normalize(v) for v in obj]
    return obj


def _seed_world(db):
    admin_doc, admin_tok = create_user_and_token(db, email="sn-admin@example.com", is_admin=True, user_id="sn-admin")
    mcq_svc = MCQService(db)
    mcqs = []
    for i in range(3):
        m = mcq_svc.create_question(MCQQuestionCreate(
            slug=f"sn-mcq-{i}",
            title=f"MCQ {i}",
            category="DSA" if i < 2 else "OS",
            difficulty=McqDifficulty.EASY if i == 0 else McqDifficulty.MEDIUM,
            statement=f"Choose answer {i}",
            explanation=f"Explanation {i}",
            options=[
                MCQOption(id=f"o-{i}-a", text="Right", isCorrect=True),
                MCQOption(id=f"o-{i}-b", text="Wrong", isCorrect=False),
            ],
            points=1,
        ))
        raw_m = db.mcq_questions.find_one({"id": m.id})
        db.mcq_questions.delete_one({"_id": raw_m["_id"]})
        raw_m["_id"] = f"sn-mcq-id-{i}"
        raw_m["id"] = f"sn-mcq-id-{i}"
        db.mcq_questions.insert_one(raw_m)
        m.id = f"sn-mcq-id-{i}"
        mcqs.append(m)

    q_svc = QuestionService(db)
    cqs = []
    for i in range(2):
        q = q_svc.create_question(QuestionCreate(
            slug=f"sn-code-{i}",
            title=f"Code {i}",
            difficulty=DifficultyLevel.EASY if i == 0 else DifficultyLevel.HARD,
            statement=f"Solve code {i}",
            examples=[{"input": "1", "output": "1"}],
            constraints=["n >= 1"],
            testCases=[
                {"id": f"p-{i}", "visibility": "PUBLIC", "input": "1", "expectedOutput": "1", "enabled": True},
                {"id": f"h-{i}-1", "visibility": "HIDDEN", "input": "2", "expectedOutput": "2", "enabled": True},
                {"id": f"h-{i}-2", "visibility": "HIDDEN", "input": "3", "expectedOutput": "3", "enabled": True},
            ],
        ))
        raw_q = db.questions.find_one({"id": q.id})
        db.questions.delete_one({"_id": raw_q["_id"]})
        raw_q["_id"] = f"sn-code-id-{i}"
        raw_q["id"] = f"sn-code-id-{i}"
        db.questions.insert_one(raw_q)
        q.id = f"sn-code-id-{i}"
        cqs.append(q)

    contest_doc = {
        "_id": "sn-contest",
        "id": "sn-contest",
        "title": "Safety Net Contest",
        "slug": "safety-net-contest",
        "description": "Varied attempts for regression check",
        "durationMinutes": 60,
        "hasMcq": True,
        "hasCoding": True,
        "mcqConfig": {
            "enabled": True, "mode": "MANUAL", "questionIds": [m.id for m in mcqs],
            "randomRules": [], "totalQuestions": 3, "pointsPerQuestion": 1,
        },
        "codingConfig": {
            "enabled": True, "mode": "MANUAL", "questionIds": [q.id for q in cqs],
            "randomRules": [], "totalQuestions": 2, "pointsPerQuestion": 10,
        },
        "proctoringConfig": {
            "tabSwitchEnabled": True, "copyPasteInterceptionEnabled": True, "fullscreenExitEnabled": True,
        },
        "status": "PUBLISHED",
        "revealPoolAfterCompletion": False,
        "totalPoints": 100,
        "createdBy": admin_doc["email"],
        "createdAt": FIXED_START.isoformat(),
        "updatedAt": FIXED_START.isoformat(),
    }
    db.contests.insert_one(contest_doc)

    # Masked MCQ and candidate coding question copies
    masked_mcqs = []
    for m in mcqs:
        d = m.model_dump()
        d.pop("explanation", None)
        d["options"] = [{k: v for k, v in o.items() if k not in ("isCorrect", "explanation")} for o in d["options"]]
        masked_mcqs.append(d)

    coding_copies = [
        {
            "id": q.id, "slug": q.slug, "title": q.title,
            "difficulty": q.difficulty.value, "tags": q.tags, "statement": q.statement,
            "examples": [e.model_dump() for e in q.examples], "constraints": q.constraints,
            "starterCode": q.starterCode, "points": 10, "supportedLanguages": q.supportedLanguages,
            "executionLimits": q.executionLimits.model_dump(),
            "languageLimits": {k: v.model_dump() for k, v in q.languageLimits.items()},
        }
        for q in cqs
    ]

    # Seed 32 varied attempts
    future_start = (datetime.now(timezone.utc) - timedelta(minutes=10)).isoformat()
    sample_tokens = {}
    for idx in range(32):
        sid = f"sn-stu-{idx:02d}"
        email = f"stu{idx:02d}@example.com"
        _, tok = create_user_and_token(db, email=email, name=f"Student {idx:02d}", user_id=sid)
        sample_tokens[sid] = tok

        is_running = idx >= 26
        is_pending = idx in (22, 23)
        is_syserr = idx in (20, 21)
        is_mcq_only = idx in (16, 17)
        is_code_only = idx in (18, 19)
        is_flagged = idx % 4 == 0
        is_high_risk = idx % 8 == 0

        tabs = 3 if is_high_risk else (1 if is_flagged else 0)
        copies = 1 if is_high_risk else 0
        fs = 1 if is_flagged else 0
        proc = {
            "tabSwitchCount": tabs, "copyPasteAttempts": copies, "fullscreenExitCount": fs,
            "violationsLog": [{"type": "TAB_SWITCH", "timestamp": FIXED_START.isoformat()}] if tabs else [],
        }

        mcq_correct = 0 if is_code_only else (idx % 4)
        mcq_answers = {}
        mcq_breakdown = []
        for mi, m in enumerate(mcqs):
            right = mi < mcq_correct
            chosen = f"o-{mi}-a" if right else ("" if is_code_only else f"o-{mi}-b")
            if chosen:
                mcq_answers[m.id] = chosen
            mcq_breakdown.append({
                "questionId": m.id, "title": m.title, "category": m.category, "difficulty": m.difficulty.value,
                "statement": m.statement, "selectedOptionId": chosen or None,
                "correctOptionId": f"o-{mi}-a", "isCorrect": right,
                "pointsAwarded": 1 if right else 0, "explanation": m.explanation,
                "options": [o.model_dump() for o in m.options],
            })
        mcq_pct = round((mcq_correct / 3) * 100, 1)

        code_breakdown = []
        code_scores = []
        submits_list = []
        pending_ids = []
        sys_err_qids = []
        coding_state = {}
        for ci, q in enumerate(cqs):
            lang = "python" if (idx + ci) % 2 == 0 else "java"
            if is_mcq_only:
                code_breakdown.append({
                    "questionId": q.id, "title": q.title, "difficulty": q.difficulty.value,
                    "status": "UNATTEMPTED", "score": 0.0, "percentage": 0.0,
                    "passedTestCases": 0, "totalTestCases": 0,
                })
                code_scores.append(0.0)
                continue
            sub_id = f"sub-{idx:02d}-{ci}"
            if is_pending and ci == 1:
                pending_ids.append(sub_id)
                db.submissions.insert_one({
                    "_id": sub_id, "id": sub_id, "userId": sid, "userEmail": email,
                    "contestId": "sn-contest", "questionId": q.id, "language": lang,
                    "mode": "SUBMIT", "sourceCode": "pass", "status": "RUNNING",
                    "createdAt": future_start,
                })
                code_breakdown.append({
                    "questionId": q.id, "title": q.title, "difficulty": q.difficulty.value,
                    "submissionId": sub_id, "status": "CHECKING", "score": 0.0, "percentage": 0.0,
                    "passedTestCases": 0, "totalTestCases": 0, "pending": True,
                })
                code_scores.append(0.0)
                submits_list.append({"id": sub_id, "questionId": q.id, "at": future_start})
            elif is_syserr and ci == 1:
                sys_err_qids.append(q.id)
                code_breakdown.append({
                    "questionId": q.id, "title": q.title, "difficulty": q.difficulty.value,
                    "submissionId": sub_id, "status": "SYSTEM_ERROR", "score": 0.0, "percentage": 0.0,
                    "passedTestCases": 0, "totalTestCases": 2, "systemError": True,
                })
                code_scores.append(0.0)
            else:
                passed = 2 if (idx + ci) % 3 == 0 else (1 if (idx + ci) % 3 == 1 else 0)
                sc = round((passed / 2) * 100, 1)
                st = "ACCEPTED" if passed == 2 else ("PARTIAL" if passed == 1 else "WRONG_ANSWER")
                code_breakdown.append({
                    "questionId": q.id, "title": q.title, "difficulty": q.difficulty.value,
                    "submissionId": sub_id, "status": st, "score": sc, "percentage": sc,
                    "passedTestCases": passed, "totalTestCases": 2,
                })
                code_scores.append(sc)
                coding_state[q.id] = {
                    "code": {lang: f"print({idx})"}, "lastLanguage": lang,
                    "status": "ACCEPTED" if passed == 2 else "SUBMITTED",
                    "lastSubmissionId": sub_id, "passedTestCases": passed, "totalTestCases": 2,
                    "passPercentage": sc,
                }

        coding_score = round((code_scores[0] + code_scores[1]) / 2, 1)
        overall = round((mcq_pct + coding_score) / 2, 1)
        sess_id = f"sn-sess-{idx:02d}"
        doc = {
            "_id": sess_id, "id": sess_id, "submissionId": sess_id,
            "contestId": "sn-contest", "studentId": sid, "studentEmail": email,
            "studentName": f"Student {idx:02d}",
            "status": "IN_PROGRESS" if is_running else "SUBMITTED",
            "isAutoSubmitted": (idx % 5 == 0) and not is_running,
            "startedAt": future_start if is_running else FIXED_START.isoformat(),
            "submittedAt": None if is_running else (FIXED_START + timedelta(minutes=20 + idx)).isoformat(),
            "updatedAt": FIXED_START.isoformat(),
            "timeSpentSeconds": 600 if is_running else 1200 + idx * 30,
            "mcqQuestions": masked_mcqs, "codingQuestions": coding_copies,
            "mcqAnswers": mcq_answers, "mcqSubmittedAt": {}, "reviewedQuestionIds": [mcqs[0].id] if idx % 3 == 0 else [],
            "codingState": coding_state, "proctoring": proc,
            "proctoringConfig": contest_doc["proctoringConfig"],
            "totalScore": 0.0 if is_running else overall, "maxTotalScore": 100.0,
            "percentage": 0.0 if is_running else overall,
            "mcqScore": 0.0 if is_running else mcq_pct, "maxMcqScore": 100.0,
            "mcqCorrectCount": 0 if is_running else mcq_correct, "mcqTotalCount": 3,
            "mcqPercentage": 0.0 if is_running else mcq_pct,
            "codingScore": 0.0 if is_running else coding_score, "maxCodingScore": 100.0,
            "codingProblemsAttempted": 0 if is_running else sum(1 for b in code_breakdown if b["status"] != "UNATTEMPTED"),
            "codingTotalCount": 2,
            "mcqBreakdown": [] if is_running else mcq_breakdown,
            "codingBreakdown": [] if is_running else code_breakdown,
            "submits": submits_list,
            "sections": {"mcq": True, "coding": True},
        }
        if pending_ids:
            doc["pendingSubmits"] = pending_ids
        if sys_err_qids:
            doc["systemErrors"] = sys_err_qids
        db.contest_submissions.insert_one(doc)

    return admin_tok, sample_tokens, mcqs, cqs


def _capture(db) -> dict:
    admin_tok, sample_tokens, _, _ = _seed_world(db)
    admin = TestClient(app, headers=auth_headers(admin_tok))
    stu_fin = TestClient(app, headers=auth_headers(sample_tokens["sn-stu-00"]))
    stu_run = TestClient(app, headers=auth_headers(sample_tokens["sn-stu-26"]))

    out = {
        "list_admin": admin.get("/api/v1/contests").json(),
        "get_contest": admin.get("/api/v1/contests/sn-contest").json(),
        "analytics": admin.get("/api/v1/contests/sn-contest/analytics?page=1&limit=10").json(),
        "subs_rank": admin.get("/api/v1/contests/sn-contest/submissions?page=1&limit=10&sort_by=rank_asc").json(),
        "subs_flagged": admin.get("/api/v1/contests/sn-contest/submissions?page=1&limit=10&integrity=FLAGGED").json(),
        "subs_clean": admin.get("/api/v1/contests/sn-contest/submissions?page=1&limit=10&integrity=CLEAN").json(),
        "subs_syserr": admin.get("/api/v1/contests/sn-contest/submissions?page=1&limit=10&status=SYSTEM_ERROR").json(),
        "subs_infractions": admin.get("/api/v1/contests/sn-contest/submissions?page=1&limit=10&sort_by=infractions_desc").json(),
        "candidate_00": admin.get("/api/v1/contests/sn-contest/submissions/sn-sess-00").json(),
        "start_finished": stu_fin.post("/api/v1/contests/sn-contest/start").json(),
        "start_running": stu_run.post("/api/v1/contests/sn-contest/start").json(),
        "result_00": stu_fin.get("/api/v1/contests/sn-contest/results/sn-sess-00").json(),
        "result_pending": TestClient(app, headers=auth_headers(sample_tokens["sn-stu-22"])).get(
            "/api/v1/contests/sn-contest/results/sn-sess-22?waiting_for=sub-22-1"
        ).json(),
    }
    return _normalize(out)


def test_contest_safety_net():
    db = mongomock.MongoClient()["contest_safety_net"]
    ensure_indexes(db)
    set_test_database(db, "production")
    try:
        actual = _capture(db)
        if os.getenv("UPDATE_CONTEST_SNAPSHOT") == "1" or not SNAPSHOT_PATH.exists():
            SNAPSHOT_PATH.parent.mkdir(parents=True, exist_ok=True)
            SNAPSHOT_PATH.write_text(json.dumps(actual, indent=2, sort_keys=True) + "\n")
            return
        expected = json.loads(SNAPSHOT_PATH.read_text())
        assert actual == expected
    finally:
        set_test_database(None, "production")
        clear_database_cache()
