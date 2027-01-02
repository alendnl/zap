"use client";

import React, { useState } from "react";
import { Check, Clock, Copy, Cpu, Lock } from "lucide-react";
import { Badge, type BadgeVariant } from "@/components/ui/Badge";
import { getLanguageConfig } from "@/config/languages";
import { splitLists } from "@/lib/listBlocks";
import { parsePicture, splitQuestionText } from "@/lib/questionText";
import { formatSeconds, limitsFor } from "@/lib/questionLimits";
import type { Difficulty, ExecutionLimits, LanguageLimits, QuestionExample } from "@/types/question";

export interface QuestionData {
  id: string;
  slug: string;
  title: string;
  difficulty: Difficulty;
  tags: string[];
  statement: string;
  examples: QuestionExample[];
  constraints: string[];
  starterCode?: Record<string, string>;
  supportedLanguages?: string[];
  executionLimits?: ExecutionLimits;
  languageLimits?: LanguageLimits;
  hiddenTestCasesCount?: number;
}

export interface QuestionPaneProps {
  question: QuestionData;
  /** The limits are shown for this language. */
  language: string;
  preventCopyPaste?: boolean;
}

const DIFFICULTY_VARIANT: Record<string, BadgeVariant> = {
  EASY: "easy",
  MEDIUM: "medium",
  HARD: "hard",
};

function renderInlineFormatting(text: string): React.ReactNode[] {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((part, idx) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
      return (
        <code
          key={idx}
          className="rounded bg-[var(--inset)] border border-[var(--border-muted)] px-1.5 py-0.5 font-mono text-[12px] text-[var(--ink)]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length >= 4) {
      return (
        <strong key={idx} className="font-semibold text-[var(--ink)]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

/** Formats every text of a question: paragraphs, lists, `code`, **bold**, ``` blocks and pictures. */
export function renderStatementBlocks(statement: string): React.ReactNode {
  return splitQuestionText(statement).map((part, idx, parts) => {
    // A ``` block or a picture has its own margin, so the empty lines around it are dropped.
    let seg = part;
    if (idx > 0) seg = seg.replace(/^(\s*\n)+/, "");
    if (idx < parts.length - 1) seg = seg.trimEnd();
    if (seg.startsWith("```") && seg.endsWith("```")) {
      const inner = seg.slice(3, -3).replace(/^[a-zA-Z0-9_-]*\n/, "").trimEnd();
      return (
        <pre
          key={idx}
          className="my-2 overflow-x-auto rounded-lg border border-[var(--border)] bg-[var(--inset)] p-3 font-mono text-xs text-[var(--ink)] leading-relaxed"
        >
          {inner}
        </pre>
      );
    }
    if (!seg) return null;
    const picture = parsePicture(seg);
    if (picture) {
      return (
        <div
          key={idx}
          className="my-3 flex justify-center rounded-lg border border-[var(--border-muted)] bg-[var(--surface)] p-2"
        >
          <img src={picture.src} alt={picture.alt} className="max-h-72 max-w-full rounded object-contain" />
        </div>
      );
    }
    return (
      <React.Fragment key={idx}>
        {splitLists(seg).map((block, blockIdx) =>
          block.kind === "text" ? (
            <div key={blockIdx} className="whitespace-pre-wrap">
              {renderInlineFormatting(block.text)}
            </div>
          ) : (
            <ul key={blockIdx} className="my-2 space-y-1">
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx} className={`flex gap-2 ${item.depth ? "pl-5" : ""}`}>
                  <span className="shrink-0 select-none text-[var(--subtle)]">{item.marker}</span>
                  <span className="min-w-0 break-words">{renderInlineFormatting(item.text)}</span>
                </li>
              ))}
            </ul>
          ),
        )}
      </React.Fragment>
    );
  });
}

function resolveExampleImage(slug: string, ex: QuestionExample, idx: number): string | undefined {
  if (ex.image) return ex.image;
  if (slug === "binary-tree-maximum-path-sum") {
    if (idx === 0) return "/images/binary-tree-max-path-1.jpg";
    if (idx === 1) return "/images/binary-tree-max-path-2.jpg";
  }
  return undefined;
}

