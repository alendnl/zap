"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "@/components/ui/ToastProvider";
import { cn } from "@/lib/cn";
import { finishContest, localDeadline } from "@/lib/contestFinish";
import { contestApi } from "@/services/contestApi";
import type { Submission, SubmissionMode } from "@/services/submissionsApi";
import type {
  CodingProblemState, Contest, ContestClock, ContestCodingQuestion, ContestMCQQuestion, ContestStartResponse, ContestSubmitResponse,
} from "@/types/contest";
import { ContestArenaHeader } from "./ContestArenaHeader";
import { ContestCodingPanel } from "./ContestCodingPanel";
import { ContestGroundRulesGate } from "./ContestGroundRulesGate";
import { ContestMcqPanel } from "./ContestMcqPanel";
import { ContestOverlays } from "./ContestOverlays";
import { ContestResultWait } from "./ContestResultWait";
import { ContestScorecard } from "./ContestScorecard";
import { ContestSubmitModal } from "./ContestSubmitModal";
import { useContestProctoring } from "./hooks/useContestProctoring";
import { useContestSessionSync } from "./hooks/useContestSessionSync";
import { useContestTimer } from "./hooks/useContestTimer";
import { useMarksUpdate } from "./hooks/useMarksUpdate";
import { useOpenSubmits } from "./hooks/useOpenSubmits";

export interface ContestArenaProps {
  contest: Contest;
  mcqQuestions: ContestMCQQuestion[];
  codingQuestions: ContestCodingQuestion[];
  studentId: string;
  studentEmail: string;
  studentName?: string;
  initialSession?: ContestStartResponse;
  onExit: () => void;
}

function clockOf(session?: ContestStartResponse): ContestClock | null {
  if (!session?.endsAt || !session.serverNow) return null;
  return { endsAt: session.endsAt, serverNow: session.serverNow, receivedAt: session.receivedAt ?? Date.now() };
}

function buildUpdatedCodingState(existing: CodingProblemState | undefined, sub: Submission): CodingProblemState {
  const base = existing || { code: {}, lastLanguage: sub.language, status: "ATTEMPTED" };
  const isAccepted = sub.verdict === "ACCEPTED";
  const hasTestResults = (sub.testResults?.length ?? 0) > 0;
  const hiddenResults = (sub.testResults || []).filter(
    (tr) => String(tr.visibility || "").toUpperCase() === "HIDDEN"
  );
  // Score only against hidden test cases when per-case results are available
  const total = hasTestResults ? hiddenResults.length : (sub.tests?.total || 0);
  const passed = hasTestResults
    ? hiddenResults.filter((tr) => tr.passed).length
    : (sub.tests?.passed || 0);
  const currentPct = total > 0 ? Math.round((passed / total) * 1000) / 10 : (!hasTestResults && isAccepted) ? 100 : 0;
  const prevPct = base.passPercentage ?? 0;
  const isBetter = currentPct >= prevPct;
  const submittedAt = sub.submittedAt || sub.createdAt || new Date().toISOString();
  return {
    ...base,
    lastSubmissionId: isBetter ? sub.id : base.lastSubmissionId || sub.id,
    bestVerdict: isAccepted ? "ACCEPTED" : base.bestVerdict === "ACCEPTED" ? "ACCEPTED" : sub.verdict,
    status: isAccepted || base.status === "ACCEPTED" ? "ACCEPTED" : "SUBMITTED",
    passedTestCases: isBetter ? passed : base.passedTestCases ?? passed,
    totalTestCases: isBetter ? total : base.totalTestCases ?? total,
    passPercentage: Math.max(prevPct, currentPct),
    submittedAt,
  };
}

