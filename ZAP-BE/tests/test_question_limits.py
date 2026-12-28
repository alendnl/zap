"""Limits per language: what is saved, what an edit does to them and what the API returns."""
import json
import subprocess
import sys
from pathlib import Path

import mongomock
import pytest
from fastapi.testclient import TestClient

from app.contests.models import ContestCodingQuestion
from app.db.mongodb import set_test_database
from app.main import app
from app.questions.limits import DEFAULT_LANGUAGE_LIMITS, limits_by_language
from app.questions.models import Question, QuestionCreate, QuestionUpdate
from app.questions.service import QuestionService
from tests.conftest import auth_headers, create_user_and_token

REPO = Path(__file__).resolve().parents[2]
SHARED = json.loads((REPO / "ZAP-JUDGE/internal/judge/testdata/limits.json").read_text())["cases"]
VALIDATOR = REPO / ".agents/skills/zap-question-author/scripts/validate_question_json.py"
URL = "/api/v1/questions"
OLD_PAGE = {"timeMs": 2000, "memoryMb": 256, "outputKb": 1024}  # what the admin page before task 9 sends

client = TestClient(app)


@pytest.fixture(autouse=True)
def db():
    database = mongomock.MongoClient()["limits"]
    set_test_database(database)
    _, token = create_user_and_token(database, email="admin-limits@example.com", is_admin=True)
    client.headers.update(auth_headers(token))
    yield database
    client.headers.pop("Authorization", None)
    set_test_database(None)


def same(time=1000, memory=256, output=1024):
    return {language: {"timeMs": time, "memoryMb": memory, "outputKb": output} for language in DEFAULT_LANGUAGE_LIMITS}


def create(expected=201, /, **more):
    response = client.post(URL, json={"slug": "q", "title": "T", "statement": "s", **more})
    assert response.status_code == expected, response.text
    return response.json()


def edit(expected=200, /, **changes):
    response = client.put(f"{URL}/q", json=changes)
    assert response.status_code == expected, response.text
    return response.json()


def old_document(db, **limits):
    db.questions.insert_one({"_id": "q", "id": "q", "slug": "q", "title": "T", "statement": "s", "status": "PUBLISHED", **limits})


def saved(db):
    return db.questions.find_one({"slug": "q"})


# ---------------------------------------------------------------- the rule


@pytest.mark.parametrize("case", SHARED, ids=lambda c: c["name"])
def test_same_limits_as_the_judge(case):
    limits = limits_by_language(case["question"])
    assert {name: list(limits[name].values()) for name in case["want"]} == case["want"]
    assert all(list(values) == ["timeMs", "memoryMb", "outputKb"] for values in limits.values())


def test_shared_examples_have_every_default():
    assert SHARED[0]["question"] == {}
    assert SHARED[0]["want"].keys() == DEFAULT_LANGUAGE_LIMITS.keys()


def test_website_has_the_same_defaults():
    text = (REPO / "ZAP-FE/src/types/question.ts").read_text().split("DEFAULT_LANGUAGE_LIMITS: LanguageLimits = {")[1].split("};")[0]
    for language, limits in DEFAULT_LANGUAGE_LIMITS.items():
        assert f"  {language}: {{ " + ", ".join(f"{k}: {v}" for k, v in limits.items()) + " }," in text


# ---------------------------------------------------------------- new questions


def test_create_without_limits_saves_the_defaults(db):
    assert create()["languageLimits"] == DEFAULT_LANGUAGE_LIMITS
    assert saved(db)["languageLimits"] == DEFAULT_LANGUAGE_LIMITS
    assert saved(db)["executionLimits"] == OLD_PAGE  # today's executor does not change


def test_create_with_execution_limits_uses_them_for_every_language(db):
    create(executionLimits={"timeMs": 3000, "memoryMb": 300, "outputKb": 64})
    assert saved(db)["languageLimits"] == same(3000, 300, 64)


def test_create_with_only_a_time_keeps_the_default_memory(db):
    create(executionLimits={"timeMs": 3000})
    limits = saved(db)["languageLimits"]
    assert limits["java"] == {"timeMs": 3000, "memoryMb": 512, "outputKb": 1024}
    assert limits["c"] == {"timeMs": 3000, "memoryMb": 256, "outputKb": 1024}


