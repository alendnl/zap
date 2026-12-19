"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "@/components/ui/ToastProvider";
import { cn } from "@/lib/cn";
import { contestApi } from "@/services/contestApi";
import type { Submission, SubmissionMode } from "@/services/submissionsApi";
import type {
  CodingProblemState, Contest, ContestCodingQuestion, ContestMCQQuestion, ContestStartResponse, ContestSubmitResponse,
} from "@/types/contest";
import { ContestArenaHeader } from "./ContestArenaHeader";
import { ContestCodingPanel } from "./ContestCodingPanel";
import { ContestGroundRulesGate } from "./ContestGroundRulesGate";
import { ContestMcqPanel } from "./ContestMcqPanel";
import { ContestOverlays } from "./ContestOverlays";
import { ContestScorecard } from "./ContestScorecard";
import { ContestSubmitModal } from "./ContestSubmitModal";
import { useContestProctoring } from "./hooks/useContestProctoring";
import { useContestSessionSync } from "./hooks/useContestSessionSync";
import { useContestTimer } from "./hooks/useContestTimer";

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

  const timeSpentRef = useRef<number>(initialSession?.timeSpentSeconds ?? 0);
  const autoSubmitTriggeredRef = useRef(false);
  const submitFnRef = useRef<(isAuto: boolean) => Promise<void>>(async () => {});

  const handleAutoSubmit = useCallback(() => {
    if (autoSubmitTriggeredRef.current || submissionResult) return;
    autoSubmitTriggeredRef.current = true;
    void submitFnRef.current(true);
  }, [submissionResult]);

  const timer = useContestTimer({
    durationMinutes: contest.durationMinutes, startedAt: initialSession?.startedAt, serverNow: initialSession?.serverNow,
    initialTimeSpentSeconds: initialSession?.timeSpentSeconds, disabled: Boolean(submissionResult), onTimeUp: handleAutoSubmit,
  });
  timeSpentRef.current = timer.timeSpent;

  const sessionSync = useContestSessionSync({
    contestIdOrSlug: contest.id || contest.slug, contestId: contest.id, studentId, studentEmail, studentName,
    codingQuestions, initialSession, isSubmitted: Boolean(submissionResult), getTimeSpent: () => timeSpentRef.current,
    onSessionFinalized: (sub) => { if (sub) setSubmissionResult(sub); else handleAutoSubmit(); },
  });

  const proctoring = useContestProctoring({
    contest, initialSession, isSubmitted: Boolean(submissionResult), isSubmitting,
    isTimeUp: timer.isTimeUp, onSyncProctoringDelta: sessionSync.syncProctoringDelta,
  });

  useEffect(() => {
    if (!submissionResult && proctoring.hasEnteredFullscreen) sessionSync.runInitialSync();
  }, [proctoring.hasEnteredFullscreen, sessionSync, submissionResult]);

  const totalSeconds = Math.max(1, (contest.durationMinutes || 90) * 60);

  const handleConfirmSubmit = useCallback(async (isAuto = false) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      const snap = sessionSync.snapshotRef.current;
      const res = await contestApi.submit(contest.id || contest.slug, {
        studentId, studentEmail, studentName, mcqAnswers: snap.mcqAnswers, mcqSubmittedAt: snap.mcqSubmittedAt,
        codingSubmissions: snap.codingSubmissions, codingState: snap.codingState, proctoring: snap.proctoring,
        timeSpentSeconds: isAuto ? totalSeconds : timeSpentRef.current, isAutoSubmitted: isAuto,
      });
      sessionSync.clearCache();
      await proctoring.exitFullscreenSafely();
      setSubmissionResult(res);
      setSubmitModalOpen(false);
    } catch (err: unknown) {
      if (isAuto) {
        try {
          const sess = await contestApi.start(contest.id || contest.slug, studentId, studentEmail, studentName);
          if (sess?.submission) { sessionSync.clearCache(); await proctoring.exitFullscreenSafely(); setSubmissionResult(sess.submission); return; }
        } catch {}
      } else {
        toast.error("Submission failed", err instanceof Error ? err.message : "Please check your internet connection and retry.");
      }
    } finally { setIsSubmitting(false); }
  }, [contest.id, contest.slug, isSubmitting, proctoring, sessionSync, studentEmail, studentId, studentName, toast, totalSeconds]);

  submitFnRef.current = handleConfirmSubmit;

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

  const handleCodingExecute = useCallback((_mode: SubmissionMode, language: string, code: string, submittedAt?: string, spent?: number) => {
    if (timer.isTimeUp || isSubmitting) return;
    const q = codingQuestions[currentCodingIdx];
    if (!q) return;
    sessionSync.syncCodingDelta({
      questionId: q.id, language, code, lastLanguage: language, status: "ATTEMPTED",
      submittedAt: submittedAt || new Date().toISOString(), timeSpentSeconds: spent ?? timeSpentRef.current,
    });
  }, [codingQuestions, currentCodingIdx, isSubmitting, sessionSync, timer.isTimeUp]);

  const handleCodingSubmissionComplete = useCallback((sub: Submission) => {
    if (timer.isTimeUp || isSubmitting) return;
    const q = codingQuestions[currentCodingIdx];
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
  }, [codingQuestions, currentCodingIdx, isSubmitting, sessionSync, timer.isTimeUp]);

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
          codingState={sessionSync.codingState} onCodeChange={handleCodingCodeChange} onExecute={handleCodingExecute}
          onSubmissionComplete={handleCodingSubmissionComplete} preventCopyPaste={proctoring.proctoringConfig.copyPasteInterceptionEnabled}
          enableOnScreenKeyboard={Boolean(proctoring.proctoringConfig.onScreenKeyboardEnabled)}
          enableSyntaxHelper={Boolean(proctoring.proctoringConfig.syntaxHelperEnabled)}
          onBackToMcq={mcqQuestions.length > 0 ? () => setActiveSection("mcq") : undefined}
        />
      )}
      <ContestSubmitModal
        open={submitModalOpen} onClose={() => setSubmitModalOpen(false)} onConfirm={() => void handleConfirmSubmit(false)}
        isSubmitting={isSubmitting} mcqTotal={mcqQuestions.length} mcqAnswered={mcqAnsweredCount}
        mcqReviewCount={sessionSync.reviewedQuestionIds.size} codingTotal={codingQuestions.length}
        codingSolved={codingAcceptedCount} secondsRemaining={timer.secondsRemaining}
      />
    </div>
  );
}
