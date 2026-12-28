# ZAP Cloud Infrastructure & CI/CD Pipeline

ZAP runs entirely on managed serverless infrastructure on **Google Cloud Platform (GCP)** and **Vercel**, orchestrated by an automated **GitHub Actions** deployment pipeline.

---

## 1. GCP Cloud Topology

```mermaid
flowchart LR
    subgraph CI["GitHub Actions (main branch)"]
        WIF[Workload Identity Federation]
        Build[Docker Build & Push]
        Deploy[gcloud run deploy]
    end

    subgraph AR["GCP Artifact Registry (asia-south1)"]
        IMG_API[zap-be-api:sha]
        IMG_EXEC[zap-be-executor:sha]
    end

    subgraph CR["GCP Cloud Run (asia-south1)"]
        API["zap-api<br/>(Public, concurrency 40, CPU 2, 2Gi)"]
        EXEC["zap-executor<br/>(Private, concurrency 8, CPU 4, 4Gi)"]
    end

    subgraph TASKS["GCP Cloud Tasks"]
        QP[zap-submissions]
        QQ[zap-submissions-lower]
    end

    subgraph SEC["GCP Secret Manager"]
        MDB[zap-mongodb-uri]
    end

    WIF --> Build --> AR
    Deploy --> CR
    API -->|"enqueue"| TASKS
    TASKS -->|"OIDC HTTP Task"| EXEC
    SEC -->|"inject MONGODB_URI"| API
    SEC -->|"inject MONGODB_URI"| EXEC
```

---

## 2. Infrastructure Components Specification

### 2.1 GCP Project & Identity
- **Project ID**: `zap-platform-prod`
- **Project Number**: `394729648143`
- **Region**: `asia-south1`
- **Artifact Registry**: `zap-images` (`asia-south1-docker.pkg.dev/zap-platform-prod/zap-images`)

### 2.2 Service Accounts & IAM Roles
| Service Account | Identifier | Responsibilities |
|---|---|---|
| **Deployer** | `zap-github-deployer@...` | Authenticated via Workload Identity Pool (`github-actions/providers/zap-repository`) to build, push images, and deploy services. |
| **API Runtime** | `zap-api-runtime@...` | Runs `zap-api`. Holds `cloudtasks.enqueuer` permission on both queues. |
| **Task Caller** | `zap-tasks-invoker@...` | Attached to Cloud Tasks HTTP tasks. Granted `roles/run.invoker` to invoke `zap-executor`. |
| **Executor Runtime** | `zap-executor-runtime@...` | Runs `zap-executor` with sandboxed non-root user `runner` (uid 2000). |

### 2.3 Cloud Run Services & Scaling Profiles

ZAP uses a dual-profile configuration system (`infra/profiles/normal.env` and `infra/profiles/contest.env`) to easily toggle between cost-optimized day-to-day operations and high-concurrency live contests.

| Dimension | Normal Profile (`normal.env`) | Contest Profile (`contest.env`) |
|---|---|---|
| **Use Case** | Everyday student practice, admin tasks, minimal cloud spend | Live college coding contests (150+ concurrent candidates) |
| **Idle Cost** | **$0** (scales to 0 instances when idle) | Modest baseline for warm instances (2 API, 3 Executor) |
| **`zap-api` CPU & RAM** | 1 vCPU, 1 GiB RAM | 2 vCPU, 2 GiB RAM |
| **`zap-api` Scaling** | Min 0 → Max 5 instances | Min 2 → Max 15 instances |
| **`zap-api` Concurrency** | 40 (target: 80%) | 40 (target: 80%) |
| **`zap-executor` CPU & RAM** | 2 vCPU, 2 GiB RAM | 4 vCPU, 4 GiB RAM |
| **`zap-executor` Scaling** | Min 0 → Max 5 instances | Min 3 → Max 25 instances (capped at 14 by GCP 56 vCPU regional quota) |
| **`zap-executor` Concurrency** | 4 concurrent test runs | 8 concurrent test runs |
| **`zap-submissions` Queue** | 5.0 dispatches/sec, max 10 concurrent | 10.0 dispatches/sec, max 40 concurrent |

- **`zap-api` Endpoint**: `https://zap-api-394729648143.asia-south1.run.app` (Public, `--allow-unauthenticated`).
- **`zap-executor` Endpoint**: `https://zap-executor-394729648143.asia-south1.run.app` (Private, `--no-allow-unauthenticated`, invocable only by `zap-tasks-invoker`).