def test_create_with_some_language_limits(db):
    create(executionLimits=OLD_PAGE, languageLimits={"java": {"timeMs": 4000}})
    assert saved(db)["languageLimits"] == {**same(2000), "java": {"timeMs": 4000, "memoryMb": 256, "outputKb": 1024}}


@pytest.mark.parametrize("limits, message", [
    ({"rust": {"timeMs": 1000}}, "languageLimits has a language that does not exist: 'rust'. Use python, node (for JavaScript), java, cpp or c."),
    ({"java": {"timeMs": 5}}, "The time limit for Java is 5 ms. It must be from 100 to 30000 ms."),
    ({"java": {"timeMs": 30_001}}, "The time limit for Java is 30001 ms. It must be from 100 to 30000 ms."),
    ({"node": {"memoryMb": 4096}}, "The memory limit for JavaScript is 4096 MB. It must be from 16 to 1536 MB."),
    ({"cpp": {"outputKb": 0}}, "The output limit for C++ is 0 KB. It must be from 1 to 16384 KB."),
    ({"c": {"timeMs": "fast"}}, "The time limit for C must be a whole number of ms, not 'fast'."),
    ({"c": {"timeMs": 1000.5}}, "The time limit for C must be a whole number of ms, not 1000.5."),
    ({"c": {"timeMs": True}}, "The time limit for C must be a whole number of ms, not True."),
    ({"c": {"timeMs": None}}, "The time limit for C must be a whole number of ms, not None."),
    ({"c": {"seconds": 1}}, "The limits for C have an unknown name: 'seconds'. Use timeMs, memoryMb and outputKb."),
    ({"python": 1000}, 'The limits for Python must look like this: {"timeMs": 1000, "memoryMb": 256}.'),
])
def test_nonsense_is_refused(db, limits, message):
    assert create(422, languageLimits=limits)["detail"] == message
    assert saved(db) is None
    create()
    before = saved(db)
    assert edit(422, title="New", languageLimits=limits)["detail"] == message
    assert saved(db) == before


def test_other_shapes_are_refused():
    create(422, languageLimits=[1])
    create(422, languageLimits="fast")


# ---------------------------------------------------------------- edits


OWN = {**same(2000), "java": {"timeMs": 5000, "memoryMb": 700, "outputKb": 64}}


def test_edit_without_limits_changes_none(db):
    create(executionLimits=OLD_PAGE, languageLimits=OWN)
    assert edit(title="New")["languageLimits"] == OWN
    assert saved(db)["languageLimits"] == OWN


def test_edit_from_the_old_page_keeps_the_limits(db):
    create(executionLimits=OLD_PAGE, languageLimits=OWN)
    assert edit(title="New", executionLimits=OLD_PAGE)["languageLimits"] == OWN
    edit(languageLimits=None, executionLimits=None)
    edit(languageLimits={})
    assert saved(db)["languageLimits"] == OWN


def test_edit_of_one_language(db):
    create(executionLimits=OLD_PAGE, languageLimits=OWN)
    edit(languageLimits={"python": {"timeMs": 3000}})
    assert saved(db)["languageLimits"] == {**OWN, "python": {"timeMs": 3000, "memoryMb": 256, "outputKb": 1024}}
    assert saved(db)["executionLimits"] == OLD_PAGE


def test_edit_of_execution_limits_changes_that_number_everywhere(db):
    create(executionLimits=OLD_PAGE, languageLimits=OWN)
    answer = edit(executionLimits={**OLD_PAGE, "timeMs": 2500})
    want = {**same(2500), "java": {"timeMs": 2500, "memoryMb": 700, "outputKb": 64}}
    assert answer["languageLimits"] == saved(db)["languageLimits"] == want
    assert answer["executionLimits"]["timeMs"] == 2500


def test_edit_of_part_of_execution_limits_keeps_the_rest(db):
    create(executionLimits={"timeMs": 2000, "memoryMb": 512, "outputKb": 64})
    edit(executionLimits={"timeMs": 2500})
    assert saved(db)["executionLimits"] == {"timeMs": 2500, "memoryMb": 512, "outputKb": 64}
    assert saved(db)["languageLimits"] == same(2500, 512, 64)


