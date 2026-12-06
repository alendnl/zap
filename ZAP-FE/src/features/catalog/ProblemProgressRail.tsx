"use client";

import React, { useMemo } from "react";
import { ArrowRight, CheckCircle2, Flame } from "lucide-react";
import { Badge, type BadgeVariant } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { getDifficultyStyle } from "@/config/statusStyles";
import type { Difficulty, QuestionSummary } from "@/types/question";

export interface ProblemProgressRailProps {
  questions: QuestionSummary[];
  solvedSet: Set<string>;
  attemptedSet: Set<string>;
  attemptedIds: string[];
  onSelectProblem: (q: QuestionSummary) => void;
  loadingProblemId?: string | null;
}

const DIFFICULTIES: Array<{
  key: Difficulty;
  label: string;
  variant: BadgeVariant;
  barClass: string;
  textClass: string;
}> = [
  { key: "EASY", label: "Easy", variant: "easy", barClass: "bg-[var(--easy)]", textClass: "text-[var(--easy)]" },
  { key: "MEDIUM", label: "Medium", variant: "medium", barClass: "bg-[var(--med)]", textClass: "text-[var(--med)]" },
  { key: "HARD", label: "Hard", variant: "hard", barClass: "bg-[var(--hard)]", textClass: "text-[var(--hard)]" },
];

const hasQuestion = (q: QuestionSummary, set: Set<string>) =>
  set.has(q.id) || set.has(q.slug);

export const ProblemProgressRail: React.FC<ProblemProgressRailProps> = ({
  questions,
  solvedSet,
  attemptedSet,
  attemptedIds,
  onSelectProblem,
  loadingProblemId,
}) => {
  const stats = useMemo(() => {
    let solved = 0;
    let attempted = 0;
    const byDiff: Record<Difficulty, { total: number; solved: number }> = {
      EASY: { total: 0, solved: 0 },
      MEDIUM: { total: 0, solved: 0 },
      HARD: { total: 0, solved: 0 },
    };

    for (const q of questions) {
      const qSolved = hasQuestion(q, solvedSet);
      if (qSolved) solved += 1;
      else if (hasQuestion(q, attemptedSet)) attempted += 1;

      if (q.difficulty in byDiff) {
        byDiff[q.difficulty].total += 1;
        if (qSolved) byDiff[q.difficulty].solved += 1;
      }
    }

    const total = questions.length;
    const pct = total > 0 ? Math.round((solved / total) * 100) : 0;
    return { total, solved, attempted, pct, byDiff };
  }, [questions, solvedSet, attemptedSet]);

  const continueTarget = useMemo(() => {
    if (questions.length === 0) return null;
    const byKey = new Map<string, QuestionSummary>();
    for (const q of questions) {
      byKey.set(q.id, q);
      byKey.set(q.slug, q);
    }

    for (let i = attemptedIds.length - 1; i >= 0; i -= 1) {
      const candidate = byKey.get(attemptedIds[i]);
      if (candidate && !hasQuestion(candidate, solvedSet)) {
        return { question: candidate, isResume: true };
      }
    }

    const firstAttempted = questions.find(
      (q) => hasQuestion(q, attemptedSet) && !hasQuestion(q, solvedSet)
    );
    if (firstAttempted) return { question: firstAttempted, isResume: true };

    const firstUnsolved = questions.find((q) => !hasQuestion(q, solvedSet));
    return firstUnsolved ? { question: firstUnsolved, isResume: false } : null;
  }, [questions, attemptedIds, solvedSet, attemptedSet]);

  const targetDiff = continueTarget
    ? DIFFICULTIES.find((d) => d.key === continueTarget.question.difficulty)
    : null;
  const targetDiffLabel = continueTarget
    ? getDifficultyStyle(continueTarget.question.difficulty).label
    : "";
  const isTargetLoading =
    Boolean(continueTarget) &&
    (loadingProblemId === continueTarget?.question.id ||
      loadingProblemId === continueTarget?.question.slug);

  return (
    <aside className="space-y-4 lg:sticky lg:top-[74px]">
      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-4">
        <div className="flex items-baseline justify-between gap-2">
          <div>
            <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--subtle)]">
              Track Progress
            </p>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-2xl font-bold font-mono tabular-nums text-[var(--ink)]">
                {stats.solved}
              </span>
              <span className="text-xs font-mono tabular-nums text-[var(--muted)]">
                / {stats.total} solved
              </span>
            </div>
          </div>
          <span className="font-mono text-sm font-semibold tabular-nums text-[var(--accent)]">
            {stats.pct}%
          </span>
        </div>

        <div
          role="progressbar"
          aria-valuenow={stats.pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Problems solved percentage"
          className="h-2 w-full overflow-hidden rounded-full bg-[var(--inset)] border border-[var(--border-muted)]"
        >
          <div
            className="h-full rounded-full bg-[var(--accent)] transition-all duration-300"
            style={{ width: `${stats.pct}%` }}
          />
        </div>

        {stats.attempted > 0 && (
          <p className="text-[11px] text-[var(--muted)]">
            <span className="font-mono font-semibold text-[var(--med)] tabular-nums">
              {stats.attempted}
            </span>{" "}
            in progress
          </p>
        )}

        <div className="space-y-2.5 pt-3 border-t border-[var(--border-muted)]">
          {DIFFICULTIES.map(({ key, label, barClass, textClass }) => {
            const bucket = stats.byDiff[key];
            const bucketPct =
              bucket.total > 0 ? Math.round((bucket.solved / bucket.total) * 100) : 0;
            return (
              <div key={key} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className={`font-medium ${textClass}`}>{label}</span>
                  <span className="font-mono text-[11px] tabular-nums text-[var(--muted)]">
                    <strong className="text-[var(--ink)]">{bucket.solved}</strong> / {bucket.total}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--inset)]">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${barClass}`}
                    style={{ width: `${bucketPct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {questions.length > 0 && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3">
          <div className="flex items-center gap-2">
            {continueTarget ? (
              <Flame className="w-4 h-4 text-[var(--accent)] shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-[var(--easy)] shrink-0" />
            )}
            <h3 className="text-xs font-semibold text-[var(--ink)]">
              {continueTarget ? "Continue Where You Left Off" : "Track Complete"}
            </h3>
          </div>

          {continueTarget ? (
            <>
              <div className="rounded-lg border border-[var(--border-muted)] bg-[var(--inset)] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Badge variant={targetDiff?.variant ?? "neutral"}>
                    {targetDiffLabel}
                  </Badge>
                  <span className="font-mono text-[10px] text-[var(--subtle)]">
                    {continueTarget.isResume ? "Attempted" : "Up next"}
                  </span>
                </div>
                <p className="text-xs font-semibold text-[var(--ink)] line-clamp-2 leading-snug">
                  {continueTarget.question.title}
                </p>
              </div>

              <Button
                variant="primary"
                size="sm"
                loading={isTargetLoading}
                rightIcon={!isTargetLoading ? <ArrowRight className="w-3.5 h-3.5" /> : undefined}
                onClick={() => onSelectProblem(continueTarget.question)}
                className="w-full"
              >
                {continueTarget.isResume ? "Resume Problem" : "Start Next Problem"}
              </Button>
            </>
          ) : (
            <p className="text-xs text-[var(--muted)] leading-relaxed">
              Every problem in this track is solved. Review any problem from the list
              to inspect submissions or try another language.
            </p>
          )}
        </div>
      )}
    </aside>
  );
};
