import test from "node:test";
import assert from "node:assert/strict";
import type { UserActivitySummary } from "../../services/activityApi.ts";
import type { Submission, SubmissionSummary } from "../../types/compiler.ts";
import { applySubmissionToActivity, mergeSubmissionIntoHistory } from "../submissionHistory.ts";

function makeSub(overrides: Partial<Submission> = {}): Submission {
  return {
    id: "sub-1",
    userId: "u-1",
    questionId: "two-sum",
    language: "python",
    mode: "SUBMIT",
    status: "COMPLETED",
    verdict: "ACCEPTED",
    tests: { total: 4, passed: 4, failed: 0 },
    createdAt: "2026-12-28T10:00:00Z",
    submittedAt: "2026-12-28T10:00:00Z",
    ...overrides,
  };
}

const existingHistory: SubmissionSummary[] = [
  {
    id: "old-1",
    userId: "u-1",
    questionId: "two-sum",
    language: "python",
    mode: "SUBMIT",
    status: "COMPLETED",
    verdict: "WRONG_ANSWER",
    tests: { total: 4, passed: 1, failed: 3 },
    createdAt: "2026-12-28T09:00:00Z",
    submittedAt: "2026-12-28T09:00:00Z",
  },
];

test("mergeSubmissionIntoHistory adds accepted, wrong, cancelled, and system error SUBMITs", () => {
  const accepted = mergeSubmissionIntoHistory(existingHistory, makeSub({ id: "s-ok", verdict: "ACCEPTED", createdAt: "2026-12-28T10:01:00Z", submittedAt: "2026-12-28T10:01:00Z" }));
  assert.deepEqual(accepted.map((s) => s.id), ["s-ok", "old-1"]);

  const wrong = mergeSubmissionIntoHistory(accepted, makeSub({ id: "s-wa", verdict: "WRONG_ANSWER", createdAt: "2026-12-28T10:02:00Z", submittedAt: "2026-12-28T10:02:00Z" }));
  assert.deepEqual(wrong.map((s) => s.id), ["s-wa", "s-ok", "old-1"]);

  const cancelled = mergeSubmissionIntoHistory(wrong, makeSub({ id: "s-cx", verdict: "CANCELLED", createdAt: "2026-12-28T10:03:00Z", submittedAt: "2026-12-28T10:03:00Z" }));
  assert.equal(cancelled[0].id, "s-cx");
  assert.equal(cancelled[0].verdict, "CANCELLED");

  const sysErr = mergeSubmissionIntoHistory(cancelled, makeSub({ id: "s-se", status: "FAILED", verdict: "SYSTEM_ERROR", createdAt: "2026-12-28T10:04:00Z", submittedAt: "2026-12-28T10:04:00Z" }));
  assert.equal(sysErr[0].id, "s-se");
  assert.equal(sysErr[0].verdict, "SYSTEM_ERROR");
  assert.equal(sysErr[0].status, "FAILED");
});

test("mergeSubmissionIntoHistory ignores RUNs and deduplicates by id", () => {
  const afterRun = mergeSubmissionIntoHistory(existingHistory, makeSub({ id: "run-1", mode: "RUN", verdict: "ACCEPTED" }));
  assert.deepEqual(afterRun, existingHistory);

  const updated = mergeSubmissionIntoHistory(existingHistory, makeSub({ id: "old-1", verdict: "ACCEPTED" }));
  assert.equal(updated.length, 1);
  assert.equal(updated[0].verdict, "ACCEPTED");
});

test("applySubmissionToActivity marks attempted/solved like the API and ignores contests", () => {
  const empty: UserActivitySummary = {
    userId: "u-1",
    totalSolved: 0,
    totalAttempted: 0,
    solvedQuestionIds: [],
    attemptedQuestionIds: [],
  };

  // Contest submission does nothing
  assert.equal(applySubmissionToActivity(empty, makeSub({ contestId: "c-1", verdict: "ACCEPTED" })), empty);

  // Wrong answer marks attempted only
  const afterWa = applySubmissionToActivity(empty, makeSub({ questionId: "q-b", verdict: "WRONG_ANSWER" }));
  assert.deepEqual(afterWa, {
    userId: "u-1",
    totalSolved: 0,
    totalAttempted: 1,
    solvedQuestionIds: [],
    attemptedQuestionIds: ["q-b"],
  });

  // Accepted RUN marks solved too (matching ActivityService.record_submission)
  const afterRunOk = applySubmissionToActivity(afterWa, makeSub({ questionId: "q-a", mode: "RUN", verdict: "ACCEPTED" }));
  assert.deepEqual(afterRunOk, {
    userId: "u-1",
    totalSolved: 1,
    totalAttempted: 2,
    solvedQuestionIds: ["q-a"],
    attemptedQuestionIds: ["q-a", "q-b"],
  });

  // Subsequent non-accepted submission keeps solved status
  const afterLaterWa = applySubmissionToActivity(afterRunOk, makeSub({ questionId: "q-a", verdict: "WRONG_ANSWER" }));
  assert.deepEqual(afterLaterWa, afterRunOk);
});
