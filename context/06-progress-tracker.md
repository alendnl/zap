# 06. Progress and decisions

Last checked against the code: 28 December 2026.

## 1. Where we are

| Part | State |
|---|---|
| Practice, playground, question bank | Live |
| Contests with proctoring, analytics and late results | Live |
| MCQ bank, live quiz | Live |
| Attendance with QR and face check | Built, turned off until it is needed (`ZAP-FE/src/config/attendance.ts`). Its API stays |
| Load test page on the lower database | Live |
| New judge in Go | Live for everyone since 28 December 2026 |
| Old Python executor | Still deployed as the fallback |

## 2. Open work

| What | Where |
|---|---|
| Remove the old executor | Task 15 of the [build plan](../docs/architecture/judge-build-plan.md) |
| Turn on file storage for big tests (`TEST_STORAGE_ENABLED`, off today) and let the questions point to it. The 128 existing big tests are already copied. First the old API in `us-central1` must get no more traffic: it cannot read stored tests | Task 16 of the same plan, [API and database](../docs/backend/api-and-database.md#big-tests) |
| Let the API read `paper` of cleaned attempts, then clean the contests that are still published, once they are completed | [API and database](../docs/backend/api-and-database.md) |
| Decide what happens with `PROGRAM` mode and `LINES` output, which the judge ignores | [`ZAP-JUDGE/README.md`](../ZAP-JUDGE/README.md) |

## 3. Known gaps

These are true today. Do not describe them as solved, and do not build on them.

- The database is on the free plan: 512 MB and about 100 operations a second.
- `app/contests/service.py` has about 2,700 lines and mixes several jobs.

## 4. Architectural Decision Records (ADR Log)

Old records keep their words. Lines that start with **Changed by** or **Today** say what is different now. The format is in the `domain-modeling` skill.

### ADR-001: Strict Separation of Question Management and Sandboxed Executor
- **Status**: Accepted
- **Context**: Tightly coupling problem metadata with execution leads to brittle compilers and security risks.
- **Decision**: Keep `ZAP-BE/app` (Question CRUD, DB) strictly decoupled from `ZAP-BE/executor` (domain-agnostic compiler engine).
- **Consequences**: Executor is reusable across contests, homework, and playgrounds with zero domain leak.
- **Changed by ADR-018**: the engine is now `ZAP-JUDGE`. The rule is the same.

### ADR-002: Dynamic Multi-Tenant Routing via `X-ZAP-ENV` Header
- **Status**: Accepted
- **Context**: Deploying duplicate GCP Cloud Run instances for staging/QA doubles idle cost and operational overhead.
- **Decision**: Use a single GCP Cloud Run deployment. Direct requests dynamically to `zap_platform_prod` vs `zap_platform_lower` based on the `X-ZAP-ENV` header.
- **Consequences**: Cuts cloud costs in half while providing isolated QA testing.

### ADR-003: Serverless Scale-to-Zero on GCP Cloud Run + Cloud Tasks
- **Status**: Accepted
- **Context**: Coding platforms experience extreme burstiness (coding contests, homework deadlines) followed by prolonged idle periods.
- **Decision**: Deploy both `zap-api` and `zap-executor` as autoscaling Cloud Run services behind Google Cloud Tasks.
- **Consequences**: Zero compute spend when idle; elastic scaling up to 100+ concurrent executions during spikes.
- **Changed by ADR-018**: student code runs on `zap-judge`. `zap-executor` is only the fallback.

### ADR-004: LeetCode-Style Auto-Harness and Hidden Test Masking
- **Status**: Accepted
- **Context**: Candidates should write focused algorithmic methods rather than manual stdin parsing, while hidden tests must remain secret.
- **Decision**: Compiler synthesizes language-specific harness files at execution time. API strips hidden test inputs/outputs before returning results to students.
- **Consequences**: Clean user experience and tamper-proof evaluation.

### ADR-005: Adoption of the Six-File Context Methodology
- **Status**: Accepted
- **Context**: Scattered documentation and prompt drift degrade AI agent effectiveness over time.
- **Decision**: Consolidate all core context into 6 canonical files in `context/`, while keeping `.agents/rules/` and `AGENTS.md` synchronized as direct harness bridges.
- **Consequences**: Standardized context architecture compatible with Antigravity IDE, Cursor, Claude Code, and human engineers with zero breakage.

### ADR-006: Unified Cloud & Repository Operations Skill (`project-operations`)
- **Status**: Accepted (Supersedes legacy `cloud-ops`)
- **Context**: Managing, troubleshooting, and querying MongoDB Atlas, GCP Cloud Run/Tasks/Logs, and GitHub CI/CD required disparate ad-hoc scripts with risks of accidental mutation on production.
- **Decision**: Implement the unified `project-operations` agent skill with a dedicated, safe CLI tool (`zap-ops`) providing multi-system diagnostic health checks, read-only defaults, production write guardrails, one-way sync to QA, log inspection, full aggregation/export capabilities, scaling management, deployment sync verification, and cross-system root cause troubleshooting.
- **Consequences**: Instant operational visibility and safe developer troubleshooting across cloud infrastructure with cross-system synthesis and zero accidental production blast radius.

### ADR-007: Independent Percentage Scoring for Contest MCQs and Coding Problems
- **Status**: Accepted
- **Context**: In previous versions, coding problems were awarded flat placeholder points (e.g. 10 pts each) without verifying test case pass rates, and MCQ denominators only counted attempted questions, artificially skewing student scores. Combining raw points into a single composite total also obscured candidate strengths.
- **Decision**:
  1. Evaluate contest MCQs against the full question count (`unattempted = 0%`, `incorrect = 0%`, `correct = proportional %`), producing a clean, separate MCQ section percentage mark.
  2. Evaluate each coding problem independently in percentage based on test cases passed `(passed / total) * 100` (`unattempted = 0%`, `0 tests passed / error = 0%`, `partial tests passed = proportional %`, `all tests passed = 100%`).
  3. Keep MCQ and individual coding problem percentages distinct and un-cumulated on scorecards and analytics drilldowns for transparent candidate evaluation.
- **Consequences**: Accurate, fair assessment reporting with zero phantom marks.
- **Today**: the scorecard also has a total, in which the MCQ part and the coding part count half each (`totals` in `app/contests/submits.py`).

### ADR-008: Configurable Navigation Tabs Architecture
- **Status**: Accepted
- **Context**: Different operational scenarios require toggling specific navigation areas (e.g. DSA problems, basic concepts, compiler, contests) without removing the underlying views or logic.
- **Decision**: Centralize workbench navigation tab configuration in `ZAP-FE/src/config/tabs.ts` (`TAB_CONFIG`) with simple boolean flags (`enabled: boolean`) and optional environment variable overrides (`NEXT_PUBLIC_ENABLE_TAB_*`). Tabs default safely to the first enabled tab, URL parameters for disabled tabs gracefully fallback, and DSA problems tab is disabled by default while retaining full underlying code.
- **Consequences**: Zero code deletion, instant one-line toggle to enable/disable any tab, and robust fallback handling.

### ADR-009: Strict Field Projections, On-Demand Candidate Drilldown, and 10-Item Pagination
- **Status**: Accepted
- **Context**: The `contest_submissions` collection grew beyond 21 MB after a major contest. Full-document scans (including heavy `codingState` source code across 5 languages, compiler logs, and proctoring violation logs) caused severe memory pressure, payload bloat, and API timeouts across dashboards and question banks.
- **Decision**:
  1. **Minimal Database Projections**: Omit heavy fields (`codingState`, `proctoring.violationsLog`, testcase payloads, option explanations) from list and analytics queries across `contest_submissions`, `questions`, `mcq_questions`, `submissions`, and `users`.
  2. **On-Demand Candidate Dossier Fetching**: Fetch full source code, test execution outputs, and proctoring logs only when an administrator inspects an individual student via `GET /api/v1/contests/{contest_id_or_slug}/submissions/{student_id_or_sub_id}`.
  3. **10-per-Page Pagination**: Standardize 10-item pagination with clean navigation controls across Student Home catalog, Admin Users, Contest Analytics, Admin Coding Questions, Admin MCQs, Faculty Questions, and Contest Directories.
- **Consequences**: Main analytics payloads reduced by >98% (<25 KB), zero API timeouts, responsive UI rendering, and scalable to large candidate cohorts.

### ADR-010: 5-Second Polling Cadence and 4 Attempt/Minute Execution Guardrail
- **Status**: Accepted
- **Context**: Polling submission status at 1-second intervals caused unnecessary database and API load under concurrent usage. Additionally, users could spam execution runs without rate throttling.
- **Decision**:
  1. Increase the sequential polling interval in `StudentWorkspace.tsx` and `compilerApi.ts` from 1 second to 5 seconds (`Math.max(0, 5000 - callDuration)`), while maintaining the anti-hammering sequential latch.
  2. Enforce a combined 4-attempt per minute rate limit across both code execution (`mode: "RUN"`) and solution submission (`mode: "SUBMIT"`).
  3. Pre-emptively block the 5th attempt on the client and cut off requests at the API gateway with HTTP 429 (`"Too many attempts, please wait for one minute or try after one minute."`), ensuring untrusted code is never queued or executed on the server beyond 4 attempts per minute.
  4. Display an amber warning banner across the editor, workspace header, and console drawer alerting the user.
- **Consequences**: API polling load decreased by ~80%, server compute protected from spam, and clear user warnings on excess submission frequency.
- **Today**: the polling is in `ZAP-FE/src/lib/submissionPolling.ts` and `ZAP-FE/src/hooks/useSubmissionPolling.ts`.

### ADR-011: Contest Timeout Auto-Submission, Immediate Control Lockdown, and Backend State Coalescence
- **Status**: Accepted
- **Context**: In timed assessments, when contest duration expires, candidates could potentially continue interacting with the arena or encounter state loss if the client submitted an un-hydrated payload. Furthermore, expired sessions left in `IN_PROGRESS` distorted cohort completion rates and delayed scorecard generation.
- **Decision**:
  1. **Dual-Trigger Auto-Submission**: Calculate remaining time via client wall-clock elapsed time (`(Date.now() - startedAtMs) >= durationMinutes * 60`). When timer expires, immediately trigger `handleAutoSubmit()` with `isAutoSubmitted: true`.
  2. **Immediate Control Lockdown**: Upon timeout, display a high-z-index (`z-50`), non-dismissible full-screen blocking overlay informing the candidate that the contest time has expired and the assessment is being calculated and submitted. Disable all interactive controls: MCQ option buttons, clear choice, review toggle, and the bottom bar action button.
  3. **Backend Synced State Coalescence**: In `submit_contest`, coalesce the incoming request payload with the existing document in MongoDB (`existing_doc`). If any MCQ answers or coding problem states were previously synced to the backend but omitted or empty in the submission payload, preserve the backend's synced state. Fetch latest compiler evaluation runs via `sub_service.list_submissions` if submission references are missing.
  4. **Automatic Server-Side Finalization**: Implement `_auto_submit_session` and `_auto_finalize_expired_sessions`. Expired `IN_PROGRESS` sessions are automatically evaluated against synced database state and transitioned to `SUBMITTED` with `isAutoSubmitted=True` when candidates re-enter (`start_contest_session`), during periodic delta sync (`sync_contest_session`), and during administrator queries (`get_contest_submissions` / `get_contest_analytics`).
- **Consequences**: Zero candidate work lost on timeout, tamper-proof control locking, accurate cohort completion analytics, and fair scoring calculated strictly from pre-synced backend data.

- **Changed by ADR-017**: the payload's submission ids and marks are no longer used, and `_auto_submit_session` is now `_finish`.

### ADR-012: DB-Level Sanitization and Complete Test Breakdown for Hidden Evaluation Cases
- **Status**: Accepted
- **Context**: In SUBMIT mode, candidates previously only saw 2 sample test cases because hidden test cases were filtered out entirely to protect evaluation confidentiality. Large test case payloads (e.g. 1 MB+) could also saturate network and memory if fetched and stripped at the application layer.
- **Decision**:
  1. In `get_submission()`, MongoDB executes an aggregation pipeline with `$map` and `$cond` to project only `id`, `visibility: "HIDDEN"`, `passed`, `status`, and `executionTimeMs` for hidden test cases directly in the database engine, omitting heavy inputs, expected outputs, actual outputs, and execution errors.
  2. The frontend workspace across all code editors (practice and contest arena) renders all test case results with passed/failed badges, provides human-readable sentence feedback on hidden test pass/fail counts (e.g. `X of Y hidden test cases passed (Z failed)`), and displays privacy notices on hidden test cases to protect test case integrity.
- **Consequences**: Candidates get complete visibility into all evaluation test cases without exposing confidential test data or imposing heavy database-to-API network overhead.

### ADR-013: Submission Timing and Time Spent Tracking Across Coding Runs and Submissions
- **Status**: Accepted
- **Context**: Submissions previously only persisted a server-side `createdAt` timestamp when queued. There was no explicit tracking of exact client dispatch time (`submittedAt`) or duration spent on writing code/solving a problem (`timeSpentSeconds`) prior to running or submitting code.
- **Decision**:
  1. Add `submittedAt` (ISO string timestamp) and `timeSpentSeconds` (integer duration in seconds) to `SubmissionCreateRequest`, `Submission`, and `SubmissionSummary` in `ZAP-BE`. Default `submittedAt` to `createdAt` / current UTC time if not provided by client.
  2. Maintain `problemOpenedAtRef` in `StudentWorkspace.tsx` to accurately calculate elapsed seconds from opening a problem to executing code.
  3. Propagate `submittedAt` and `timeSpentSeconds` through Cloud Tasks enqueuing, MongoDB persistence, `list_submissions` projections, `UserActivity` recent submission briefs, and contest `CodingDelta` / `CodingProblemState`.
  4. Render both the submission time and formatted time taken in the workspace submission history and submission details modal.
- **Consequences**: Accurate historical and analytical insight into candidate problem completion times and submission moments across practice problems and contests without breaking backward compatibility.

### ADR-014: High-Concurrency Capacity Scaling & Sizing Upgrade for Live Contests
- **Status**: Accepted
- **Context**: During live college contests with 150+ candidates submitting simultaneously, `zap-api` experienced memory pressure (101.2% saturation at 512 MiB limit), `zap-executor` reached its fleet capacity ceiling (10 instances * 4 concurrency = 40 max runs), and Cloud Tasks queue `zap-submissions` throttled dispatches at 4.0/s with max 20 tasks, producing queue wait times up to 413s (6.9 mins).
- **Decision**:
  1. **`zap-api`**: Upgrade memory from 512 MiB to 2 GiB and CPU from 1 to 2 vCPUs. Scale instances from 2 to 15 (min 2 warm instances).
  2. **`zap-executor`**: Upgrade CPU from 2 to 4 vCPUs, memory from 2 GiB to 4 GiB, and concurrency from 4 to 8 test executions per container. Scale minimum warm instances to 3 and target maximum instances up to 25 (capped at 14 by GCP until regional 56 vCPU quota is increased).
  3. **`zap-submissions` (Cloud Tasks)**: Increase `max-dispatches-per-second` from 4.0/s to 10.0/s, `max-concurrent-dispatches` from 20 to 40, and set `max-attempts` to 3.
- **Consequences**: Concurrent execution capacity expanded from 40 to 112+ parallel runs, queue wait time bottlenecks eliminated, memory exhaustion eliminated on the API gateway, and warm instances prevent cold-start delays at contest onset.
- **Changed by ADR-015 and ADR-018**: the numbers are now in `infra/profiles/`, and the judge has its own machines and queue.

### ADR-015: Dual Scaling Profiles (Normal Scale-to-Zero vs High-Concurrency Contest)
- **Status**: Accepted
- **Context**: Keeping pre-warmed high-capacity instances (4 CPU, 4 GiB, min 3 instances) running permanently incurs unnecessary cloud compute charges during non-contest days when traffic is low or intermittent.
- **Decision**:
  1. Create explicit, version-controlled configuration profiles:
     - `infra/profiles/normal.env`: Scale-to-zero (`min=0`, `max=5`), 1 vCPU / 1 GiB for `zap-api`, 2 vCPU / 2 GiB for `zap-executor`, Cloud Tasks 5 dispatches/sec. $0 idle cost.
     - `infra/profiles/contest.env`: Pre-warmed (`min=2`, `max=15` for API; `min=3`, `max=25` [capped at 14] for Executor), 2 vCPU / 2 GiB for API, 4 vCPU / 4 GiB for Executor, Cloud Tasks 10 dispatches/sec (max 40 concurrent).
  2. Implement an automated CLI profile switcher script `infra/scripts/switch-scaling.sh [normal|contest]` that immediately applies settings to GCP Cloud Run and Cloud Tasks via `gcloud` with regional quota fallback handling.
  3. Integrate profile sourcing into `.github/workflows/ci.yml` supporting comment/uncomment toggle (`SCALING_PROFILE: normal`), manual UI dispatch selection (`workflow_dispatch`), and path filtering on `infra/**`.
- **Consequences**: Zero idle cloud cost on regular days while allowing instant 1-click or 1-command ramp-up to peak contest scale whenever an assessment is scheduled.

### ADR-016: Schema-Driven Universal Auto-Harness & Modular Language Drivers
- **Status**: Accepted
- **Context**: Maintaining per-question input parsers inside a monolithic `harness.py` prevented admins from uploading new questions directly from the frontend without backend code edits and redeployments.
- **Decision**:
  1. Add a declarative `ioSchema` contract (`mode`, `methodName`, `params`, `returnType`, `mutateParamIndex`, `outputFormat`, `compareMode`) to `QuestionBase`/`QuestionUpdate` (`ZAP-BE/app/questions/models.py`) and `ZAP-FE/src/types/question.ts`.
  2. Standardize test case `input` values as JSON argument arrays matching `ioSchema.params`, validated on question create/update (`schema_utils.py`), with a 5-language starter code generator (`POST /api/v1/questions/starter-code`) integrated into `/admin/questions`.
  3. Replace the monolithic `harness.py` with the modular `ZAP-BE/executor/core/harness/` package (`__init__.py`, `schema.py`, `matcher.py`, `python_harness.py`, `node_harness.py`, `cpp_harness.py`, `c_harness.py`, `java_harness.py`) containing zero per-question code, and pass `question.ioSchema` from `executor/tasks/handler.py` into `JudgeEngine.judge()` while keeping `executor/` completely question-agnostic.
- **Consequences**: Admins and AI tools can upload arbitrary new questions from the UI across all 5 languages (`python`, `node`, `cpp`, `c`, `java`) with zero future changes to the executor harness.
- **Changed by ADR-018**: the judge has the same wrapper in Go, in `ZAP-JUDGE/internal/harness`. As long as both exist, they must give the same program.

### ADR-017: One Rule for Contest Marks, Also for Late Results
- **Status**: Accepted
- **Context**: A contest was locked with the marks known at that moment. A Submit that was still running was lost, and whether the last or the best Submit counted depended on who finished the contest.
- **Decision**:
  1. A Submit accepted before the student's end (server clock, 5 seconds of grace) always counts. The best one per question gives the marks. A system error gives none.
  2. Every way to finish uses the same function, with marks only from submissions in the database.
  3. Attempts keep the ids that still wait (`pendingSubmits`). Results are added when someone opens the attempt, without a background job.
- **Consequences**: The same marks whoever finishes the contest, about 5 database operations for a finish instead of about 34. Ranks can still change while code is running, and the admin page says so. Contests finished earlier are not recalculated.

### ADR-018: A New Judge in Go, One Submission on One Machine
- **Status**: Accepted (27 December 2026), live since 28 December 2026
- **Context**: The Python executor ran several submissions and their tests at the same time on one machine, so times depended on the neighbours. It did not enforce memory limits.
- **Decision**:
  1. A separate service in Go, `ZAP-JUDGE`, on Cloud Run. Each test runs in its own sandbox without network.
  2. One submission on one machine, its tests one after another. No machine waits when nobody submits.
  3. Cloud Tasks stays as the queue and polling stays on the website. No dead letter queue and no clean-up job.
  4. Limits for each language. Tests above 32,000 characters can move to file storage.
  5. The playground has its own service, so it cannot slow down submissions.
- **Consequences**: Fair times and hard limits. The first Submit after a quiet time waits for a machine to start. Until task 15 there are two engines that must give the same results, and one switch turns back to the old one.

### ADR-019: An Own Service for the Live Quiz, with WebSockets and Redis
- **Status**: Accepted (28 December 2026)
- **Context**: The live quiz was a part of the API. Every page asked for the state every few seconds, and each answer read and counted records in MongoDB. Screens were seconds apart, and the load grew with every student. Shorter waits between the questions would have made the load worse.
- **Decision**:
  1. A separate service in Go, `ZAP-QUIZ`. It pushes every change over WebSockets. Asking again and again is only the way out where WebSockets are blocked.
  2. A running quiz is only in Redis, where every change is one script. MongoDB gets the content before and the results after, one record for each player.
  3. Who is an admin stays a question to the API, so that this rule exists once.
- **Consequences**: All screens change together, and a deploy or a crash does not end a running quiz. One more service and one more product, a Redis that must keep its data. Without Redis there is no live quiz, but the rest of ZAP works.
