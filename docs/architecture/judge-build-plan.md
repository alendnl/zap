# New judge: build plan

Written 27 December 2026. **Status, 28 December 2026: tasks 1 to 14 are done and the judge is live. Open: tasks 15 and 16.** Approved by the user on 27 December 2026.

The decisions behind this plan are in [the checklist](judge-design-checklist.md). Measurements are in the research (kept outside the repository).

## Every place that runs code

Checked in the website and backend code on 27 December 2026.

| Place | What it uses today | In the new design |
|---|---|---|
| Practice question: Run | Queue, visible tests only, plus the student's own input | Queue, new judge (tasks 4 and 10) |
| Practice question: Submit | Queue, all tests | Queue, new judge (tasks 4 and 10) |
| Contest question: Run and Submit | The same screen and queue as practice, with a contest id | The same; marks need care at the finish (task 11) |
| Plain compiler (playground) | The API calls the executor directly and waits. If that fails, it submits to a hidden question called `vanilla-compiler` | Its own small service from the same container, so it cannot use up contest machines (task 6) |
| Admin load test page | Both paths, on the lower database | Keeps working, and is used for our own load test (task 14) |
| Local development without Google Cloud | The API runs the playground code itself | Unchanged until the old executor is removed (task 15) |

The live quiz, multiple choice questions and attendance do not run code. The question creation skill checks a question's format but does not run solutions.

**Also uses results or tests, so the saved format must not change:** contest marks and leaderboard, submission history, student activity, admin statistics, the Python to Java helper's screen, the cancel button, and the operations skill.

## How the work runs

- **One task at a time.** One sub-agent does one task. The next task starts only when the current one passes its check.
- **After each task:** the main session reads the change, runs the tests again and makes one commit on the branch `feat/go-judge`.
- **If a check fails,** the same task is fixed before anything else starts.
- **The live site does not change** until task 14. A push to `main` deploys automatically, so nothing is pushed to `main` before then.

## The switch

| Setting | Off | On |
|---|---|---|
| `JUDGE_V2_ENABLED` | Submissions and the plain compiler use today's executor | Both use the new Go judge |
| `JUDGE_V2_QA_ENABLED` | The lower (testing) database uses today's executor | The lower database uses the new judge |
| `TEST_STORAGE_ENABLED` | New big tests are saved in the database, as today | New big tests are saved in file storage |

- The API checks the first two when it creates the Cloud Tasks job, so one submission stays on one judge from start to finish. For the plain compiler, it checks them on every call.
- Going back means changing a setting. No code has to be built again.
- Both judges can always read tests from file storage. That keeps going back safe after big tests have moved.

## The tasks

### Part 1: the judge itself

**Task 1. Go project and safe running of one program**
- New folder `ZAP-JUDGE/` with the Go code and its own container: Java, C++, C, Python and JavaScript, in the same versions as today's live container.
- Run one program with no network, no other files, a process limit, an output limit and a time limit. Kill everything afterwards.
- One memory limit for the whole test. Try the Linux group limit first; if Cloud Run does not allow it, the judge adds up the memory of all the test's processes and stops it.
- **Check:** the bad programs from our isolation test are all stopped, on Linux and in a private Cloud Run service. This is the riskiest part, so it comes first.

**Task 2. Compile and run the five languages**
- Compile once, or check the syntax, inside the same protection. Then run each test in a fresh process.
- Faster C++ with the big standard header prepared in advance. Lighter start-up settings for Java, checked against a long-running Java program.
- **Check:** for each language, correct, wrong, crashing, endless and memory-hungry programs give the right result. Compile times are written down.

**Task 3. The wrapper code in Go**
- Rewrite the wrapper builders and the answer comparison (about 2,300 lines of Python in `executor/core/harness`).
- Fix the known C bug, where code containing the text `main(` is treated as a full program.
- **Check:** all existing wrapper tests pass in Go. Every type of input and output in the question bank is covered, in all five languages.

**Task 4. Judging one submission**
- Read the submission and question, choose the limits (`languageLimits`, then `executionLimits`, then the defaults), run every test and save the result in exactly the same shape as today.
- Download big tests from file storage while the code compiles.
- Keep the side jobs that today's executor does: the student's activity record, hiding hidden test details, and custom input for Run.
- Run uses only visible tests, plus the student's own input. Submit uses all tests.
- Respect the cancel button: stop at the next test, and never save a result over a cancelled or finished submission. Today a late result can replace "cancelled".
- Read the question fresh, or check that it has not changed, so an edited test is used at once.
- **Check:** the same submission through both judges gives the same saved result, apart from timings.

