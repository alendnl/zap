# ZAP

Online judge and assessment platform for college students in India: practice problems, a code playground, timed contests, live quizzes and attendance. Admins create the content and read the results. Live at `codezap.in`.

## Map

| Folder | What it is | Runs as |
|---|---|---|
| `ZAP-FE` | Website: Next.js 15, React 19, TypeScript, Tailwind, Monaco | Vercel |
| `ZAP-BE/app` | API: FastAPI, MongoDB | Cloud Run `zap-api` |
| `ZAP-JUDGE` | Judge: Go service that runs all student code | Cloud Run `zap-judge` and `zap-judge-play` |
| `ZAP-BE/executor` | Old Python engine, kept only as the fallback | Cloud Run `zap-executor` |
| `ZAP-QUIZ` | Live quiz: Go service, pushes every change to the pages; Redis while a quiz runs | Cloud Run `zap-quiz` |
| `infra`, `.github/workflows/ci.yml` | Scaling profiles, deploy scripts, pipeline | GitHub Actions |

## Hard rules

1. **Student code never runs inside `zap-api`.** It runs in the sandbox of `ZAP-JUDGE`.
2. **Hidden tests stay hidden.** A student's page gets only pass or fail, status and time of a hidden test, never its input or output.
3. **Questions and the judge stay loosely coupled.** The judge knows code, language, limits, schema and tests. It has no code for one question or for contests.
4. **Pushing code to `main` deploys to live students.** Commit or push only when the user asks.
5. **Remote Git uses HTTPS and the token only.** Use `.agents/skills/project-operations/scripts/zap-ops git <push|pull|fetch|exec>`, or `zap-ops github ...` for GitHub. It signs in to `https://github.com/alendnl/zap.git` with `GIT_TOKEN` from `.env`. Never use SSH (`git@github.com*`), cached OS Keychain credentials, or a plaintext token in `.git/config`.
6. **Secrets live in `.env`.** Never print, copy or commit them.
7. **Documents stay true.** After any change (code, skill, rule, hook, setting, or a new part), search the documents for what you changed. In the same change, correct what is no longer true and add what the next reader needs. If nothing is wrong or missing, leave them alone. The submission flow (submitting, polling, the queue, claiming, judging, contest marks) always gets this check: [its document](docs/architecture/compiler-request-lifecycle.md).

These instructions are for every AI tool; Claude Code and Antigravity share them. In both, the hooks in `.agents/hooks/` stop direct remote Git, reading `.env`, and `pytest` without the safe address, and say what to do instead. After an edit, another hook finds the documents that mention the changed file and names them.

All invariants, with the reasons: [`context/02-architecture.md`](context/02-architecture.md).

## Core Documentation

Read only what the task needs.

| Read | When |
|---|---|
| [`GLOSSARY.md`](GLOSSARY.md) | A project term is unclear, or you name something new |
| [`context/README.md`](context/README.md) | Index of the six context files: product, architecture, code standards, workflow, UI, progress and decisions |
| [`docs/README.md`](docs/README.md) | You need the details of one part: API, database, frontend, judge, cloud, local setup |
| [`ZAP-JUDGE/README.md`](ZAP-JUDGE/README.md) | You touch the judge |
| [`docs/architecture/live-quiz.md`](docs/architecture/live-quiz.md) | You touch the live quiz |
| [`docs/infrastructure/turn-judge-off.md`](docs/infrastructure/turn-judge-off.md) | Emergency: the judge is broken on the live site |

## Check your work

Run the checks of every part you changed, from the repository root:

| Changed | Command |
|---|---|
| Any part, or several | `bash .agents/skills/build/scripts/verify_build.sh` (picks the parts from the changed files) |
| `ZAP-BE` | `MONGODB_URI=mongodb://localhost:27017 .venv/bin/pytest -q` (the address means "in memory"; `ZAP-BE/tests/conftest.py` also forces it) |
| `ZAP-FE` | `npm run build --workspace=ZAP-FE` and `npm test --workspace=ZAP-FE` |
| `ZAP-JUDGE` | `cd ZAP-JUDGE && go vet ./... && go test ./...` (the sandbox tests need Docker, see its README) |
| `ZAP-QUIZ` | `cd ZAP-QUIZ && go vet ./... && go test ./...` (most tests need a real Redis and MongoDB, see its README) |

## Skills

In `.agents/skills/` (`.claude/skills` is a link to the same folder).

| Skill | Use it to |
|---|---|
| `build` | Add, fix or change code |
| `diagnosing-bugs` | Find the cause of a hard bug or slowdown |
| `project-operations` | Look at or operate the live platform: database, logs, queues, deploys, scaling, Git remote |
| `design-taste-frontend` | Design or restyle a page |
| `universal-website-operator` | Check or test pages in a real browser |
| `zap-question-author` | Write coding questions, or convert them to ZAP's format |
| `codebase-design` | Decide the shape of a module or interface |
| `domain-modeling` | Settle a term in the glossary, or record a decision (ADR) |
| `writing-for-agents` | Edit this file, a skill, `context/`, `docs/` or `.agents/rules/` |
| `skill-creator` | Create, test or improve a skill |
| `lavish` | Show a plan or comparison as a page the user can comment on |
| `improve-codebase-architecture` | Only when the user asks: find weak structure and design one fix |
| `retro` | Only when the user asks: look back at a session |
