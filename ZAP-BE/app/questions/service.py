from typing import Optional, Dict, Any, List, Union
import re
from datetime import datetime, timezone
from app.questions.limits import check_language_limits, edited_limits, limits_by_language
from app.questions.models import Question, QuestionCreate, QuestionUpdate, QuestionSummary, IOSchema
from app.questions.schema_utils import validate_io_schema_and_testcases
from app.questions.stored_tests import load_tests, save_tests


def _is_hidden_tc(tc: Any) -> bool:
    vis = tc.get("visibility") if isinstance(tc, dict) else getattr(tc, "visibility", None)
    return vis == "HIDDEN"


def _split_testcase_counts(test_cases: Optional[List[Any]]) -> tuple[int, int]:
    """Return (public_count, hidden_count) for a question's testCases list."""
    tcs = test_cases or []
    hidden = sum(1 for tc in tcs if _is_hidden_tc(tc))
    return len(tcs) - hidden, hidden


def _tc_counts_stage() -> Dict[str, Any]:
    """Aggregation stage computing publicTestCasesCount and hiddenTestCasesCount before stripping."""
    return {
        "$set": {
            "publicTestCasesCount": {
                "$size": {
                    "$filter": {
                        "input": {"$ifNull": ["$testCases", []]},
                        "as": "tc",
                        "cond": {"$ne": [{"$ifNull": ["$$tc.visibility", "PUBLIC"]}, "HIDDEN"]},
                    }
                }
            },
            "hiddenTestCasesCount": {
                "$size": {
                    "$filter": {
                        "input": {"$ifNull": ["$testCases", []]},
                        "as": "tc",
                        "cond": {"$eq": [{"$ifNull": ["$$tc.visibility", "PUBLIC"]}, "HIDDEN"]},
                    }
                }
            },
        }
    }


def _strip_hidden_tc_stage() -> Dict[str, Any]:
    """Aggregation stage filtering out HIDDEN testCases at the DB layer."""
    return {
        "$set": {
            "testCases": {
                "$filter": {
                    "input": {"$ifNull": ["$testCases", []]},
                    "as": "tc",
                    "cond": {"$ne": [{"$ifNull": ["$$tc.visibility", "PUBLIC"]}, "HIDDEN"]},
                }
            }
        }
    }


def _refuse_unloaded(tests: List[Dict[str, Any]], stored: List[Dict[str, Any]]) -> None:
    """Refuse an empty test in place of a big one. A page that an old version of the API gave
    the question sees big tests as empty."""
    ids = {tc.get("id") for tc in stored}
    for tc in tests:
        if tc.get("id") in ids and not tc["input"] and not tc["expectedOutput"]:
            raise ValueError(
                f"Test case '{tc.get('id')}' is big and its text is missing here. Nothing was saved. "
                "Reload the page and edit the question again. To remove the test, delete it."
            )


def _question(doc: Dict[str, Any]) -> Question:
    """Build the question from its document, with the texts of all its tests."""
    if doc.get("testCases"):
        doc["testCases"] = load_tests(doc["testCases"])
    return Question(**doc)


_NO_TESTS_STAGE = {"$project": {"testCases": 0}}


