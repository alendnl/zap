"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Code2, ExternalLink, FileText } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { getDifficultyStyle } from "@/config/statusStyles";
import { renderStatementBlocks } from "@/features/workspace/QuestionPane";
import { cn } from "@/lib/cn";
import type { CodingProblemState, ContestCodingQuestion } from "@/types/contest";

export interface ContestQuestionReviewModalProps {
  open: boolean;
  question: ContestCodingQuestion | null;
  codingState?: CodingProblemState | null;
  showSubmittedCode?: boolean;
  onClose: () => void;
}

export const ContestQuestionReviewModal: React.FC<ContestQuestionReviewModalProps> = ({
  open,
  question,
  codingState,
  showSubmittedCode = false,
  onClose,
}) => {
  const codeEntries = useMemo(() => {
    if (!showSubmittedCode || !codingState?.code) return [];
    return Object.entries(codingState.code).filter(([, src]) => Boolean(src?.trim()));
  }, [codingState, showSubmittedCode]);

  const defaultLang = useMemo(() => {
    if (codingState?.lastLanguage && codingState.code?.[codingState.lastLanguage]?.trim()) {
      return codingState.lastLanguage;
    }
    return codeEntries[0]?.[0] ?? "";
  }, [codingState, codeEntries]);

  const [selectedLang, setSelectedLang] = useState(defaultLang);

  useEffect(() => {
    setSelectedLang(defaultLang);
  }, [defaultLang, question?.id]);

  if (!question) return null;

  const diffStyle = getDifficultyStyle(question.difficulty);
  const activeCode = selectedLang ? codingState?.code?.[selectedLang] ?? "" : "";

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      title={
        <div className="flex flex-wrap items-center gap-2 pr-6">
          <span>{question.title}</span>
          <span className={cn("inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium", diffStyle.className)}>
            {diffStyle.label}
          </span>
        </div>
      }
      subtitle={
        question.tags?.length ? (
          <div className="flex flex-wrap gap-1.5 mt-1">
            {question.tags.map((tag) => (
              <Badge key={tag} variant="neutral" size="sm">
                {tag}
              </Badge>
            ))}
          </div>
        ) : undefined
      }
      footer={
        <div className="flex items-center justify-between gap-2">
          <a
            href={`/?problem=${encodeURIComponent(question.slug || question.id)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center h-8 px-3 text-xs font-medium rounded-lg gap-1.5 bg-transparent text-[var(--accent)] border border-[var(--accent-border)] hover:bg-[var(--accent-soft)] transition-colors select-none"
          >
            <Code2 className="w-3.5 h-3.5 shrink-0" />
            <span>Open in Editor</span>
            <ExternalLink className="w-3 h-3 shrink-0 opacity-80" />
          </a>
          <Button variant="secondary" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      }
    >
      <div className="space-y-6 text-sm text-[var(--ink)]">
        <section className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
            <FileText className="w-3.5 h-3.5" />
            <span>Problem Statement</span>
          </div>
          <div className="rounded-xl border border-[var(--border)] bg-[var(--inset)] p-4 text-sm leading-relaxed">
            {renderStatementBlocks(question.statement)}
          </div>
        </section>

        {question.examples?.length > 0 && (
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
              Example Test Cases
            </h3>
            <div className="space-y-3">
              {question.examples.map((ex, i) => (
                <div key={i} className="rounded-xl border border-[var(--border)] bg-[var(--inset)] p-3.5 space-y-2 text-xs">
                  <div className="font-semibold text-[var(--muted)]">Example {i + 1}</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <span className="text-[10px] uppercase font-mono text-[var(--subtle)] block mb-1">Input</span>
                      <pre className="p-2.5 rounded-lg bg-[var(--surface)] border border-[var(--border-muted)] font-mono overflow-x-auto whitespace-pre-wrap">{ex.input}</pre>
                    </div>
                    <div>
                      <span className="text-[10px] uppercase font-mono text-[var(--subtle)] block mb-1">Output</span>
                      <pre className="p-2.5 rounded-lg bg-[var(--surface)] border border-[var(--border-muted)] font-mono overflow-x-auto whitespace-pre-wrap">{ex.output}</pre>
                    </div>
                  </div>
                  {ex.explanation && (
                    <div className="text-[var(--muted)] leading-relaxed">
                      <span className="font-semibold text-[var(--ink)]">Explanation: </span>
                      {renderStatementBlocks(ex.explanation)}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {question.constraints?.length > 0 && (
          <section className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
              Constraints
            </h3>
            <ul className="rounded-xl border border-[var(--border)] bg-[var(--inset)] p-4 space-y-1.5 text-xs font-mono text-[var(--ink)]/90 list-disc list-inside">
              {question.constraints.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          </section>
        )}

        {showSubmittedCode && (
          <section className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
                <Code2 className="w-3.5 h-3.5" />
                <span>Your Submitted Code</span>
              </div>
              {codeEntries.length > 0 && (
                <div className="flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--inset)] p-0.5">
                  {codeEntries.map(([lang]) => (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => setSelectedLang(lang)}
                      className={cn(
                        "px-2.5 py-1 rounded-md text-[11px] font-mono uppercase cursor-pointer transition-colors",
                        selectedLang === lang
                          ? "bg-[var(--accent)] text-[var(--accent-ink)] font-semibold"
                          : "text-[var(--muted)] hover:text-[var(--ink)]"
                      )}
                    >
                      {lang}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {activeCode ? (
              <div className="rounded-xl border border-[var(--border)] bg-[var(--inset)] overflow-hidden">
                <pre className="p-4 text-xs font-mono text-[var(--ink)] overflow-x-auto leading-relaxed max-h-80">
                  {activeCode}
                </pre>
              </div>
            ) : (
              <div className="rounded-xl border border-[var(--border)] bg-[var(--inset)] p-4 text-xs text-[var(--muted)]">
                No code was written or submitted for this problem.
              </div>
            )}
          </section>
        )}
      </div>
    </Modal>
  );
};
