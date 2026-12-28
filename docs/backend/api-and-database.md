# ZAP Backend API & Database

The backend is built with **FastAPI** (`ZAP-BE/app`), backed by **MongoDB Atlas** with an automatic in-memory mock fallback for local development.

---

## 1. REST API Endpoints

### 1.1 Question Management (`/api/v1/questions`)
Managed by faculty or administrators to configure problem statements, code templates, and test cases:

- `GET /api/v1/questions?summary=true` — Retrieve list of questions (lightweight summaries for problem catalogs).
- `GET /api/v1/questions/{question_id}` — Get full question details, statement, starter code, and visible sample test cases.
- `POST /api/v1/questions` — Create new question (requires unique `slug`).
- `PUT /api/v1/questions/{question_id}` — Update question metadata, templates, or test cases.
- `DELETE /api/v1/questions/{question_id}` — Remove a question.

**Limits.** `executionLimits` is one set of `timeMs`, `memoryMb` and `outputKb` for all languages. Today's executor uses only this. `languageLimits` has the same three numbers for each of `python`, `node`, `java`, `cpp` and `c`, and the new judge uses it. The rule is in `ZAP-BE/app/questions/limits.py`:

| Case | What happens to `languageLimits` |
|---|---|
| Read (list, single question, contest) | Always complete: each number comes from `languageLimits`, then `executionLimits`, then the default (1000 ms, 1024 KB, 256 MB, or 512 MB for `java` and `node`). Missing or odd saved values never cause an error |
| Create | All five languages are saved. Numbers that were not sent follow the same rule |
| Edit without limits | Not touched |
| Edit of `languageLimits` | Only the languages and numbers sent change |
| Edit of `executionLimits` | A number that differs from the saved one is set for every language. An unchanged number changes nothing, because the admin page always sends all of them |
| Edit of both | First `executionLimits`, then `languageLimits` |

Allowed: `timeMs` 100 to 30000, `memoryMb` 16 to 1536, `outputKb` 1 to 16384. A number that is saved already may stay.

### 1.2 Submissions (`/api/v1/submissions`)
Handles student code submissions and run requests:

- `POST /api/v1/submissions` (HTTP 202 Accepted) — Submit code for evaluation.
  - Body: `{ questionId, language, mode: "RUN"|"SUBMIT", sourceCode, userId }`.
  - Response: `{ submissionId, status: "QUEUED" }`.
  - Rate Limiting (per user):
    - Max 4 combined code executions (RUN + SUBMIT) within 60 seconds.
    - 5th attempt within that minute is cut off at the gateway (returns HTTP 429: `"Too many attempts, please wait for one minute or try after one minute."` with `Retry-After: 60`), preventing any execution task from enqueuing.
  - Behavior: Saves submission with status `QUEUED` and enqueues execution task to Cloud Tasks. If that fails: HTTP 503 and the submission is `FAILED`. If the new judge is on but not set up: HTTP 500 and nothing is saved.
- `GET /api/v1/submissions/{submission_id}` — Get full submission details, code, and individual test case results.
- `GET /api/v1/submissions?userId=&questionId=&mode=&limit=50` — Query submission history with filtering. Returns lightweight `SubmissionSummary[]` (omits large `sourceCode` and detailed `testResults` for fast responses).
- `POST /api/v1/submissions/{submission_id}/cancel` — Abort a queued or running submission. One that is already finished is returned unchanged.

**Contests.** With a `contestId`, `POST /api/v1/submissions` answers 403 after the student's end or finish. These parts of the contest API belong to it:

- `POST /api/v1/contests/{id}/start` and `/sync` also return `endsAt` and `serverNow`, the student's end and the time now by the server's clock.
- `POST /api/v1/contests/{id}/submit` finishes the contest. With `onlyIfEnded: true` it answers 409 with `endsAt` and `serverNow` if there is time left. The result has `pendingSubmits` (ids still running; empty means final), and each question `pending` and `systemError`. New question states: `CHECKING` (nothing finished yet) and `ATTEMPTED` (code typed, no Submit).
- `GET /api/v1/contests/{contest_id}/results/{session_id}?waiting_for=<ids>` returns `{ changed, submission }`. It costs one small read while nothing has changed.
- `GET /api/v1/contests/{id}/submissions` and `/analytics` (admin) return `checkingCount`, and each student `checking` and `systemErrors`. The filter `status=SYSTEM_ERROR` lists the students a system error may have cost marks.

