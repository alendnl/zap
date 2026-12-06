"use client";

import React, { useState } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronRight, Flag } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import type { ContestMCQQuestion } from "@/types/contest";

export interface ContestMcqPanelProps {
  questions: ContestMCQQuestion[];
  currentIdx: number;
  onSelectIdx: (idx: number) => void;
  answers: Record<string, string>;
  reviewedIds: Set<string>;
  onSelectOption: (questionId: string, optionId: string) => void;
  onClearOption: (questionId: string) => void;
  onToggleReview: (questionId: string) => void;
  hasCoding: boolean;
  onProceedToCoding: () => void;
  disabled: boolean;
}

export const ContestMcqPanel: React.FC<ContestMcqPanelProps> = ({
  questions, currentIdx, onSelectIdx, answers, reviewedIds,
  onSelectOption, onClearOption, onToggleReview, hasCoding, onProceedToCoding, disabled,
}) => {
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const currentMcq = questions[currentIdx];
  const answeredCount = Object.keys(answers).length;
  const reviewCount = reviewedIds.size;

  if (!currentMcq) {
    return <div className="py-24 text-center text-[var(--muted)] text-xs">No MCQ questions found in this contest.</div>;
  }

  return (
    <div className="flex-1 flex flex-col bg-[var(--bg)]">
      <div className="border-b border-[var(--border)] bg-[var(--bg-elevated)] px-4 sm:px-6 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-[var(--ink)] uppercase font-mono">MCQs ({questions.length})</span>
            <span className="hidden sm:inline text-[11px] text-[var(--muted)]">Click any number to jump</span>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--muted)]">
            <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-[var(--easy)]" />Answered ({answeredCount})</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-[var(--med)]" />Review ({reviewCount})</span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1.5 pt-0.5">
          {questions.map((q, idx) => {
            const isCurrent = currentIdx === idx;
            const isAnswered = q.id in answers;
            const isReviewed = reviewedIds.has(q.id);
            const cls = isCurrent
              ? "bg-[var(--accent)] text-[var(--accent-ink)] border-transparent font-bold"
              : isAnswered && isReviewed
                ? "bg-[var(--easy-bg)] text-[var(--easy)] border-[var(--med)] font-semibold"
                : isReviewed
                  ? "bg-[var(--med-bg)] text-[var(--med)] border-[var(--med)]/40 font-semibold"
                  : isAnswered
                    ? "bg-[var(--easy-bg)] text-[var(--easy)] border-[var(--easy)]/40 font-semibold"
                    : "bg-[var(--surface)] text-[var(--muted)] border-[var(--border)] hover:border-[var(--border-strong)] hover:text-[var(--ink)]";

            return (
              <button
                key={q.id} type="button" onClick={() => onSelectIdx(idx)}
                title={isAnswered && isReviewed ? "Answered & Marked for Review" : isReviewed ? "Marked for Review" : isAnswered ? "Answered" : "Unanswered"}
                className={cn("min-w-[44px] h-8 px-1.5 rounded-lg text-xs font-mono border flex items-center justify-center gap-1 transition-colors cursor-pointer relative shrink-0", cls)}
              >
                <span>Q{idx + 1}</span>
                {isAnswered && !isCurrent && <Check className="w-2.5 h-2.5 shrink-0" />}
                {isReviewed && <span aria-label="Marked for review" className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-[var(--med)] ring-2 ring-[var(--bg-elevated)]" />}
              </button>
            );
          })}
        </div>
      </div>

      <main className="flex-1 max-w-4xl mx-auto px-4 sm:px-6 py-6 w-full flex flex-col justify-between">
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-muted)]">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="accent" size="md">Question {currentIdx + 1}</Badge>
              <Badge variant="neutral">{currentMcq.category}</Badge>
              <Badge variant={currentMcq.difficulty === "HARD" ? "hard" : currentMcq.difficulty === "MEDIUM" ? "medium" : "easy"}>{currentMcq.difficulty}</Badge>
              <Badge variant="info">{currentMcq.points} {currentMcq.points === 1 ? "pt" : "pts"}</Badge>
            </div>
            <Button
              variant={reviewedIds.has(currentMcq.id) ? "outline" : "secondary"} size="xs" disabled={disabled}
              onClick={() => onToggleReview(currentMcq.id)} leftIcon={<Flag className="w-3.5 h-3.5" />}
              className={reviewedIds.has(currentMcq.id) ? "border-[var(--med)]/40 bg-[var(--med-bg)] text-[var(--med)]" : undefined}
            >
              {reviewedIds.has(currentMcq.id) ? "Marked for Review" : "Mark Review"}
            </Button>
          </div>

          <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-5 sm:p-6 space-y-4">
            <h3 className="text-base sm:text-lg font-bold text-[var(--ink)] leading-snug">{currentMcq.title}</h3>
            <p className="text-sm text-[var(--ink)]/90 whitespace-pre-wrap leading-relaxed">{currentMcq.statement}</p>
            {currentMcq.imageUrl && !failedImages[`q-${currentMcq.id}`] && (
              <div className="flex justify-center rounded-xl border border-[var(--border)] bg-[var(--inset)] p-3">
                <img src={currentMcq.imageUrl} alt={`${currentMcq.title} figure`} onError={() => setFailedImages((p) => ({ ...p, [`q-${currentMcq.id}`]: true }))} className="max-h-64 max-w-full object-contain rounded" />
              </div>
            )}
            {currentMcq.codeSnippet && (
              <div className="rounded-xl overflow-hidden border border-[var(--border)] bg-[var(--inset)]">
                <div className="px-3.5 py-1.5 border-b border-[var(--border-muted)] bg-[var(--bg-elevated)] text-[10px] uppercase font-mono text-[var(--muted)] font-semibold">
                  {currentMcq.codeLanguage || "code"}
                </div>
                <pre className="p-4 text-xs font-mono text-[var(--ink)] overflow-x-auto leading-relaxed">{currentMcq.codeSnippet}</pre>
              </div>
            )}
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider font-mono text-[var(--muted)]">Select One Option</span>
              {answers[currentMcq.id] && (
                <button type="button" disabled={disabled} onClick={() => onClearOption(currentMcq.id)} className="text-xs text-[var(--muted)] hover:text-[var(--hard)] underline cursor-pointer disabled:opacity-50">
                  Clear choice
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 gap-2.5" role="radiogroup" aria-label={currentMcq.title}>
              {currentMcq.options.map((option, optIdx) => {
                const isSelected = answers[currentMcq.id] === option.id;
                const letter = String.fromCharCode(65 + optIdx);
                return (
                  <button
                    key={option.id} type="button" role="radio" aria-checked={isSelected} disabled={disabled}
                    onClick={() => onSelectOption(currentMcq.id, option.id)}
                    className={cn(
                      "w-full text-left p-4 rounded-xl border text-sm flex items-start gap-3.5 transition-colors",
                      disabled ? "opacity-60 cursor-not-allowed" : "cursor-pointer",
                      isSelected ? "bg-[var(--accent-soft)] border-[var(--accent)] ring-1 ring-[var(--accent)]" : "bg-[var(--surface)] border-[var(--border)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-hover)]"
                    )}
                  >
                    <span className={cn("w-6 h-6 rounded-lg flex items-center justify-center font-bold text-xs shrink-0 transition-colors", isSelected ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--inset)] text-[var(--muted)] border border-[var(--border)]")}>
                      {letter}
                    </span>
                    <div className="flex-1 pt-0.5 space-y-2 min-w-0">
                      {option.text && <p className="text-sm text-[var(--ink)] leading-relaxed">{option.text}</p>}
                      {option.code && <pre className="font-mono text-xs bg-[var(--inset)] p-2.5 rounded-lg overflow-x-auto border border-[var(--border)] text-[var(--ink)]">{option.code}</pre>}
                      {option.imageUrl && !failedImages[`opt-${option.id}`] && (
                        <img src={option.imageUrl} alt={`Option ${letter}`} onError={() => setFailedImages((p) => ({ ...p, [`opt-${option.id}`]: true }))} className="max-h-40 max-w-full object-contain rounded border border-[var(--border)]" />
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between pt-8 pb-4 border-t border-[var(--border-muted)] mt-8">
          <Button variant="secondary" size="sm" disabled={currentIdx === 0} onClick={() => onSelectIdx(Math.max(0, currentIdx - 1))} leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}>
            Previous
          </Button>
          <span className="text-xs font-mono text-[var(--muted)] tabular-nums">{currentIdx + 1} / {questions.length}</span>
          {currentIdx < questions.length - 1 ? (
            <Button variant="primary" size="sm" onClick={() => onSelectIdx(currentIdx + 1)} rightIcon={<ArrowRight className="w-3.5 h-3.5" />}>Next</Button>
          ) : hasCoding ? (
            <Button variant="primary" size="sm" onClick={onProceedToCoding} rightIcon={<ChevronRight className="w-3.5 h-3.5" />}>Proceed to Coding</Button>
          ) : (
            <span className="text-xs text-[var(--muted)]">Last question</span>
          )}
        </div>
      </main>
    </div>
  );
};
