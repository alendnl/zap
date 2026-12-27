"use client";

import React from "react";
import { AlertTriangle, Check, CheckCircle2, Info, Loader2, Lock, Plus, Terminal, X, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { formatVerdictLabel, getVerdictStyle } from "@/config/statusStyles";
import { cn } from "@/lib/cn";
import { submissionNotice } from "@/lib/submissionNotice";
import type { Submission } from "@/types/compiler";

export interface TestResultsViewerProps {
  submission: Partial<Submission> | null;
  isRunning?: boolean;
  isCancelling?: boolean;
  onCancel?: () => void;
  selectedCaseIdx: number;
  onSelectCaseIdx: (idx: number) => void;
  rateLimitWarning?: string | null;
  errorNotice?: string | null;
  showSummaryHeader?: boolean;
  emptyMessage?: string;
  allowCustomInput?: boolean;
  customInputEnabled?: boolean;
  customInput?: string;
  onToggleCustomInput?: (enabled: boolean) => void;
  onCustomInputChange?: (value: string) => void;
}

function OutputBlock({
  label,
  content,
  tone = "neutral",
  badge,
}: {
  label: string;
  content: string;
  tone?: "neutral" | "easy" | "hard";
  badge?: React.ReactNode;
}) {
  const toneClass =
    tone === "easy"
      ? "bg-[var(--easy-bg)] border-[var(--easy)]/25 text-[var(--easy)]"
      : tone === "hard"
        ? "bg-[var(--hard-bg)] border-[var(--hard)]/25 text-[var(--hard)]"
        : "bg-[var(--inset)] border-[var(--border)] text-[var(--ink)]";

  return (
    <div>
      <div className="text-[11px] font-semibold text-[var(--muted)] mb-1 flex items-center justify-between">
        <span className={tone === "hard" ? "text-[var(--hard)]" : undefined}>{label}</span>
        {badge}
      </div>
      <pre className={cn("p-2.5 rounded-lg text-xs font-mono whitespace-pre-wrap max-h-36 overflow-y-auto border", toneClass)}>
        {content}
      </pre>
    </div>
  );
}

export const TestResultsViewer: React.FC<TestResultsViewerProps> = ({
  submission,
  isRunning = false,
  isCancelling = false,
  onCancel,
  selectedCaseIdx,
  onSelectCaseIdx,
  rateLimitWarning,
  errorNotice,
  showSummaryHeader = true,
  emptyMessage = 'Click "Run" to test your solution with sample test cases or "Submit" for complete evaluation.',
  allowCustomInput = false,
  customInputEnabled = false,
  customInput = "",
  onToggleCustomInput,
  onCustomInputChange,
}) => {
  const customEditorNode = allowCustomInput ? (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Terminal className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
          <span className="text-xs font-semibold text-[var(--ink)]">Custom Test Case Input</span>
          <Badge variant="info">Run only</Badge>
        </div>
        {onToggleCustomInput && (
          <button
            type="button"
            onClick={() => {
              onToggleCustomInput(false);
              if (selectedCaseIdx === -1) onSelectCaseIdx(0);
            }}
            className="text-[11px] text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
          >
            Remove
          </button>
        )}
      </div>
      <textarea
        value={customInput}
        onChange={(e) => onCustomInputChange?.(e.target.value)}
        placeholder="Enter custom stdin input here (e.g. [2, 7, 11, 15]\n9)..."
        rows={4}
        className="w-full rounded-lg border border-[var(--border)] bg-[var(--inset)] px-3 py-2 text-xs font-mono text-[var(--ink)] placeholder:text-[var(--subtle)] focus:outline-none focus:border-[var(--accent)] resize-y"
      />
      <p className="text-[11px] text-[var(--muted)]">
        Passed to your code when you click <strong className="text-[var(--ink)]">Run</strong>. Ignored on <strong className="text-[var(--ink)]">Submit</strong> (only official open &amp; closed test cases are evaluated).
      </p>
    </div>
  ) : null;

  if (!submission) {
    return (
      <div className="space-y-3">
        {rateLimitWarning && (
          <div className="flex items-center gap-2 px-3 py-2 text-xs font-medium text-[var(--med)] bg-[var(--med-bg)] border border-[var(--med)]/30 rounded-lg">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{rateLimitWarning}</span>
          </div>
        )}
        {allowCustomInput && (
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--border-muted)]">
            <span className="text-xs text-[var(--muted)]">{emptyMessage}</span>
            {!customInputEnabled && onToggleCustomInput && (
              <Button
                variant="secondary"
                size="xs"
                onClick={() => {
                  onToggleCustomInput(true);
                  onSelectCaseIdx(-1);
                }}
                leftIcon={<Plus className="w-3 h-3 text-[var(--accent)]" />}
              >
                Custom Input
              </Button>
            )}
          </div>
        )}
        {customInputEnabled ? customEditorNode : (
          !allowCustomInput && <div className="py-10 text-center text-[var(--muted)] text-xs">{emptyMessage}</div>
        )}
      </div>
    );
  }

  const allResults = submission.testResults ?? [];
  const isCustomEditorSelected = allowCustomInput && customInputEnabled && selectedCaseIdx === -1;
  const safeIdx = allResults.length > 0 ? Math.max(0, Math.min(selectedCaseIdx, allResults.length - 1)) : 0;
  const activeCase = isCustomEditorSelected ? undefined : allResults[safeIdx];
  const hiddenCases = allResults.filter((tc) => tc.visibility === "HIDDEN");
  const hiddenPassed = hiddenCases.filter((tc) => tc.passed).length;
  const hiddenFailed = hiddenCases.length - hiddenPassed;
  const isInFlight = submission.status === "QUEUED" || submission.status === "RUNNING";
  const verdictMeta = getVerdictStyle(submission.verdict || submission.status);
  const notice = submissionNotice(submission, isRunning);
  const errorText = (notice ? notice.detail : submission.errorMessage) || errorNotice;

  return (
    <div className="flex flex-col gap-3">
      {showSummaryHeader && (
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[var(--border-muted)]">
          <div className="flex flex-wrap items-center gap-2.5">
            {isInFlight ? (
              <Badge variant="info" size="md" dot>
                {submission.status === "QUEUED" ? "Queued" : "Evaluating"}
              </Badge>
            ) : submission.status === "FAILED" && !submission.verdict ? (
              <Badge variant="hard" size="md" dot>Failed</Badge>
            ) : (
              <span className={cn("inline-flex items-center rounded-md px-2.5 py-0.5 text-xs font-semibold", verdictMeta.className)}>
                {verdictMeta.label}
              </span>
            )}
            {submission.executionTimeMs != null && (
              <span className="text-xs text-[var(--muted)] font-mono tabular-nums">
                Runtime: {submission.executionTimeMs} ms
              </span>
            )}
            {submission.tests && submission.tests.total > 0 && (
              <span className="text-xs text-[var(--muted)] tabular-nums">
                Tests:{" "}
                <span className={cn("font-semibold", submission.tests.passed === submission.tests.total ? "text-[var(--easy)]" : "text-[var(--med)]")}>
                  {submission.tests.passed}
                </span>{" "}
                of {submission.tests.total} passed
              </span>
            )}
          </div>

          {isRunning && (
            <div className="flex items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 text-xs text-[var(--info)] font-medium">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>{submission.status === "QUEUED" ? "Queued for sandbox..." : "Evaluating in sandbox..."}</span>
              </span>
              {onCancel && (
                <Button variant="danger" size="xs" loading={isCancelling} onClick={onCancel} leftIcon={<XCircle className="w-3.5 h-3.5" />}>
                  Cancel
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      {rateLimitWarning && (
        <div className="flex items-center gap-2 px-3 py-2 text-xs font-medium text-[var(--med)] bg-[var(--med-bg)] border border-[var(--med)]/30 rounded-lg">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{rateLimitWarning}</span>
        </div>
      )}

      {submission.compileOutput && <OutputBlock label="Compilation output" content={submission.compileOutput} tone="hard" />}
      {notice && (
        <div role="status" className={cn("flex items-start gap-2 px-3 py-2 text-xs font-medium leading-relaxed rounded-lg border", notice.tone === "info" ? "text-[var(--info)] bg-[var(--info-bg)] border-[var(--info)]/30" : "text-[var(--med)] bg-[var(--med-bg)] border-[var(--med)]/30")}>
          {notice.tone === "info" ? <Info className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
          <span>{notice.text}</span>
        </div>
      )}
      {errorText && <OutputBlock label="Error message" content={errorText} tone="hard" />}

      {allResults.length === 0 ? (
        <div className="space-y-3">
          {!isRunning && !submission.compileOutput && !notice && !errorText && (
            <div className="py-6 text-center text-xs text-[var(--muted)]">
              No individual test case results recorded for this submission.
            </div>
          )}
          {allowCustomInput && customInputEnabled && customEditorNode}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {hiddenCases.length > 0 && (
            <div className={cn("p-3 rounded-xl border text-xs flex items-center gap-2.5", hiddenFailed === 0 ? "bg-[var(--easy-bg)] border-[var(--easy)]/25 text-[var(--easy)]" : "bg-[var(--med-bg)] border-[var(--med)]/25 text-[var(--med)]")}>
              {hiddenFailed === 0 ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
              <span className="font-medium">
                {hiddenFailed === 0
                  ? `All ${hiddenCases.length} hidden test cases passed.`
                  : `${hiddenPassed} of ${hiddenCases.length} hidden test cases passed (${hiddenFailed} failed).`}
              </span>
            </div>
          )}

          <div className="flex items-center gap-1.5 overflow-x-auto pb-2 border-b border-[var(--border-muted)]">
            {allResults.map((tc, idx) => {
              const isCustomResult = tc.visibility === "CUSTOM";
              const isActive = !isCustomEditorSelected && idx === safeIdx;
              return (
                <button
                  key={tc.id || idx}
                  type="button"
                  onClick={() => onSelectCaseIdx(idx)}
                  className={cn(
                    "flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap",
                    isActive ? "bg-[var(--surface)] text-[var(--ink)] border-[var(--border-strong)]" : "text-[var(--muted)] hover:text-[var(--ink)] border-transparent hover:bg-[var(--surface-hover)]"
                  )}
                >
                  <span className={cn("w-1.5 h-1.5 rounded-full shrink-0", isCustomResult ? (tc.passed ? "bg-[var(--info)]" : "bg-[var(--hard)]") : (tc.passed ? "bg-[var(--easy)]" : "bg-[var(--hard)]"))} />
                  <span>{isCustomResult ? "Custom" : `Case ${idx + 1}`}</span>
                  {tc.visibility === "HIDDEN" && (
                    <span className="inline-flex items-center gap-0.5 rounded bg-[var(--inset)] px-1 py-0.5 text-[10px] text-[var(--muted)]">
                      <Lock className="w-2.5 h-2.5" />
                      Hidden
                    </span>
                  )}
                  {isCustomResult ? (
                    <span className={cn("text-[10px] px-1.5 py-0.5 rounded font-semibold", tc.passed ? "text-[var(--info)] bg-[var(--info-bg)]" : "text-[var(--hard)] bg-[var(--hard-bg)]")}>
                      {tc.passed ? "Output" : formatVerdictLabel(tc.status)}
                    </span>
                  ) : (
                    <span className={cn("text-[10px] px-1.5 py-0.5 rounded font-semibold", tc.passed ? "text-[var(--easy)] bg-[var(--easy-bg)]" : "text-[var(--hard)] bg-[var(--hard-bg)]")}>
                      {tc.passed ? "Pass" : "Fail"}
                    </span>
                  )}
                </button>
              );
            })}
            {allowCustomInput && (
              <button
                type="button"
                onClick={() => {
                  onToggleCustomInput?.(true);
                  onSelectCaseIdx(-1);
                }}
                className={cn(
                  "flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap",
                  isCustomEditorSelected
                    ? "bg-[var(--surface)] text-[var(--ink)] border-[var(--border-strong)]"
                    : "text-[var(--accent)] hover:bg-[var(--surface-hover)] border-dashed border-[var(--border)]"
                )}
              >
                <Plus className="w-3 h-3 shrink-0" />
                <span>{customInputEnabled ? "Edit Custom" : "Custom Input"}</span>
              </button>
            )}
          </div>

          {isCustomEditorSelected && customEditorNode}

          {activeCase && (activeCase.visibility === "CUSTOM" ? (
            <div className="flex flex-col gap-2.5">
              {allowCustomInput && customInputEnabled && customEditorNode}
              <OutputBlock label="Custom input used" content={activeCase.input != null && activeCase.input.length > 0 ? activeCase.input : "(Empty input)"} />
              <OutputBlock
                label="Your output"
                tone={activeCase.passed ? "neutral" : "hard"}
                badge={<Badge variant={activeCase.passed ? "info" : "hard"}>{activeCase.passed ? "Executed" : formatVerdictLabel(activeCase.status)}</Badge>}
                content={activeCase.actualOutput != null && activeCase.actualOutput.length > 0 ? activeCase.actualOutput : "(No stdout printed)"}
              />
              {activeCase.error && <OutputBlock label="Diagnostics / stderr" content={activeCase.error} tone="hard" />}
            </div>
          ) : activeCase.visibility === "HIDDEN" ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-xl bg-[var(--surface)] border border-[var(--border)]">
                <div className="flex items-center gap-2.5">
                  <div className={cn("w-7 h-7 rounded-lg flex items-center justify-center", activeCase.passed ? "bg-[var(--easy-bg)] text-[var(--easy)]" : "bg-[var(--hard-bg)] text-[var(--hard)]")}>
                    {activeCase.passed ? <Check className="w-4 h-4" /> : <X className="w-4 h-4" />}
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-[var(--ink)] flex items-center gap-2">
                      <span>{activeCase.passed ? "Test Case Passed" : "Test Case Failed"}</span>
                      <Badge variant={activeCase.passed ? "easy" : "hard"}>{activeCase.passed ? "Passed" : formatVerdictLabel(activeCase.status || "FAILED")}</Badge>
                    </div>
                    {activeCase.executionTimeMs != null && activeCase.executionTimeMs > 0 && (
                      <div className="text-[11px] text-[var(--muted)] font-mono mt-0.5 tabular-nums">
                        Execution Time: {activeCase.executionTimeMs} ms
                      </div>
                    )}
                  </div>
                </div>
                <Badge variant="neutral" icon={<Lock className="w-3 h-3" />}>Hidden Test Case</Badge>
              </div>
              <div className="p-3.5 rounded-xl bg-[var(--info-bg)] border border-[var(--info)]/25 text-xs text-[var(--ink)] flex items-start gap-2.5">
                <Lock className="w-4 h-4 text-[var(--info)] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-medium">Test Case Data Hidden</p>
                  <p className="text-[11px] text-[var(--muted)] leading-relaxed">
                    Input and expected output values for hidden evaluation cases are masked to uphold assessment integrity.
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              <OutputBlock label="Input" content={activeCase.input != null ? activeCase.input : "(No input)"} />
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <OutputBlock label="Expected output" content={activeCase.expectedOutput != null ? activeCase.expectedOutput : "(No expected output)"} />
                <OutputBlock
                  label="Your output"
                  tone={activeCase.passed ? "easy" : "hard"}
                  badge={<Badge variant={activeCase.passed ? "easy" : "hard"}>{activeCase.passed ? "Match" : activeCase.status === "WRONG_ANSWER" ? "Mismatch" : formatVerdictLabel(activeCase.status || "FAILED")}</Badge>}
                  content={activeCase.actualOutput != null && activeCase.actualOutput.length > 0 ? activeCase.actualOutput : "(No stdout printed)"}
                />
              </div>
              {activeCase.error && <OutputBlock label="Diagnostics / stderr" content={activeCase.error} tone="hard" />}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