The rules are in [Finishing a contest while code is still running](../architecture/compiler-request-lifecycle.md#finishing-a-contest-while-code-is-still-running).

### 1.3 Direct Playground Compiler (`/api/v1/compiler/run`)
- `POST /api/v1/compiler/run` — Synchronous playground execution endpoint.
  - Body: `{ language, sourceCode, stdin, timeoutMs, memoryMb }`.
  - Response: `{ status, stdout, stderr, exitCode, executionTimeMs, timedOut }`.
  - Used for quick scratchpad compilation without creating question/submission database entries.

### 1.4 Authentication (`/api/v1/auth`)
- `POST /api/v1/auth/signup` — Register student or faculty user.
- `POST /api/v1/auth/login` — Authenticate and receive session token.
- `GET /api/v1/auth/me` — Retrieve active session profile.

### 1.5 Admin & Analytics (`/api/v1/admin`)
Restricted to users whose email exists in the `admin` collection:

- `GET /api/v1/admin/check-access?email=` — Check if a user has administrator privileges.
- `GET /api/v1/admin/users?email=&college=&search=` — Retrieve aggregated cohort metrics and student performance data (total solved, difficulty breakdown, accuracy rate, college filter, search).
- `GET /api/v1/admin/users/{user_id}?email=` — Inspect individual candidate activity, solved problem titles/difficulties, and submission history.

---

## 2. MongoDB Data Models

### 2.1 Question Schema (`questions` collection)
```json
{
  "_id": "question-uuid-or-slug",
  "title": "Two Sum",
  "slug": "two-sum",
  "difficulty": "EASY",
  "tags": ["array", "hash-table"],
  "statement": "Given an array of integers nums and an integer target...",
  "templates": {
    "python": "class Solution:\n    def twoSum(self, nums: List[int], target: int) -> List[int]:\n        pass",
    "java": "class Solution {\n    public int[] twoSum(int[] nums, int target) {\n        return new int[]{};\n    }\n}",
    "cpp": "class Solution {\npublic:\n    vector<int> twoSum(vector<int>& nums, int target) {\n    }\n};",
    "node": "/**\n * @param {number[]} nums\n * @param {number} target\n * @return {number[]}\n */\nvar twoSum = function(nums, target) {\n};",
    "c": "int* twoSum(int* nums, int numsSize, int target, int* returnSize) {\n}"
  },
  "testCases": [
    {
      "id": "tc-1",
      "input": "[2,7,11,15]\n9",
      "expectedOutput": "[0,1]",
      "visibility": "PUBLIC",
      "enabled": true
    },
    {
      "id": "tc-2",
      "input": "[3,2,4]\n6",
      "expectedOutput": "[1,2]",
      "visibility": "HIDDEN",
      "enabled": true
    }
  ]
}
```

**Big tests.** With `TEST_STORAGE_ENABLED=true`, a test with more than `TEST_STORAGE_CAP_CHARS` (32,000) characters, input and expected output together, is saved in the private bucket `TEST_STORAGE_BUCKET`. The question then holds only a reference:
```json
{ "id": "tc-3", "visibility": "HIDDEN", "enabled": true, "input": "", "expectedOutput": "",
  "stored": { "object": "<sha256>.json", "inputChars": 1200000, "expectedOutputChars": 7 } }
```
- **Code:** `app/questions/stored_tests.py` is the only place that knows this. Write tests through `save_tests`, read them through `load_tests`. Code that needs no tests passes `include_tests=False` to `QuestionService`, which downloads nothing.
- **The API does not show it.** Requests and responses always hold the full text. A request with `stored` is refused (422), and so is an empty test in place of a stored one, which a page with an old copy could send.
- **Order:** upload first, then the document. If the upload fails, nothing is saved and the answer is 503.
- **Storage down:** 503 when a question with a stored test is opened. A missing or damaged file is a 500. Lists, contests and deleting do not need storage.
- **Turning the switch off** affects only saving: new big texts go into the question again, and stored tests that did not change keep their reference. The bucket must stay set. **Do not go back to a version from before this feature** once tests are stored: it would show and judge them as empty.
- **Both databases share the bucket,** so copying a question document between them needs nothing else. Files are never changed or deleted.
- **Local development:** set `TEST_STORAGE_DIR` to a folder instead of the bucket.

### 2.2 Submission Schema (`submissions` collection)
```json
{
  "_id": "550e8400-e29b-41d4-a716-446655440000",
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "userId": "b47c9f80-1a2b-4c3d-8e5f-112233445566",
  "userEmail": "student@college.edu",
  "questionId": "two-sum",
  "language": "python",
  "mode": "SUBMIT",
  "sourceCode": "...",
  "status": "COMPLETED",
  "verdict": "ACCEPTED",
  "executionTimeMs": 42,
  "memoryUsedBytes": 14200000,
  "tests": {
    "total": 10,
    "passed": 10,
    "failed": 0
  },
  "testResults": [
    {
      "id": "tc-1",
      "visibility": "PUBLIC",
      "passed": true,
      "status": "ACCEPTED",
      "executionTimeMs": 12,
      "input": "[2,7,11,15]\n9",
      "expectedOutput": "[0,1]",
      "actualOutput": "[0, 1]"
    }
  ],
  "createdAt": "2026-10-25T01:00:00Z",
  "completedAt": "2026-10-25T01:00:02Z"
}
```

**Indexes on `submissions`:**
- `{ "userId": 1, "createdAt": -1 }` — Fast query for a user's recent submissions.
- `{ "questionId": 1, "createdAt": -1 }` — Fast query for problem-level submission analytics.
- `{ "userId": 1, "questionId": 1, "createdAt": -1 }` — Fast query for user submissions within a specific problem workspace.

### 2.3 User Activity Schema (`user_activities` collection)
Stores high-level progress, solved problems, and statistics per user (one document per user) to allow standard catalog and dashboard pages to load in <10ms without scanning the `submissions` collection:

```json
{
  "_id": "b47c9f80-1a2b-4c3d-8e5f-112233445566",
  "userId": "b47c9f80-1a2b-4c3d-8e5f-112233445566",
  "totalSolved": 1,
  "totalAttempted": 2,
  "solvedQuestionIds": ["two-sum"],
  "attemptedQuestionIds": ["two-sum", "valid-anagram"],
  "problems": {
    "two-sum": {
      "status": "SOLVED",
      "attemptsCount": 2,
      "submitsCount": 2,
      "runsCount": 0,
      "bestVerdict": "ACCEPTED",
      "latestSubmissionId": "550e8400-e29b-41d4-a716-446655440000",
      "latestVerdict": "ACCEPTED",
      "firstAttemptedAt": "2026-10-25T00:55:00Z",
      "lastAttemptedAt": "2026-10-25T01:00:00Z",
      "solvedAt": "2026-10-25T01:00:00Z"
    }
  },
  "recentSubmissions": [
    {
      "submissionId": "550e8400-e29b-41d4-a716-446655440000",
      "questionId": "two-sum",
      "language": "python",
      "mode": "SUBMIT",
      "status": "COMPLETED",
      "verdict": "ACCEPTED",
      "createdAt": "2026-10-25T01:00:00Z"
    }
  ],
  "createdAt": "2026-10-25T00:50:00Z",
  "updatedAt": "2026-10-25T01:00:02Z"
}
```

**Indexes on `user_activities`:**
- `{ "userId": 1 }` (Unique) — Instant single-user lookup.
- `{ "updatedAt": -1 }` — Activity timelines.

**Activity Endpoints:**
- `GET /api/v1/users/{userId}/activity/summary` — Lightweight summary (`totalSolved`, `totalAttempted`, `solvedQuestionIds`, `attemptedQuestionIds`) used by standard catalog pages.
- `GET /api/v1/users/{userId}/activity` — Full problem-by-problem breakdown and recent submissions history.

### 2.5 Admin Schema (`admin` collection)
Used to gate administrative endpoints and UI views:

```json
{
  "_id": "admin-record-id",
  "email": "faculty@university.edu",
  "name": "Dr. Jane Doe",
  "role": "admin"
}
```

---

## 3. Database Connection & Environment Switching

The database layer (`app/db/mongodb.py`) dynamically routes queries according to the `X-ZAP-ENV` header:

```python
# app/db/mongodb.py
def get_request_environment(request: Optional[Request] = None) -> str:
    env = request.headers.get("X-ZAP-ENV", settings.DEFAULT_ENVIRONMENT)
    return "qa" if env == "qa" else "production"

def get_database_for_env(env: str):
    # Returns cached client for 'zap_platform_prod' or 'zap_platform_lower'
    ...
```

- When connecting to remote Atlas (`MONGODB_URI`), the client pools connections per database name.
- When `MONGODB_URI` is absent or set to localhost without a running daemon, it seamlessly falls back to `mongomock` for testing and offline local development.
