import pytest
from fastapi.testclient import TestClient
import mongomock
from app.main import app
from app.db.mongodb import set_test_database
from tests.conftest import auth_headers, create_user_and_token

client = TestClient(app)


@pytest.fixture(autouse=True)
def setup_mock_db():
    mock_client = mongomock.MongoClient()
    mock_db = mock_client["test_zap_platform"]
    set_test_database(mock_db)
    _, token = create_user_and_token(mock_db, email="admin-q@example.com", is_admin=True)
    client.headers.update(auth_headers(token))
    yield
    client.headers.pop("Authorization", None)
    set_test_database(None)

def test_health_check():
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json()["status"] == "healthy"

def test_create_and_get_question():
    payload = {
        "slug": "two-sum",
        "title": "Two Sum",
        "difficulty": "EASY",
        "tags": ["array", "hash-map"],
        "statement": "Given an array of integers nums and an integer target, return indices of the two numbers such that they add up to target.",
        "examples": [
            {
                "input": "nums = [2,7,11,15], target = 9",
                "output": "[0,1]",
                "explanation": "Because nums[0] + nums[1] == 9, we return [0, 1]."
            }
        ],
        "constraints": ["2 <= nums.length <= 10^4"],
        "testCases": [
            {
                "visibility": "PUBLIC",
                "input": "[2,7,11,15]\n9",
                "expectedOutput": "[0, 1]",
                "enabled": True
            },
            {
                "visibility": "HIDDEN",
                "input": "[3,2,4]\n6",
                "expectedOutput": "[1, 2]",
                "enabled": True
            }
        ],
        "executionLimits": {
            "timeMs": 2000,
            "memoryMb": 256,
            "outputKb": 1024
        },
        "supportedLanguages": ["python", "java", "cpp", "node"]
    }

    # Create question
    create_res = client.post("/api/v1/questions", json=payload)
    assert create_res.status_code == 201
    created = create_res.json()
    assert created["slug"] == "two-sum"
    assert created["title"] == "Two Sum"
    assert len(created["testCases"]) == 2
    assert created["version"] == 1
    q_id = created["id"]

    # Get by ID (default hides hidden test cases)
    get_res = client.get(f"/api/v1/questions/{q_id}")
    assert get_res.status_code == 200
    assert get_res.json()["title"] == "Two Sum"
    assert len(get_res.json()["testCases"]) == 1
    assert get_res.json()["testCases"][0]["visibility"] == "PUBLIC"

    # Get by ID with include_hidden=true
    get_all_res = client.get(f"/api/v1/questions/{q_id}?include_hidden=true")
    assert get_all_res.status_code == 200
    assert len(get_all_res.json()["testCases"]) == 2

    # Get by Slug (default hides hidden test cases)
    get_slug_res = client.get("/api/v1/questions/two-sum")
    assert get_slug_res.status_code == 200
    assert get_slug_res.json()["id"] == q_id
    assert len(get_slug_res.json()["testCases"]) == 1

    # List questions (summary by default)
    list_res = client.get("/api/v1/questions")
    assert list_res.status_code == 200
    items = list_res.json()
    assert len(items) >= 1
    first = items[0]
    assert "title" in first
    assert "slug" in first
    assert "difficulty" in first
    assert "tags" in first
    assert "testCasesCount" in first
    assert first["testCasesCount"] == 1
    assert "statement" not in first
    assert "solutions" not in first

    # Full list query (default hides hidden test cases)
    full_list_res = client.get("/api/v1/questions?summary=false")
    assert full_list_res.status_code == 200
    assert "statement" in full_list_res.json()[0]
    assert len(full_list_res.json()[0]["testCases"]) == 1

    # Update question
    update_res = client.put(f"/api/v1/questions/{q_id}", json={"title": "Two Sum Updated"})
    assert update_res.status_code == 200
    assert update_res.json()["title"] == "Two Sum Updated"
    assert update_res.json()["version"] == 2

    # Update difficulty, status, and test cases
    update_details_res = client.put(f"/api/v1/questions/{q_id}", json={
        "difficulty": "HARD",
        "status": "DRAFT",
        "testCases": [
            {
                "visibility": "PUBLIC",
                "input": "[1,2,3]\n5",
                "expectedOutput": "[1, 2]",
                "enabled": True
            }
        ]
    })
    assert update_details_res.status_code == 200
    assert update_details_res.json()["difficulty"] == "HARD"
    assert update_details_res.json()["status"] == "DRAFT"
    assert len(update_details_res.json()["testCases"]) == 1

    # Conflict test: create second question and attempt to rename first question to second slug
    second_res = client.post("/api/v1/questions", json={
        "slug": "three-sum",
        "title": "Three Sum",
        "statement": "Find 3 sum triplets.",
        "difficulty": "MEDIUM",
        "supportedLanguages": ["python"],
        "testCases": []
    })
    assert second_res.status_code == 201

    conflict_res = client.put(f"/api/v1/questions/{q_id}", json={"slug": "three-sum"})
    assert conflict_res.status_code == 409

    # Delete second question
    client.delete(f"/api/v1/questions/{second_res.json()['id']}")

    # Delete question
    del_res = client.delete(f"/api/v1/questions/{q_id}")
    assert del_res.status_code == 204

    # Confirm deletion
    get_after_del = client.get(f"/api/v1/questions/{q_id}")
    assert get_after_del.status_code == 404


