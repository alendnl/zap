# System design

Where things are and how they fit together. The rules behind it are in [`context/02-architecture.md`](../../context/02-architecture.md).

## Folders

```text
zap/
├── AGENTS.md            Start here
├── GLOSSARY.md          The words of the project
├── context/             What every task may need: product, architecture, standards, decisions
├── docs/                How single parts work
├── .agents/             Rules, skills and hooks for AI agents; hooks.json connects Antigravity
├── .claude/             Claude Code: settings.json connects the hooks, skills is a link to .agents/skills
├── ZAP-FE/src/          Website
│   ├── app/             Pages
│   ├── features/        One folder for each area: practice, contest, admin, ...
│   ├── components/      Shared pieces: ui, layout, editor
│   ├── services/        All calls to the API
│   ├── hooks/, lib/     Shared logic, with tests in lib/__tests__
│   └── config/, types/  Tabs, languages, styles, shared types
├── ZAP-BE/
│   ├── app/             The API, one folder for each subject
│   ├── executor/        Old Python engine, the fallback
│   └── tests/           Tests of both
├── ZAP-JUDGE/           The judge, in Go
│   ├── cmd/             The service and its test program
│   └── internal/        server, judge, play, sandbox, language, harness, store, teststore
├── ZAP-QUIZ/            The live quiz, in Go
│   ├── cmd/             The service, its database tool and its load test
│   └── internal/        web, hub, game, live, library, login, rules
├── infra/               Scaling profiles and deploy scripts
├── load_test/           Copies questions to the lower database. Load tests are at /admin/load-test
└── .github/workflows/   The pipeline
```

## Who talks to whom

| From | To | How |
|---|---|---|
| Website | `zap-api` | HTTPS with the header `X-ZAP-ENV`. The website never calls the judge |
| `zap-api` | `zap-judge` | A job in Cloud Tasks. The judge reads the rest from the database |
| `zap-api` | `zap-judge-play` | A direct call, with a signed token |
| `zap-judge` | MongoDB | Reads submission and question, saves the result and the activity record |
| Website | `zap-quiz` | HTTPS and a WebSocket, without the header `X-ZAP-ENV` |
| `zap-quiz` | Redis, MongoDB, `zap-api` | The running quiz, quizzes and results, and whether somebody is an admin |

So the judge and the API share the shape of three collections: `submissions`, `questions`, `user_activities`. A change to one of these shapes needs a look at `ZAP-JUDGE/internal/store`.

## Places that are tied together

Change one, check the other:

| This | And this | Because |
|---|---|---|
| `ZAP-BE/app/questions/limits.py` | `ZAP-JUDGE/internal/judge/judge.go` | The same limits rule |
| `ZAP-JUDGE/internal/harness` | `ZAP-BE/executor/core/harness` | The same wrapper and matching |
| `ZAP-BE/app/submissions` | `ZAP-BE/app/contests/submits.py` | A contest Submit is accepted in one step with its attempt |
| `ZAP-BE/app/compiler/router.py` | `ZAP-BE/executor/compiler_runner.py` | A local API runs the playground itself |
| `ZAP-BE/app/auth/access.py`, the shape of `sessions` and `users` | `ZAP-QUIZ/internal/login` | Both check the same logins |
| `ZAP-FE/src/types/quiz.ts` | `ZAP-QUIZ/internal/game/view.go`, `internal/web` | Written by hand |
| `ZAP-FE/src/types` | `models.py` of each API folder | Written by hand, not generated |
| `ZAP-FE/src/config/languages.ts` | `ZAP-JUDGE/Dockerfile` | The website shows the language versions |

## More

- From click to result: [submission flow](compiler-request-lifecycle.md)
- Why the judge looks like this: [build plan](judge-build-plan.md), [design checklist](judge-design-checklist.md), [two at a time](judge-design-2-two-at-a-time.md)
