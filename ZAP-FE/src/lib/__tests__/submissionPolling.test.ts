import test from "node:test";
import assert from "node:assert/strict";
import type { Submission } from "@/types/compiler";
import { submissionNotice } from "../submissionNotice.ts";
import { pollSubmission } from "../submissionPolling.ts";

const queued = { status: "QUEUED", mode: "SUBMIT" } as Submission;
const accepted = { status: "COMPLETED", verdict: "ACCEPTED", mode: "SUBMIT" } as Submission;
const apiError = (status: number) => Object.assign(new Error("API error"), { status });

/** Runs with a clock of its own. answers: what each call gives, the last one again and again. */
async function poll(answers: Array<Submission | Error>, callMs = 100, isActive = () => true) {
  let clock = 0;
  const starts: number[] = [];
  const updates: Submission[] = [];
  const outcome = await pollSubmission({
    get: async () => {
      starts.push(clock);
      clock += callMs;
      const answer = answers[Math.min(starts.length, answers.length) - 1];
      if (answer instanceof Error) throw answer;
      return answer;
    },
    onUpdate: (submission) => updates.push(submission),
    isActive,
    wait: async (ms) => { clock += ms; },
    now: () => clock,
  });
  return { outcome, starts, updates, clock };
}

test("asks every 5 seconds until there is a result", async () => {
  const { outcome, starts, updates } = await poll([queued, queued, accepted]);
  assert.deepEqual(outcome, { kind: "finished", submission: accepted });
  assert.deepEqual(starts, [0, 5000, 10_000]);
  assert.equal(updates.length, 3);
});

test("a slow call is not followed by a second one before it ends", async () => {
  const { starts } = await poll([queued, accepted], 7000);
  assert.deepEqual(starts, [0, 7000]);
});

test("stops asking after 5 minutes, and that is no failure", async () => {
  const { outcome, clock } = await poll([queued]);
  assert.deepEqual(outcome, { kind: "still-running" });
  assert.ok(clock >= 300_000 && clock < 310_000);
});

test("goes on when the connection, the API or the database is down for a moment", async () => {
  const { outcome } = await poll([new TypeError("Failed to fetch"), apiError(503), apiError(429), accepted]);
  assert.equal(outcome.kind, "finished");
  assert.equal((await poll([apiError(503)])).outcome.kind, "still-running");
});

test("a submission that does not exist is a failure at once", async () => {
  const { outcome, starts } = await poll([apiError(404)]);
  assert.equal(outcome.kind, "failed");
  assert.equal(starts.length, 1);
});

test("shows nothing any more after a cancel", async () => {
  let active = true;
  const result = await poll([queued], 100, () => { const now = active; active = false; return now; });
  assert.equal(result.outcome.kind, "stopped");
  assert.equal(result.updates.length, 0);
});

test("a submission that is tried again is no failure", () => {
  const retried = { ...queued, errorMessage: "Internal judge error. Trying again." };
  const notice = submissionNotice(retried, true);
  assert.equal(notice?.tone, "info");
  assert.match(notice!.text, /trying again automatically/);
  assert.equal(notice?.detail, undefined);
  assert.equal(submissionNotice(queued, true), null);
});

test("after the long wait a Submit is in the list, and a Run is not", () => {
  assert.match(submissionNotice(queued, false)!.text, /will appear in the Submissions list/);
  const run = submissionNotice({ ...queued, mode: "RUN" }, false)!.text;
  assert.match(run, /you can run it again/);
  assert.doesNotMatch(run, /Submissions/);
});

test("limits and system errors are explained", () => {
  const notice = (verdict: string, errorMessage?: string) =>
    submissionNotice({ status: "COMPLETED", mode: "SUBMIT", verdict, errorMessage } as Submission, false);
  assert.match(notice("MEMORY_LIMIT_EXCEEDED")!.text, /more memory/);
  assert.match(notice("OUTPUT_LIMIT_EXCEEDED")!.text, /printed more/);
  assert.match(notice("SYSTEM_ERROR", "System error, please submit again.")!.text, /on our side.*Please submit it again/);
  assert.equal(notice("SYSTEM_ERROR", "System error, please submit again.")!.detail, undefined);
  const broken = notice("SYSTEM_ERROR", "Question 'x' has no enabled test cases")!;
  assert.equal(broken.detail, "Question 'x' has no enabled test cases");
  assert.match(broken.text, /show the message below to your teacher/);
  assert.equal(notice("WRONG_ANSWER"), null);
});
