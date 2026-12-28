# Documentation

How single parts of ZAP work. The rules and the product are in [`context/`](../context/README.md).

| Document | Read it when |
|---|---|
| [System design](architecture/system-design.md) | You look for a file, or want to know which parts depend on each other |
| [Submission flow](architecture/compiler-request-lifecycle.md) | You touch Run, Submit, polling, the queue, statuses, hidden tests, cancel, or contest marks |
| [API and database](backend/api-and-database.md) | You touch `ZAP-BE/app`, a collection, limits or big tests |
| [The engines](backend/compiler-engine.md) | You touch `ZAP-BE/executor`, or need the difference between the two engines |
| [Live quiz](architecture/live-quiz.md) | You touch `ZAP-QUIZ`, or the quiz pages |
| [The judge](../ZAP-JUDGE/README.md) | You touch `ZAP-JUDGE` |
| [Website](frontend/architecture.md) | You touch `ZAP-FE` |
| [Cloud and pipeline](infrastructure/cloud-and-pipeline.md) | You touch `infra` or `ci.yml`, or change scaling |
| [Turn the new judge off](infrastructure/turn-judge-off.md) | **Emergency** |
| [Password reset mail](infrastructure/password-reset-mail.md) | Setting up Gmail/SMTP and Secret Manager for password reset emails |
| [Local setup](development/local-setup.md) | You start or test something on your own machine |

Records of the new judge, kept as they were written:

| Document | What it is |
|---|---|
| [Build plan](architecture/judge-build-plan.md) | The tasks, their results, and what is left (15 and 16) |
| [Design checklist](architecture/judge-design-checklist.md) | The questions and the user's decisions |
| [Two at a time](architecture/judge-design-2-two-at-a-time.md) | A second design, for comparison |
