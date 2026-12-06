"use client";

import React, { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import type { MCQQuestion } from "@/types/mcq";
import { Modal } from "@/components/ui/Modal";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { getDifficultyStyle } from "@/config/statusStyles";
import { cn } from "@/lib/cn";

export interface McqPreviewModalProps {
  open: boolean;
  loading: boolean;
  question: MCQQuestion | null;
  onClose: () => void;
}

export const McqPreviewModal: React.FC<McqPreviewModalProps> = ({
  open,
  loading,
  question,
  onClose,
}) => {
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null);
  const [showExplanation, setShowExplanation] = useState(false);

  useEffect(() => {
    if (open) {
      setSelectedOptionId(null);
      setShowExplanation(false);
    }
  }, [open, question?.id]);

  const diffMeta = question ? getDifficultyStyle(question.difficulty) : null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Student Experience Preview"
      subtitle="Test option selection, code rendering, and answer key reveal."
      footer={
        <Button variant="secondary" size="sm" onClick={onClose}>
          Close Preview
        </Button>
      }
    >
      {loading || !question ? (
        <div className="py-14 flex flex-col items-center justify-center gap-2.5 text-center">
          <Loader2 className="w-6 h-6 animate-spin text-[var(--accent)]" />
          <p className="text-xs text-[var(--muted)]">Loading question preview...</p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="accent" size="sm">
              {question.category}
            </Badge>
            {diffMeta && (
              <span
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium leading-none ${diffMeta.className}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${diffMeta.dotClassName}`} />
                {diffMeta.label}
              </span>
            )}
            {question.codeSnippet && question.codeLanguage && (
              <Badge variant="info" size="sm" className="font-mono uppercase">
                {question.codeLanguage}
              </Badge>
            )}
            <span className="text-[11px] font-mono text-[var(--muted)]">
              {question.points} point{question.points !== 1 ? "s" : ""}
            </span>
          </div>

          <div className="space-y-2">
            <h3 className="text-base font-semibold text-[var(--ink)]">
              {question.title}
            </h3>
            <p className="text-xs text-[var(--muted)] leading-relaxed whitespace-pre-wrap">
              {question.statement}
            </p>
          </div>

          {question.codeSnippet && (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--inset)] p-3.5 font-mono text-xs text-[var(--ink)] overflow-x-auto">
              <pre className="whitespace-pre-wrap">{question.codeSnippet}</pre>
            </div>
          )}

          {question.imageUrl && (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--inset)] p-2 flex items-center justify-center max-h-56 overflow-hidden">
              <img
                src={question.imageUrl}
                alt={question.title}
                className="max-h-52 object-contain"
              />
            </div>
          )}

          <div className="space-y-2 pt-1">
            <p className="text-xs font-semibold text-[var(--ink)]">
              Choose the correct answer:
            </p>
            {question.options.map((opt, idx) => {
              const letter = String.fromCharCode(65 + idx);
              const isSelected = selectedOptionId === opt.id;
              const isCorrect = opt.isCorrect;

              let stateStyle =
                "border-[var(--border)] bg-[var(--inset)] hover:border-[var(--border-strong)]";
              if (showExplanation) {
                if (isCorrect) {
                  stateStyle =
                    "border-[var(--easy)] bg-[var(--easy-bg)] text-[var(--ink)]";
                } else if (isSelected && !isCorrect) {
                  stateStyle =
                    "border-[var(--hard)] bg-[var(--hard-bg)] text-[var(--ink)]";
                }
              } else if (isSelected) {
                stateStyle =
                  "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink)]";
              }

              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => !showExplanation && setSelectedOptionId(opt.id)}
                  className={cn(
                    "w-full text-left p-3.5 rounded-xl border transition-colors flex items-start gap-3 cursor-pointer",
                    stateStyle
                  )}
                >
                  <span className="w-6 h-6 rounded-md bg-[var(--surface)] border border-[var(--border)] text-[var(--ink)] font-bold text-xs flex items-center justify-center shrink-0">
                    {letter}
                  </span>

                  <div className="flex-1 text-xs min-w-0">
                    {opt.type === "code" && opt.code ? (
                      <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5 font-mono text-[11px] text-[var(--ink)] overflow-x-auto">
                        <pre className="whitespace-pre-wrap">{opt.code}</pre>
                      </div>
                    ) : opt.type === "image" && opt.imageUrl ? (
                      <img
                        src={opt.imageUrl}
                        alt={`Option ${letter}`}
                        className="max-h-24 object-contain rounded"
                      />
                    ) : (
                      <span className="font-medium text-[var(--ink)]">{opt.text}</span>
                    )}
                  </div>

                  {showExplanation && isCorrect && (
                    <Badge variant="easy" size="sm" className="shrink-0">
                      Correct Answer
                    </Badge>
                  )}
                </button>
              );
            })}
          </div>

          <div className="pt-2 space-y-3">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setShowExplanation((prev) => !prev)}
            >
              {showExplanation
                ? "Hide Solution & Explanation"
                : "Reveal Answer & Explanation"}
            </Button>

            {showExplanation && question.explanation && (
              <div className="rounded-xl border border-[var(--easy)]/30 bg-[var(--easy-bg)] p-3.5 text-xs text-[var(--ink)] leading-relaxed">
                <strong className="block mb-1 font-semibold text-[var(--easy)]">
                  Explanation
                </strong>
                <p className="text-[var(--muted)] whitespace-pre-wrap">
                  {question.explanation}
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
};
