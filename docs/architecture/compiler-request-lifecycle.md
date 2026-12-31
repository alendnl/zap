# Submission flow

What happens from the click on Run or Submit to the result on the page. **A change to this flow updates this document in the same change** ([`AGENTS.md`](../../AGENTS.md#hard-rules)). That covers submitting, polling, the queue, claiming, judging, statuses, hidden tests and contest marks.

The judge from the inside is in [`ZAP-JUDGE/README.md`](../../ZAP-JUDGE/README.md). This document does not repeat it.

## The whole way

```mermaid
sequenceDiagram
    autonumber
    participant Page as Website
    participant API as zap-api
    participant DB as MongoDB
    participant Q as Cloud Tasks (zap-judge)
    participant J as zap-judge

    Page->>API: POST /api/v1/submissions
    API->>API: Rate limit, and for a contest: is the attempt still open?
    API->>DB: Save submission, QUEUED
    API->>Q: Create job {submissionId, environment, ...}
    API-->>Page: 202 {submissionId, QUEUED}
    Q->>J: POST /internal/tasks/execute, signed token
    J->>DB: Claim: QUEUED to RUNNING, in one update
    J->>DB: Read question, limits and tests
    J->>J: Compile once, run every test in its own sandbox
    loop every 5 seconds
        Page->>API: GET /api/v1/submissions/{id}?include_code=false
        API->>DB: Read, without sourceCode or the content of hidden tests
        API-->>Page: QUEUED, RUNNING or the result
    end
    J->>DB: Save verdict and results, COMPLETED
    J-->>Q: 200, job done
```

## 1. The page sends the code

Code: `ZAP-FE/src/hooks/useSubmissionPolling.ts`, `ZAP-FE/src/services/submissionsApi.ts`, used by `ZAP-FE/src/features/workspace/StudentWorkspace.tsx`.

- **Run** sends `mode: "RUN"`: public tests, or the student's own input in `customInput` (at most 50,000 characters). **Submit** sends `mode: "SUBMIT"`: all tests.
- The page allows 4 tries a minute, Run and Submit together. A fifth is stopped with a message before it is sent.
- It also sends `submittedAt` and `timeSpentSeconds`, only for information.

## 2. The API accepts it

Code: `ZAP-BE/app/submissions/router.py`, `service.py`, `queue.py`, `rate_limiter.py`.

1. **Rate limit**: 4 tries a minute for each user, counted in each API instance. More is a 429 with `Retry-After`.
2. **Contest**: with a `contestId`, the attempt must still be open, otherwise 403. See [Finishing a contest](#finishing-a-contest-while-code-is-still-running).
3. **Save** with the status `QUEUED`.
   - New submissions do not write `errorCode` or `languageVersion`. `userEmail` is still saved for legacy contest marks.
   - The authenticated user is passed directly from `current_user`, so `POST` does not read the `users` collection a second time.
   - A new Run gets `expiresAt`, a real BSON Date 24 hours after `createdAt`, so MongoDB's TTL index removes it automatically. All other timestamps stay ISO text for the judge. Submits never get `expiresAt`.
   - A new Run also replaces that user's earlier finished Run of the same question and contest, and abandoned ones older than 10 minutes. The shared user `guest-playground` is left out of this.
   - Submits are never deleted.
4. **Create the job.** It holds `submissionId` and `environment`, which the judge uses, and `questionId`, `language`, `mode` and times for the logs. The judge reads the code from the database.
5. **Answer 202.**

If creating the job fails, the submission becomes `FAILED` with `SYSTEM_ERROR` and the answer is 503. The try counts for the rate limit. If only the answer of Cloud Tasks got lost and a judge has the submission already, the API leaves it alone and answers 202.

## 3. The judge does the work

1. Cloud Tasks calls `zap-judge` with a signed token. The judge checks who signed it.
2. **Claim**: one update changes `QUEUED` to `RUNNING`, or takes over a `RUNNING` one without a recent sign of life. If that fails, another machine has it or it is finished, and the job ends without work.
3. While it works, the judge renews `startedAt` every 5 seconds. After 60 seconds of silence another machine may take over.
4. It compiles once, then runs all tests one after another, each in its own sandbox.
5. It saves status, verdict, times, counts and the result of each test, and adds a practice submission to the student's activity record. Contests are not added there.

**Verdict**: the strongest problem of all tests, in this order: runtime error, memory limit, time limit, output limit, wrong answer. A compile error ends it before the first test.

**If something breaks** in the platform, the job is tried again. After 3 real tries the submission ends as `SYSTEM_ERROR` with "System error, please submit again."

## 4. The page waits for the result

Code: `ZAP-FE/src/lib/submissionPolling.ts`.

- One request at a time. The page waits for the answer, then until 5 seconds have passed since the request was sent.
- While polling, the website sends `GET /api/v1/submissions/{id}?include_code=false`, so `sourceCode` is omitted inside the database query. Opening Details or Restore fetches the full submission with its code.
- A failed request is not a failed submission: the page goes on asking.
- After 5 minutes it stops and says that the result of a Submit will appear in the submission list.
- When a result arrives, the website merges a `SUBMIT` into the local Submissions list and updates the cached activity summary (solved/attempted) directly — it does not refetch history or activity. The Submissions tab loads lazily on first open, 20 at a time with "Load more".
- A new Run, another question or leaving the page ends the old waiting.

## 5. Hidden tests

`SubmissionService.get_submission` removes `input`, `expectedOutput`, `actualOutput` and `error` of hidden tests inside the MongoDB query. The page gets their id, visibility, passed, status and time, and shows them with a lock. The judge also saves no content of hidden tests.

## The switch between the two judges
- **Source Files**: `ZAP-BE/app/config.py`, `ZAP-BE/app/submissions/queue.py`, `infra/scripts/create-judge.sh`
- `Settings.judge_v2_enabled(environment)` reads `JUDGE_V2_ENABLED` (production) or `JUDGE_V2_QA_ENABLED` (`X-ZAP-ENV: qa`). It is asked once, when the job is created. The job then holds its queue and address, so a submission that waits, runs or is tried again stays on its judge when the switch changes.

| | Off: `zap-executor` | On: `zap-judge` (Go) |
|---|---|---|
| Queue | `PRODUCTION_QUEUE_NAME` (`zap-submissions`) | `JUDGE_QUEUE_NAME` (`zap-judge`) |
| Address | `EXECUTOR_TASK_URL` | `JUDGE_URL` + `/internal/tasks/execute` |
| Audience of the token | `TASKS_OIDC_AUDIENCE` | `JUDGE_URL` |
| Cloud Tasks waits for an answer | 10 minutes (default) | 30 minutes (the most it allows) |
| Body, headers, account | The same | The same |
| Tries | 3 calls | 3 real tries, see `ZAP-JUDGE/README.md`. The queue calls at least 10 times and for at least 2 hours |
| Sign of life | `startedAt`, set once, 120 s | `startedAt`, renewed every 5 s, 60 s |

- **Where the switches are set**: in `.github/workflows/ci.yml`. In an emergency see [Turn the new judge off](../infrastructure/turn-judge-off.md).
- **A missing setting** (`JUDGE_URL`, `JUDGE_QUEUE_NAME` or `TASKS_SERVICE_ACCOUNT`) with the switch on: HTTP 500 with its name, before anything is saved. It never falls back to the old executor.
- **Jobs have no name of their own.** Google makes one up. Names would block a second job for the same submission, but slow down creating jobs, and a second job does no harm: only one machine can claim a submission.
- **Contest Run and Submit** use the same request, so the same rule. The admin load test uses the lower database, so `JUDGE_V2_QA_ENABLED`.
- **Without Google Cloud** (`GCP_PROJECT_ID` empty) jobs stay in the memory of the API with both settings, and nobody runs them. `ZAP-JUDGE/README.md` says how to run the new judge on your own machine.

## Submissions that nobody will finish: "far too old"
- **Source File**: `SubmissionService.fail_if_too_old` in `ZAP-BE/app/submissions/service.py`
- When a page asks for one submission or for the list, the API marks a submission `FAILED` / `SYSTEM_ERROR` with "System error, please submit again." if all of this is true, checked in one update: still `QUEUED` or `RUNNING`, created more than 4 hours ago, and `startedAt` missing or more than 120 seconds old. There is no clean-up job.
- A job that arrives later finds the submission finished and does nothing.
- **Submissions created before 11 December 2026 are left alone** (`TOO_OLD_RULE_START`), because the user decided so for the 64 that got stuck on 10 December. They stay `QUEUED` or `RUNNING`: the list shows that status.

## Finishing a contest while code is still running
- **Source Files**: `ZAP-BE/app/contests/submits.py` (the rules), `ContestService._finish` and `_update_late_marks` in `ZAP-BE/app/contests/service.py`, `ZAP-FE/src/lib/contestFinish.ts`, `ZAP-FE/src/features/contest/ContestArena.tsx`. The same for both judges.
- **Rule**: a Submit that the API accepted before the student's end always counts, however long it runs. For each question the best one counts: accepted first, then most hidden tests passed. A system error or a cancel gives no marks. Marks come only from submissions in the database, never from numbers or ids the page sends. Runs never count.
- **The end** is by the server's clock: start plus time limit, the contest's `endTime`, or `endedAt` (when an admin completed or archived it), whichever is first. It is worked out each time, so a new time limit also applies to running attempts.
- **The lock**: after the finish, or 5 seconds after the end (`GRACE`), `POST /submissions` with this `contestId` answers 403 for Run and Submit, and answers are not saved any more. Without an attempt in this contest, a submission is accepted as before.
- **No Submit gets lost between the two**: accepting a Submit writes its id into the attempt (`submits`) in the same update that checks that it is still open, before the submission itself is saved. The finish locks the attempt only if nothing has changed since it was read (`updatedAt`), and otherwise works the marks out again. A second finish returns the first result.
- **Late results**: ids that can still change the marks are in `pendingSubmits`. The field exists only while there are any. Whoever opens the scorecard, leaderboard, analytics or a student's details adds results that have arrived. This changes only the coding marks and totals, not multiple choice, time spent or finish time, so ties are decided as before. There is no job for it. After a system error `systemErrors` lists the questions.
- **The page**: a Submit that is on its way reaches the server first. Then the contest is finished. Then "We are checking your last code" for at most 30 seconds (`RESULT_WAIT_MS`), asking every 2 seconds, one request at a time. Then the scorecard opens, says "Still checking", and asks every 20 seconds while it is on screen.
- **No connection**: the button tries for 15 seconds and gives the page back. When the time is up, the page tries until it works. If it is closed, the server finishes the attempt when anyone next opens it.
- **Attempts finished before this rule** have no `pendingSubmits` and are never changed.

## Cancel
- `POST /api/v1/submissions/{id}/cancel` changes only a submission that is still `QUEUED` or `RUNNING`, in one update. If it is already finished, the answer is HTTP 200 with the finished submission, which the page then shows. 404 if it does not exist.
- The new judge notices a cancel within about 5 seconds and stops the program. The old executor runs to the end. A result that comes after a cancel is never saved.
- Whoever ends a submission counts it in the student's activity record. The record does not count one of its last 20 submissions again.

## Plain compiler (playground): no queue
- **Source Files**: `ZAP-FE/src/services/compilerApi.ts`, `ZAP-BE/app/compiler/router.py`, `ZAP-BE/app/compiler/rate_limiter.py`, `ZAP-JUDGE/internal/play`
- One synchronous call: website → `POST /api/v1/compiler/run` on `zap-api` → a private Cloud Run service. It uses no queue, polling, database or question.
- **Which service**: `Settings.judge_v2_enabled(environment)` decides on every call, from `JUDGE_V2_ENABLED` (production) or `JUDGE_V2_QA_ENABLED` (`X-ZAP-ENV: qa`). Off: `zap-executor`, or the API itself without Google Cloud. On: `zap-judge-play` at `JUDGE_PLAY_URL`. If that address is missing, the call fails with HTTP 500 and never uses the old executor.
- **Batch**: `POST /api/v1/compiler/batch` sends one program and up to 10 inputs to `zap-judge-play`. Admins only, only with the new judge (else 503), and counted as one run by the rate limit. The API waits 58 s. The question skill times new questions with it; the website does not use it.
- **Rate limit**: `COMPILER_RATE_LIMIT_PER_MINUTE` (300) runs for each client address, API instance and minute, separate from the submission limit. The address is the last one in `X-Forwarded-For`, which Cloud Run adds itself.
- **Limits on the new judge**: 5 s, 256 MB (Java and JavaScript 512 MB), 1 MB of output, 256 KB of source, 1 MB of input.
- **Errors**: 400 bad request or too big, 429 rate limit, 502 not available, 503 all machines busy, 504 no answer in 45 s. The website shows the `detail` text as `ERROR`. It no longer falls back to a submission on the question `vanilla-compiler`.

## What protects the flow

| Danger | Protection |
|---|---|
| Two machines judge the same submission | The claim is one database update |
| A machine dies while it judges | No sign of life for 60 seconds, then another one may claim it |
| A result arrives after a cancel or a second result | Only a `QUEUED` or `RUNNING` submission can be changed |
| A submission waits forever | [Far too old](#submissions-that-nobody-will-finish-far-too-old) |
| Somebody else calls the judge | The service is private, and the token is checked |
| The website floods the API | One request at a time, at least 5 seconds apart |
| A Submit is lost at the end of a contest | [Finishing a contest](#finishing-a-contest-while-code-is-still-running) |

## The old executor

With the switch off, the job goes to `zap-executor` (`ZAP-BE/executor/tasks/handler.py`). The flow is the same. The differences are in the table under [The switch](#the-switch-between-the-two-judges) and in [the engines](../backend/compiler-engine.md).