**Task 5. Failures and retries**
- Three real tries, then a call that only marks "System error, please submit again".
- Calls when the database is down, or when another machine holds the submission, do not count as tries.
- The lock is short and is renewed while the judge works, so a crashed machine is noticed in about a minute.
- If the result cannot be saved, keep trying to save it without running the code again.
- Log the submission id and try number on every call.
- **Check:** kill the judge halfway, stop the database halfway, and send the same job twice. Every submission ends with a result.

**Task 6. The plain compiler (playground)**
- The API still calls it directly and waits for the answer.
- Run it as a separate small service, `zap-judge-play`, from the same container, with at most 10 machines. Heavy playground use then cannot take machines from a contest.
- The same protection as submissions. Limit the time a caller can ask for, and how often one person can run code. Today it has neither limit.
- If all machines are busy, retry briefly, then use the existing fallback. Today that fallback drops the input the student typed, so fix that too.
- **Check:** all five languages, with input, compile errors, crashes and endless loops, show the same kind of result as today.

### Part 2: the API and the website

**Task 7. Big tests in file storage**
- One shared read function and one shared save function in `ZAP-BE`. The cap is 32,000 characters, in one config value.
- Today's executor uses the same read function.
- Each saved file gets a new name based on its content, so an edited test can never be mixed up with an old copy.
- **Check:** create, edit and open a question with small and big tests. Students still never see hidden tests.

**Task 8. Limits per language in the API**
- Add `languageLimits` to the question models, with the agreed defaults: 1 second; 256 MB, or 512 MB for Java and JavaScript.
- Contests make their own copy of a question's details, so add the limits there too. Also update the question creation skill, the JSON template used by admins and the starter values.
- **Check:** new and edited questions keep the field, and old questions still open.

**Task 9. Admin screen, question list and result page**
- Time and memory inputs for each language. The student sees the limit for the language they picked.
- Big tests show only their first part, with a button to download the full file.
- Saving a question must not change a big test when only its first part was shown.
- Clear messages for "System error, please submit again" and "Memory limit exceeded".
- The page stops asking after 5 minutes today. If a retry takes longer, say the result will appear in the submission list, not that the run failed.
- The website deploys separately from the API, so it must work with both the old and the new API.
- **Check:** the frontend builds, its tests pass, and the screens are checked in a browser.

**Task 10. The switch and the queue**
- Add the settings above and a new queue, `zap-judge`, separate from today's queue.
- When a student's page asks for a result that is far too old, mark it as failed. This covers a submission that never reached the queue.
  "Far too old" means all three, checked in one update: still QUEUED or RUNNING, created more than 4 hours ago, and `startedAt` missing or more than 120 seconds old.
- The cancel button must change only a submission that is still QUEUED or RUNNING, in one update. Today it can replace a finished result.
- First values: up to 50 submissions at once and at most 60 machines. Queue: 10 attempts, 7200 s retry duration, waits of 5 to 60 s, 4 doublings. Timeouts: 1800 s for both the job and the service. The project allows 100 in Mumbai.
- **Check:** with the switch off, everything works as today. With it on, jobs go to the new judge.

**Task 11. Contest finish while code is still running**

The rule: **a Submit sent before the contest ends always counts, however long it takes to run.** Today the contest is locked with the marks known at that moment, the page stops waiting, and the marks never change.

1. **Lock at once.** When the student finishes, or time runs out and the contest submits itself, no more answers or code are accepted. The API also refuses new contest Submits after the end. Today it does not check.
2. **Wait up to 30 seconds.** If a Submit is still running, the page shows "Your contest is submitted. We are checking your last code." It asks every 2 seconds and shows the scorecard as soon as the result arrives. The 30 seconds is one config value.
3. **Hard stop.** After 30 seconds, show the scorecard anyway, with that question marked "Still checking. Your marks will update on their own." The student can close the page.
4. **Update the marks later.** When anyone next opens the scorecard, leaderboard or contest analytics, the API adds any results that have arrived. This is how expired contests are already finished today, so there is no new job.
5. **System error after all tries.** That Submit gives no marks, and the student's best other Submit for the question counts if there is one. The message must not say "submit again" after the contest has ended. The admin can see which students were affected.
6. **Never waiting forever.** A submission that is far too old is marked failed (task 10), so its contest marks become final too.

