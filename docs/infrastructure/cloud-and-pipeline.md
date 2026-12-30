# Cloud and pipeline

Everything runs on managed services: the website on Vercel, the rest on Google Cloud in Mumbai (`asia-south1`), the database on MongoDB Atlas, and a Redis for running live quizzes. GitHub Actions tests and deploys.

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
    GH -->|deploys| Z["zap-quiz, public"]
    V["Vercel"] -->|website| API
    V -->|website| Z --> R[("Redis")]
```

| | Value |
|---|---|
| Project | `zap-platform-prod`, number `394729648143` |
| API | `https://zap-api-394729648143.asia-south1.run.app` |
| Live quiz | `https://zap-quiz-394729648143.asia-south1.run.app` |
| Website | `codezap.in`, `run.codezap.in`, `codezap-arena.vercel.app` |
| Database password | Secret Manager, `zap-mongodb-uri`, given to the services as `MONGODB_URI` |
| Redis address, with its password | Secret Manager, `zap-redis-url`, given to `zap-quiz` as `REDIS_URL` |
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
| `zap-quiz-runtime` | `zap-quiz`. May read the secrets of MongoDB and Redis, nothing else |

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

- `zap-quiz` is the same in both: 1 CPU, 512 MiB, 0 to 2 machines, 1,000 open connections each, set by `create-quiz.sh`. Two, because a copy uses about 11 connections to Redis and a free plan allows 30.
- Queue `zap-judge`: 10 attempts, for at least 7200 s, with waits of 5 to 60 s. Queue `zap-submissions`: 3 attempts.
- The project allows 100 machines in Mumbai. The contest profile adds up to 110 on paper. Google allows only 14 of the 25 for `zap-executor`, and the script then uses 14, so the sum is 99.

Three ways to change the profile:

1. At once, without a deploy: `./infra/scripts/switch-scaling.sh contest`, and `normal` afterwards.
2. For good: `SCALING_PROFILE` in the `env` of the job `deploy` in `ci.yml`.
3. For one run: start the workflow **ZAP CI** by hand and choose `scaling_profile`.

A later deploy sets the profile from `ci.yml` again. So during a contest, do not deploy with `normal`.

**Dashboard.** Cloud Monitoring has one dashboard, "ZAP overview": all services together, one row per service, both queues, billed running time and object storage. Its source is [`infra/monitoring/dashboard.json`](../../infra/monitoring/dashboard.json). A change to the file does not update the live dashboard: run `gcloud monitoring dashboards update <name> --config-from-file=...` with the current `name` and `etag` added. It shows no money (see Billing reports) and nothing of Redis.

**Old images.** The `zap-images` repository keeps only the latest build of each image (3 versions: index, image, attestation); Artifact Registry deletes older ones by itself. To go back to older code, redeploy it from Git. The rule is [`infra/artifact-cleanup.json`](../../infra/artifact-cleanup.json), applied with `gcloud artifacts repositories set-cleanup-policies`.

## 3. The pipeline

`.github/workflows/ci.yml`. **A push to `main` tests and then deploys to live students.** A pull request only tests.

### 3.1 What runs

Changes only in `docs/`, `.agents/`, `.claude/`, `.issues/`, `*.md`, `.gitignore` or editor folders start nothing.

| Changed | Tests | Deployed |
|---|---|---|
| `ZAP-BE`, `pytest.ini` | `backend-tests`, and `judge-comparison` for engine code (§3.4) | API and executor |
| `ZAP-JUDGE` | `judge-go-tests`, `judge-sandbox-tests`, `judge-comparison` | The judge |
| `ZAP-QUIZ` | `quiz-tests` | The live quiz |
| `ZAP-FE`, `package*.json` | `frontend-tests` | Nothing here: Vercel deploys the website |
| `.github/workflows`, `.env*` | All | API and executor, and the judge and the live quiz if they changed |

**Starting it by hand** (`workflow_dispatch`), with a `target`:

- `auto` (default): Detects changes from commit history.
- `all`: Forces both frontend & backend test suites and backend deployment.
- `backend`: Runs backend tests and deployment only.
- `frontend`: Runs frontend tests only.
- `judge`: Runs the tests of the judge and deploys only the judge.
- `quiz`: The same for the live quiz.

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

**Switches** are in `ci.yml`, in the `env` of `deploy`: `JUDGE_V2_ENABLED`, `JUDGE_V2_QA_ENABLED` and `TEST_STORAGE_ENABLED`, with the settings that belong to them (plus `CONTEST_PAPERS_ENABLED`, set directly to `"true"` in `API_SETTINGS`). Every deploy of the API sets them. `infra/scripts/api-switches.sh` makes one exception: if somebody changed a switch by hand after the last deploy, the live value stays, with a warning, until it and `ci.yml` are the same. For this, the variable `PIPELINE_SWITCHES` on `zap-api` remembers what the pipeline set. In an emergency: [Turn the new judge off](turn-judge-off.md).

### 3.5 The Live Quiz in the Pipeline

`quiz-tests` runs `gofmt`, `go vet` and all Go tests with the race detector, a real Redis and a real MongoDB.

`infra/scripts/deploy-quiz.sh` is the last step of `deploy`, because nothing else needs the live quiz. It works like `deploy-judge.sh`: the tag of the image is a hash of `ZAP-QUIZ`, only the image changes, and if the service does not exist yet, it builds the image and shows the command that creates it. A deploy during a quiz is safe: the pages connect again within seconds.

**Creating it, once**: save the address of the Redis as the secret `zap-redis-url`. This command waits for the address without showing it, so it is not in the history of the terminal:

```bash
read -rs R && printf %s "$R" | gcloud secrets create zap-redis-url --project=zap-platform-prod --data-file=- ; unset R
```

Then `infra/scripts/create-quiz.sh <image>`, and `NEXT_PUBLIC_QUIZ_URL` in Vercel. The indexes come from `zap-quiz-tool indexes`.

For a new address, use `gcloud secrets versions add` in the same way, and run `create-quiz.sh` again: a running machine keeps the old one.