def test_list_questions_pagination_and_search():
    # Create 5 test questions
    for i in range(5):
        client.post("/api/v1/questions", json={
            "slug": f"problem-page-{i}",
            "title": f"Problem Page {i}",
            "statement": f"Statement for problem {i}",
            "difficulty": "EASY" if i % 2 == 0 else "HARD",
            "supportedLanguages": ["python"],
            "testCases": []
        })

    # Page 1, limit 2
    res = client.get("/api/v1/questions?page=1&limit=2")
    assert res.status_code == 200
    assert len(res.json()) == 2
    assert "X-Total-Count" in res.headers
    assert int(res.headers["X-Total-Count"]) >= 5
    assert res.headers["X-Page"] == "1"

    # Search filter
    search_res = client.get("/api/v1/questions?search=problem-page-3")
    assert search_res.status_code == 200
    assert any(q["slug"] == "problem-page-3" for q in search_res.json())

    # Cleanup
    for i in range(5):
        client.delete(f"/api/v1/questions/problem-page-{i}")


def test_io_schema_validation_and_starter_code_generation():
    schema = {
        "mode": "FUNCTION",
        "methodName": "solve",
        "params": [
            {"name": "n", "type": "int"},
            {"name": "grid", "type": "string[]"},
        ],
        "returnType": "long",
        "outputFormat": "JSON",
        "compareMode": "EXACT",
    }
    gen_res = client.post("/api/v1/questions/starter-code", json=schema)
    assert gen_res.status_code == 200
    starter = gen_res.json()
    assert "def solve(self, n: int, grid: list[str]) -> int:" in starter["python"]
    assert "long long solve(int n, vector<string>& grid)" in starter["cpp"]
    assert "public long solve(int n, String[] grid)" in starter["java"]
    assert "long long solve(int n, char** grid, int gridSize)" in starter["c"]
    assert "solve(n, grid)" in starter["node"]

    bad_payload = {
        "slug": "schema-bad-tc",
        "title": "Bad TC",
        "statement": "Test validation",
        "ioSchema": schema,
        "testCases": [
            {"id": "tc-1", "visibility": "PUBLIC", "input": "not valid json", "expectedOutput": "0", "enabled": True}
        ],
    }
    bad_res = client.post("/api/v1/questions", json=bad_payload)
    assert bad_res.status_code == 422

    wrong_type_payload = {
        **bad_payload,
        "testCases": [
            {"id": "tc-1", "visibility": "PUBLIC", "input": '["oops", ["a"]]', "expectedOutput": "0", "enabled": True}
        ],
    }
    wrong_type_res = client.post("/api/v1/questions", json=wrong_type_payload)
    assert wrong_type_res.status_code == 422

    good_payload = {
        "slug": "schema-good-tc",
        "title": "Good TC",
        "statement": "Test valid schema",
        "ioSchema": schema,
        "starterCode": starter,
        "testCases": [
            {"id": "tc-1", "visibility": "PUBLIC", "input": '[2, ["ab", "cd"]]', "expectedOutput": "4", "enabled": True}
        ],
    }
    good_res = client.post("/api/v1/questions", json=good_payload)
    assert good_res.status_code == 201
    created = good_res.json()
    assert created["ioSchema"]["methodName"] == "solve"
    assert created["ioSchema"]["params"][1]["type"] == "string[]"

    # Invalid update rejected with 422
    bad_upd = client.put(
        f"/api/v1/questions/{created['id']}",
        json={"testCases": [{"id": "tc-1", "visibility": "PUBLIC", "input": "[1]", "expectedOutput": "0", "enabled": True}]},
    )
    assert bad_upd.status_code == 422
    client.delete(f"/api/v1/questions/{created['id']}")


