"use client";

import React from "react";
import { Badge } from "@/components/ui/Badge";
import type { MCQReviewItem } from "@/types/contest";

export interface McqReviewTabProps {
  items: MCQReviewItem[];
}

function formatOptionDisplay(
  label?: string,
  text?: string,
  id?: string,
  emptyText = "Unanswered"
): string {
  const display = text || id;
  if (!display) return emptyText;
  return label ? `${label}. ${display}` : display;
}

export const McqReviewTab: React.FC<McqReviewTabProps> = ({ items }) => {
  if (items.length === 0) {
    return (
      <div className="py-12 text-center text-xs text-[var(--muted)]">
        No MCQ breakdown available for this candidate.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {items.map((item, idx) => {
        const selectedDisplay = formatOptionDisplay(
          item.selectedOptionLabel,
          item.selectedOptionText,
          item.selectedOptionId,
          "Unanswered"
        );
        const correctDisplay = formatOptionDisplay(
          item.correctOptionLabel,
          item.correctOptionText,
          item.correctOptionId,
          "Unavailable"
        );

        return (
          <div
            key={item.questionId}
            className={`p-4 rounded-xl border text-xs space-y-3 ${
              item.isCorrect
                ? "border-[var(--easy)]/30 bg-[var(--easy-bg)]"
                : "border-[var(--hard)]/30 bg-[var(--hard-bg)]"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-[var(--ink)]">
                <span className="font-mono text-[var(--muted)] mr-1.5">Q{idx + 1}.</span>
                {item.title}
              </div>
              <div className="flex items-center gap-1.5">
                {item.category && <Badge variant="neutral">{item.category}</Badge>}
                <Badge variant={item.isCorrect ? "easy" : "hard"} className="font-mono font-bold">
                  {item.pointsAwarded}
                  {typeof item.points === "number" ? ` / ${item.points}` : ""} pts
                </Badge>
              </div>
            </div>

            <p className="text-[var(--ink)] leading-relaxed whitespace-pre-wrap">
              {item.statement}
            </p>

            {item.codeSnippet && (
              <div className="rounded-lg overflow-hidden border border-[var(--border)] bg-[var(--bg-elevated)]">
                {item.codeLanguage && (
                  <div className="px-3 py-1 border-b border-[var(--border)] bg-[var(--inset)] text-[10px] font-mono uppercase text-[var(--muted)]">
                    {item.codeLanguage}
                  </div>
                )}
                <pre className="p-3 text-xs font-mono text-[var(--ink)] overflow-x-auto leading-relaxed">
                  <code>{item.codeSnippet}</code>
                </pre>
              </div>
            )}

            {item.imageUrl && (
              <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2 w-fit max-w-full">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={item.imageUrl}
                  alt={`${item.title} attachment`}
                  className="max-h-56 rounded object-contain"
                />
              </div>
            )}

            <div className="p-3 rounded-lg bg-[var(--surface)] border border-[var(--border)] grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px]">
              <div>
                <span className="text-[var(--muted)] block text-[10px] uppercase font-mono">
                  Candidate Selected
                </span>
                <span
                  className={`font-semibold break-words ${
                    item.isCorrect ? "text-[var(--easy)]" : "text-[var(--hard)]"
                  }`}
                >
                  {selectedDisplay}
                </span>
              </div>
              <div>
                <span className="text-[var(--muted)] block text-[10px] uppercase font-mono">
                  Correct Answer
                </span>
                <span className="font-semibold text-[var(--easy)] break-words">
                  {correctDisplay}
                </span>
              </div>
            </div>

            {item.explanation && (
              <div className="p-2.5 rounded-lg bg-[var(--inset)] border border-[var(--border)] text-[11px] text-[var(--muted)] leading-relaxed">
                <span className="font-semibold text-[var(--ink)]">Explanation: </span>
                {item.explanation}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
