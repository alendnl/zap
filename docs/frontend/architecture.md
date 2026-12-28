# Website

`ZAP-FE`: Next.js 15 with the App Router, React 19, TypeScript, Tailwind, Monaco. Vercel hosts it. How it should look: [`context/05-ui-context.md`](../../context/05-ui-context.md).

## Pages

| Path | What it is |
|---|---|
| `/` | Home with the tabs from `src/config/tabs.ts`: basic concepts, compiler, contests, quiz. The DSA tab is off |
| `/login` | Login and signup |
| `/contests`, `/contest/[slug]` | List of contests, and one attempt |
| `/admin` | Overview, with `/users`, `/questions`, `/mcq`, `/contests`, `/contests/analytics`, `/quiz`, `/attendance`, `/load-test` |
| `/faculty/questions*`, `/admin/studio/*`, `/admin/dashboard/*` | Old addresses. They only redirect |

## Folders in `src`

| Folder | What belongs there |
|---|---|
| `app/` | Pages. Thin: they put features together |
| `features/<area>/` | Everything of one area: `auth`, `catalog`, `workspace`, `compiler`, `contest`, `attendance`, `admin` |
| `components/ui`, `layout`, `editor`, `quiz` | Shared pieces |
| `services/` | All calls to the API, one file for each subject |
| `hooks/`, `lib/` | Shared logic. Plain functions in `lib` have tests in `lib/__tests__` |
| `config/`, `types/` | Settings of the interface, and shared types |

Several files directly in `components/`, such as `StudentWorkspace.tsx`, only pass on the real one from `features/`. Change the one in `features/`.

## Calls to the API

- Address: `NEXT_PUBLIC_API_URL`. Without it, calls fail with a clear message.
- All services call the API through the single client `src/lib/apiClient.ts` (`api.get/post/put/delete`), which sets `X-ZAP-ENV` from `services/environment.ts` (always `production`, except `/admin/load-test` uses `qa`), sends `Authorization: Bearer <token>`, enforces a 30 s default timeout (50 s for compiler, 20 s for contest finish/result), normalizes errors to `ApiError`, and coalesces concurrent `401` responses into a single sign-out. `src/lib/__tests__/noRawFetch.test.ts` guards against new raw `fetch()` calls outside `apiClient.ts` (and the legacy load-test runner).
- Server data caching uses `@tanstack/react-query` via `src/context/QueryProvider.tsx` (30 s stale time, no refetch on focus, up to 2 retries on `isTemporary` errors only, cleared on sign-out) with shared keys in `src/lib/queryKeys.ts`. Submission polling, contest saving/finishing, and live quiz polling intentionally manage their own timing outside React Query.
- The session is in the browser's storage, `zap.student.user` and `zap.student.token`. `AuthProvider` (`src/context/AuthProvider.tsx`) verifies it once on load via `GET /api/v1/auth/me` and redirects unauthenticated visitors on every route except `/login` to `/login?next=...` (validated by `lib/authRedirect.ts`). Connection errors show a retry state instead of signing out. `useAuthSession` reads the verified session and `isAdmin` from context.
- `AdminAuthGuard` hides admin pages from others. Protection belongs on the server.

## Parts that need care

| Part | Where | Why |
|---|---|---|
| Waiting for a result | `lib/submissionPolling.ts`, `hooks/useSubmissionPolling.ts` | One request at a time. Part of the [submission flow](../architecture/compiler-request-lifecycle.md) |
| Saving and finishing a contest | `features/contest/hooks/`, `lib/contestFinish.ts` | No answer may be lost, also without a connection |
| Contest clock | `features/contest/hooks/useContestTimer.ts` | The server decides when an attempt ends |
| Proctoring | `features/contest/hooks/useContestProctoring.ts` | Browsers differ in full screen and focus |
| Face check | `lib/faceRecognition.ts`, `features/attendance/` | Turned off (`config/attendance.ts`). Runs in the browser, with the models in `public/` |
| Python to Java helper | `lib/pythonToJava/` | Only for admins |
| Load test | `lib/load-test/runner.ts`, `/admin/load-test` | Must stay on the lower database |

## Settings

| Variable | For |
|---|---|
| `NEXT_PUBLIC_API_URL` | Address of the API |
| `NEXT_PUBLIC_ENABLE_TAB_<NAME>` | Turns a tab of the home page on or off: `DSA`, `BASIC`, `COMPILER`, `CONTEST`, `QUIZ` |

`ZAP-FE/.env.local` is in Git, so never put a secret in it. Everything that starts with `NEXT_PUBLIC_` is visible to every visitor.
