# ZAP Project Agent Instructions & Harness

Welcome to **ZAP** (DSA & Technical Interview Preparation Platform).

This repository is optimized for pair programming and autonomous execution with **Antigravity IDE** powered by Gemini models, as well as modern agentic tools using the **Six-File Context Methodology**.

---

## 🚀 Quick Start for AI Agents

When assigned a task or user prompt:

1. **Understand & Contextualize**: Read the prompt requirement, inspect the canonical [Six-File Context in `context/`](file:///Users/apilav068@apac.comcast.com/zap/context/README.md), review [`docs/`](file:///Users/apilav068@apac.comcast.com/zap/docs), and explore active code.
2. **Build & Implement**: Activate the [`build`](file:///.agents/skills/build/SKILL.md) skill to plan, implement, and verify code changes while maintaining loose architectural coupling.
3. **Frontend Design**: Use the [`frontend-design`](file:///.agents/skills/frontend-design/SKILL.md) skill and [`context/05-ui-context.md`](file:///Users/apilav068@apac.comcast.com/zap/context/05-ui-context.md) when styling or redesigning UI components in `ZAP-FE`.
4. **Clarifications (Strictly Gated)**: Only ask questions when requirements are genuinely ambiguous or involve significant trade-offs; always provide multiple choices.
5. **Verify & Test**: Run `.venv/bin/pytest -v` and `npm run build --workspace=ZAP-FE` (or `.agents/skills/build/scripts/verify_build.sh`) to ensure zero regressions before finishing.

---

## 📂 Six-File Context System (`context/`)

The persistent, single source of truth for the codebase:
- [`context/01-project-overview.md`](file:///Users/apilav068@apac.comcast.com/zap/context/01-project-overview.md): Vision, user personas, product flows, and boundaries (in-scope vs. out-of-scope).
- [`context/02-architecture.md`](file:///Users/apilav068@apac.comcast.com/zap/context/02-architecture.md): System topology, invariants, loose coupling, sandbox isolation, and runtime routing.
- [`context/03-code-standards.md`](file:///Users/apilav068@apac.comcast.com/zap/context/03-code-standards.md): Defensive programming, clarity principles, stack guidelines, and anti-patterns.
- [`context/04-workflow-rules.md`](file:///Users/apilav068@apac.comcast.com/zap/context/04-workflow-rules.md): AI operating model, push-back guidelines, prompt-to-implementation loop, and verification gates.
- [`context/05-ui-context.md`](file:///Users/apilav068@apac.comcast.com/zap/context/05-ui-context.md): Dark-mode first design tokens, typography, Monaco Editor layout, and UX standards.
- [`context/06-progress-tracker.md`](file:///Users/apilav068@apac.comcast.com/zap/context/06-progress-tracker.md): Phase status, completed milestones, active work, and ADR decision log.

---

## 📚 Project Architecture & Rules

- **Core Documentation**: See [`docs/README.md`](file:///Users/apilav068@apac.comcast.com/zap/docs/README.md) for the hierarchical documentation index.
- **System Architecture**: High-level and low-level specifications are detailed in [`docs/architecture/`](file:///Users/apilav068@apac.comcast.com/zap/docs/architecture).
- **Core Rule**: The question management system and code execution compiler must remain **loosely coupled**.
- **Compiler Request Lifecycle**: See [`docs/architecture/compiler-request-lifecycle.md`](file:///Users/apilav068@apac.comcast.com/zap/docs/architecture/compiler-request-lifecycle.md) for the end-to-end request flow (Monaco, sequential polling latches, Cloud Tasks, MongoDB states, and sandbox execution). Any changes to this flow must be updated in that document.
- **Frontend**: Next.js + React + TypeScript + Monaco Editor (`ZAP-FE`).
- **Backend**: FastAPI / Python backend (`ZAP-BE`).
- **Judge**: Go service that runs all student code (`ZAP-JUDGE`), live since 28 December 2026. The older engine (`ZAP-BE/executor`) is the fallback: [`docs/infrastructure/turn-judge-off.md`](docs/infrastructure/turn-judge-off.md).
- **Infrastructure**: Single deployment on GCP Cloud Run (`zap-api`, `zap-judge`, `zap-judge-play`, and `zap-executor` as fallback), Google Cloud Tasks, and MongoDB Atlas with dynamic runtime environment routing (`production` / `qa`).
- **Git & GitHub Auth (HTTPS Token Only)**: Always use HTTPS (`https://github.com/alendnl/zap.git`) authenticated via `GIT_TOKEN` in `.env` for all remote Git and GitHub CLI operations (`.agents/skills/project-operations/scripts/zap-ops git <push|pull|fetch|exec>` or `github ...`). Never use SSH (`git@github.com*`), cached OS Keychain work credentials, or plaintext tokens in `.git/config`.

---

## 🛠️ Available Agent Skills

- [`build`](file:///.agents/skills/build/SKILL.md): Prompt-to-implementation workflow with gated clarification, test-driven verification, and capped iterations.
- [`frontend-design`](file:///.agents/skills/frontend-design/SKILL.md): Distinctive, intentional UI/UX design guidance for Next.js and Tailwind CSS components.
- [`project-operations`](file:///.agents/skills/project-operations/SKILL.md): Unified operational skill for managing, inspecting, and diagnosing cloud infrastructure, databases (MongoDB Atlas), GCP Cloud Run/Tasks/Logs, and Git/GitHub CI/CD workflows.