class QuestionService:
    def __init__(self, db):
        self.db = db
        # Internal memory store fallback if db is None or mongomock dict
        self._memory_store = {}

    def _get_collection(self):
        if self.db is not None and hasattr(self.db, "questions"):
            return self.db.questions
        return None

    def create_question(self, data: QuestionCreate) -> Question:
        check_language_limits(data.languageLimits or {})
        # Without the default executionLimits, which are only for today's executor.
        limits = limits_by_language(data.model_dump(include={"executionLimits", "languageLimits"}, exclude_unset=True))
        question = Question(**{**data.model_dump(), "languageLimits": limits})
        _, hidden_count = _split_testcase_counts(question.testCases)
        question.hiddenTestCasesCount = hidden_count
        if question.ioSchema is not None:
            validate_io_schema_and_testcases(question.ioSchema, question.testCases)
        coll = self._get_collection()
        doc = question.model_dump()
        doc["_id"] = question.id
        doc.pop("hiddenTestCasesCount", None)
        doc["testCases"] = save_tests(doc["testCases"])
        if coll is not None:
            coll.insert_one(doc)
        else:
            self._memory_store[question.id] = doc
        return question

    def get_question(
        self, question_id: str, include_hidden: bool = False, include_tests: bool = True
    ) -> Optional[Question]:
        """include_tests=False returns testCases empty and downloads nothing."""
        doc = self._find_document(question_id, include_hidden, include_tests)
        return _question(doc) if doc else None

    def _find_document(self, question_id: str, include_hidden: bool, include_tests: bool = True) -> Optional[Dict[str, Any]]:
        """The question as it is saved, so big tests are only references."""
        coll = self._get_collection()
        if coll is not None:
            query_filter = [{"_id": question_id}, {"id": question_id}, {"slug": question_id}]
            try:
                from bson import ObjectId
                if ObjectId.is_valid(question_id):
                    query_filter.append({"_id": ObjectId(question_id)})
            except Exception:
                pass

            if include_hidden and include_tests:
                doc = coll.find_one({"$or": query_filter})
                if doc:
                    _, hidden_count = _split_testcase_counts(doc.get("testCases"))
                    doc["hiddenTestCasesCount"] = hidden_count
            else:
                pipeline = [
                    {"$match": {"$or": query_filter}},
                    _tc_counts_stage(),
                    _strip_hidden_tc_stage() if include_tests else _NO_TESTS_STAGE,
                ]
                docs = list(coll.aggregate(pipeline))
                doc = docs[0] if docs else None

            if doc:
                if not doc.get("id") and "_id" in doc:
                    doc["id"] = str(doc["_id"])
                doc.pop("_id", None)
                return doc
            return None
        doc = self._memory_store.get(question_id)
        if not doc:
            # Search by slug in memory
            for item in self._memory_store.values():
                if item.get("slug") == question_id:
                    doc = item
                    break
        if doc:
            clean = dict(doc)
            if not clean.get("id") and "_id" in clean:
                clean["id"] = str(clean["_id"])
            clean.pop("_id", None)
            _, hidden_count = _split_testcase_counts(clean.get("testCases"))
            clean["hiddenTestCasesCount"] = hidden_count
            if not include_tests:
                clean["testCases"] = []
            elif not include_hidden:
                clean["testCases"] = [
                    tc for tc in (clean.get("testCases") or []) if not _is_hidden_tc(tc)
                ]
            return clean
        return None

    def list_questions(
        self,
        status: Optional[str] = None,
        difficulty: Optional[str] = None,
        search: Optional[str] = None,
        page: Optional[int] = None,
        limit: Optional[int] = None,
        summary: bool = True,
        include_hidden: bool = False,
        include_tests: bool = True,
    ) -> Union[List[Union[QuestionSummary, Question]], Dict[str, Any]]:
        coll = self._get_collection()
        query: Dict[str, Any] = {}
        if status and status.upper() != "ALL":
            query["status"] = status
        if difficulty and difficulty.upper() != "ALL":
            query["difficulty"] = difficulty.upper()
        if search and search.strip():
            rgx = {"$regex": re.escape(search.strip()), "$options": "i"}
            query["$or"] = [{"title": rgx}, {"slug": rgx}, {"tags": rgx}]

        questions = []
        if coll is not None:
            total = coll.count_documents(query) if page is not None and limit is not None else 0

            if summary:
                # Project lightweight summary fields BEFORE $sort so MongoDB never
                # exceeds the 32 MB in-memory sort limit on full documents.
                pipeline = [
                    {"$match": query},
                    _tc_counts_stage(),
                    {
                        "$project": {
                            "_id": 1,
                            "id": 1,
                            "slug": 1,
                            "title": 1,
                            "difficulty": 1,
                            "tags": 1,
                            "status": 1,
                            "version": 1,
                            "supportedLanguages": 1,
                            "executionLimits": 1,
                            "languageLimits": 1,
                            "createdAt": 1,
                            "updatedAt": 1,
                            "publicTestCasesCount": 1,
                            "hiddenTestCasesCount": 1,
                            "testCasesCount": (
                                {"$size": {"$ifNull": ["$testCases", []]}}
                                if include_hidden
                                else "$publicTestCasesCount"
                            ),
                        }
                    },
                    {"$sort": {"createdAt": -1}},
                ]
                if page is not None and limit is not None:
                    skip = (page - 1) * limit
                    pipeline.append({"$skip": skip})
                    pipeline.append({"$limit": limit})

                cursor = coll.aggregate(pipeline, allowDiskUse=True)
                for doc in cursor:
                    if not doc.get("id") and "_id" in doc:
                        doc["id"] = str(doc["_id"])
                    doc.pop("_id", None)
                    doc.pop("createdAt", None)
                    doc.pop("testCases", None)
                    questions.append(QuestionSummary(**doc))

                if page is not None and limit is not None:
                    return {
                        "items": questions,
                        "total": total,
                        "page": page,
                        "limit": limit,
                        "totalPages": max(1, (total + limit - 1) // limit),
                    }
                return questions

            pipeline = [
                {"$match": query},
                {"$sort": {"createdAt": -1}},
            ]
            if page is not None and limit is not None:
                skip = (page - 1) * limit
                pipeline.append({"$skip": skip})
                pipeline.append({"$limit": limit})

            # Compute public & hidden counts before any hidden-test stripping
            pipeline.append(_tc_counts_stage())
            if not include_tests:
                pipeline.append(_NO_TESTS_STAGE)
            elif not include_hidden:
                pipeline.append(_strip_hidden_tc_stage())

            cursor = coll.aggregate(pipeline, allowDiskUse=True)
            for doc in cursor:
                if not doc.get("id") and "_id" in doc:
                    doc["id"] = str(doc["_id"])
                doc.pop("_id", None)
                questions.append(_question(doc))

            if page is not None and limit is not None:
                return {
                    "items": questions,
                    "total": total,
                    "page": page,
                    "limit": limit,
                    "totalPages": max(1, (total + limit - 1) // limit),
                }
            return questions

        # Memory store fallback
        for item in self._memory_store.values():
            if status and status.upper() != "ALL" and item.get("status") != status:
                continue
            if difficulty and difficulty.upper() != "ALL" and str(item.get("difficulty", "")).upper() != difficulty.upper():
                continue
            if search and search.strip():
                s = search.strip().lower()
                title_match = s in str(item.get("title", "")).lower()
                slug_match = s in str(item.get("slug", "")).lower()
                tags_match = any(s in str(t).lower() for t in item.get("tags", []))
                if not (title_match or slug_match or tags_match):
                    continue

            clean = dict(item)
            if not clean.get("id") and "_id" in clean:
                clean["id"] = str(clean["_id"])
            clean.pop("_id", None)

            all_tcs = clean.get("testCases") or []
            public_tcs = [tc for tc in all_tcs if not _is_hidden_tc(tc)]
            hidden_count = len(all_tcs) - len(public_tcs)
            clean["publicTestCasesCount"] = len(public_tcs)
            clean["hiddenTestCasesCount"] = hidden_count

            if not include_hidden:
                clean["testCases"] = public_tcs
                clean["testCasesCount"] = len(public_tcs)
            else:
                if clean.get("testCasesCount") is None:
                    clean["testCasesCount"] = len(all_tcs)

            if summary:
                clean.pop("testCases", None)
                questions.append(QuestionSummary(**clean))
            else:
                if not include_tests:
                    clean["testCases"] = []
                questions.append(_question(clean))

        if page is not None and limit is not None:
            total = len(questions)
            skip = (page - 1) * limit
            sliced = questions[skip : skip + limit]
            return {
                "items": sliced,
                "total": total,
                "page": page,
                "limit": limit,
                "totalPages": max(1, (total + limit - 1) // limit),
            }
        return questions

    def update_question(self, question_id: str, data: QuestionUpdate) -> Optional[Question]:
        doc = self._find_document(question_id, include_hidden=True)
        if not doc:
            return None

        update_data = {k: v for k, v in data.model_dump(exclude_unset=True).items() if v is not None}
        stored = [tc for tc in doc.get("testCases") or [] if tc.get("stored")]
        if "testCases" in update_data:
            _refuse_unloaded(update_data["testCases"], stored)
            doc["testCases"] = []  # replaced, so there is no need to read them
        existing = _question(doc)
        merged_schema_raw = update_data.get("ioSchema") if "ioSchema" in update_data else existing.ioSchema
        merged_schema = IOSchema(**merged_schema_raw) if isinstance(merged_schema_raw, dict) else merged_schema_raw
        merged_tcs = update_data.get("testCases") if "testCases" in update_data else existing.testCases
        if merged_schema is not None:
            validate_io_schema_and_testcases(merged_schema, merged_tcs)
        if "executionLimits" in update_data or "languageLimits" in update_data:
            before = existing.executionLimits.model_dump()
            after = {**before, **update_data.get("executionLimits", {})}
            update_data["languageLimits"] = edited_limits(doc, before, after, update_data.get("languageLimits", {}))
            if "executionLimits" in update_data:
                update_data["executionLimits"] = after
        if "testCases" in update_data:
            update_data["testCases"] = save_tests(update_data["testCases"], known={tc["stored"].get("object") for tc in stored})
        update_data["updatedAt"] = datetime.now(timezone.utc).isoformat()
        update_data["version"] = existing.version + 1

        coll = self._get_collection()
        if coll is not None:
            query_filter = [{"_id": existing.id}, {"id": existing.id}]
            try:
                from bson import ObjectId
                if ObjectId.is_valid(existing.id):
                    query_filter.append({"_id": ObjectId(existing.id)})
            except Exception:
                pass
            coll.update_one({"$or": query_filter}, {"$set": update_data})
        else:
            if existing.id in self._memory_store:
                self._memory_store[existing.id].update(update_data)

        updated = self.get_question(existing.id, include_tests=False)
        if updated:
            updated.testCases = data.testCases if "testCases" in update_data else existing.testCases
        return updated

    def delete_question(self, question_id: str) -> bool:
        existing = self.get_question(question_id, include_tests=False)
        if not existing:
            return False
        
        coll = self._get_collection()
        if coll is not None:
            query_filter = [{"_id": existing.id}, {"id": existing.id}]
            try:
                from bson import ObjectId
                if ObjectId.is_valid(existing.id):
                    query_filter.append({"_id": ObjectId(existing.id)})
            except Exception:
                pass
            result = coll.delete_one({"$or": query_filter})
            return result.deleted_count > 0
        
        if existing.id in self._memory_store:
            del self._memory_store[existing.id]
            return True
        return False
