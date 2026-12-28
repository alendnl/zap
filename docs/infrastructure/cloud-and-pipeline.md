# Cloud and pipeline

Everything runs on managed services: the website on Vercel, the rest on Google Cloud in Mumbai (`asia-south1`), the database on MongoDB Atlas. GitHub Actions tests and deploys.

To look at or change the live platform, use the `project-operations` skill (`zap-ops`). In an emergency with the judge: [Turn the new judge off](turn-judge-off.md).

## 1. What runs where

```mermaid
flowchart LR
    GH["GitHub Actions"] -->|images| AR["Artifact Registry<br/>zap-images"]
    GH -->|deploys| API["zap-api, public"]
    GH -->|deploys| J["zap-judge, private"]
    GH -->|deploys| P["zap-judge-play, private"]
    GH -->|deploys| E["zap-executor, private<br/>fallback"]
    API --> Q["Cloud Tasks: zap-judge"] --> J
    API --> P
    API -.-> Q2["Cloud Tasks: zap-submissions"] -.-> E
    V["Vercel"] -->|website| API
```

| | Value |
|---|---|
| Project | `zap-platform-prod`, number `394729648143` |
| API | `https://zap-api-394729648143.asia-south1.run.app` |
| Website | `codezap.in`, `run.codezap.in`, `codezap-arena.vercel.app` |
| Database password | Secret Manager, `zap-mongodb-uri`, given to the services as `MONGODB_URI` |
| Bucket for big tests | `zap-platform-prod-question-tests`. The existing big tests were copied there on 28 December 2026, but no question points to them yet |

### Service accounts

| Account | Used for |
|---|---|
| `zap-github-deployer` | The pipeline. Signs in with Workload Identity Federation, so there is no key |
| `zap-api-runtime` | `zap-api`. May create jobs |
| `zap-tasks-invoker` | Cloud Tasks calls the private services with it |
| `zap-judge-runtime` | `zap-judge`. May read the database secret and the bucket |
| `zap-judge-play-runtime` | `zap-judge-play`. No permissions at all: it needs none |
| `zap-executor-runtime` | `zap-executor` |

`infra/scripts/create-judge.sh` created everything for the judge, once. It can run again: what exists is updated.

## 2. Sizes and scaling profiles

A profile is a file in `infra/profiles/`. The numbers in the files count; this table is for reading.

| | `normal` | `contest` |
|---|---|---|
| For | Every day, costs nothing without visitors | Many students at once |
| `zap-api` | 1 CPU, 1 GiB, 0 to 5 machines | 2 CPU, 2 GiB, 2 to 15 machines |
| `zap-judge` | 1 CPU, 2 GiB, 1 submission at a time, 0 to 60 machines | The same |
| `zap-judge-play` | 1 CPU, 2 GiB, 0 to 10 machines | The same |
| Queue `zap-judge` | 50 jobs at once | The same |
| `zap-executor` | 2 CPU, 2 GiB, 0 to 5 machines | 4 CPU, 4 GiB, 3 to 25 machines |
| Queue `zap-submissions` | 5 a second, 10 at once | 10 a second, 40 at once |

- Queue `zap-judge`: 10 attempts, for at least 7200 s, with waits of 5 to 60 s. Queue `zap-submissions`: 3 attempts.
- The project allows 100 machines in Mumbai. The contest profile adds up to 110 on paper. Google allows only 14 of the 25 for `zap-executor`, and the script then uses 14, so the sum is 99.

Three ways to change the profile:

1. At once, without a deploy: `./infra/scripts/switch-scaling.sh contest`, and `normal` afterwards.
2. For good: `SCALING_PROFILE` in the `env` of the job `deploy` in `ci.yml`.
3. For one run: start the workflow **ZAP CI** by hand and choose `scaling_profile`.

A later deploy sets the profile from `ci.yml` again. So during a contest, do not deploy with `normal`.

## 3. The pipeline

`.github/workflows/ci.yml`. **A push to `main` tests and then deploys to live students.** A pull request only tests.

### 3.1 What runs

