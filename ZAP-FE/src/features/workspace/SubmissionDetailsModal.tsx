"use client";

import React, { useEffect, useState } from "react";
import { Check, Code2, Copy, RotateCcw, Terminal } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { getLanguageConfig } from "@/config/languages";
import { getVerdictStyle } from "@/config/statusStyles";
import { cn } from "@/lib/cn";
import type { Submission } from "@/types/compiler";
import { TestResultsViewer } from "./TestResultsViewer";

export interface SubmissionDetailsModalProps {
  submission: Submission | null;
  onClose: () => void;
  onRestore: (sub: Submission) => void;
  preventCopyPaste?: boolean;
}

export const SubmissionDetailsModal: React.FC<SubmissionDetailsModalProps> = ({
  submission,
  onClose,
  onRestore,
  preventCopyPaste = false,
}) => {
  const [activeTab, setActiveTab] = useState<"cases" | "code">("cases");
  const [caseIdx, setCaseIdx] = useState(0);
  const [copiedCode, setCopiedCode] = useState(false);

  useEffect(() => {
    if (!submission) return;
    setActiveTab("cases");
    setCopiedCode(false);
    const firstFail = submission.testResults?.findIndex((tc) => !tc.passed) ?? -1;
    setCaseIdx(firstFail >= 0 ? firstFail : 0);
  }, [submission]);

  if (!submission) return null;

  const verdictMeta = getVerdictStyle(submission.verdict || submission.status);
  const langMeta = getLanguageConfig(submission.language);
  const submittedStamp = submission.submittedAt || submission.createdAt;

  const handleCopyCode = () => {
    if (preventCopyPaste || typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(submission.sourceCode ?? "").then(() => {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    }).catch(() => {});
  };

  return (
    <Modal
      open={Boolean(submission)}
      onClose={onClose}
      size="xl"
      title={
        <div className="flex flex-wrap items-center gap-2">
          <span>Submission Details ({langMeta.label})</span>
          <span
            className={cn(
              "inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold",
              verdictMeta.className
            )}
          >
            {verdictMeta.label}
          </span>
        </div>
      }
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose}>
            Close
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => onRestore(submission)}
            leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
          >
            Restore to editor
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div
          className={cn(
            "grid gap-3 rounded-xl border border-[var(--border)] bg-[var(--inset)] p-3 text-xs",
            submission.timeSpentSeconds != null ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3"
          )}
        >
          <div>
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-[var(--subtle)]">
              Runtime
            </span>
            <span className="font-mono font-semibold text-[var(--ink)] tabular-nums">
              {submission.executionTimeMs != null ? `${submission.executionTimeMs} ms` : "-"}
            </span>
          </div>
          <div>
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-[var(--subtle)]">
              Tests passed
            </span>
            <span className="font-mono font-semibold text-[var(--ink)] tabular-nums">
              {submission.tests
                ? `${submission.tests.passed} / ${submission.tests.total}`
                : "-"}
            </span>
          </div>
          {submission.timeSpentSeconds != null && (
            <div>
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-[var(--subtle)]">
                Time taken
              </span>
              <span className="font-mono font-semibold text-[var(--ink)] tabular-nums">
                {Math.floor(submission.timeSpentSeconds / 60) > 0
                  ? `${Math.floor(submission.timeSpentSeconds / 60)}m ${submission.timeSpentSeconds % 60}s`
                  : `${submission.timeSpentSeconds}s`}
              </span>
            </div>
          )}
          <div>
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-[var(--subtle)]">
              Submitted at
            </span>
            <span className="text-[11px] font-semibold text-[var(--ink)]">
              {submittedStamp ? new Date(submittedStamp).toLocaleString() : "-"}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 border-b border-[var(--border-muted)] pb-2.5">
          <button
            type="button"
            onClick={() => setActiveTab("cases")}
            className={cn(
              "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer",
              activeTab === "cases"
                ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                : "text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)]"
            )}
          >
            <Terminal className="w-3.5 h-3.5" />
            <span>Test results &amp; data</span>
            {submission.tests && (
              <span className="text-[10px] opacity-90 tabular-nums">
                ({submission.tests.passed}/{submission.tests.total})
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("code")}
            className={cn(
              "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer",
              activeTab === "code"
                ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                : "text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)]"
            )}
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>Submitted code</span>
          </button>
        </div>

        {activeTab === "cases" ? (
          <TestResultsViewer
            submission={submission}
            selectedCaseIdx={caseIdx}
            onSelectCaseIdx={setCaseIdx}
            showSummaryHeader={false}
          />
        ) : (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--muted)]">
                Submitted code ({langMeta.label})
              </span>
              {!preventCopyPaste && (
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={handleCopyCode}
                  leftIcon={
                    copiedCode ? (
                      <Check className="w-3.5 h-3.5 text-[var(--easy)]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )
                  }
                >
                  <span className={copiedCode ? "text-[var(--easy)]" : undefined}>
                    {copiedCode ? "Copied" : "Copy"}
                  </span>
                </Button>
              )}
            </div>
            <pre
              className={cn(
                "bg-[var(--inset)] border border-[var(--border)] p-3.5 rounded-xl text-xs font-mono text-[var(--ink)] whitespace-pre-wrap max-h-80 overflow-y-auto",
                preventCopyPaste && "select-none"
              )}
            >
              {submission.sourceCode ?? ""}
            </pre>
          </div>
        )}
      </div>
    </Modal>
  );
};
