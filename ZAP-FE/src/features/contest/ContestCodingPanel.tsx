"use client";

import React, { useMemo } from "react";
import { Check, CheckCircle2 } from "lucide-react";
import type { QuestionData } from "@/features/workspace/QuestionPane";
import { StudentWorkspace } from "@/features/workspace/StudentWorkspace";
import type { UseSubmissionPollingOptions } from "@/hooks/useSubmissionPolling";
import { cn } from "@/lib/cn";
import type { Submission, SubmissionMode } from "@/services/submissionsApi";
import type { CodingProblemState, ContestCodingQuestion } from "@/types/contest";

export interface ContestCodingPanelProps {
  contestId: string;
  questions: ContestCodingQuestion[];
  currentIdx: number;
  onSelectIdx: (idx: number) => void;
  codingState: Record<string, CodingProblemState>;
  onCodeChange: (language: string, code: string) => void;
  onExecute: (
    mode: SubmissionMode,
    language: string,
    code: string,
    submittedAt?: string,
    timeSpentSeconds?: number
  ) => void;
  onSend: UseSubmissionPollingOptions["onSend"];
  onSubmissionComplete: (sub: Submission) => void;
  preventCopyPaste: boolean;
  enableOnScreenKeyboard: boolean;
  enableSyntaxHelper: boolean;
  onBackToMcq?: () => void;
}

function toQuestionData(item: ContestCodingQuestion): QuestionData {
  const upperDiff = item.difficulty?.toUpperCase();
  const difficulty =
    upperDiff === "EASY" || upperDiff === "MEDIUM" || upperDiff === "HARD"
      ? upperDiff
      : "MEDIUM";
  return {
    id: item.id,
    slug: item.slug,
    title: item.title,
    difficulty,
    // Hide topic/algorithm tags in the live contest compiler so hints aren't leaked during assessments.
    tags: [],
    statement: item.statement,
    examples: item.examples || [],
    constraints: item.constraints || [],
    starterCode: item.starterCode,
    supportedLanguages: item.supportedLanguages,
    executionLimits: item.executionLimits,
    languageLimits: item.languageLimits,
  };
}

export const ContestCodingPanel: React.FC<ContestCodingPanelProps> = ({
  contestId,
  questions,
  currentIdx,
  onSelectIdx,
  codingState,
  onCodeChange,
  onExecute,
  onSend,
  onSubmissionComplete,
  preventCopyPaste,
  enableOnScreenKeyboard,
  enableSyntaxHelper,
  onBackToMcq,
}) => {
  const currentCoding = questions[currentIdx];
  const currentQuestionData = useMemo(
    () => (currentCoding ? toQuestionData(currentCoding) : null),
    [currentCoding]
  );

  const acceptedCount = useMemo(
    () => Object.values(codingState).filter((s) => s.status === "ACCEPTED").length,
    [codingState]
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[var(--bg)]">
      <div className="shrink-0 border-b border-[var(--border)] bg-[var(--bg-elevated)] px-3 sm:px-4 h-11 flex items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {questions.map((q, idx) => {
            const isCurrent = currentIdx === idx;
            const status = codingState[q.id]?.status || "UNATTEMPTED";
            return (
              <button
                key={q.id}
                type="button"
                onClick={() => onSelectIdx(idx)}
                className={cn(
                  "flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border shrink-0 transition-colors cursor-pointer",
                  isCurrent
                    ? "bg-[var(--accent)] text-[var(--accent-ink)] border-transparent font-semibold"
                    : "bg-[var(--surface)] text-[var(--muted)] border-[var(--border)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                )}
              >
                <span className="font-mono text-[11px]">Q{idx + 1}</span>
                <span className="truncate max-w-[130px]">{q.title}</span>
                {status === "ACCEPTED" ? (
                  <CheckCircle2
                    className={cn(
                      "w-3.5 h-3.5 shrink-0",
                      isCurrent ? "text-[var(--accent-ink)]" : "text-[var(--easy)]"
                    )}
                  />
                ) : status === "SUBMITTED" ? (
                  <Check
                    className={cn(
                      "w-3.5 h-3.5 shrink-0",
                      isCurrent ? "text-[var(--accent-ink)]" : "text-[var(--info)]"
                    )}
                  />
                ) : status === "ATTEMPTED" ? (
                  <span
                    className={cn(
                      "w-2 h-2 rounded-full shrink-0",
                      isCurrent ? "bg-[var(--accent-ink)]" : "bg-[var(--med)]"
                    )}
                  />
                ) : (
                  <span
                    className={cn(
                      "w-1.5 h-1.5 rounded-full shrink-0",
                      isCurrent ? "bg-[var(--accent-ink)]/60" : "bg-[var(--subtle)]"
                    )}
                  />
                )}
              </button>
            );
          })}
        </div>

        <div className="hidden sm:flex items-center gap-2 shrink-0 text-[11px] font-mono text-[var(--muted)] tabular-nums">
          <span className="text-[var(--easy)] font-semibold">
            {acceptedCount}/{questions.length} Solved
          </span>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-hidden">
        {currentQuestionData ? (
          <StudentWorkspace
            key={currentQuestionData.id}
            question={currentQuestionData}
            contestMode
            hideHeader
            contestId={contestId}
            initialCodes={codingState[currentQuestionData.id]?.code}
            initialLanguage={codingState[currentQuestionData.id]?.lastLanguage || "python"}
            onCodeChange={onCodeChange}
            onExecute={onExecute}
            onSend={onSend}
            onSubmissionComplete={onSubmissionComplete}
            preventCopyPaste={preventCopyPaste}
            enableOnScreenKeyboard={enableOnScreenKeyboard}
            enableSyntaxHelper={enableSyntaxHelper}
            onBackToCatalog={onBackToMcq}
          />
        ) : (
          <div className="py-24 text-center text-[var(--muted)] text-xs">
            No coding questions found in this contest.
          </div>
        )}
      </div>
    </div>
  );
};
