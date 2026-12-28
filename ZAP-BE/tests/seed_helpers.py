"""Test-only helper for populating sample MCQs and sample contests now that app seeding is removed."""
from datetime import datetime, timezone
import uuid

from app.contests.models import (
    CodingRandomRule,
    CodingSectionConfig,
    Contest,
    ContestStatus,
    MCQRandomRule,
    MCQSectionConfig,
    SelectionMode,
)
from app.mcq.service import MCQService
from app.questions.service import QuestionService
from tests.seed_data_fixture import SEED_MCQ_QUESTIONS


def seed_test_mcqs(db, *, force: bool = False) -> dict[str, int]:
    coll = db.mcq_questions
    seeded = 0
    for raw in SEED_MCQ_QUESTIONS:
        q_data = dict(raw)
        qid = q_data.get("id") or str(uuid.uuid4())
        q_data["id"] = qid
        q_data["_id"] = qid
        q_data.setdefault("version", 1)
        q_data.setdefault("createdBy", "test-seed")
        q_data.setdefault("updatedBy", "test-seed")
        q_data.setdefault("createdAt", datetime.now(timezone.utc).isoformat())
        q_data.setdefault("updatedAt", datetime.now(timezone.utc).isoformat())
        existing = coll.find_one({"$or": [{"_id": qid}, {"id": qid}, {"slug": q_data.get("slug")}]})
        if existing and not force:
            continue
        coll.update_one({"$or": [{"_id": qid}, {"id": qid}]}, {"$set": q_data}, upsert=True)
        seeded += 1
    return {"seeded": seeded, "total": coll.count_documents({})}


def seed_test_sample_contest(db, *, force: bool = False) -> Contest:
    coll = db.contests
    if not force:
        doc = coll.find_one({"$or": [{"slug": "zap-grand-assessment-1"}, {"_id": "contest-grand-01"}]})
        if doc:
            doc["id"] = str(doc.get("id") or doc.get("_id"))
            doc.pop("_id", None)
            return Contest(**doc)

    mcqs = MCQService(db).list_questions(status="PUBLISHED", summary=True)
    mcq_ids = [q.id for q in mcqs[:25]] if mcqs else []
    questions = QuestionService(db).list_questions(status="PUBLISHED", summary=True)
    coding_ids = [q.id for q in questions[:3]] if questions else []

    sample = Contest(
        id="contest-grand-01",
        title="ZAP Grand Assessment #1: Core CS & Programming",
        slug="zap-grand-assessment-1",
        description=(
            "Comprehensive full-stack technical evaluation featuring 25 core Computer Science "
            "multiple-choice questions and 3 hands-on algorithm coding challenges."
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
        createdBy="test-seed",
    )
    doc = sample.model_dump()
    doc["_id"] = sample.id
    coll.update_one(
        {"$or": [{"_id": sample.id}, {"slug": sample.slug}]},
        {"$set": doc},
        upsert=True,
    )
    return sample