export const QuestionPane: React.FC<QuestionPaneProps> = ({
  question,
  language,
  preventCopyPaste = false,
}) => {
  const limits = limitsFor(question, language);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [failedImages, setFailedImages] = useState<Record<number, boolean>>({});
  const difficultyLabel =
    question.difficulty.charAt(0) + question.difficulty.slice(1).toLowerCase();

  const handleCopyInput = (idx: number, input: string) => {
    if (preventCopyPaste || typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard
      .writeText(input)
      .then(() => {
        setCopiedIdx(idx);
        setTimeout(() => setCopiedIdx((prev) => (prev === idx ? null : prev)), 1800);
      })
      .catch(() => {});
  };

  return (
    <div className="h-full min-h-0 min-w-0 flex flex-col overflow-y-auto bg-[var(--bg-elevated)] p-4 sm:p-5 space-y-5 text-[var(--ink)]">
      <div className="space-y-3 border-b border-[var(--border-muted)] pb-4">
        <div className="flex items-center gap-2 flex-wrap">
          <Badge variant={DIFFICULTY_VARIANT[question.difficulty.toUpperCase()] ?? "neutral"} dot>
            {difficultyLabel}
          </Badge>
          {limits && (
            <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--inset)] px-2 py-0.5 font-mono text-[11px] text-[var(--muted)]">
              <Clock className="w-3 h-3 text-[var(--accent)]" />
              {question.languageLimits && <span>{getLanguageConfig(language).shortLabel}</span>}
              <span>{formatSeconds(limits.timeMs)}s</span>
              <span aria-hidden="true">·</span>
              <Cpu className="w-3 h-3 text-[var(--muted)]" />
              <span>{limits.memoryMb}MB</span>
            </span>
          )}
          {question.hiddenTestCasesCount != null && question.hiddenTestCasesCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--inset)] px-2 py-0.5 text-[11px] text-[var(--muted)]">
              <Lock className="w-3 h-3 text-[var(--subtle)]" />
              <span>
                {question.hiddenTestCasesCount} hidden test
                {question.hiddenTestCasesCount === 1 ? "" : "s"}
              </span>
            </span>
          )}
        </div>
        <h1 className="text-xl font-bold tracking-tight text-[var(--ink)] leading-snug">
          {question.title}
        </h1>
        {question.tags?.length > 0 && (
          <div className="flex gap-1.5 flex-wrap">
            {question.tags.map((tag) => (
              <span
                key={tag}
                className="text-[11px] text-[var(--muted)] bg-[var(--surface)] border border-[var(--border)] px-2 py-0.5 rounded-md"
              >
                {tag}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="text-[14px] leading-relaxed text-[var(--ink)]/90 space-y-2">
        {renderStatementBlocks(question.statement)}
      </div>

      {question.examples?.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-[11px] font-semibold text-[var(--muted)] uppercase tracking-wider">
            Examples
          </h2>
          {question.examples.map((ex, idx) => {
            const imgSrc = !failedImages[idx] ? resolveExampleImage(question.slug, ex, idx) : undefined;
            return (
              <div
                key={idx}
                className="bg-[var(--inset)] border border-[var(--border)] rounded-xl p-3.5 space-y-2 text-xs font-mono"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-sans font-semibold text-[var(--accent)]">
                    Example {idx + 1}
                  </span>
                  {!preventCopyPaste && (
                    <button
                      type="button"
                      onClick={() => handleCopyInput(idx, ex.input)}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 font-sans text-[11px] font-medium text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                    >
                      {copiedIdx === idx ? (
                        <>
                          <Check className="w-3 h-3 text-[var(--easy)]" />
                          <span className="text-[var(--easy)]">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Copy input</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
                {imgSrc && (
                  <div className="my-2 flex justify-center bg-[var(--surface)] p-2 rounded-lg border border-[var(--border-muted)]">
                    <img
                      src={imgSrc}
                      alt={`Example ${idx + 1} diagram`}
                      onError={() => setFailedImages((prev) => ({ ...prev, [idx]: true }))}
                      className="max-h-52 max-w-full object-contain rounded"
                    />
                  </div>
                )}
                <div className="break-words leading-relaxed">
                  <span className="text-[var(--subtle)] select-none">Input: </span>
                  <span className="text-[var(--ink)]">{ex.input}</span>
                </div>
                <div className="break-words leading-relaxed">
                  <span className="text-[var(--subtle)] select-none">Output: </span>
                  <span className="text-[var(--ink)]">{ex.output}</span>
                </div>
                {ex.explanation && (
                  <div className="font-sans text-[13px] text-[var(--muted)] pt-1 leading-relaxed">
                    <span className="text-[var(--subtle)] font-mono text-xs select-none">
                      Explanation:{" "}
                    </span>
                    {renderStatementBlocks(ex.explanation)}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {question.constraints?.length > 0 && (
        <div className="space-y-2 pt-1">
          <h2 className="text-[11px] font-semibold text-[var(--muted)] uppercase tracking-wider">
            Constraints
          </h2>
          <ul className="rounded-xl border border-[var(--border)] bg-[var(--inset)] p-3.5 list-disc list-inside space-y-1.5 text-xs font-mono text-[var(--muted)]">
            {question.constraints.map((c, i) => (
              <li key={i} className="leading-relaxed">{c}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};
