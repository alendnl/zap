# 02. Architecture

## The parts

```mermaid
flowchart LR
    Browser["Website<br/>ZAP-FE, Vercel"] -->|HTTPS| API["zap-api<br/>ZAP-BE/app"]
    API <--> DB[("MongoDB Atlas")]
    API -->|job| Queue["Cloud Tasks<br/>queue zap-judge"]
    Queue --> Judge["zap-judge<br/>ZAP-JUDGE"]
    Judge <--> DB
    API -->|playground, direct call| Play["zap-judge-play<br/>ZAP-JUDGE"]
    API -.->|only if the judge is switched off| Old["zap-executor<br/>ZAP-BE/executor"]
    Browser -->|asks every 5 s for the result| API
    Browser <-->|live quiz, pushed| Quiz["zap-quiz<br/>ZAP-QUIZ"]
    Quiz <-->|running quiz| Redis[("Redis")]
    Quiz <--> DB
    Quiz -->|is this an admin?| API
```

| Part | Owns | Must not |
|---|---|---|
| `ZAP-FE` | Pages, editor, polling | Decide marks or verdicts |
| `ZAP-BE/app` | Accounts, content, submissions, contests, marks, attendance | Run student code |
| `ZAP-JUDGE` | Compiling, running, comparing answers, verdicts | Know single questions, contests or marks |
| `ZAP-QUIZ` | Live quizzes: content, running, points, results | Send a student the right option while the question is open, or decide who is an admin |
| `ZAP-BE/executor` | The same work as the judge, as the fallback | Get new features |

The old engine goes away in task 15 of the [build plan](../docs/architecture/judge-build-plan.md). Until then both must give the same results; the pipeline compares them.

Folder by folder: [system design](../docs/architecture/system-design.md).

## Invariants

A change that breaks one of these needs a push-back first ([04](04-workflow-rules.md#push-back)).

1. **Student code never runs inside `zap-api`.** The API holds the database password. Code runs in the judge's sandbox: no network, own user, limits for time, memory, output and processes.
2. **Hidden tests stay hidden**, and so do reference solutions (`solutions` of a question). For a hidden test, student pages get only id, passed, status and time. The API removes the rest inside the MongoDB query (`SubmissionService.get_submission`), so it never leaves the database.
3. **Loose coupling.** The judge gets code, language, limits, schema and tests. A new question needs no change in the judge.
4. **Runs and Submits are asynchronous.** The API saves the submission, creates a job and answers 202. The page asks for the result. Only the playground is a direct call.
5. **One machine judges one submission, and it ends once.** A machine claims it in one database update. A finished submission is never changed.
6. **Marks come from the database.** Contest marks are worked out on the server from saved Submits, never from numbers or ids that a page sends (ADR-017).
7. **One deployment, two databases.** The header `X-ZAP-ENV` chooses the database for each request (ADR-002). Pages call the API only through `ZAP-FE/src/services/`, which sets it.
8. **Changes to saved data are additive.** Old documents must still load: new fields are optional and have a default.
9. **Lists stay small.** Lists leave out source code, tests and logs, and have a limit. Details are loaded when somebody opens them (ADR-009).

## Environments

| | Production | Lower |
|---|---|---|
| Header `X-ZAP-ENV` | `production`, or missing | `qa` |
| Database | `zap_platform_prod` | `zap_platform_lower` |
| Switch for the judge | `JUDGE_V2_ENABLED` | `JUDGE_V2_QA_ENABLED` |
| Used by | The whole website | The page `/admin/load-test` |

The live quiz uses only the production database. The other services and the queues are shared. The website has no way to switch: `services/environment.ts` always says production.

## The life of a submission

```mermaid
stateDiagram-v2
    [*] --> QUEUED: saved, job created
    QUEUED --> RUNNING: a judge claims it
    RUNNING --> COMPLETED: judged
    QUEUED --> COMPLETED: cancelled
    RUNNING --> COMPLETED: cancelled
    QUEUED --> FAILED: no job, or far too old
    RUNNING --> FAILED: system error
```

If tests fail in different ways, the strongest one is the verdict: runtime error, then memory limit, time limit, output limit, wrong answer. A compile error ends it before any test.

Every step in detail: [submission flow](../docs/architecture/compiler-request-lifecycle.md).

## Languages

| Language | Id | Version in the judge | Compiled with |
|---|---|---|---|
| Python | `python` | 3.12 | |
| JavaScript | `node` | Node.js 18 | |
| Java | `java` | OpenJDK 21 | `javac` |
| C++ | `cpp` | GCC 13 | `-std=c++23 -O3` |
| C | `c` | GCC 13 | `-O2 -lm` |

The versions come from the packages of Ubuntu 24.04 in `ZAP-JUDGE/Dockerfile`. `ZAP-BE/Dockerfile.executor-api` uses the same.

Defaults for each test: 1000 ms, 256 MB (512 MB for Java and JavaScript), 1024 KB of output. A question can change them for each language.
