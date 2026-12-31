# New judge design: decision checklist

Started 27 December 2026. We are designing from scratch, for any language, not patching the current judge. We decide every topic before building.

Background: research (kept outside the repository). Tick a topic only when it is decided, and record the decision and reason under it.

## Part A: Ground rules
- [ ] 1. **Goals and limits:** which languages, peak load, acceptable wait, monthly budget, how much upkeep.

## Part B: Running one submission
- [x] 2. **Sandbox and security:** how untrusted code is isolated (network, files, processes, output), for compile and run.
  - **Agreed on the call, 27 December 2026.** For every test: no network, no other files, a memory limit, a process limit, an output limit, and everything killed afterwards.
  - How: Linux isolation started from Go. Each test gets its own network, file view and process space. Ending that process space kills everything the test started. The same steps worked in our Python test on Cloud Run's second generation environment (section 17 of the research).
  - To finish while building: one memory limit for the whole test, not for each process.
  - Each test starts a fresh process, so its memory is always cleared. For Java this costs about 0.08 to 0.13 s a test, which is accepted.
- [ ] 3. **Languages and compile:** which versions, how a new language is added, compile limits and caching.
  - Agreed 27 December 2026: keep the current five languages (Java, Python, C++, C, JavaScript). No extra ones for now.
  - Still open: versions, compile limits and faster C++ compiling.
  - Measured on a 1 CPU function, 27 December 2026 (5 to 6 runs for each compile figure): starting one near-empty test takes Java 78 ms, Python 22 ms, C++ 7 ms. Compiling on an already running machine takes Java 0.6 s, Python 0.04 s, C++ 5.0 s. The first Java compile on a new machine takes 1.4 s.
- [x] 4. **Running the tests:** one program or many, and clean memory between tests.
  - **Decided 27 December 2026: Design 1.** One function with 1 CPU per submission. Compile once, then run the tests one after another, each in its own clean, isolated process.
  - **Why:** simplest and cheapest, and a typical wait of about 2.3 s on real submissions.
  - **Kept for later:** [Design 2, two at a time](judge-design-2-two-at-a-time.md). Build the runner with a setting for tests at once.
- [x] 5. **Time and memory limits:** what we measure, limits per language, fair timing.
  - **Defaults for new questions, agreed on the call, 27 December 2026:** time 1 second per test for every language. Memory 256 MB for C, C++ and Python, and 512 MB for Java and JavaScript. Each question can override both for each language.
  - **Existing questions:** copy the current time and memory values to all five languages, in a new `languageLimits` field. `executionLimits` stays as it is. Done 27 December 2026: 379 questions in the live database and 36 in the lower one. JavaScript's key is `node`.
  - **Code for `languageLimits`:** the judge and the API use it (tasks 4 and 8 of the build plan), the admin form follows in task 9. Until the new API is live, changing a limit in the admin screen updates only the old field, so copy the values again as described in task 14. The judge should fall back to `executionLimits` when the field is missing.
  - Agreed so far: time is used only to tell efficient code from slow code, never to rank students. Limits are set per question and language. Heavier time-limit tests are coming.
  - Open: the user suggested a cap of about 500 ms per test. On accepted Submits from 12 to 27 December, 23.9% of Java and 2.4% of Python had at least one test above 500 ms (above 1 s: 1.0% and 0.3%; above 2 s: none). Those times come from today's crowded judge.
  - **Decided by the user, 27 December 2026:** each question has a separate time limit for each language. Today `executionLimits.timeMs` is one number for all languages (2,000 ms by default), so the schema needs a new field. Questions without it keep using `timeMs`.
  - Direction from the user, 27 December 2026: set the limit when the question is created, by running the efficient solution and the brute force solution in each language.

## Part C: Problems and verdicts
- [x] 6. **Problem format:** function or full program, and how driver code is generated for each language.
  - Agreed 27 December 2026: rewrite today's wrapper code (about 2,300 lines of Python) in Go.
  - **Decided 27 December 2026** (the user left the choice to Claude): build the wrapper on every submission, as today. One fix then reaches every question, and old questions need no extra step.
  - When a question is created, run a correct solution through the judge in each language, to catch a bad wrapper before students see it.
  - While building: run the same questions through the old Python wrapper and the new Go one, and compare the results.
- [x] 7. **Test data:** where hidden tests live, how workers get and cache them, versioning.
  - **Decided 27 December 2026:** small tests stay inside the question. Big tests go to Google Cloud Storage in Mumbai, with a reference saved in the question.
  - **Cap: 32,000 characters per test** (input plus expected output). Decided by the user, 27 December 2026. Keep it in one shared config value, so it can change later.
  - **Saving a question** (create, edit, upload): the backend checks the size of each test and stores it in the right place.
  - **Reading a test** (judge and admin console): one shared function follows the reference and returns the full test. Students still never see hidden tests.
  - **Why 32,000:** normal and edge case tests fit under it, so only tests made to catch slow code go to file storage. 15 tests at the cap are about 480 KB, or about 0.04 s at an assumed 100 Mbit/s. This is calculated, not measured; check it when the judge is built.
  - It also protects the free MongoDB plan, which slows down after [10 GB of transfer in 7 days](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/).
  - The judge should download big tests while the code compiles, and several at the same time, to hide most of the wait.
  - Changes needed: question save and read code, and the admin console. Existing tests are placeholders, so they did not decide the cap.
  - Suggested: the admin screen shows only the start of a big test, with a button to download the full file, so it does not freeze.
  - Later: whether a machine keeps downloaded tests for the next submission, and how old test files are cleaned up after an edit.
