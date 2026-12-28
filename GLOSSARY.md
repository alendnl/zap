# ZAP

The words of the ZAP platform: practising, being assessed and running code. Use them in code, documents and answers.

## People

**Student**:
A person with an account who solves **Questions** and takes **Contests**, **Live quizzes** and **Attendance**.
_Avoid_: User (also covers admins), learner

**Candidate**:
A **Student** seen from the results of one **Contest**.
_Avoid_: Participant (used for **Live quizzes**)

**Admin**:
A person who may open the admin console: creates content, runs sessions and reads results. Teachers are admins; there is no separate faculty role.
_Avoid_: Faculty, teacher, moderator

## Content

**Question**:
A coding problem with a statement, limits, **Test cases** and a **Schema**.
_Avoid_: Problem (fine on the website, not in code), challenge

**MCQ**:
A multiple choice question of the question bank, used in **Contests**. Not a **Question**, and not part of a **Live quiz**.
_Avoid_: Quiz question

**Test case**:
One input of a **Question** with its expected output. A **Public test** is shown to students. A **Hidden test** is secret, and only hidden tests give **Contest** marks.
_Avoid_: Sample, private test

**Big test**:
A **Test case** too large to keep inside its **Question**, so it is kept in file storage.
_Avoid_: Stored test, external test

**Schema**:
The description of a **Question**'s function: its name, parameters, return type and how answers are compared.
_Avoid_: Signature, driver config

**Limits**:
The time, memory and output that one **Test case** may use, set for each language.
_Avoid_: Constraints (those are the input ranges in the statement)

## Running code

**Run**:
Trying code on the **Public tests** or on the student's own input. It never counts for marks.
_Avoid_: Test run, dry run

**Submit**:
Sending code to be judged on all **Test cases**. It counts for practice progress and **Contest** marks.
_Avoid_: Final run

**Submission**:
The record of one **Run** or one **Submit**. Say "a Submit" when a Run is not meant.
_Avoid_: Attempt, job

**Verdict**:
The outcome of a finished **Submission**, such as accepted, wrong answer or time limit exceeded.
_Avoid_: Status (that is the stage: queued, running, completed, failed), result

**System error**:
The **Verdict** when the platform failed, not the student's code. It gives no marks and takes none away.
_Avoid_: Internal error, crash

**Judge**:
The service that runs and checks **Submissions**. Also called "the new judge" in older texts.
_Avoid_: Compiler, engine, runner

**Executor**:
The old service that did the work of the **Judge**. Now only the fallback.
_Avoid_: Using this word for the **Judge**

**Playground**:
The page where anyone can run a program with its own input, without a **Question**. Its runs are not saved.
_Avoid_: Vanilla compiler, sandbox

**Sandbox**:
The closed environment in which the **Judge** runs one untrusted program.
_Avoid_: Playground, container

**Wrapper**:
The code that the **Judge** adds around a student's function, so that it reads the input and prints the answer.
_Avoid_: Harness (in talk; the code folders keep that name), driver

**Claim**:
A machine's temporary right to judge one **Submission**, so that no other machine judges it too.
_Avoid_: Lock, lease (fine inside the code)

## Contests

**Contest**:
A timed assessment with **MCQs**, **Questions** or both.
_Avoid_: Test, exam, assessment

**Attempt**:
One **Student**'s run through one **Contest**, from start to finish. Stored as a contest session.
_Avoid_: Submission, contest submission

**Finish**:
The end of an **Attempt**, by the student or because the time is over. After it nothing more is accepted.
_Avoid_: Submit (that is for code)

**Late result**:
The result of a **Submit** that was accepted before the **Finish** and judged after it. It still counts.
_Avoid_: Late submission

**Proctoring**:
Watching an **Attempt** for tab switches, copy and paste, and leaving full screen. It records and warns; it does not change marks.
_Avoid_: Anti-cheat

**Pool**:
The coding **Questions** from which a **Contest** can draw at random.
_Avoid_: Question bank (that is all of them)

## Other activities

**Live quiz**:
A quiz that an **Admin** leads question by question while everyone answers at the same time. Faster correct answers earn more points.
_Avoid_: MCQ test, contest

**Participant**:
A **Student** who has joined a **Live quiz**. The code says player.
_Avoid_: Candidate

**Host**:
The **Admin** who leads a **Live quiz**.
_Avoid_: Moderator, quiz master

**Lobby**:
The time of a **Live quiz** before its first question, when **Participants** join and wait. The website says "waiting room".
_Avoid_: Draft

**Attendance session**:
One class for which an **Admin** shows a **Rolling QR**.
_Avoid_: Contest session, lecture

**Rolling QR**:
A QR code that changes every few seconds, so a photo of it soon stops working.
_Avoid_: Static QR

**Activity**:
A **Student**'s practice record: solved and tried **Questions** and the latest **Submissions**. Contests are not part of it.
_Avoid_: History, progress

## Operating

**Environment**:
Which database a request uses: **production** (live data) or **lower** (test data, called `qa` in the code).
_Avoid_: Staging, dev

**Switch**:
A setting that turns a part on or off on the live site without new code, such as which engine judges.
_Avoid_: Toggle, flag

**Scaling profile**:
A named set of machine sizes and counts: **normal** for daily use, **contest** for many students at once.
_Avoid_: Mode, tier
