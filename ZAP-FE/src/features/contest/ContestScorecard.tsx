"use client";

import React, { useMemo, useState } from "react";
import { AlertTriangle, ArrowLeft, Check, CheckCircle2, Code2, ExternalLink, Eye, EyeOff, Loader2, Lock, ShieldCheck, Timer, X, Zap } from "lucide-react";
import { ThemeToggle } from "@/components/layout/ThemeToggle";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { formatVerdictLabel, getDifficultyStyle } from "@/config/statusStyles";
import { cn } from "@/lib/cn";
import { contestItemLabel } from "@/lib/contestFinish";
import type { CodingProblemState, Contest, ContestCodingQuestion, ContestSubmitResponse, MCQReviewItem, ProctoringTelemetry } from "@/types/contest";
import { ContestQuestionReviewModal } from "./ContestQuestionReviewModal";
import { formatContestTimer } from "./hooks/useContestTimer";

export interface ContestScorecardProps {
  contest: Contest;
  result: ContestSubmitResponse;
  proctoringFallback: ProctoringTelemetry;
  studentLabel: string;
  codingQuestions?: ContestCodingQuestion[];
  codingState?: Record<string, CodingProblemState>;
  codingQuestionPool?: ContestCodingQuestion[];
  onExit: () => void;
}

function ScoreBadge({ label, value, sub, tone }: { label: string; value: string; sub: string; tone: string }) {
  return (
    <div className="flex flex-col justify-center bg-[var(--inset)] border border-[var(--border)] px-4 py-3 rounded-xl min-w-[130px]">
      <span className="text-[10px] uppercase font-mono text-[var(--muted)] font-semibold">{label}</span>
      <div className={cn("text-2xl font-bold font-mono mt-0.5 tabular-nums", tone)}>{value}</div>
      <span className="text-[11px] font-mono text-[var(--muted)] tabular-nums">{sub}</span>
    </div>
  );
}

