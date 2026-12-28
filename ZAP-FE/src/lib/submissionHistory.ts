import type { UserActivitySummary } from "../services/activityApi.ts";
import type { Submission, SubmissionSummary } from "../types/compiler.ts";

export interface HistoryMergeContext {
  userId?: string;
  userEmail?: string;
  contestId?: string;
}

function timestampMs(item: { submittedAt?: string; createdAt?: string }): number {
  const raw = item.submittedAt || item.createdAt;
  if (!raw) return 0;
  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Adds a finished submission to the local Submissions tab list without refetching.
 * RUNs are excluded from the Submissions history. SUBMITs (accepted, wrong answer,
 * cancelled, system error, etc.) are prepended/replaced and sorted newest first.
 */
export function mergeSubmissionIntoHistory(
  history: readonly SubmissionSummary[],
  sub: Submission,
  context: HistoryMergeContext = {}
): SubmissionSummary[] {
  if (sub.mode !== "SUBMIT" || !sub.id) {
    return [...history];
  }
  const summary: SubmissionSummary = {
    id: sub.id,
    userId: sub.userId || context.userId || "",
    userEmail: sub.userEmail || context.userEmail,
    contestId: sub.contestId ?? context.contestId,
    questionId: sub.questionId,
    language: sub.language,
    mode: "SUBMIT",
    status: sub.status,
    verdict: sub.verdict,
    executionTimeMs: sub.executionTimeMs,
    memoryUsedBytes: sub.memoryUsedBytes,
    tests: sub.tests ?? { total: 0, passed: 0, failed: 0 },
    createdAt: sub.createdAt || new Date().toISOString(),
    submittedAt: sub.submittedAt || sub.createdAt,
    timeSpentSeconds: sub.timeSpentSeconds,
  };
  const next = [summary, ...history.filter((item) => item.id !== sub.id)];
  next.sort((a, b) => timestampMs(b) - timestampMs(a));
  return next;
}

/**
 * Updates the cached practice activity summary using the same rule as the API
 * (`ZAP-BE/app/activity/service.py`) and Go judge (`ZAP-JUDGE/internal/store/activity.go`):
 * - Contest submissions never affect practice activity.
 * - Both RUN and SUBMIT mark the question as attempted.
 * - ACCEPTED marks the question as solved (and stays solved on later non-accepted tries).
 */
export function applySubmissionToActivity(
  summary: UserActivitySummary | undefined,
  sub: Submission
): UserActivitySummary | undefined {
  if (!summary || sub.contestId || !sub.questionId) {
    return summary;
  }
  const attempted = new Set(summary.attemptedQuestionIds);
  const solved = new Set(summary.solvedQuestionIds);
  attempted.add(sub.questionId);
  if (sub.verdict === "ACCEPTED") {
    solved.add(sub.questionId);
  }
  const attemptedQuestionIds = Array.from(attempted).sort();
  const solvedQuestionIds = Array.from(solved).sort();
  return {
    ...summary,
    attemptedQuestionIds,
    solvedQuestionIds,
    totalAttempted: attemptedQuestionIds.length,
    totalSolved: solvedQuestionIds.length,
  };
}