def test_edit_of_both_takes_the_language_first(db):
    create(executionLimits=OLD_PAGE, languageLimits=OWN)
    edit(executionLimits={**OLD_PAGE, "timeMs": 9000}, languageLimits={"c": {"timeMs": 700}})
    limits = saved(db)["languageLimits"]
    assert {name: values["timeMs"] for name, values in limits.items()} == {"python": 9000, "node": 9000, "java": 9000, "cpp": 9000, "c": 700}
    assert limits["java"]["memoryMb"] == 700


def test_execution_limits_that_make_no_sense_do_not_reach_the_languages(db):
    create(executionLimits=OLD_PAGE)
    edit(executionLimits={**OLD_PAGE, "timeMs": -1})
    assert saved(db)["languageLimits"] == same(2000)


def test_language_added_later_has_a_limit(db):
    create(supportedLanguages=["python"], languageLimits={"python": {"timeMs": 700}})
    limits = edit(supportedLanguages=["python", "java"])["languageLimits"]
    assert limits["java"] == DEFAULT_LANGUAGE_LIMITS["java"] == saved(db)["languageLimits"]["java"]
    assert limits["python"]["timeMs"] == 700


def test_copy_of_a_question_keeps_its_limits(db):
    create(executionLimits=OLD_PAGE, languageLimits=OWN)
    copy = client.get(f"{URL}/q?include_hidden=true").json()
    assert create(**{**copy, "slug": "copy"})["languageLimits"] == OWN


# ---------------------------------------------------------------- old documents


ODD = [
    None, {}, [], "fast", 7, {"python": None}, {"python": 5}, {"python": []}, {"rust": {"timeMs": 1}},
    {"python": {"timeMs": "fast", "memoryMb": -1, "outputKb": None}}, {"python": {"timeMs": 1.5}}, {"python": {"timeMs": float("nan")}},
]


@pytest.mark.parametrize("odd", ODD, ids=repr)
def test_odd_limits_never_stop_a_question_from_opening(db, odd):
    old_document(db, executionLimits=OLD_PAGE, languageLimits=odd)
    assert client.get(f"{URL}/q").json()["languageLimits"] == same(2000)
    for summary in ("true", "false"):
        assert client.get(f"{URL}?summary={summary}").json()[0]["languageLimits"] == same(2000)
    assert edit(title="New")["languageLimits"] == same(2000)
    edit(languageLimits={"c": {"timeMs": 900}})
    assert saved(db)["languageLimits"] == {**same(2000), "c": {"timeMs": 900, "memoryMb": 256, "outputKb": 1024}}


def test_old_document_without_any_limits(db):
    old_document(db)
    assert client.get(f"{URL}/q").json()["languageLimits"] == DEFAULT_LANGUAGE_LIMITS
    edit(title="New")
    assert "languageLimits" not in saved(db)
    # The page shows 2000 ms, because that is what today's executor uses, and sends it back.
    edit(executionLimits=OLD_PAGE)
    assert saved(db)["languageLimits"] == DEFAULT_LANGUAGE_LIMITS


def test_old_document_with_one_language(db):
    old_document(db, executionLimits=OLD_PAGE, languageLimits={"java": {"timeMs": 3000}})
    want = {**same(2000), "java": {"timeMs": 3000, "memoryMb": 256, "outputKb": 1024}}
    assert client.get(f"{URL}/q").json()["languageLimits"] == want
    edit(executionLimits={**OLD_PAGE, "memoryMb": 300})
    assert saved(db)["languageLimits"] == {name: {**values, "memoryMb": 300} for name, values in want.items()}


def test_old_number_outside_the_range_can_stay(db):
    old_document(db, executionLimits={**OLD_PAGE, "timeMs": 60_000})
    limits = client.get(f"{URL}/q").json()["languageLimits"]
    assert limits["c"]["timeMs"] == 60_000
    assert edit(title="New", languageLimits=limits)["languageLimits"] == limits
    limits["c"]["timeMs"] = 60_001
    edit(422, languageLimits=limits)


def test_without_a_database():
    service = QuestionService(None)
    question = service.create_question(QuestionCreate(slug="q", title="T", statement="s", languageLimits={"c": {"timeMs": 700}}))
    assert service.list_questions()[0].languageLimits["c"].timeMs == 700
    updated = service.update_question(question.id, QuestionUpdate(executionLimits={"timeMs": 800}))
    assert {limits.timeMs for limits in updated.languageLimits.values()} == {800}