def test_question_summary_and_detail_counts_preserve_hidden_stripping():
    payload = {
        "slug": "hidden-count-check",
        "title": "Hidden Count Check",
        "difficulty": "MEDIUM",
        "statement": "Verify counts and limits without leaking hidden cases.",
        "testCases": [
            {"id": "pub-1", "visibility": "PUBLIC", "input": "1", "expectedOutput": "1", "enabled": True},
            {"id": "pub-2", "visibility": "PUBLIC", "input": "2", "expectedOutput": "2", "enabled": True},
            {"id": "hid-1", "visibility": "HIDDEN", "input": "secret-1", "expectedOutput": "99", "enabled": True},
            {"id": "hid-2", "visibility": "HIDDEN", "input": "secret-2", "expectedOutput": "100", "enabled": True},
            {"id": "hid-3", "visibility": "HIDDEN", "input": "secret-3", "expectedOutput": "101", "enabled": True},
        ],
        "executionLimits": {"timeMs": 1500, "memoryMb": 128, "outputKb": 512},
    }
    create_res = client.post("/api/v1/questions", json=payload)
    assert create_res.status_code == 201
    qid = create_res.json()["id"]
    assert create_res.json()["hiddenTestCasesCount"] == 3

    # Summary endpoint includes publicTestCasesCount, hiddenTestCasesCount, executionLimits, updatedAt
    summary_res = client.get("/api/v1/questions?summary=true&search=hidden-count-check")
    assert summary_res.status_code == 200
    items = summary_res.json()
    assert len(items) == 1
    item = items[0]
    assert item["testCasesCount"] == 2
    assert item["publicTestCasesCount"] == 2
    assert item["hiddenTestCasesCount"] == 3
    assert item["executionLimits"] == {"timeMs": 1500, "memoryMb": 128, "outputKb": 512}
    assert item["updatedAt"] is not None

    # Full list (summary=false, include_hidden=false) strips hidden cases but exposes hiddenTestCasesCount
    full_list_res = client.get("/api/v1/questions?summary=false&search=hidden-count-check")
    assert full_list_res.status_code == 200
    full_item = full_list_res.json()[0]
    assert full_item["hiddenTestCasesCount"] == 3
    assert len(full_item["testCases"]) == 2
    assert all(tc["visibility"] == "PUBLIC" for tc in full_item["testCases"])

    # Detail endpoint (include_hidden=false) strips hidden cases but exposes hiddenTestCasesCount
    detail_res = client.get(f"/api/v1/questions/{qid}")
    assert detail_res.status_code == 200
    detail = detail_res.json()
    assert detail["hiddenTestCasesCount"] == 3
    assert len(detail["testCases"]) == 2
    assert all(tc["visibility"] == "PUBLIC" for tc in detail["testCases"])

    # Detail endpoint (include_hidden=true) includes all 5 and still has hiddenTestCasesCount == 3
    detail_hidden_res = client.get(f"/api/v1/questions/{qid}?include_hidden=true")
    assert detail_hidden_res.status_code == 200
    assert detail_hidden_res.json()["hiddenTestCasesCount"] == 3
    assert len(detail_hidden_res.json()["testCases"]) == 5

    # Memory store fallback parity
    from app.questions.models import QuestionCreate
    from app.questions.service import QuestionService

    mem_svc = QuestionService(None)
    created_mem = mem_svc.create_question(QuestionCreate(**payload))
    assert created_mem.hiddenTestCasesCount == 3
    mem_detail = mem_svc.get_question(created_mem.id, include_hidden=False)
    assert mem_detail is not None
    assert mem_detail.hiddenTestCasesCount == 3
    assert len(mem_detail.testCases) == 2
    mem_summary = mem_svc.list_questions(summary=True, include_hidden=False)[0]
    assert mem_summary.publicTestCasesCount == 2
    assert mem_summary.hiddenTestCasesCount == 3
    assert mem_summary.executionLimits.timeMs == 1500
    assert mem_summary.updatedAt is not None

    client.delete(f"/api/v1/questions/{qid}")


