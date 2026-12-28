# 01. Project overview

ZAP is an online judge and assessment platform for college students in India. Students practise coding and are assessed; admins create the content and read the results.

## Who uses it

| Person | What they do |
|---|---|
| Student | Practises, uses the playground, takes contests, joins live quizzes, marks attendance |
| Admin | Creates questions, MCQs, contests, quizzes and attendance sessions; reads results; runs load tests |

Teachers are admins. There is no separate faculty role.

## What it does

| Part | Pages | Main facts |
|---|---|---|
| Practice | `/` | Questions with a statement, limits and tests, solved in five languages. **Run** uses the public tests or the student's own input. **Submit** uses all tests |
| Playground | `/`, compiler tab | Runs any program with typed input. Nothing is saved on the server |
| Contests | `/contests`, `/contest/[slug]` | Timed, with MCQs, coding questions or both. Fixed or random selection, can be limited to a college or to email addresses, with proctoring |
| Live quiz | `/`, quiz tab | An admin leads question by question. Correct answers earn 5 points, plus up to 5 for speed. Every change is on all screens at once |
| Attendance | Student menu, `/admin/attendance` | **Turned off** on the website. A QR code that changes every 5 to 20 seconds, then a face check |
| Admin console | `/admin` | Overview, users, questions, MCQs, contests and analytics, quiz, attendance, load test |

Languages: Python, JavaScript, Java, C++ and C. Versions: [02, Languages](02-architecture.md#languages).

The tabs of the home page are switched in `ZAP-FE/src/config/tabs.ts`. The DSA tab is off at the moment and its code stays (ADR-008).

## What matters most

1. **Fair results.** The same code gets the same verdict, and a Submit made in time always counts.
2. **Safety.** Student code cannot reach the platform, other students or hidden tests.
3. **Low cost.** Nothing runs when nobody uses the site.
4. **Contest days.** Many students press Submit in the same minutes.

## What it does not do

- Run student code inside the API, or give student code network access.
- Interview pairing, courses or payments.
- Its own servers or Kubernetes. ZAP uses managed services: Vercel, Cloud Run, Cloud Tasks, MongoDB Atlas, and a Redis for the live quiz.
- More services than needed. A new one needs a reason that was measured.