export function ContestArena({
  contest, mcqQuestions, codingQuestions, studentId, studentEmail, studentName, initialSession, onExit,
}: ContestArenaProps) {
  const toast = useToast();
  const [submissionResult, setSubmissionResult] = useState<ContestSubmitResponse | null>(() =>
    initialSession?.alreadySubmitted && initialSession?.submission ? initialSession.submission : null
  );
  const [activeSection, setActiveSection] = useState<"mcq" | "coding">(mcqQuestions.length > 0 ? "mcq" : "coding");
  const [currentMcqIdx, setCurrentMcqIdx] = useState(0);
  const [currentCodingIdx, setCurrentCodingIdx] = useState(0);
  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [finishedHere, setFinishedHere] = useState(false);
  const [finishRetries, setFinishRetries] = useState(0);
  const [finishError, setFinishError] = useState<string | null>(null);
  const [clock, setClock] = useState(() => clockOf(initialSession));

  const timeSpentRef = useRef<number>(initialSession?.timeSpentSeconds ?? 0);
  const isFinishingRef = useRef(false);

  const updateClock = useCallback((next: ContestClock) => {
    // Every answer of the server is a little different. The clock must not jump because of that.
    setClock((prev) => (prev && Math.abs(localDeadline(prev) - localDeadline(next)) < 1_500 ? prev : next));
  }, []);

  const timer = useContestTimer({
    durationMinutes: contest.durationMinutes, startedAt: initialSession?.startedAt, serverNow: initialSession?.serverNow,
    receivedAt: initialSession?.receivedAt, initialTimeSpentSeconds: initialSession?.timeSpentSeconds, clock,
    disabled: Boolean(submissionResult),
  });
  timeSpentRef.current = timer.timeSpent;

  const sessionSync = useContestSessionSync({
    contestIdOrSlug: contest.id || contest.slug, contestId: contest.id, studentId, studentEmail, studentName,
    codingQuestions, initialSession, isSubmitted: Boolean(submissionResult), getTimeSpent: () => timeSpentRef.current,
    onSessionFinalized: (sub) => { if (sub) void showResult(sub); else void finish(true); },
    onClock: updateClock,
  });
  const openSubmits = useOpenSubmits({
    storageKey: `zap.contest.${contest.id}.${studentId}.open`, disabled: Boolean(submissionResult) || isSubmitting,
    editorKey: `${activeSection}.${currentCodingIdx}`, onFinished: (sub) => handleCodingSubmissionComplete(sub),
  });
  const closeOpenSubmit = openSubmits.close;
  const marks = useMarksUpdate(submissionResult, setSubmissionResult);

  const proctoring = useContestProctoring({
    contest, initialSession, isSubmitted: Boolean(submissionResult), isSubmitting,
    isTimeUp: timer.isTimeUp, onSyncProctoringDelta: sessionSync.syncProctoringDelta,
  });

  useEffect(() => {
    if (!submissionResult && proctoring.hasEnteredFullscreen) sessionSync.runInitialSync();
  }, [proctoring.hasEnteredFullscreen, sessionSync, submissionResult]);

  const showResult = async (result: ContestSubmitResponse) => {
    sessionSync.clearCache();
    openSubmits.clear();
    await proctoring.exitFullscreenSafely();
    setFinishedHere(true);
    setSubmissionResult(result);
    setSubmitModalOpen(false);
  };

  const finish = async (isTimeUp: boolean) => {
    if (isFinishingRef.current || submissionResult) return;
    isFinishingRef.current = true;
    setIsSubmitting(true);
    setFinishRetries(0);
    setFinishError(null);
    openSubmits.setFinishing(true);
    const idOrSlug = contest.id || contest.slug;
    const student = { studentId, studentEmail, studentName };
    const work = () => {
      const { mcqAnswers, mcqSubmittedAt, codingState, proctoring: telemetry } = sessionSync.snapshotRef.current;
      return { mcqAnswers, mcqSubmittedAt, codingState, proctoring: telemetry, timeSpentSeconds: timeSpentRef.current };
    };
    // Flush queued MCQ/review/code changes (including clears) even when no coding submit is in flight.
    if (sessionSync.hasPending()) {
      await Promise.race([
        sessionSync.flushQueue(),
        new Promise((resolve) => { setTimeout(resolve, isTimeUp ? 3_000 : 10_000); }),
      ]);
    }
    const outcome = await finishContest({
      sending: openSubmits.sending(),
      save: async () => {
        await sessionSync.flushQueue();
        return contestApi.sync(idOrSlug, { ...student, ...work(), isDelta: false });
      },
      finish: () => contestApi.submit(idOrSlug, {
        ...student, ...work(), codingSubmissions: sessionSync.snapshotRef.current.codingSubmissions,
        isAutoSubmitted: isTimeUp, onlyIfEnded: isTimeUp,
      }),
      isTimeUp,
      onRetry: () => setFinishRetries((n) => n + 1),
      wait: (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }),
    });
    openSubmits.setFinishing(false);
    isFinishingRef.current = false;
    if (outcome.kind === "finished") await showResult(outcome.result);
    else if (outcome.kind === "not-ended") setClock(outcome.clock);
    else {
      const message = outcome.error instanceof Error ? outcome.error.message : "";
      const { status } = (outcome.error ?? {}) as { status?: number };
      const refused = status !== undefined && status < 500;
      if (isTimeUp) setFinishError(message || "Unknown error.");
      else toast.error(
        "Your contest is not finished yet",
        refused ? message : "We could not reach the server. Your answers are still here. Please check your internet connection and press the button again."
      );
    }
    setIsSubmitting(false);
  };

  // Also after a finish with the button that did not work.
  const mustFinish = timer.isTimeUp && !submissionResult && !isSubmitting && !finishError;
  const finishRef = useRef(finish);
  finishRef.current = finish;
  useEffect(() => { if (mustFinish) void finishRef.current(true); }, [mustFinish]);

  const handleSelectOption = useCallback((questionId: string, optionId: string) => {
    if (timer.isTimeUp || isSubmitting) return;
    sessionSync.syncMcqDelta(
      { ...sessionSync.mcqAnswers, [questionId]: optionId },
      { questionId, selectedOptionId: optionId, submittedAt: new Date().toISOString() }
    );
  }, [isSubmitting, sessionSync, timer.isTimeUp]);

  const handleClearOption = useCallback((questionId: string) => {
    if (timer.isTimeUp || isSubmitting) return;
    const next = { ...sessionSync.mcqAnswers };
    delete next[questionId];
    sessionSync.syncMcqDelta(next, { questionId, selectedOptionId: null });
  }, [isSubmitting, sessionSync, timer.isTimeUp]);

  const handleToggleReview = useCallback((questionId: string) => {
    if (timer.isTimeUp || isSubmitting) return;
    const next = new Set(sessionSync.reviewedQuestionIds);
    const isReviewed = !next.has(questionId);
    if (isReviewed) next.add(questionId); else next.delete(questionId);
    sessionSync.syncReviewDelta(next, { questionId, isReviewed });
  }, [isSubmitting, sessionSync, timer.isTimeUp]);

  const handleCodingCodeChange = useCallback((lang: string, newCode: string) => {
    if (timer.isTimeUp || isSubmitting) return;
    const q = codingQuestions[currentCodingIdx];
    if (!q) return;
    sessionSync.updateCodingDraft((prev) => {
      const existing = prev[q.id] || { code: {}, lastLanguage: lang, status: "UNATTEMPTED" };
      return {
        ...prev,
        [q.id]: { ...existing, lastLanguage: lang, code: { ...existing.code, [lang]: newCode }, status: existing.status === "UNATTEMPTED" ? "ATTEMPTED" : existing.status },
      };
    });
  }, [codingQuestions, currentCodingIdx, isSubmitting, sessionSync, timer.isTimeUp]);

  const handleCodingExecute = useCallback((mode: SubmissionMode, language: string, code: string, submittedAt?: string, spent?: number) => {
    if (timer.isTimeUp || isSubmitting) return;
    const q = codingQuestions[currentCodingIdx];
    if (!q) return;
    const existingStatus = sessionSync.snapshotRef.current.codingState[q.id]?.status;
    const nextStatus = existingStatus === "ACCEPTED" || existingStatus === "SUBMITTED" ? existingStatus : "ATTEMPTED";
    sessionSync.syncCodingDelta({
      questionId: q.id, language, code, lastLanguage: language, status: nextStatus,
      submittedAt: submittedAt || new Date().toISOString(), timeSpentSeconds: spent ?? timeSpentRef.current,
    });
    if (mode === "SUBMIT") {
      void sessionSync.flushQueue();
    }
  }, [codingQuestions, currentCodingIdx, isSubmitting, sessionSync, timer.isTimeUp]);

  const handleCodingSubmissionComplete = useCallback((sub: Submission) => {
    if (timer.isTimeUp || isSubmitting) return;
    closeOpenSubmit(sub.id);
    if (sub.mode !== "SUBMIT" || sub.verdict === "CANCELLED") return;
    // Not the question on screen: the student may have moved on.
    const q = codingQuestions.find((item) => item.id === sub.questionId);
    if (!q || !sub.id) return;
    sessionSync.setCodingSubmissions((prev) => ({ ...prev, [q.id]: sub.id }));
    sessionSync.updateCodingDraft((prev) => {
      const updated = buildUpdatedCodingState(prev[q.id], sub);
      sessionSync.syncCodingDelta({
        questionId: q.id, language: sub.language, code: updated.code?.[sub.language] || "", lastLanguage: sub.language,
        status: updated.status, lastSubmissionId: updated.lastSubmissionId, bestVerdict: updated.bestVerdict,
        passedTestCases: updated.passedTestCases, totalTestCases: updated.totalTestCases, passPercentage: updated.passPercentage,
        submittedAt: updated.submittedAt,
      });
      return { ...prev, [q.id]: updated };
    });
  }, [closeOpenSubmit, codingQuestions, isSubmitting, sessionSync, timer.isTimeUp]);

  if (submissionResult && finishedHere && marks.isWaiting) return <ContestResultWait />;

  if (submissionResult) {
    return (
      <ContestScorecard
        contest={contest}
        result={submissionResult}
        proctoringFallback={sessionSync.proctoring}
        studentLabel={studentName || studentEmail}
        codingQuestions={codingQuestions}
        codingState={initialSession?.codingState || submissionResult.codingState}
        codingQuestionPool={initialSession?.codingQuestionPool}
        onExit={onExit}
      />
    );
  }

  if (!proctoring.hasEnteredFullscreen) {
    return <ContestGroundRulesGate contest={contest} proctoringConfig={proctoring.proctoringConfig} isTimeUp={timer.isTimeUp} onStart={() => void proctoring.enterFullscreenAndStart()} onExit={onExit} />;
  }

  const mcqAnsweredCount = Object.keys(sessionSync.mcqAnswers).length;
  const codingAcceptedCount = Object.values(sessionSync.codingState).filter((s) => s.status === "ACCEPTED").length;

  return (
    <div className={cn(activeSection === "coding" ? "h-screen overflow-hidden" : "min-h-screen", "bg-[var(--bg)] text-[var(--ink)] flex flex-col", proctoring.proctoringConfig.copyPasteInterceptionEnabled && "select-none")}>
      <ContestOverlays
        isTimeUp={timer.isTimeUp} isSubmitted={Boolean(submissionResult)}
        finishRetries={finishRetries} finishError={finishError} onRetryFinish={() => setFinishError(null)} onExit={onExit}
        fullscreenExitEnabled={proctoring.proctoringConfig.fullscreenExitEnabled} isFullscreen={proctoring.isFullscreen}
        fullscreenExitCount={sessionSync.proctoring.fullscreenExitCount} onResumeFullscreen={() => void proctoring.resumeFullscreen()}
        warningToast={proctoring.warningToast} onDismissToast={proctoring.dismissWarningToast}
      />
      <ContestArenaHeader
        title={contest.title} activeSection={activeSection} onSectionChange={setActiveSection}
        mcqTotal={mcqQuestions.length} mcqAnswered={mcqAnsweredCount} codingTotal={codingQuestions.length}
        codingAccepted={codingAcceptedCount} secondsRemaining={timer.secondsRemaining}
        isTimeUp={timer.isTimeUp} isSubmitting={isSubmitting} onOpenSubmit={() => setSubmitModalOpen(true)}
      />
      {sessionSync.saveStatus === "retrying" && (
        <div role="status" className="bg-[var(--medium-bg)] border-b border-[var(--medium)]/30 px-4 py-1.5 text-center text-xs font-medium text-[var(--medium)]">
          Not saved yet, trying again
        </div>
      )}
      {activeSection === "mcq" ? (
        <ContestMcqPanel
          questions={mcqQuestions} currentIdx={currentMcqIdx} onSelectIdx={setCurrentMcqIdx}
          answers={sessionSync.mcqAnswers} reviewedIds={sessionSync.reviewedQuestionIds}
          onSelectOption={handleSelectOption} onClearOption={handleClearOption} onToggleReview={handleToggleReview}
          hasCoding={codingQuestions.length > 0} onProceedToCoding={() => setActiveSection("coding")} disabled={timer.isTimeUp || isSubmitting}
        />
      ) : (
        <ContestCodingPanel
          contestId={contest.id} questions={codingQuestions} currentIdx={currentCodingIdx} onSelectIdx={setCurrentCodingIdx}
          codingState={sessionSync.codingState} onCodeChange={handleCodingCodeChange} onExecute={handleCodingExecute} onSend={openSubmits.onSend}
          onSubmissionComplete={handleCodingSubmissionComplete} preventCopyPaste={proctoring.proctoringConfig.copyPasteInterceptionEnabled}
          enableOnScreenKeyboard={Boolean(proctoring.proctoringConfig.onScreenKeyboardEnabled)}
          enableSyntaxHelper={Boolean(proctoring.proctoringConfig.syntaxHelperEnabled)}
          onBackToMcq={mcqQuestions.length > 0 ? () => setActiveSection("mcq") : undefined}
        />
      )}
      <ContestSubmitModal
        open={submitModalOpen} onClose={() => setSubmitModalOpen(false)} onConfirm={() => void finish(false)}
        isSubmitting={isSubmitting} mcqTotal={mcqQuestions.length} mcqAnswered={mcqAnsweredCount}
        mcqReviewCount={sessionSync.reviewedQuestionIds.size} codingTotal={codingQuestions.length}
        codingSolved={codingAcceptedCount} secondsRemaining={timer.secondsRemaining}
      />
    </div>
  );
}