# ---------------------------------------------------------------- the executor and contests


def test_todays_executor_still_reads_execution_limits(db):
    old_document(db, executionLimits={"timeMs": 2500, "memoryMb": 128}, languageLimits=OWN)
    question = QuestionService(db).get_question("q", include_hidden=True)
    assert question.executionLimits.model_dump() == {"timeMs": 2500, "memoryMb": 128, "outputKb": 1024}
    created = Question(slug="n", title="T", statement="s")
    assert created.executionLimits.model_dump() == OLD_PAGE


ADMIN = {"X-Admin-Email": "superadmin@zap.dev"}


def start_contest(question_id):
    contest = client.post("/api/v1/contests", headers=ADMIN, json={
        "title": "Limits", "slug": "limits", "description": "d", "durationMinutes": 60, "hasMcq": False, "hasCoding": True, "status": "PUBLISHED",
        "codingConfig": {"enabled": True, "mode": "MANUAL", "questionIds": [question_id], "totalQuestions": 1},
    })
    assert contest.status_code == 201, contest.text
    url = f"/api/v1/contests/{contest.json()['id']}"
    return url, lambda: client.post(f"{url}/start?student_id=s&student_email=s@test.edu").json()["codingQuestions"][0]


def test_contest_copies_the_limits(db):
    question = create(executionLimits=OLD_PAGE, languageLimits=OWN)
    _, start = start_contest(question["id"])
    assert start()["languageLimits"] == OWN
    assert start()["executionLimits"] == OLD_PAGE
    assert db.contest_submissions.find_one({})["codingQuestions"][0]["languageLimits"] == OWN


def test_contest_started_before_this_field(db):
    question = create(executionLimits={"timeMs": 3500, "memoryMb": 300, "outputKb": 64})
    url, start = start_contest(question["id"])
    start()
    db.contest_submissions.update_one({}, {"$unset": {"codingQuestions.0.languageLimits": ""}})
    before = db.contest_submissions.find_one({})
    assert start()["languageLimits"] == same(3500, 300, 64)
    assert db.contest_submissions.find_one({})["codingQuestions"] == before["codingQuestions"]
    done = client.post(f"{url}/submit", json={"studentId": "s", "studentEmail": "s@test.edu"})
    assert done.status_code == 200, done.text


def test_contest_copy_with_odd_limits_opens():
    for odd in ODD:
        assert ContestCodingQuestion(id="q", languageLimits=odd).languageLimits == DEFAULT_LANGUAGE_LIMITS


# ---------------------------------------------------------------- the question author skill


def validate(tmp_path, *options, **more):
    question = {
        "slug": "q", "title": "T", "statement": "s", "testCases": [{"id": "a", "input": "[1]", "expectedOutput": "1"}],
        "ioSchema": {"params": [{"name": "n", "type": "int"}], "returnType": "int"}, **more,
    }
    path = tmp_path / "question.json"
    path.write_text(json.dumps(question))
    done = subprocess.run([sys.executable, str(VALIDATOR), "--fill-starter", *options, str(path)], capture_output=True, text=True, timeout=60)
    return done.returncode, done.stderr, json.loads(path.read_text())


def test_validator_script(tmp_path):
    code, errors, written = validate(tmp_path, languageLimits=OWN)
    assert (code, errors, written["languageLimits"]) == (0, "", OWN)
    code, errors, _ = validate(tmp_path, languageLimits={"java": {"timeMs": 5}})
    assert code == 1 and "The time limit for Java is 5 ms. It must be from 100 to 30000 ms." in errors
    assert validate(tmp_path)[0] == 0
    assert "languageLimits is missing for ['c', 'java']" in validate(tmp_path, "--strict-contest", languageLimits={k: v for k, v in OWN.items() if k not in ("c", "java")})[1]
    assert "languageLimits" not in validate(tmp_path, "--strict-contest", languageLimits=OWN)[1]


def test_template_of_the_skill_has_the_defaults():
    text = (VALIDATOR.parents[1] / "SKILL.md").read_text()
    template = json.loads(text.split("```json")[1].split("```")[0])
    assert template["languageLimits"] == DEFAULT_LANGUAGE_LIMITS