function McqReviewCard({ item, index, imgFailed, onImgError }: { item: MCQReviewItem; index: number; imgFailed: boolean; onImgError: () => void }) {
  return (
    <article className={cn("bg-[var(--surface)] border rounded-2xl p-5 space-y-4", item.isCorrect ? "border-[var(--easy)]/30" : "border-[var(--hard)]/30")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={cn("w-6 h-6 rounded-full flex items-center justify-center", item.isCorrect ? "bg-[var(--easy-bg)] text-[var(--easy)]" : "bg-[var(--hard-bg)] text-[var(--hard)]")}>
            {item.isCorrect ? <Check className="w-3.5 h-3.5" /> : <X className="w-3.5 h-3.5" />}
          </span>
          <span className="font-bold text-sm text-[var(--ink)]">Q{index + 1}: {item.title}</span>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="neutral">{item.category}</Badge>
          <Badge variant={item.isCorrect ? "easy" : !item.selectedOptionId ? "warning" : "hard"}>
            {item.isCorrect ? `+${item.pointsAwarded} pts` : !item.selectedOptionId ? `Unattempted (${item.pointsAwarded} pts)` : `Incorrect (${item.pointsAwarded} pts)`}
          </Badge>
        </div>
      </div>

      <p className="text-sm text-[var(--ink)]/90 whitespace-pre-wrap leading-relaxed">{item.statement}</p>

      {item.imageUrl && !imgFailed && (
        <div className="flex justify-center rounded-xl border border-[var(--border)] bg-[var(--inset)] p-3">
          <img src={item.imageUrl} alt={item.title} onError={onImgError} className="max-h-56 max-w-full object-contain rounded" />
        </div>
      )}

      {item.codeSnippet && (
        <div className="rounded-xl overflow-hidden border border-[var(--border)] bg-[var(--inset)]">
          <div className="px-3 py-1 border-b border-[var(--border-muted)] bg-[var(--bg-elevated)] text-[10px] font-mono uppercase text-[var(--muted)]">{item.codeLanguage || "code"}</div>
          <pre className="p-3.5 text-xs font-mono text-[var(--ink)] overflow-x-auto leading-relaxed">{item.codeSnippet}</pre>
        </div>
      )}

      {(item.selectedOptionText || item.correctOptionText) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
          <div className="p-2.5 rounded-lg bg-[var(--inset)] border border-[var(--border)]">
            <span className="text-[10px] uppercase font-mono text-[var(--subtle)] block">Your Answer</span>
            <span className="font-medium text-[var(--ink)]">{item.selectedOptionText || (item.selectedOptionId ? "Selected" : "Not attempted")}</span>
          </div>
          <div className="p-2.5 rounded-lg bg-[var(--easy-bg)] border border-[var(--easy)]/25">
            <span className="text-[10px] uppercase font-mono text-[var(--easy)] block">Correct Answer</span>
            <span className="font-medium text-[var(--ink)]">{item.correctOptionText || "Verified option"}</span>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-2">
        {item.options.map((opt) => {
          const isUserPick = opt.id === item.selectedOptionId;
          const isCorrectOption = opt.isCorrect || opt.id === item.correctOptionId;
          return (
            <div key={opt.id} className={cn("p-3 rounded-xl border text-xs flex items-center justify-between gap-3", isCorrectOption ? "border-[var(--easy)]/45 bg-[var(--easy-bg)] text-[var(--ink)] font-semibold" : isUserPick && !item.isCorrect ? "border-[var(--hard)]/45 bg-[var(--hard-bg)] text-[var(--hard)]" : "border-[var(--border)] bg-[var(--inset)] text-[var(--muted)]")}>
              <span className="flex-1">{opt.text || opt.code || "Option"}</span>
              <div className="flex items-center gap-1.5 shrink-0">
                {isCorrectOption && <Badge variant="easy">Correct</Badge>}
                {isUserPick && <Badge variant={item.isCorrect ? "easy" : "hard"}>Your Choice</Badge>}
              </div>
            </div>
          );
        })}
      </div>

      {item.explanation && (
        <div className="p-3.5 rounded-xl bg-[var(--info-bg)] border border-[var(--info)]/25 text-xs text-[var(--ink)]">
          <strong className="block font-semibold mb-1 text-[var(--info)]">Explanation</strong>
          <p className="leading-relaxed text-[var(--muted)]">{item.explanation}</p>
        </div>
      )}
    </article>
  );
}

export const ContestScorecard: React.FC<ContestScorecardProps> = ({
  contest, result, proctoringFallback, studentLabel, codingQuestions = [], codingState, codingQuestionPool = [], onExit,
}) => {
  const [reviewFilter, setReviewFilter] = useState<"ALL" | "CORRECT" | "INCORRECT">("ALL");
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const [modalQuestion, setModalQuestion] = useState<{ question: ContestCodingQuestion; showCode: boolean } | null>(null);

  const isCompletedContest = contest.status === "COMPLETED";
  const codingQuestionById = useMemo(
    () => new Map(codingQuestions.map((q) => [q.id, q])),
    [codingQuestions]
  );
  const resolvedCodingState = codingState || (result.codingState as Record<string, CodingProblemState> | undefined) || {};

  const filteredReview = useMemo(() => result.mcqBreakdown.filter((item) => {
    if (reviewFilter === "CORRECT") return item.isCorrect;
    if (reviewFilter === "INCORRECT") return !item.isCorrect;
    return true;
  }), [result.mcqBreakdown, reviewFilter]);

  const proctoring = result.proctoring || proctoringFallback;
  const totalInfractions = proctoring.tabSwitchCount + proctoring.copyPasteAttempts + proctoring.fullscreenExitCount;
  const hasMcq = result.mcqTotalCount > 0;
  const hasCoding = result.codingTotalCount > 0;
  const isPending = Boolean(result.pendingSubmits?.length);

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)] flex flex-col">
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg-elevated)] px-4 sm:px-6 h-[52px] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] shrink-0"><Zap className="w-4 h-4 fill-current" /></span>
          <span className="font-bold text-sm tracking-tight text-[var(--ink)] truncate">Assessment Results: {contest.title}</span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <ThemeToggle className="w-8 h-8" />
          <Button variant="primary" size="sm" onClick={onExit} leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}>
            <span className="hidden sm:inline">Return to Contests</span><span className="sm:hidden">Exit</span>
          </Button>
        </div>
      </header>

      <main className="flex-1 max-w-5xl mx-auto px-4 py-8 w-full space-y-8">
        <section className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 pb-6 border-b border-[var(--border-muted)]">
            <div className="space-y-2">
              {result.isAutoSubmitted ? (
                <Badge variant="warning" size="md" icon={<Timer className="w-3.5 h-3.5" />}>Auto-Submitted (Time Expired)</Badge>
              ) : (
                <Badge variant="success" size="md" icon={<CheckCircle2 className="w-3.5 h-3.5" />}>Completed &amp; Locked (Single Attempt)</Badge>
              )}
              <h1 className="text-2xl sm:text-3xl font-bold text-[var(--ink)] tracking-tight">{contest.title}</h1>
              <p className="text-xs sm:text-sm text-[var(--muted)]">
                Candidate: <strong className="text-[var(--ink)]">{studentLabel}</strong> · Submitted at {new Date(result.submittedAt).toLocaleString()}
              </p>
            </div>
            <div className="flex flex-wrap items-stretch gap-3">
              <ScoreBadge label="Overall Score" value={`${Math.round(result.percentage)}%`} sub={`${result.totalScore} / ${result.maxTotalScore} pts${isPending ? " so far" : ""}`} tone="text-[var(--accent)]" />
              {hasMcq && <ScoreBadge label="MCQ Score" value={`${Math.round(result.mcqPercentage ?? result.mcqScore)}%`} sub={`${result.mcqCorrectCount} / ${result.mcqTotalCount} correct`} tone="text-[var(--info)]" />}
              {hasCoding && <ScoreBadge label="Coding Avg" value={`${Math.round(result.codingScore)}%`} sub={isPending ? "so far" : `${result.codingProblemsAttempted} / ${result.codingTotalCount} attempted`} tone="text-[var(--easy)]" />}
            </div>
          </div>

          {isPending && (
            <div role="status" className="p-4 rounded-xl bg-[var(--info-bg)] border border-[var(--info)]/30 text-xs flex items-start gap-2.5">
              <Loader2 className="w-4 h-4 shrink-0 mt-0.5 animate-spin text-[var(--info)]" aria-hidden />
              <div>
                <p className="font-semibold text-[var(--info)]">Still checking. Your marks will update on their own.</p>
                <p className="mt-0.5 text-[var(--ink)]/80">Some of your code is still running, so the overall score, the total points and the coding average can still go up. You can close this page and come back later.</p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-[var(--inset)] border border-[var(--border)] p-3.5 rounded-xl">
              <span className="text-[11px] text-[var(--muted)]">Total Points{isPending && " so far"}</span>
              <div className="text-lg font-bold font-mono text-[var(--ink)] mt-1 tabular-nums">{result.totalScore} <span className="text-xs text-[var(--muted)]">/ {result.maxTotalScore}</span></div>
            </div>
            {hasMcq && (
              <div className="bg-[var(--inset)] border border-[var(--border)] p-3.5 rounded-xl">
                <span className="text-[11px] text-[var(--muted)]">MCQ Points</span>
                <div className="text-lg font-bold font-mono text-[var(--info)] mt-1 tabular-nums">{result.mcqScore} <span className="text-xs text-[var(--muted)]">/ {result.maxMcqScore}</span></div>
              </div>
            )}
            {hasCoding && (
              <div className="bg-[var(--inset)] border border-[var(--border)] p-3.5 rounded-xl">
                <span className="text-[11px] text-[var(--muted)]">Coding Attempted</span>
                <div className="text-lg font-bold font-mono text-[var(--easy)] mt-1 tabular-nums">{result.codingProblemsAttempted} <span className="text-xs text-[var(--muted)]">/ {result.codingTotalCount}</span></div>
              </div>
            )}
            <div className="bg-[var(--inset)] border border-[var(--border)] p-3.5 rounded-xl">
              <span className="text-[11px] text-[var(--muted)]">Time Taken</span>
              <div className="text-lg font-bold font-mono text-[var(--ink)] mt-1 tabular-nums">{formatContestTimer(result.timeSpentSeconds)}</div>
            </div>
          </div>
        </section>

        <section className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-muted)]">
            <div className="flex items-center gap-2"><ShieldCheck className="w-5 h-5 text-[var(--accent)]" /><h2 className="font-bold text-base text-[var(--ink)]">Proctoring &amp; Integrity Summary</h2></div>
            <Badge variant={totalInfractions === 0 ? "success" : "warning"}>{totalInfractions === 0 ? "Clean Integrity Record" : `${totalInfractions} Infraction Events`}</Badge>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {[
              { label: "Tab Switches", count: proctoring.tabSwitchCount, icon: EyeOff },
              { label: "Copy/Paste Attempts", count: proctoring.copyPasteAttempts, icon: AlertTriangle },
              { label: "Fullscreen Exits", count: proctoring.fullscreenExitCount, icon: Lock },
            ].map(({ label, count, icon: Icon }) => (
              <div key={label} className="p-4 rounded-xl bg-[var(--inset)] border border-[var(--border)]">
                <div className="flex items-center justify-between text-xs text-[var(--muted)]"><span>{label}</span><Icon className="w-4 h-4" /></div>
                <div className="text-2xl font-bold font-mono text-[var(--ink)] mt-1 tabular-nums">{count}</div>
              </div>
            ))}
          </div>
        </section>

        {result.mcqBreakdown.length > 0 && (
          <section className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-[var(--border)]">
              <h2 className="text-lg font-bold text-[var(--ink)]">Section 1: MCQ Review</h2>
              <div className="flex items-center gap-1 text-xs bg-[var(--inset)] p-1 rounded-lg border border-[var(--border)]">
                {(["ALL", "CORRECT", "INCORRECT"] as const).map((tab) => (
                  <button key={tab} type="button" onClick={() => setReviewFilter(tab)} className={cn("px-3 py-1 rounded-md font-semibold transition-colors cursor-pointer", reviewFilter === tab ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "text-[var(--muted)] hover:text-[var(--ink)]")}>
                    {tab === "ALL" ? `All (${result.mcqBreakdown.length})` : tab === "CORRECT" ? `Correct (${result.mcqCorrectCount})` : `Incorrect (${result.mcqBreakdown.length - result.mcqCorrectCount})`}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-4">
              {filteredReview.map((item, idx) => (
                <McqReviewCard key={item.questionId} item={item} index={idx} imgFailed={Boolean(failedImages[item.questionId])} onImgError={() => setFailedImages((p) => ({ ...p, [item.questionId]: true }))} />
              ))}
            </div>
          </section>
        )}

        {result.codingBreakdown.length > 0 && (
          <section className="space-y-4">
            <div className="pb-2 border-b border-[var(--border)]">
              <h2 className="text-lg font-bold text-[var(--ink)]">Section 2: Coding Challenges Review</h2>
              <p className="text-xs text-[var(--muted)] mt-0.5">
                {isCompletedContest
                  ? "Each problem is evaluated by passed test cases. Click any problem to view its details and your submitted code."
                  : "Each problem is evaluated by passed test cases."}
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {result.codingBreakdown.map((item, idx) => {
                const isAccepted = item.status === "ACCEPTED" || item.score === 100;
                const isPartial = item.status === "PARTIAL" || (item.score > 0 && item.score < 100);
                const isUnattempted = item.status === "UNATTEMPTED";
                const isChecking = item.status === "CHECKING";
                const label = isAccepted ? "Accepted" : isPartial ? "Partial" : contestItemLabel(item.status) ?? formatVerdictLabel(item.status || "FAILED");
                const questionDetail = codingQuestionById.get(item.questionId);
                const canInspect = isCompletedContest && Boolean(questionDetail);
                return (
                  <div
                    key={item.questionId}
                    role={canInspect ? "button" : undefined}
                    tabIndex={canInspect ? 0 : undefined}
                    onClick={canInspect && questionDetail ? () => setModalQuestion({ question: questionDetail, showCode: true }) : undefined}
                    onKeyDown={
                      canInspect && questionDetail
                        ? (e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setModalQuestion({ question: questionDetail, showCode: true });
                            }
                          }
                        : undefined
                    }
                    className={cn(
                      "bg-[var(--surface)] border rounded-2xl p-5 space-y-3 transition-colors",
                      isAccepted ? "border-[var(--easy)]/30" : isPartial ? "border-[var(--med)]/30" : isUnattempted || isChecking ? "border-[var(--border)]" : "border-[var(--hard)]/30",
                      canInspect && "cursor-pointer hover:border-[var(--accent)]"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-xs text-[var(--ink)] truncate" title={item.title}>P{idx + 1}. {item.title}</span>
                      <Badge variant="info">{item.difficulty}</Badge>
                    </div>
                    <div className="py-3 border-y border-[var(--border-muted)] flex items-baseline justify-between">
                      <span className="text-xs text-[var(--muted)]">Score</span>
                      <span className={cn("text-2xl font-mono font-bold tabular-nums", isAccepted ? "text-[var(--easy)]" : isPartial ? "text-[var(--med)]" : isUnattempted || isChecking ? "text-[var(--muted)]" : "text-[var(--hard)]")}>{isChecking ? "…" : `${item.score}%`}</span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <Badge variant={isAccepted ? "easy" : isPartial ? "warning" : isUnattempted ? "neutral" : isChecking || item.status === "SYSTEM_ERROR" ? "info" : "hard"}>
                        {label}
                      </Badge>
                      <span className="font-mono text-[11px] text-[var(--muted)] tabular-nums">{item.passedTestCases ?? 0} / {item.totalTestCases ?? 0} tests</span>
                    </div>
                    {item.pending && (
                      <p className="text-[11px] text-[var(--info)] leading-relaxed">Still checking. Your marks will update on their own.</p>
                    )}
                    {item.systemError && !item.pending && (
                      <p className="text-[11px] text-[var(--muted)] leading-relaxed">
                        A system error on our side stopped a submission of yours, so it got no marks. {item.score > 0 ? "Your best other submission counts." : "Please tell your teacher."}
                      </p>
                    )}
                    {canInspect && (
                      <div className="pt-1 flex items-center gap-1.5 text-[11px] font-medium text-[var(--accent)]">
                        <Eye className="w-3.5 h-3.5" />
                        <span>View question &amp; your code</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {isCompletedContest && contest.revealPoolAfterCompletion && codingQuestionPool.length > 0 && (
          <section className="space-y-4">
            <div className="pb-2 border-b border-[var(--border)]">
              <h2 className="text-lg font-bold text-[var(--ink)]">Contest Question Pool</h2>
              <p className="text-xs text-[var(--muted)] mt-0.5">
                All coding problems included in this contest pool ({codingQuestionPool.length} total). Click any problem to read its statement, or open it in the editor to solve.
              </p>
            </div>
            <div className="divide-y divide-[var(--border-muted)] rounded-2xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
              {codingQuestionPool.map((q, idx) => {
                const diffStyle = getDifficultyStyle(q.difficulty);
                const editorHref = `/?problem=${encodeURIComponent(q.slug || q.id)}`;
                return (
                  <div
                    key={q.id}
                    className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-[var(--inset)] transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => setModalQuestion({ question: q, showCode: false })}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded-md"
                    >
                      <span className="text-xs font-mono text-[var(--muted)] w-7 shrink-0">#{idx + 1}</span>
                      <span className="text-sm font-semibold text-[var(--ink)] truncate hover:text-[var(--accent)] transition-colors">{q.title}</span>
                    </button>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {q.tags?.slice(0, 3).map((tag) => (
                        <Badge key={tag} variant="neutral" size="sm">{tag}</Badge>
                      ))}
                      <span className={cn("inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium", diffStyle.className)}>
                        {diffStyle.label}
                      </span>
                      <a
                        href={editorHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`Open ${q.title} in compiler`}
                        className="inline-flex items-center justify-center h-7 px-2.5 text-[11px] font-medium rounded-md gap-1.5 bg-transparent text-[var(--accent)] border border-[var(--accent-border)] hover:bg-[var(--accent-soft)] transition-colors select-none"
                      >
                        <Code2 className="w-3.5 h-3.5 shrink-0" />
                        <span>Editor</span>
                        <ExternalLink className="w-3 h-3 shrink-0 opacity-80" />
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </main>

      <ContestQuestionReviewModal
        open={Boolean(modalQuestion)}
        question={modalQuestion?.question ?? null}
        codingState={modalQuestion ? resolvedCodingState[modalQuestion.question.id] : undefined}
        showSubmittedCode={Boolean(modalQuestion?.showCode)}
        onClose={() => setModalQuestion(null)}
      />
    </div>
  );
};
