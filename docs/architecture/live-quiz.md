# Live quiz

A host leads a quiz question by question while everyone answers at the same time. It has its own service, `zap-quiz` ([`ZAP-QUIZ`](../../ZAP-QUIZ/README.md)). Why: [ADR-019](../../context/06-progress-tracker.md).

```mermaid
flowchart LR
    Page["Pages of students and hosts"] <-->|WebSocket: every change is pushed| Quiz["zap-quiz<br/>one or more copies"]
    Page -->|HTTPS: join, answer, host buttons| Quiz
    Quiz <-->|the running quiz| Redis[("Redis")]
    Quiz <-->|quizzes, results, logins| DB[("MongoDB Atlas")]
    Quiz -->|is this an admin?| API["zap-api"]
```

## Rules of the game

- In MongoDB a quiz is `DRAFT`, `LIVE` or `COMPLETED`. While it is `LIVE`, Redis has the exact status: `LOBBY`, then `QUESTION` and `LEADERBOARD` for each question, then `FINISHED`.
- A wrong answer gives 0. A right one gives 5, plus up to 5 for the time left. The time ends when the answer reaches the service.
- A question takes answers until 1.5 seconds after its end, for slow networks. Then it closes by itself.
- One answer for each student and question. It cannot be changed.
- Order: more points, then less total time, then joined earlier. Equal points and time share a rank.
- Joining late is allowed until the end. Missed questions give 0.
- **While a question is open, nothing sent to a student has the right option, the explanation or a later question.** Every type that a student gets is in `internal/game/view.go`.
- Other students see of a player only rank, name, college, points, right answers and time.
- Questions can be changed as a draft and in the lobby. The host can reset: a running quiz goes back to the lobby with its players, a completed one loses its results and is a draft again.

## Data

**MongoDB**

| Collection | One document is |
|---|---|
| `quizzes` | A quiz with its questions. After the end also `result`: the times, numbers for each question, the first 10 |
| `quiz_results` | One player in one quiz, with all answers. `_id` is `<quizId>:<userId>`, so saving twice makes no double |

`zap-quiz-tool indexes` makes the indexes, a deploy does not. The collections `live_quizzes`, `live_quiz_participants` and `live_quiz_responses` were from the first version, which was part of the API. They were moved over and then dropped from production on 29 December 2026, after a backup.

**Redis**, all keys begin with `quiz:{<quizId>}:`

| Key | Content |
|---|---|
| `state` | Status, question, times, and `version`, which goes up with every change |
| `quiz` | The questions |
| `players` | Who has joined |
| `present` | How many students are connected to each copy |
| `<run>:answers:<n>` | The answers to question `n` |
| `<run>:board:<n>` | The standings of all players after question `n` |
| `events` | Channel on which the copies tell each other what changed |

- A new start or a reset makes a new `run`, so nothing old can mix in.
- **Every change is one script in Redis that expects a `version`.** If it is another one, nothing happens. So two hosts, the clock and several copies can act at the same moment.
- The standings after a question are those before plus its answers. Any copy can work them out and gets the same.
- The keys are deleted after the results are saved. They also expire, after 48 hours (answers 7 days), but that is only a safety net.

## From the click to the screens

1. The host's request runs the script, and "version N" is published.
2. Each copy with pages of this quiz reads the state once and builds the common part of the message once. Only `me` is different for each student.
3. Each connection has its own sender with room for one waiting state. A newer one replaces it, so a slow phone holds up nobody.

Publish/subscribe has no memory. So each copy also compares its version with Redis every 5 seconds.

## Messages

The page opens `GET /v1/live?quiz=<id>` and sends `{"type":"hello","token":"...","host":false}` first. The token is never in the address, because addresses are in logs. `host: true` asks for the host's messages, and the service checks it. After that the page sends nothing.

| From the service | When |
|---|---|
| `state` | After hello and after every change. Always complete, so a reload needs no special case |
| `counts` | Players and answers, at most once a second |
| `ping` | Every 20 seconds |

The types are in `ZAP-FE/src/types/quiz.ts`, written by hand.

| Close code | Meaning | The page |
|---|---|---|
| 1000 | The quiz is over and saved | Stays on the result |
| 1012 | Deploy, or the connection is nearly an hour old | Connects again at once |
| 4401 | Not signed in | Goes to the login |
| 4403 | Has not joined | Joins |
| 4404 | No such running quiz, with the reason | Says why |
| 4409 | Over 5 connections of one person | Says so |

The page (`ZAP-FE/src/features/quiz/lib/quizSocket.ts`) tries again after about 0.5, 1, 2, 5 and then every 10 seconds, and at once when it becomes visible. **Where WebSockets are blocked**, it asks for the state every 3 seconds after three failures. Such a student is a normal player, but does not count as "connected" on the host's page.

## When something fails

| What | What happens |
|---|---|
| A page loses its network or reloads | It gets the full state again: question, own answer, right time |
| An answer is sent but its reply is lost | The page sends it again. The same option is accepted again, another one is refused |
| A copy stops, also in the middle of a question | The pages connect to another one. Nothing is lost |
| MongoDB fails at the end | Students see the result. Three tries, then the host sees "Results are not saved yet" and **Save again**. The service also tries when it starts and when a host opens the list |
| Redis loses the quiz | Students see "This quiz was interrupted". The host can open it again, from question 1 |
| The API does not answer | Hosts get 503 once their check is older than 60 seconds. Students can play on |
| The service is down | The rest of ZAP works. The quiz tab shows an error |

## Tied to other parts

| Here | There |
|---|---|
| Logins: `sessions` and `users`, only read | `ZAP-BE/app/auth/access.py` |
| Who is an admin: `isAdmin` from `GET /api/v1/auth/me`. The rule is not copied | `ZAP-BE/app/auth/router.py` |
| Allowed websites, in `create-quiz.sh` | `CORS_ORIGINS` and `CORS_ORIGIN_REGEX` in `ci.yml` |
