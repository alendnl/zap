"use client";

import React from "react";
import { ArrowRight } from "lucide-react";
import { Badge, type BadgeVariant } from "@/components/ui/Badge";
import { Button, type ButtonVariant } from "@/components/ui/Button";
import { getDifficultyStyle } from "@/config/statusStyles";
import { cn } from "@/lib/cn";
import type { QuestionSummary } from "@/types/question";

export type ProblemCompletionStatus = "SOLVED" | "ATTEMPTED" | "UNSOLVED";

export interface ProblemTableProps {
  questions: QuestionSummary[];
  solvedSet: Set<string>;
  attemptedSet: Set<string>;
  onSelectProblem: (q: QuestionSummary) => void;
  loadingProblemId?: string | null;
}

export function getProblemStatus(
  q: QuestionSummary,
  solvedSet: Set<string>,
  attemptedSet: Set<string>
): ProblemCompletionStatus {
  if (solvedSet.has(q.id) || solvedSet.has(q.slug)) return "SOLVED";
  if (attemptedSet.has(q.id) || attemptedSet.has(q.slug)) return "ATTEMPTED";
  return "UNSOLVED";
}

function formatLimits(q: QuestionSummary): string {
  const timeSec = ((q.executionLimits?.timeMs ?? 2000) / 1000).toFixed(1);
  const memMb = q.executionLimits?.memoryMb ?? 256;
  return `${timeSec}s / ${memMb}MB`;
}

function formatTestCases(q: QuestionSummary): string {
  if (q.publicTestCasesCount != null || q.hiddenTestCasesCount != null) {
    return `${q.publicTestCasesCount ?? 0} pub / ${q.hiddenTestCasesCount ?? 0} hid`;
  }
  return q.testCasesCount != null ? `${q.testCasesCount} tests` : "—";
}

const DIFF_BADGE_VARIANT: Record<string, BadgeVariant> = {
  EASY: "easy",
  MEDIUM: "medium",
  HARD: "hard",
};

const STATUS_META: Record<
  ProblemCompletionStatus,
  { symbol: string; label: string; badgeClass: string; ctaLabel: string; ctaVariant: ButtonVariant }
> = {
  SOLVED: {
    symbol: "✓",
    label: "Solved",
    badgeClass: "bg-[var(--easy-bg)] text-[var(--easy)] border border-[var(--easy)]/30",
    ctaLabel: "Review",
    ctaVariant: "secondary",
  },
  ATTEMPTED: {
    symbol: "◐",
    label: "Attempted",
    badgeClass: "bg-[var(--med-bg)] text-[var(--med)] border border-[var(--med)]/30",
    ctaLabel: "Resume",
    ctaVariant: "outline",
  },
  UNSOLVED: {
    symbol: "○",
    label: "Unsolved",
    badgeClass: "bg-[var(--inset)] text-[var(--subtle)] border border-[var(--border)]",
    ctaLabel: "Solve",
    ctaVariant: "primary",
  },
};

export const ProblemTable: React.FC<ProblemTableProps> = ({
  questions,
  solvedSet,
  attemptedSet,
  onSelectProblem,
  loadingProblemId,
}) => {
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
      <div className="hidden sm:grid grid-cols-12 gap-3 px-4 py-2.5 border-b border-[var(--border)] bg-[var(--inset)] text-[11px] font-mono font-semibold uppercase tracking-wider text-[var(--subtle)]">
        <div className="col-span-1">Status</div>
        <div className="col-span-6 md:col-span-5">Problem</div>
        <div className="col-span-2">Difficulty</div>
        <div className="hidden md:block col-span-2 text-right">Tests / Limits</div>
        <div className="col-span-3 md:col-span-2 text-right">Action</div>
      </div>

      <div className="divide-y divide-[var(--border-muted)]">
        {questions.map((q) => {
          const status = getProblemStatus(q, solvedSet, attemptedSet);
          const meta = STATUS_META[status];
          const diffStyle = getDifficultyStyle(q.difficulty);
          const diffVariant = DIFF_BADGE_VARIANT[q.difficulty] ?? "neutral";
          const isOpening = loadingProblemId === q.id || loadingProblemId === q.slug;
          const tags = (q.tags ?? []).filter((t) => t !== "basic-programming");
          const testsLabel = formatTestCases(q);
          const limitsLabel = formatLimits(q);

          const ctaButton = (
            <Button
              variant={meta.ctaVariant}
              size="xs"
              loading={isOpening}
              rightIcon={!isOpening && status === "UNSOLVED" ? <ArrowRight className="w-3 h-3" /> : undefined}
              onClick={(e) => {
                e.stopPropagation();
                if (!isOpening) onSelectProblem(q);
              }}
            >
              {isOpening ? "Opening…" : meta.ctaLabel}
            </Button>
          );

          return (
            <div
              key={q.id}
              onClick={() => { if (!isOpening) onSelectProblem(q); }}
              className="group transition-colors hover:bg-[var(--surface-hover)] cursor-pointer"
            >
              {/* Desktop / Tablet Hairline Row */}
              <div className="hidden sm:grid grid-cols-12 gap-3 px-4 py-3.5 items-center">
                <div className="col-span-1">
                  <span
                    role="img"
                    aria-label={meta.label}
                    title={meta.label}
                    className={cn("inline-flex h-6 w-6 items-center justify-center rounded-full font-mono text-xs font-bold", meta.badgeClass)}
                  >
                    {meta.symbol}
                  </span>
                </div>

                <div className="col-span-6 md:col-span-5 min-w-0 pr-2">
                  <p className="text-sm font-semibold text-[var(--ink)] group-hover:text-[var(--accent)] transition-colors truncate">
                    {q.title}
                  </p>
                  {tags.length > 0 && (
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      {tags.slice(0, 4).map((tag) => (
                        <span key={tag} className="rounded border border-[var(--border-muted)] bg-[var(--inset)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--muted)]">
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="col-span-2">
                  <Badge variant={diffVariant}>{diffStyle.label}</Badge>
                </div>

                <div className="hidden md:flex col-span-2 flex-col items-end font-mono text-[11px] tabular-nums">
                  <span className="text-[var(--ink)]">{testsLabel}</span>
                  <span className="text-[10px] text-[var(--subtle)]">{limitsLabel}</span>
                </div>

                <div className="col-span-3 md:col-span-2 flex justify-end">{ctaButton}</div>
              </div>

              {/* Mobile Stacked Card */}
              <div className="sm:hidden p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      role="img"
                      aria-label={meta.label}
                      title={meta.label}
                      className={cn("inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-bold", meta.badgeClass)}
                    >
                      {meta.symbol}
                    </span>
                    <span className="text-sm font-semibold text-[var(--ink)] truncate">{q.title}</span>
                  </div>
                  <Badge variant={diffVariant}>{diffStyle.label}</Badge>
                </div>

                {tags.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {tags.slice(0, 3).map((tag) => (
                      <span key={tag} className="rounded border border-[var(--border-muted)] bg-[var(--inset)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--muted)]">
                        {tag}
                      </span>
                    ))}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-muted)]">
                  <span className="font-mono text-[11px] text-[var(--subtle)] tabular-nums">
                    {testsLabel} · {limitsLabel}
                  </span>
                  {ctaButton}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
