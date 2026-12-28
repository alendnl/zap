# ZAP live quiz

The Go service `zap-quiz`: a host leads a quiz question by question, and every change is pushed to all pages at once. While a quiz runs, its data is in Redis. At the end the results go to MongoDB and Redis is emptied.

How it works, with the data, the messages and what happens after each failure: [`docs/architecture/live-quiz.md`](../docs/architecture/live-quiz.md). How it is deployed: [Cloud and pipeline](../docs/infrastructure/cloud-and-pipeline.md#35-the-live-quiz-in-the-pipeline).

| Path | What it is |
|---|---|
| `cmd/zap-quiz` | The service: settings, start and stop |
| `cmd/zap-quiz-tool` | Jobs around the database: `indexes`, `migrate --dry-run`, `migrate --apply`, `check` |
| `cmd/quiz-load` | The load test. It refuses addresses that are not on this computer |
| `internal/rules` | Points, order, standings, limits of the content. Only plain functions |
| `internal/live` | Redis: the keys, the scripts that change them, the messages between copies |
| `internal/library` | MongoDB: `quizzes` and `quiz_results` |
| `internal/login` | Who is asking, and whether it is a host |
| `internal/game` | Host actions, saving, and what each page gets to see (`view.go`) |
| `internal/hub` | The open connections of this copy |
| `internal/web` | The addresses |

## Settings

The service does not start if one is missing, and says which.

| Setting | |
|---|---|
| `REDIS_URL` | `rediss://...` on the live site. Needs Lua scripts, publish/subscribe and `noeviction` |
| `MONGODB_URI`, `MONGODB_DATABASE` | |
| `API_URL` | Address of `zap-api`. It decides who is an admin |
| `CORS_ORIGINS`, `CORS_ORIGIN_REGEX` | Allowed websites, the same as for the API. The second one is optional |
| `PORT` | Default `8080` |

## Start it locally

```bash
docker run -d --rm --name zap-quiz-redis -p 127.0.0.1:6380:6379 redis:8
```

```bash
docker run -d --rm --name zap-test-mongo -p 127.0.0.1:27018:27017 mongo:8
```

The API must use the same MongoDB, because the logins are there. In `ZAP-BE` (`0.0.0.0`, because `127.0.0.1` means "in memory" to the API):

```bash
MONGODB_URI=mongodb://0.0.0.0:27018 ../.venv/bin/uvicorn app.main:app --port 8000
```

In `ZAP-QUIZ`:

```bash
REDIS_URL=redis://127.0.0.1:6380 MONGODB_URI=mongodb://127.0.0.1:27018 MONGODB_DATABASE=zap_platform_prod API_URL=http://localhost:8000 CORS_ORIGINS=http://localhost:3000 PORT=8090 go run ./cmd/zap-quiz
```

`npm run dev` of the website uses `http://localhost:8090` by itself. To be a host, put `{ "email": "<your test account>" }` into the collection `admins`. For several people in one browser, open the website as `http://one.localhost:3000` and so on, and add these addresses to `CORS_ORIGINS` of both the API and the quiz.

## Tests

```bash
QUIZ_TEST_REDIS_URL=redis://127.0.0.1:6380 QUIZ_TEST_MONGODB_URI=mongodb://127.0.0.1:27018 go test -race ./...
```

Without the two addresses, the tests of the whole service and of the migration are skipped, and those of `live` use an imitation of Redis. The pipeline runs all of them.

The load test plays a whole quiz and compares every result with its own calculation:

```bash
go run ./cmd/quiz-load -help
```

Measured on 29 December 2026 on one computer, without real networks, the service limited to one processor:

| | 200 students, 30 questions | 1,000 students, 8 questions |
|---|---|---|
| From the host's click to the last screen, 95% / slowest | 39 / 76 ms | 88 / 88 ms |
| Answer, 95% / slowest | 6 / 48 ms | 5 / 80 ms |
| From finish to saved | 72 ms | 86 ms |
| Memory | 34 MB | 65 MB |
| Redis calls, about, and with the steps inside scripts | 7,000 and 38,000 | 52,000 with the steps |
| Wrong results | 0 | 0 |