def test_list_questions_projects_before_sort_and_allows_disk_use():
    """Regression test: avoid MongoDB 32 MB in-memory sort limit when listing questions."""
    from unittest.mock import MagicMock
    from app.questions.service import QuestionService

    recorded = []

    class RecordingCollection:
        def count_documents(self, query):
            return 1

        def aggregate(self, pipeline, **kwargs):
            recorded.append((pipeline, kwargs))
            return [
                {
                    "_id": "q-1",
                    "id": "q-1",
                    "slug": "sort-safety",
                    "title": "Sort Safety",
                    "difficulty": "MEDIUM",
                    "tags": [],
                    "status": "DRAFT",
                    "version": 1,
                    "supportedLanguages": ["python"],
                    "executionLimits": {"timeMs": 2000, "memoryMb": 256, "outputKb": 1024},
                    "createdAt": "2026-12-24T10:00:00+00:00",
                    "updatedAt": "2026-12-24T10:00:00+00:00",
                    "publicTestCasesCount": 3,
                    "hiddenTestCasesCount": 7,
                    "testCasesCount": 3,
                    "statement": "Required only for full listing",
                    "testCases": [],
                }
            ]

    mock_db = MagicMock()
    mock_db.questions = RecordingCollection()
    svc = QuestionService(mock_db)

    # summary=True must $project before $sort and pass allowDiskUse=True
    svc.list_questions(summary=True, page=2, limit=100, include_hidden=False)
    pipeline, kwargs = recorded[-1]
    stage_names = [next(iter(stage.keys())) for stage in pipeline]
    assert kwargs.get("allowDiskUse") is True
    assert stage_names.index("$project") < stage_names.index("$sort")
    assert "$skip" in stage_names and "$limit" in stage_names
    project_spec = pipeline[stage_names.index("$project")]["$project"]
    assert project_spec["createdAt"] == 1
    assert project_spec["testCasesCount"] == "$publicTestCasesCount"

    # summary=True with include_hidden=True counts all test cases
    svc.list_questions(summary=True, include_hidden=True)
    pipeline_hid, kwargs_hid = recorded[-1]
    assert kwargs_hid.get("allowDiskUse") is True
    project_hid = next(s["$project"] for s in pipeline_hid if "$project" in s)
    assert project_hid["testCasesCount"] == {"$size": {"$ifNull": ["$testCases", []]}}

    # summary=False also passes allowDiskUse=True
    svc.list_questions(summary=False, page=2, limit=100)
    _, kwargs_full = recorded[-1]
    assert kwargs_full.get("allowDiskUse") is True