Changes only in `docs/`, `.agents/`, `.claude/`, `.issues/`, `*.md`, `.gitignore` or editor folders start nothing.

| Changed | Tests | Deployed |
|---|---|---|
| `ZAP-BE`, `pytest.ini` | `backend-tests`, and `judge-comparison` for engine code (§3.4) | API and executor |
| `ZAP-JUDGE` | `judge-go-tests`, `judge-sandbox-tests`, `judge-comparison` | The judge |
| `ZAP-FE`, `package*.json` | `frontend-tests` | Nothing here: Vercel deploys the website |
| `.github/workflows`, `.env*` | All | API and executor, and the judge if it changed |

**Starting it by hand** (`workflow_dispatch`), with a `target`:

- `auto` (default): Detects changes from commit history.
- `all`: Forces both frontend & backend test suites and backend deployment.
- `backend`: Runs backend tests and deployment only.
- `frontend`: Runs frontend tests only.
- `judge`: Runs the tests of the judge and deploys only the judge.

### 3.2 The website

Vercel builds and deploys `ZAP-FE` on a push to `main`, on its own. It does not wait for the tests in GitHub.

So if a change needs a new API and a new website, make both work with the old version of the other: they do not go live at the same moment.

### 3.3 Checks after a deploy

The run fails unless the API answers `/health`, a browser request from the website's address is allowed (CORS), the queues are there, and `zap-executor` is ready.

### 3.4 The New Judge in the Pipeline

| Job | Runs when | What it does |
|---|---|---|
| `judge-go-tests` | judge changed | `gofmt`, `go vet`, and the Go tests with the race detector and a real MongoDB |
| `judge-sandbox-tests` | judge changed | All tests in the sandbox, in the `suite` image: 1 CPU and 2 GB, as on Cloud Run. Split over three machines that run at once |
| `judge-comparison` | judge or engine code changed | The old and the new judge must give the same: built programs, matching of answers, saved submissions, big tests, plain compiler. Split over two machines that run at once |

A new test binary must be added to a shard of `judge-sandbox-tests`; a new test or language of the harness runs in `rest` by itself. A `run:` step that builds with a `type=gha` cache needs `crazy-max/ghaction-github-runtime` before it, or the cache is silently not used.

**Engine code** is what the comparison loads: `ZAP-BE/executor`, `app/config.py` and `app/{activity,contests,db,questions,submissions}`, listed in the step `engine` of `detect-changes`. If the comparison starts to load another folder, add it there. On `main`, "changed" means since the last successful deploy.

`backend-tests` has a MongoDB too, so its race tests run. A pull request runs the tests and deploys nothing.

**Deploying** (`infra/scripts/deploy-judge.sh`) is the first step of `deploy`, before the executor and the API:
- The tag of the image is a hash of `ZAP-JUDGE` (`infra/scripts/judge-version.sh`). If both services run it already, nothing happens.
- Only the image changes. `create-judge.sh` sets the rest, and `switch-scaling.sh` sets the numbers of machines from the profile.
- Afterwards each service must be "Ready", with this image and all requests. The judge opens its port only after its sandbox passed a test. No request is sent, because the account of the pipeline may not call it.
- If this fails, Cloud Run keeps the old version serving, and the API and the executor are not deployed.
- **If the services do not exist yet**, it only builds the image and shows a warning with the command that creates them. With a switch on in `ci.yml` it fails instead.
- **"The judge of this commit is not live, and its tests did not run this time"**: an earlier run with a change of the judge failed. Start the workflow by hand on `main` with the target `all`.

**Switches** are in `ci.yml`, in the `env` of `deploy`: `JUDGE_V2_ENABLED`, `JUDGE_V2_QA_ENABLED` and `TEST_STORAGE_ENABLED`, with the settings that belong to them. Every deploy of the API sets them. `infra/scripts/api-switches.sh` makes one exception: if somebody changed a switch by hand after the last deploy, the live value stays, with a warning, until it and `ci.yml` are the same. For this, the variable `PIPELINE_SWITCHES` on `zap-api` remembers what the pipeline set. In an emergency: [Turn the new judge off](turn-judge-off.md).