### 2.4 Cloud Tasks Queues
- **Production Queue**: `zap-submissions` (configured dynamically via scaling profile, max 3 attempts, min backoff 3s, max backoff 60s)
- **QA Queue**: `zap-submissions-lower` (Max 4.0 dispatches/sec, max 10 concurrent dispatches, min backoff 3s, max backoff 60s)

- **New judge**: queue `zap-judge` (50 at a time, 10 attempts, 7200 s, waits of 5 to 60 s, 4 doublings), with the private services `zap-judge` (1 CPU, 2 GiB, 1 submission at a time, 0 to 60 machines) and `zap-judge-play` (the same, 0 to 10 machines). Not created yet: `infra/scripts/create-judge.sh <image>` does that once, with the accounts and permissions. Later versions come from the pipeline, see [3.4](#34-the-new-judge-in-the-pipeline). The API uses them when `JUDGE_V2_ENABLED` or `JUDGE_V2_QA_ENABLED` is on, see [the lifecycle](../architecture/compiler-request-lifecycle.md#the-switch-between-the-two-judges).

- **Most machines of all services together** (the project allows 100 in Mumbai):

| Profile | `zap-api` | `zap-executor` | `zap-judge` | `zap-judge-play` | Sum |
|---|---|---|---|---|---|
| Normal | 5 | 5 | 60 | 10 | 80 |
| Contest, as in the file | 15 | 25 | 60 | 10 | **110** |
| Contest, with the 14 that Google allows for `zap-executor` | 15 | 14 | 60 | 10 | 99 |

### 2.5 Profile Switching Mechanism
You can switch between Normal and Contest profiles in three ways:

1. **Direct CLI Script (Instant, No CI Deploy Needed)**:
   ```bash
   # Switch to normal day-to-day mode (scale down to zero):
   ./infra/scripts/switch-scaling.sh normal

   # Switch to contest mode (pre-warmed, 4 CPU / 4 GiB):
   ./infra/scripts/switch-scaling.sh contest
   ```

2. **GitHub Actions Workflow Comment / Uncomment**:
   In `.github/workflows/ci.yml` under `deploy.env`:
   ```yaml
   SCALING_PROFILE: normal    # Scale-to-zero ($0 idle cost)
   # SCALING_PROFILE: contest # Pre-warmed high capacity
   ```

3. **GitHub Actions Manual Dispatch**:
   When triggering the **ZAP CI** workflow manually from the GitHub Actions UI (`workflow_dispatch`), select `scaling_profile` from the dropdown (`normal` or `contest`).

### 2.6 Secret Management
- Secret `zap-mongodb-uri` in GCP Secret Manager stores the MongoDB Atlas cluster connection string.
- Bound at deployment time via `--update-secrets="MONGODB_URI=zap-mongodb-uri:latest"`.

---

## 3. CI/CD Deployment Pipeline (`.github/workflows/ci.yml`)

The deployment pipeline is optimized for efficiency and minimal resource usage using **path filtering** and **selective execution**:

```mermaid
flowchart TD
    A[Git Push / PR] --> B{Path Filter}
    B -- "Only docs / markdown / .agents" --> C[Workflow Skipped Completely]
    B -- "Code or Pipeline Changes" --> D[Job: detect-changes]

    D --> E{What Changed?}

    E -- "Backend Changed (ZAP-BE, pytest.ini)" --> F[Job: backend-tests]
    E -- "Frontend Changed (ZAP-FE, package*.json)" --> G[Job: frontend-tests]
    E -- "Pipeline or Shared (workflows, env)" --> F & G

    F --> H{Backend Tests Pass & Branch == main?}
    H -- Yes --> I[Job: deploy (Cloud Run)]
    H -- No --> J[Halt & Reject Deployment]

    subgraph DeployJob["GCP Cloud Run Deploy Workflow (Parallelized)"]
        I1[Auth via Workload Identity Federation]
        I2[Parallel IAM User & Queue Bindings]
        I3[Parallel Docker Buildx with GHA Layer Cache]
        I4[Push Directly to Artifact Registry]
        I5[Parallel Cloud Run Deploy: zap-executor & zap-api]
        I6[Grant Task Caller run.invoker access]
        I7[Post-Deploy Health & CORS Preflight Validation]
    end

    I --> I1 --> I2 --> I3 --> I4 --> I5 --> I6 --> I7
```

### 3.1 Path Filtering Rules

1. **Skipped Files (`paths-ignore`)**:
   - `docs/**`, `**/*.md`, `AGENTS.md`, `README.md`
   - `.agents/**`, `.claude/**`, `.issues/**`
   - `.gitignore`, `.vscode/**`, `.idea/**`
   - Pushes or PRs modifying *only* these paths do not trigger GitHub Actions runs at all, consuming 0 runner minutes.

2. **Selective Component Detection (`detect-changes` Job)**:
   - **Backend (`backend: true`)**: Triggered by changes to `ZAP-BE/**`, `pytest.ini`, `.github/workflows/**`, `.env*`.
   - **Judge (`judge: true`)**: Triggered by changes to `ZAP-JUDGE/**`, `.github/workflows/**`.
   - **Frontend (`frontend: true`)**: Triggered by changes to `ZAP-FE/**`, root `package.json`, `package-lock.json`, `.github/workflows/**`, `.env*`.
   - **Selective Execution**:
     - If only Frontend changes: `frontend-tests` runs; `backend-tests` and `deploy` are skipped.
     - If only Backend changes: `backend-tests` and `judge-comparison` run, and `deploy` runs; `frontend-tests` is skipped.
     - If only the judge changes: its three jobs run, and `deploy` updates only the judge.
     - If both change (or workflow / shared files change): Both test suites run and `deploy` executes.

3. **Manual Trigger (`workflow_dispatch`)**:
   - Includes a `target` selection input:
     - `auto` (default): Detects changes from commit history.
     - `all`: Forces both frontend & backend test suites and backend deployment.
     - `backend`: Runs backend tests and deployment only.
     - `frontend`: Runs frontend tests only.
     - `judge`: Runs the tests of the judge and deploys only the judge.

### 3.2 Vercel Frontend Deployment Optimization

Vercel deploys the frontend web app automatically on push to `main`. To prevent Vercel from rebuilding when only backend or documentation changes:

- In **Vercel Project Settings ➔ Git ➔ Ignored Build Step**, set:
  ```bash
  git diff --quiet HEAD^ HEAD ./ZAP-FE
  ```
- When the command exits with `0` (no changes in `ZAP-FE`), Vercel automatically skips the build, saving build minutes and deployment bandwidth.

### 3.3 Deployment Verification Gates
The backend deployment terminates with automated validation checks:
1. `curl --fail $API_URL/health` ➔ validates API health.
2. `curl -X OPTIONS $API_URL/api/v1/submissions` with Vercel Origin ➔ verifies CORS preflight returns 200 OK.
3. `gcloud tasks queues describe` ➔ validates queues are active.
4. `gcloud run services describe zap-executor` ➔ validates `Ready` condition is True.

### 3.4 The New Judge in the Pipeline

| Job | Runs when | What it does |
|---|---|---|
| `judge-go-tests` | judge changed | `gofmt`, `go vet`, and the Go tests with the race detector and a real MongoDB |
| `judge-sandbox-tests` | judge changed | All tests in the sandbox, in the `suite` image: 1 CPU and 2 GB, as on Cloud Run |
| `judge-comparison` | judge or backend changed | The old and the new judge must give the same: built programs, matching of answers, saved submissions, big tests, plain compiler |

`backend-tests` has a MongoDB too, so its race tests run. A pull request runs the tests and deploys nothing.

**Deploying** (`infra/scripts/deploy-judge.sh`) is the first step of `deploy`, before the executor and the API:
- The tag of the image is a hash of `ZAP-JUDGE` (`infra/scripts/judge-version.sh`). If both services run it already, nothing happens.
- Only the image changes. `create-judge.sh` sets the rest, and `switch-scaling.sh` sets the numbers of machines from the profile.
- Afterwards each service must be "Ready", with this image and all requests. The judge opens its port only after its sandbox passed a test. No request is sent, because the account of the pipeline may not call it.
- If this fails, Cloud Run keeps the old version serving, and the API and the executor are not deployed.
- **If the services do not exist yet**, it only builds the image and shows a warning with the command that creates them. With a switch on in `ci.yml` it fails instead.
- **"The judge of this commit is not live, and its tests did not run this time"**: an earlier run with a change of the judge failed. Start the workflow by hand on `main` with the target `all`.

**Switches** are in `ci.yml`, in the `env` of `deploy`: `JUDGE_V2_ENABLED`, `JUDGE_V2_QA_ENABLED` and `TEST_STORAGE_ENABLED`, with the settings that belong to them. Every deploy of the API sets them. `infra/scripts/api-switches.sh` makes one exception: if somebody changed a switch by hand after the last deploy, the live value stays, with a warning, until it and `ci.yml` are the same. For this, the variable `PIPELINE_SWITCHES` on `zap-api` remembers what the pipeline set. In an emergency: [Turn the new judge off](turn-judge-off.md).