**One rule for which Submit counts: the best one** (accepted first, then most hidden tests passed). Today it depends on how the contest finishes. If the student's page finishes it, the last Submit usually counts. If the server finishes it, or the page was refreshed, the best one counts. Updating marks later needs one fixed rule, and the comments in the code show that "best" was the intention. This applies to contests finished after going live; old marks are not recalculated.

Details to get right:
- Decide "before the end" by the server's clock, not the time sent by the student's computer. Allow 5 seconds for a slow network.
- If the student presses Submit in the last second, the page first makes sure the code has reached the server, then finishes the contest.
- Find the student's Submits in the database, not only the ids the page remembers. Today, moving to another question while code runs makes the page forget that Submit.
- Updating marks twice must give the same answer. Multiple choice marks, time spent and the finish time do not change.
- Code that was typed but never submitted is not judged, as today.
- This works with both the old and new judge, so the `JUDGE_V2_ENABLED` switch does not control it.
- **Check:** finish by button and by time running out, with a Submit that takes 5 seconds, 60 seconds, needs a retry, or ends in a system error. Also refresh or close the page while waiting, and Submit just before and just after the end. Marks and leaderboard are right every time.

### Part 3: going live

**Task 12. GitHub pipeline**
- Test the Go code, build its container and deploy the two private services, `zap-judge` and `zap-judge-play`, when `ZAP-JUDGE/` or the backend changes.
- Set the switches in the pipeline, so a later deploy cannot reset them by accident.
- Update `switch-scaling.sh`, the scaling profiles and the `project-operations` skill for the new service.
- **Check:** the pipeline passes on a pull request, where it tests but does not deploy.

**Task 13. Compare the old and new judge**
- Run past accepted submissions through the new judge: one for each question and language that has one. No question has a saved correct solution, so this is the best source.
- Run about 300 other past submissions too: wrong, slow, crashing and not compiling. Use copies and save nothing back. Explain every difference.
- For questions and languages with no past submission, list them, and test each input and output type with our own programs.
- **Check:** no unexplained differences. Java is checked on questions that have only 256 MB.
- **Result, 28 December 2026:** 1,358 past Submits of 211 questions, 421 of them accepted ones. 1,350 gave the same verdict, count and status of every test. 7 now say "memory limit" or "too much output" instead of "time limit" or "crash", with the same marks. 1 Java program sits on its time limit and passes 13 or 14 of 15 tests by chance. No accepted program is rejected. **Unexplained: 0.**
- **For the user to decide:** `LINES` (6 questions): following it changes no result. `PROGRAM` (61 questions, 60 of them drafts): following it changes no past result, and lets correct programs pass that fail today. The Java starter code of those 60 drafts uses `public class Main` and cannot compile in either judge.
- **Open until task 14:** times on the real Cloud Run machines. Watch "Power Grid Ripple Report" (Java, 1.7 s of its 2 s today).

**Task 14. Go live**
- Choose a time without contests. Students took contests all day on 28 December 2026, and a deploy changes how a contest ends. Look for attempts with the status `IN_PROGRESS` that started in the last hours.
- Notes from task 10: `infra/scripts/create-judge.sh` creates the queue, services, accounts and permissions. It gives `zap-judge-play` its own account without any permission, which is one new account more than the approval table names: ask the user before running it. Real Cloud Tasks and its tokens are untested until the lower database is switched on.
- The language versions that the website shows are corrected.
- Notes from task 7, for the bucket: Mumbai, Standard, uniform access, public access prevention on, no automatic deletion. `zap-api` may read and create files; `zap-executor`, the judge and nobody else may read. `TEST_STORAGE_BUCKET` stays set even when the switch is off.
- Turn `TEST_STORAGE_ENABLED` on only after the new API and executor are live. After that, never go back to a version from before task 7: it would see stored tests as empty.
- Notes from task 8, for step 3: the new API keeps both fields in line, so only questions last changed before it went live need the copy. Copy only where `updatedAt` is before that moment. Copying all of them would replace the limits that admins set per language since then, and the 1 second default of new questions.
1. Deploy with all switches off. Check that the live site works as before, apart from the new contest finish. In detail (notes from task 12):
   1. Before: look up the CPU limit of the project in Mumbai. 60 machines of 1 CPU need 60, and a limit of 56 is on record. If it is lower, set `JUDGE_MAX_INSTANCES` in both profiles to at most that. 50 is enough for the queue. Look up whether the pipeline's account is Cloud Run Admin for the whole project, because it must list and update the new services.
   2. The user approves what `create-judge.sh` does beyond the approval table: the second account, and that the pipeline's account may act as both new accounts.
   3. Merge to `main`. The pipeline deploys the API and the executor, builds the image of the judge, and warns that the services do not exist. The warning has the command for step 5. The website deploys at the same time.
   4. Check the live site. Create the bucket and its permissions for `zap-api` and `zap-executor`.
   5. Run `TEST_STORAGE_BUCKET=<bucket> ./infra/scripts/create-judge.sh <image from the warning>`.
   6. Set `TEST_STORAGE_BUCKET` in `ci.yml` and push. The run must say "This version of the judge is live already". This shows that the pipeline can see the services, but not yet that it can update them.
   - Every later switch is a change in `ci.yml` and a push. In an emergency: [Turn the new judge off](../infrastructure/turn-judge-off.md).
