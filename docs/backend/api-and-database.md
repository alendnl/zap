# API and database

`ZAP-BE/app`, the service `zap-api`. Every request and field is listed at `/docs` of a running API (<http://localhost:8000/docs> locally). This document has what that page does not say.

## How the code is arranged

One folder for each subject. `router.py` checks and answers, `service.py` holds the rules and the database work, `models.py` the shapes. `app/main.py` puts them together, `app/config.py` holds all settings.

| Folder | Paths | Notes |
|---|---|---|
| `auth` | `/api/v1/auth`: `signup`, `login`, `logout`, `me`, `profile`, `colleges`, `face/status`, `face/enroll`, `password/code`, `password/reset` | Sessions in `sessions` (SHA-256 `_id`, 30-day TTL); `access.py` provides `current_user` (1 hour / 5,000-entry cache per instance, so a sign-out, password reset or profile change made on one instance can take 1 hour to reach the others), `evict_session`, `evict_user_sessions` and `require_admin`; login rate limit counts **failed** attempts only (10/5 min per name, 60/5 min per IP; success clears the name bucket); password reset codes in `password_resets` via `app/mail.py` (IP limits: 25/10 min on `password/code`, 30/5 min on `password/reset`) |
| `questions` | `/api/v1/questions`, `/api/v1/questions/starter-code` | Question bank, limits, big tests |
| `submissions` | `/api/v1/submissions`, `/{id}`, `/{id}/cancel` | [Submission flow](../architecture/compiler-request-lifecycle.md) |
| `compiler` | `/api/v1/compiler/run`, `/api/v1/compiler/batch` | Playground, a direct call. `batch` runs one program on several inputs, admins only |
| `contests` | `/api/v1/contests`, with `/start`, `/sync`, `/submit`, `/results/{session}`, `/analytics`, `/submissions` | Split into `service.py` (CRUD), `papers.py` (question selection + `contest_papers`), `sessions.py` (start, batched sync), `finish.py` (marks, lock, late results), `candidates.py`, `statistics.py` and `submits.py` |
| `mcq` | `/api/v1/mcq/questions`, `/counts` | MCQ bank (no auto-seeding or seed endpoint) |
| `activity` | `/api/v1/users/{id}/activity`, `/activity/summary` | Practice record |
| `attendance` | `/api/v1/attendance/...` for students, `/api/v1/admin/attendance/...` | The website hides attendance (`NEXT_PUBLIC_ENABLE_ATTENDANCE`). These calls still work, but the face check is off: `ENABLE_FACE_AUTH=true` turns it on, together with `NEXT_PUBLIC_ENABLE_FACE_AUTH=true` on the website |
| `admin` | `/api/v1/admin`: `check-access`, `overview`, `users`, `users/{id}` | Split into `service.py` (facade + `is_admin`, which reads only the `admin` collection and remembers each answer 1 hour per instance), `overview.py` (60 s single-flight overview & question difficulty map), `users.py` (one aggregation), and `user_detail.py` (one `$in` lookup, 15 slim subs) |

All endpoints live under `/api/v1`.

## Things to know

### Questions

- Every create and update stores `testCounts: { public, hidden }` (enabled tests only). The list reads `testCounts` without touching `testCases`, falling back to counting enabled tests for older documents. Backfill older documents with `python -m app.questions.fill_counts --dry-run|--apply [--env production|qa|all]` (leaves `version` and `updatedAt` unchanged).
- The list has `status`, `difficulty`, `search` (escaped plain text, so `C++` and `.*` match literally), `page` and `limit` (at most 100). `summary=true` projects only `QuestionSummary` fields (no statement, tests or starter code). HTTP lists have no option to return test cases (`include_hidden` is removed and `testCases` is always empty even if `summary=false`). The totals are in the headers `X-Total-Count`, `X-Page` and `X-Total-Pages`.
- Student detail (`GET /api/v1/questions/{id}`) filters public tests in MongoDB with `$filter`, gets `hiddenTestCasesCount` from `testCounts` (falling back for older docs), and omits the text of any big public test (over `TEST_STORAGE_CAP_CHARS`), sending `inputChars`, `expectedOutputChars` and `isBig: true` instead without downloading from file storage.
- Admin slim detail (`GET /api/v1/questions/{id}?include_hidden=true&slim_tests=true`) returns all fields with test summaries only (`id`, `visibility`, `enabled`, `inputChars`, `expectedOutputChars`, first 200 chars `inputPreview`/`expectedOutputPreview`, and `stored`). `GET /api/v1/questions/{id}/tests/{testId}` (admin) returns one test's full texts (loading from file storage if stored). Without `slim_tests=true`, `?include_hidden=true` still returns the full question for older callers.
- **Reference solutions** (`solutions`: `language`, `code`, `kind` of `OPTIMAL` or `BRUTE_FORCE`, `explanation`) are for admins. No student response carries them; `GET /api/v1/questions/{id}/solutions` (admin) returns them for the **Solutions** tab of the practice workspace, which is never shown in a contest. The question skill writes them.
- On `PUT /api/v1/questions/{id}`, each test item is either a complete `TestCase` or `{ id, visibility, enabled, keep: true }` (reuses the saved text or storage reference in the requested order; unknown id returns 422). If `ioSchema` changes, kept tests are loaded from storage and validated too (503 and nothing saved if storage is unreachable). Sending `version` makes the update conditional and returns 409 (`"Somebody else changed this question. Please reload it."`) on mismatch; omitting it keeps older-client behavior.
- Student detail and published summary lists are cached in memory for 30 seconds per instance and cleared on create, update or delete.
- A used `slug` is a 409, wrong content a 422. Deleting a coding question or MCQ referenced by any contest (`codingConfig.questionIds`, `codingConfig.randomRules[].questionIds`, or `mcqConfig.questionIds`) returns 409 with the titles of those contests.
- **MCQs**: `GET /api/v1/mcq/questions?summary=true` projects card fields only without `explanation` or `options.isCorrect` (`correctOptionsCount: 0`, max `limit=100`). Global counts (`GET /api/v1/mcq/counts`) are cached 30 s per database and cleared on create, update or delete. Creating or updating an MCQ requires 2–6 options and exactly 1 `isCorrect: true` (old documents breaking this rule can still be read). Editing preserves existing option `id`s because saved contest attempts store them.
- **Admin overview & users**: `overview.py` calculates all platform counts, colleges, `collegeCounts` and `topColleges` once behind a 60 s single-flight cache (returning `calculatedAt`), and caches the question difficulty map for 60 s (cleared on question create/update/delete). `users.py` joins `user_activities` on both `id` and lowercase `email`, escapes regex characters in `search`, sorts/skips/limits before `$lookup` for `name_asc` and `recent_joined`, appends `_id: 1` as the final sort tie-breaker on every sort, and reuses cached overview/difficulty maps (≤ 2 DB reads on a cached page change). `user_detail.py` loads question titles with one `$in` query for that user's IDs and returns at most 15 recent submissions without source code or test results.

### Password reset

- Both `POST /api/v1/auth/password/code` and `POST /api/v1/auth/password/reset` are public. `MAIL_MODE` defaults to `off` (returns 503 `"Password reset is not available right now. Please ask your teacher."`).
- `password/code` generates a 6-digit code, hashes it with `hash_password`, and saves it conditionally (only if missing or older than 60 s; otherwise 429 `"Please wait N seconds."` with `Retry-After`) for both known and unknown emails. For known emails it sends synchronously before responding (and deletes the record on send failure while still returning 200); for unknown emails it sleeps 180–320 ms (real SMTP sends can take longer).
- `password/reset` validates code format and password length (8–100 chars) first (422, costs no try), increments `tries` atomically *before* comparing (`tries < 3` and `expiresAt > now`), returns 400 with top-level `triesLeft` on wrong/dead codes, consumes the record with `codeHash` as the delete condition, updates `passwordHash`, deletes all `sessions` for the user, calls `evict_user_sessions`, and sends a best-effort confirmation email (1 SMTP try).
- All outgoing mail goes through `app/mail.py` (`MAIL_MODE`: `off`, `file` refused on Cloud Run, `smtp` with STARTTLS, 6 s timeout, up to 2 tries, 400/day/instance limit). Templates live in `app/mail_templates/`. Setup: [Password reset mail](../infrastructure/password-reset-mail.md).
- `ioSchema` describes the function: `methodName`, `params`, `returnType`, `mutateParamIndex` and `compareMode` (`EXACT`, `UNORDERED`, `FLOAT_1E6`). The input of a test is a JSON list with one entry for each parameter. `app/questions/schema_utils.py` checks this when a question is saved.

### Limits

`executionLimits` is one set of `timeMs`, `memoryMb` and `outputKb` for all languages, used by the old executor. `languageLimits` has the same three for each language, used by the judge. The rule is in `app/questions/limits.py`:

| Case | What happens to `languageLimits` |
|---|---|
| Read (list, single question, contest) | Always complete: each number comes from `languageLimits`, then `executionLimits`, then the default (1000 ms, 1024 KB, 256 MB, or 512 MB for `java` and `node`). Missing or odd saved values never cause an error |
| Create | All five languages are saved. Numbers that were not sent follow the same rule |
| Edit without limits | Not touched |
| Edit of `languageLimits` | Only the languages and numbers sent change |
| Edit of `executionLimits` | A number that differs from the saved one is set for every language. An unchanged number changes nothing, because the admin page always sends all of them |
| Edit of both | First `executionLimits`, then `languageLimits` |

Allowed: `timeMs` 100 to 30000, `memoryMb` 16 to 1536, `outputKb` 1 to 16384. A number that is saved already may stay.

`app/questions/limits.py` and `ZAP-JUDGE/internal/judge/judge.go` must agree. Both are tested with the same file, `ZAP-JUDGE/internal/judge/testdata/limits.json`.

### Submissions

- `POST` answers 202, or 403 (contest is over), 429 (more than 4 a minute), 500 (the judge is on but not set up, nothing saved), 503 (no job could be created). Reuses the authenticated user from `current_user` (no second `users` read).
- New Runs get `expiresAt` (real BSON Date, `createdAt + 24h`) for automatic TTL cleanup; Submits never get `expiresAt`. Old Runs without it are marked by `python -m app.submissions.expire_old_runs --dry-run|--apply [--env production|qa|all]` (always filters `mode: "RUN"`).
- New submissions no longer save `errorCode` or `languageVersion` (still accepted when reading old records). `userEmail` is kept for legacy contest marks.
- The list defaults to `limit=20` (max `50`) and projects only `SubmissionSummary` fields (no `sourceCode`, `testResults`, `compileOutput` or `customInput`).
- `GET /api/v1/submissions/{id}?include_code=false` omits `sourceCode` inside the database query (used while polling). Without the parameter, `sourceCode` is returned as before.
- `submissions` keeps 5 indexes (`_id_`, `userId_1_questionId_1_createdAt_-1`, `contestId_1_userId_1_createdAt_-1`, `userEmail_1_createdAt_-1`, `expiresAt_1` TTL).
- `status` is `QUEUED`, `RUNNING`, `COMPLETED` or `FAILED`. `verdict` is `ACCEPTED`, `WRONG_ANSWER`, `COMPILE_ERROR`, `RUNTIME_ERROR`, `TIME_LIMIT_EXCEEDED`, `MEMORY_LIMIT_EXCEEDED`, `OUTPUT_LIMIT_EXCEEDED`, `SYSTEM_ERROR` or `CANCELLED`.

### Contests

- A contest is `DRAFT`, `PUBLISHED`, `COMPLETED` or `ARCHIVED`. Students see a completed one only if they took it. `targetCollege` and `targetEmails` limit who sees it.
- **Marks**: MCQs are counted against all MCQs of the attempt. A coding question gives the share of hidden tests passed by its best Submit. With both sections, each counts half of the total.
- `POST /api/v1/contests/{id}/sync` accepts both legacy single deltas (`mcqDelta`, `reviewDelta`, `codingDelta`, `proctoringDelta`) and batched lists (`mcqDeltas`, `reviewDeltas`, `codingDeltas`, `proctoringDeltas`). Newest entry wins per question.
- `CONTEST_PAPERS_ENABLED` (default `false` in `config.py`, set to `"true"` in `.github/workflows/ci.yml`) switches whether new attempts write `paper` references into `contest_papers` or embedded copies. Reading always understands both, and `papers.py` caches pools and paper docs for 30 s.
- `GET /api/v1/contests/{id}/analytics` computes all statistics from one projected MongoDB read (no `sourceCode`, `statement`, tests, or full question lists).
- `POST /api/v1/contests/{id}/start` and `/sync` also return `endsAt` and `serverNow`, the student's end and the time now by the server's clock.
- `POST /api/v1/contests/{id}/submit` finishes the contest. With `onlyIfEnded: true` it answers 409 with `endsAt` and `serverNow` if there is time left. The result has `pendingSubmits` (ids still running; empty means final), and each question `pending` and `systemError`. New question states: `CHECKING` (nothing finished yet) and `ATTEMPTED` (code typed, no Submit).
- `GET /api/v1/contests/{contest_id}/results/{session_id}?waiting_for=<ids>` returns `{ changed, submission }`. It costs one small read while nothing has changed.
- `GET /api/v1/contests/{id}/submissions` and `/analytics` (admin) return `checkingCount`, and each student `checking` and `systemErrors`. The filter `status=SYSTEM_ERROR` lists the students a system error may have cost marks.

The rules are in [Finishing a contest while code is still running](../architecture/compiler-request-lifecycle.md#finishing-a-contest-while-code-is-still-running).

### Attendance

- Attendance needs one step: scan the rolling QR. With the face check on there are two: the QR gives a short-lived challenge, then the face check follows. While it is off, `face/enroll` answers 403. Each student can be marked once in a session, and the order of arrival is kept.

The live quiz is not in the API. It has [its own service](../architecture/live-quiz.md), which reads `sessions` and `users` and asks `GET /api/v1/auth/me` who is an admin.

## Collections

| Collection | One document is |
|---|---|
| `users` | An account, with the face signature if enrolled |
| `sessions` | An active login session (`_id` is SHA-256 of the token, `userId`, `createdAt`, `expiresAt` with TTL index) |
| `password_resets` | One active 6-digit password reset code per email (`_id` is trimmed lowercase email, `codeHash`, `tries`, `createdAt`, `expiresAt` with TTL index; code always checks `expiresAt` itself) |
| `admin` | An admin's email. Nothing else makes an admin: no other collection and no field of the user. The API remembers the answer for 1 hour, so adding or removing one takes that long (and up to 1 minute more in the live quiz) |
| `catalog` | A shared list, such as the colleges |
| `questions` | A question with its tests |
| `mcq_questions` | An MCQ |
| `submissions` | A Run or Submit |
| `user_activities` | A student's practice record |
| `contests` | A contest |
| `contest_submissions` | A student's **attempt** at a contest, despite the name. New attempts use deterministic `_id` (`csub-<hash16>`) to block double-starts. With `CONTEST_PAPERS_ENABLED=true`, attempts store `paper: { mcqQuestions, codingQuestions }` (references into `contest_papers`); older attempts hold embedded copies. Reading (`papers.read_session_questions`) always supports both forms |
| `contest_papers` | Contest questions stored once per version per contest (`_id`: `<contestId>:<sha256[:24]>`, indexed on `contestId`). Written only if missing and never overwritten; deleted when the contest is deleted |
| `attendance_sessions`, `attendance_records`, `attendance_attempt_logs`, `attendance_challenges` | A class, a mark, a try, an open first step |
| `quizzes`, `quiz_results` | A live quiz, and one player's result. Written only by [`zap-quiz`](../architecture/live-quiz.md) |
| `live_quizzes`, `live_quiz_participants`, `live_quiz_responses` | The live quiz of the first version. Dropped from production on 29 December 2026, after a backup |
| `load_test_configs`, `load_test_runs` | Load tests, only in the lower database |

The fields are in the `models.py` of each folder. New fields are optional and have a default.

### Big tests

With `TEST_STORAGE_ENABLED=true` (off today), a test with more than `TEST_STORAGE_CAP_CHARS` (32,000) characters, input and expected output together, is saved in the private bucket `TEST_STORAGE_BUCKET`. The question holds only a reference:

```json
{ "id": "tc-3", "visibility": "HIDDEN", "enabled": true, "input": "", "expectedOutput": "",
  "stored": { "object": "<sha256>.json", "inputChars": 1200000, "expectedOutputChars": 7 } }
```

- **Code:** `app/questions/stored_tests.py` is the only place that knows this. Write tests through `save_tests`, read them through `load_tests`. Code that needs no tests passes `include_tests=False` to `QuestionService`, which downloads nothing.
- **The API does not expose the storage reference.** Requests never accept `stored` (422), and an empty full test in place of a stored one is refused (422); `keep: true` preserves it on `PUT`. Full texts are returned by `GET /api/v1/questions/{id}/tests/{testId}` (admin) and legacy `GET /api/v1/questions/{id}?include_hidden=true` (admin). Student detail omits big public test texts (returning `inputChars`, `expectedOutputChars` and `isBig: true`), and slim admin detail returns sizes and 200-char previews (`stored: true` when in file storage).
- **Order:** upload first, then the document. If the upload fails, nothing is saved and the answer is 503.
- **Storage down:** 503 when full texts are loaded (`GET /{id}/tests/{testId}`, legacy `?include_hidden=true`, or `PUT` when `ioSchema` changes with kept stored tests). A missing or damaged file is a 500. Lists, student detail, slim admin detail, contests, metadata-only updates and deleting do not need storage.
- **Turning the switch off** affects only saving: new big texts go into the question again, and stored tests that did not change keep their reference. The bucket must stay set. **Do not go back to a version from before this feature** once tests are stored: it would show and judge them as empty.
- **Both databases share the bucket,** so copying a question document between them needs nothing else. Files are never changed or deleted.
- **Local development:** set `TEST_STORAGE_DIR` to a folder instead of the bucket.

### Indexes

They are defined in `ensure_indexes` in `app/db/mongodb.py`. **A deploy does not create them.** After adding one, run the migration command below.

## Which database

`app/db/mongodb.py` reads the header `X-ZAP-ENV` of each request: `qa` is `zap_platform_lower`, everything else is `zap_platform_prod`.

| `MONGODB_URI` (or `MONGO_URI`) | What happens |
|---|---|
| Not set, or starts with `mongodb://localhost` or `mongodb://127.0.0.1` | An in-memory database, empty at each start |
| Anything else | A real connection. For a MongoDB on your own machine, write `mongodb://0.0.0.0:27017` |

**Careful: the settings also come from the file `.env` in the folder where you start Python.** The one in the repository root has the address of the live database. Start the API in `ZAP-BE`, and tests as described in [local setup](../development/local-setup.md#tests).

## Maintenance commands

Run in `ZAP-BE`. **Without `--env` they change both databases, also the live one.** Get the user's yes first.

| Command | What it does |
|---|---|
| `python -m app.db.migrate_data --env qa --dry-run` | Shows what would change: indexes, user ids in submissions, activity records |
| `python -m app.db.seed_mcq --env qa` | Adds the sample MCQs |
| `python -m app.db.seed_contest --env qa` | Adds the sample contest |

They need `MONGODB_URI` of the real database. To look at data, use `zap-ops mongo` from the `project-operations` skill.