- [x] 8. **Checking answers:** exact, float tolerance, many valid answers; which verdicts exist and what the student sees.
  - **Decided by the user, 27 December 2026:** a failed test does not stop the submission. Marks depend on how many tests pass, so the judge goes on to the next test.
  - **Timeouts, decided by the user, 27 December 2026:** the timer starts when a test starts. When it reaches the limit for that language, the judge kills the code, marks the test "Time Limit Exceeded" and moves to the next test. Every test always runs.
  - Accepted cost: slow code can take the time limit multiplied by the number of tests, such as 10 tests at 2 s = 20 s. The website and the Cloud Tasks deadline must allow for this.
  - Check while building: comparison modes (exact, any order, decimals) carry over from today's judge.

## Part D: The pipeline
- [x] 9. **Queue:** which technology, push or pull, Run against Submit and contest against practice priority.
  - **Decided 27 December 2026:** keep Google Cloud Tasks. It calls the new judge directly, with no extra service in between. The task carries the submission id; the judge reads the code and tests, compiles if needed, runs the tests, saves the result and finishes.
  - Later: how many jobs run at once (today 10 at once, 5 new ones a second), and whether contests go before practice.
- [x] 10. **Failures:** retries, stuck submissions, duplicates, rejudging.
  - **Agreed on the call, 27 December 2026:** (1) if the machine dies, try again, up to 3 tries in total; (2) if all 3 fail, show "System error, please submit again" and do not count it against the student; (3) if the same submission arrives twice, only one machine runs it. Wrong answers, crashes and timeouts in student code are final and never retried.
  - **No separate clean-up job** (user's decision). Too much extra complexity.
  - **Decided by the user, 27 December 2026:** no dead letter queue. After the 3rd failure, one database update marks the submission as a system error, and the student sees the message on the next check. How: the 4th call from Cloud Tasks does not run the code. It only marks the submission as failed. Cloud Tasks deletes a task after its last try and its documentation shows no "on failure" call, so this must be one more normal try.
  - Detail: the judge saves its own count of tries in the database when it starts. It does not rely on the Cloud Tasks retry number, because [that also counts calls that never reached the judge](https://docs.cloud.google.com/tasks/docs/creating-http-target-tasks), for example when all machines are busy. The queue therefore allows more than 4 calls.
  - Small backup without a job: when the student's page asks for a result that is far too old, the API marks it as failed.
  - **Why submissions got stuck** (traced 27 December 2026): the database failed during the 10 December contest. All three tries ran within minutes, while it was still failing, and saving the "failed" status needs the same database. 64 were found from that day: 52 running, 12 queued. Very large tests overloading the database is the likely reason, not proven.
  - **Changes this needs in the rules above:**
    - If the database does not answer, the judge has not started, so that call does not count as one of the 3 tries. Cloud Tasks calls again later, with longer waits between calls.
    - A call that finds the submission still locked by another machine does not count as a try either.
    - If the code ran but saving the result failed, the judge keeps trying to save it, without running the code again.
    - The final "mark as failed" call is also repeated until the database is back.
    - A submission that was saved but never reached the queue has no task, so only the check on the student's page can catch it.
    - Log the submission id and the try number on every call.
- [x] 11. **Results to the browser:** polling or push.
  - **Decided by the user, 27 December 2026:** the website keeps polling for the result. How often it asks can be tuned while building (today every 5 seconds).
- [ ] 12. **Data and storage:** which database, what we keep and for how long.
- [ ] 13. **Abuse and contest rules:** rate limits, queue cap, pretests against full tests.

## Part E: Running it
- [x] 14. **Language of the judge itself:** Go, Rust, Python or other.
  - **Decided 27 December 2026: Go.** It loads fast, ships as one file and is good at starting and isolating other programs. Go itself is not measured yet; check it in the first build step. Background: section 21 of the research.
- [x] 15. **Cloud and servers:** where it runs, scaling, contest warm-up, cost.
  - Working direction: functions that start on demand and stop when idle, not servers kept warm.
  - **Decided 27 December 2026:** a Cloud Run service with our own container, one submission per machine, and no machines when idle. The judge needs Java, C++ and Python together, so it needs its own container.
- [ ] 16. **Watching and testing:** logs, alerts, load tests, security tests.

## Part F: Building it
- [ ] 17. **Build order and switch-over:** what is built first and how we move off the current judge.
  - **Agreed on the call, 27 December 2026:** a setting chooses the old or the new judge. When the code is complete, it is turned on for everyone and we go live. The old executor stays for a while as a fallback, then its code is removed. Tasks run one at a time, never in parallel.
  - Written up in [the build plan](judge-build-plan.md), waiting for the user's approval.

## Parked for later
- **Question creation skill** (user's idea, 27 December 2026). A detailed, multi-step skill that writes the question, creates large inputs, and runs an optimal, a less optimal and a brute force solution in each language. It then picks a time limit that passes the good solutions and fails the brute force one. It would work alongside the current `zap-question-author` skill. Plan it after the judge design is done. Built 31 December 2026 into `zap-question-author` itself (its script `scripts/measure_limits.py`): optimal and brute force in each language, at most 1 second in every language (decided by the user that day).