2. Turn on the lower database only. Check every row of the "Every place that runs code" table by hand, in all five languages, then run a contest-sized load.
3. Copy the old limits into `languageLimits` again, in case any were edited.
4. **Turn the switch on for everyone.** Watch the first submissions closely.
5. Update `compiler-request-lifecycle.md`, the context files and the other docs.
- **Check:** real submissions finish with correct results and no errors. If not, turn the switch off.

**Result, 28 December 2026: live for everyone since 07:30 UTC.** Before that, on the lower database and the real machines:

- 35 of 35 hand checks in five languages, the playground, and 150 submissions in 30 seconds (half within 1.9 s, the slowest 5 s).
- 43 real programs, mostly the slowest ones. The same program can take 1.4 to 2 seconds depending on the machine. So "Emergency Kit Coverage" and "Prime-Rich Sensor Window" now have a limit of 3 seconds instead of 2.
- Two contests with 28 students: all marks right, also for code still running at the finish.
- **Known:** after a quiet time Cloud Tasks starts with about 1 job a second. 84 jobs within a few seconds waited up to 40 s. Real traffic did not do this: of 14,693 submissions since 12 December, 99% started within 1.8 s.
- **Still off:** `TEST_STORAGE_ENABLED`. The bucket `zap-platform-prod-question-tests` and its permissions exist.

### After going live

**Task 15. Remove the old executor.** Only after at least one real contest on the new judge, and only when the user says so. `zap-api` imports code from the executor for the playground, so that moves first. Local development needs a simple way to start the new judge.

**Task 16. Move the existing big tests to file storage.** This changes live questions, so it needs a backup and the user's approval. It should help the database most, because about 125 big tests are still in it.

## What approval covers

| Change | Where |
|---|---|
| Install Go and start Docker | This Mac, for testing |
| New private services `zap-judge` and `zap-judge-play`, and new queue `zap-judge` | Google Cloud, Mumbai |
| New private storage bucket for big tests | Google Cloud, Mumbai |
| New service account for the judge: read tests, read the database password, be called by Cloud Tasks and the API | Google Cloud permissions |
| Let the API save files to that bucket and create jobs in the new queue | Google Cloud permissions |
| Push the branch, open a pull request, then merge to `main`, which deploys | GitHub |

## Risks

- **The free trial** may end around 31 December 2026 (an estimate). If billing stops, the live site and the new judge stop too. Confirm this before going live.
- **The free database** allows 100 operations a second and slowed or failed under load on 10 December. A new judge does not remove that limit.
- **Small differences in results** between the old and new wrapper code could change marks. Task 13 exists to catch this.
- **Do not go live** within a day or two before a contest.

## Found on the way, not part of this plan

- **The live judge ignores two question settings:** `PROGRAM` mode (61 questions) and the `LINES` output format (6 questions). The names reach the wrapper as `IOMode.PROGRAM` and `OUTPUTFORMAT.LINES`, which it does not recognise. The new judge copies this at first, so marks do not change. Task 13 compares both ways on past submissions, and the user then decides.

## Left for later

Contest-first priority, how long to keep old submissions, alerts, and the question creation skill. The current rate limit, 4 submissions a minute, stays.
