"use client";

import React from "react";
import Link from "next/link";
import { Clock, Edit3, ExternalLink, Eye, Lock, Trash2 } from "lucide-react";
import type { QuestionSummary } from "@/types/question";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { getDifficultyStyle, getQuestionStatusStyle } from "@/config/statusStyles";

export interface QuestionCardListProps {
  questions: QuestionSummary[];
  onEdit: (question: QuestionSummary) => void;
  onDelete: (question: QuestionSummary) => void;
}

function formatUpdatedAt(iso?: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

export const QuestionCardList: React.FC<QuestionCardListProps> = ({
  questions,
  onEdit,
  onDelete,
}) => {
  return (
    <div className="space-y-3">
      {questions.map((q) => {
        const diffMeta = getDifficultyStyle(q.difficulty);
        const statusMeta = getQuestionStatusStyle(q.status);
        const publicCount = q.publicTestCasesCount;
        const hiddenCount = q.hiddenTestCasesCount;
        const hasSplitCounts =
          typeof publicCount === "number" || typeof hiddenCount === "number";
        const updatedLabel = formatUpdatedAt(q.updatedAt);
        const langs =
          q.supportedLanguages && q.supportedLanguages.length > 0
            ? q.supportedLanguages
            : ["python", "c", "cpp", "java", "node"];

        return (
          <article
            key={q.id}
            className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:border-[var(--border-strong)] transition-colors"
          >
            <div className="flex-1 min-w-0 space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium leading-none ${diffMeta.className}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${diffMeta.dotClassName}`} />
                  {diffMeta.label}
                </span>

                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium leading-none ${statusMeta.className}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClassName}`} />
                  {statusMeta.label}
                </span>

                <Badge variant="neutral" size="sm" className="font-mono">
                  v{q.version}
                </Badge>

                {(q.tags ?? []).slice(0, 4).map((tag) => (
                  <Badge key={tag} variant="neutral" size="sm" className="font-mono">
                    #{tag}
                  </Badge>
                ))}
                {(q.tags?.length ?? 0) > 4 && (
                  <span className="text-[11px] font-mono text-[var(--subtle)]">
                    +{(q.tags?.length ?? 0) - 4}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                <button
                  type="button"
                  onClick={() => onEdit(q)}
                  className="text-left text-sm sm:text-base font-semibold text-[var(--ink)] hover:text-[var(--accent)] transition-colors cursor-pointer truncate max-w-full"
                >
                  {q.title}
                </button>
                <span className="text-xs font-mono text-[var(--subtle)] truncate">
                  /{q.slug}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--muted)]">
                {hasSplitCounts ? (
                  <>
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                      <Eye className="w-3.5 h-3.5 text-[var(--easy)]" />
                      <span>{publicCount ?? 0} public</span>
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                      <Lock className="w-3.5 h-3.5 text-[var(--info)]" />
                      <span>{hiddenCount ?? 0} hidden</span>
                    </span>
                  </>
                ) : (
                  <span className="font-mono tabular-nums">
                    {q.testCasesCount ?? 0} test cases
                  </span>
                )}

                <span aria-hidden="true" className="text-[var(--subtle)]">
                  ·
                </span>
                <span className="font-mono text-[11px] text-[var(--muted)]">
                  {langs.join(", ")}
                </span>

                {updatedLabel && (
                  <>
                    <span aria-hidden="true" className="text-[var(--subtle)]">
                      ·
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] text-[var(--subtle)]">
                      <Clock className="w-3 h-3" />
                      <span>Updated {updatedLabel}</span>
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0 pt-3 lg:pt-0 border-t lg:border-t-0 border-[var(--border)]">
              <Link
                href={`/?problem=${encodeURIComponent(q.slug)}`}
                target="_blank"
                rel="noopener noreferrer"
                title="Open problem in student Arena"
              >
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<ExternalLink className="w-3.5 h-3.5" />}
                >
                  Arena
                </Button>
              </Link>

              <Button
                variant="outline"
                size="sm"
                leftIcon={<Edit3 className="w-3.5 h-3.5" />}
                onClick={() => onEdit(q)}
              >
                Edit
              </Button>

              <Button
                variant="danger"
                size="sm"
                leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                onClick={() => onDelete(q)}
              >
                Delete
              </Button>
            </div>
          </article>
        );
      })}
    </div>
  );
};
