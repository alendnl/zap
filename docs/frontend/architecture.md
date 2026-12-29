# Website

`ZAP-FE`: Next.js 15 with the App Router, React 19, TypeScript, Tailwind, Monaco. Vercel hosts it. How it should look: [`context/05-ui-context.md`](../../context/05-ui-context.md).

## Pages

| Path | What it is |
|---|---|
| `/` | Home with the tabs from `src/config/tabs.ts`: basic concepts, compiler, contests, quiz. The DSA tab is off |
| `/login`, `/forgot-password` | Login and signup, and 6-digit email password reset (works logged in or out; state kept in memory only) |
| `/contests`, `/contest/[slug]` | List of contests, and one attempt |
| `/admin` | Overview, with `/users`, `/questions`, `/mcq`, `/contests`, `/contests/analytics`, `/quiz`, `/attendance` |
| `/faculty/questions*`, `/admin/studio/*`, `/admin/dashboard/*` | Old addresses. Redirected via `redirects()` in `next.config.js` |

## Folders in `src`

| Folder | What belongs there |
|---|---|
| `app/` | Pages. Thin: they put features together |
| `features/<area>/` | Everything of one area: `auth`, `catalog`, `workspace`, `compiler`, `contest`, `quiz`, `attendance`, `admin` |
| `components/ui`, `layout`, `editor` | Shared pieces |
| `services/` | All calls to the API, one file for each subject |
| `hooks/`, `lib/` | Shared logic. Plain functions in `lib` have tests in `lib/__tests__` |
| `config/`, `types/` | Settings of the interface, and shared types |

Several files directly in `components/`, such as `StudentWorkspace.tsx`, only pass on the real one from `features/`. Change the one in `features/`.

## Calls to the API

- Address: `NEXT_PUBLIC_API_URL`. Without it, calls fail with a clear message.
- All services call the API through the single client `src/lib/apiClient.ts` (`api.get/post/put/delete`), which sets `X-ZAP-ENV` from `services/environment.ts` (always `production`), sends `Authorization: Bearer <token>`, enforces a 30 s default timeout (50 s for compiler, 20 s for contest finish/result), normalizes errors to `ApiError`, and coalesces concurrent `401` responses into a single sign-out. `src/lib/__tests__/noRawFetch.test.ts` guards against any raw `fetch()` call outside `apiClient.ts`.
- Server data caching uses `@tanstack/react-query` via `src/context/QueryProvider.tsx` (30 s stale time, no refetch on focus, up to 2 retries on `isTemporary` errors only, cleared on sign-out) with shared keys in `src/lib/queryKeys.ts`. Submission polling, and contest saving/finishing intentionally manage their own timing outside React Query. A running live quiz is pushed.
- `services/quizApi.ts` uses the same client with another address, `NEXT_PUBLIC_QUIZ_URL` (`config/quizService.ts`), and without `X-ZAP-ENV`.
- The session is in the browser's storage, `zap.student.user` and `zap.student.token`. `AuthProvider` (`src/context/AuthProvider.tsx`) verifies it once on load via `GET /api/v1/auth/me` and redirects unauthenticated visitors on every route except `/login` and `/forgot-password` to `/login?next=...` (validated by `lib/authRedirect.ts`, which rejects `/login` targets so post-login navigation cannot loop). `/login` leaves via `window.location.replace` rather than `router.replace` so navigation never stalls after sign-in, signup, or a valid stored session. Connection errors show a retry state instead of signing out. `useAuthSession` reads the verified session and `isAdmin` from context.
- `AdminAuthGuard` hides admin pages from others. Protection belongs on the server.

## Parts that need care

| Part | Where | Why |
|---|---|---|
| Waiting for a result | `lib/submissionPolling.ts`, `hooks/useSubmissionPolling.ts`, `lib/submissionHistory.ts` | One request at a time with `?include_code=false`. Merges finished submits into the history list and updates the React Query activity summary locally without refetching. Submissions tab loads lazily, 20 at a time with "Load more". Part of the [submission flow](../architecture/compiler-request-lifecycle.md) |
| Saving and finishing a contest | `features/contest/hooks/`, `features/contest/lib/saveQueue.ts`, `lib/contestFinish.ts` | Batches edits via `SaveQueue` (3 s debounce, 10 s max wait, 1 in flight, retries at 5/10/15 s showing `"Not saved yet, trying again"`, `keepalive` <= 64 KB answers-first on tab hide). Flushes before Submit and finish |
| Live quiz | `features/quiz/lib/quizSocket.ts`, `useQuizConnection.ts` | One WebSocket for students and hosts: connects again, ignores old states, keeps the time of the server, asks every 3 s where WebSockets are blocked. `sendAnswer.ts` repeats an answer whose reply was lost. [How it works](../architecture/live-quiz.md) |
| Contest clock | `features/contest/hooks/useContestTimer.ts` | The server decides when an attempt ends |
| Proctoring | `features/contest/hooks/useContestProctoring.ts` | Browsers differ in full screen and focus |
| Face check | `lib/faceRecognition.ts`, `features/attendance/` | Turned off (`config/attendance.ts`). Runs in the browser, with the models in `public/` |
| Python to Java helper | `lib/pythonToJava/` | Only for admins |
| Question editor & lazy tests | `features/admin/questions/QuestionEditorModal/`, `lib/testsToSend.ts`, `lib/questionJson.ts` | Opens slim admin detail (`slim_tests=true`), loads individual test texts lazily on open, shows texts over 20,000 chars read-only with "Load all" and "Replace", sends unchanged/metadata-only tests with `keep: true` and sends `version` for 409 conflict reload |
| Contest builder question search | `features/admin/contests/ContestBuilder/CodingSelectorSection.tsx` | Searches and paginates questions on the server via `questionsApi.listPage` (10 per page, 250 ms debounce) |
| Admin users & MCQ filters | `features/admin/users/UsersDashboardView.tsx`, `features/admin/mcq/McqManagerView.tsx`, `lib/csv.ts` | Search (300 ms debounce), filters, sort and page are synced to URL query params (wrapped in `<Suspense>`); previous rows remain visible while loading; `KpiStrip` shows `calculatedAt` when older than 1 minute; CSV export fetches pages of 100 with progress and prefixes formula cells (`=`, `+`, `-`, `@`) with `'` |

## Settings

| Variable | For |
|---|---|
| `NEXT_PUBLIC_API_URL` | Address of the API |
| `NEXT_PUBLIC_QUIZ_URL` | Address of the live quiz service. Without it the quiz tab is hidden. `npm run dev` uses `http://localhost:8090` |
| `NEXT_PUBLIC_ENABLE_TAB_<NAME>` | Turns a tab of the home page on or off: `DSA`, `BASIC`, `COMPILER`, `CONTEST`, `QUIZ` |

`ZAP-FE/.env.local` is in Git, so never put a secret in it. Everything that starts with `NEXT_PUBLIC_` is visible to every visitor.
