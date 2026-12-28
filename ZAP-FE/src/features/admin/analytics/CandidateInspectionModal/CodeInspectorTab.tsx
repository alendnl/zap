"use client";

import React, { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { formatVerdictLabel, getDifficultyStyle } from "@/config/statusStyles";
import { contestItemLabel } from "@/lib/contestFinish";
import type { CodingProblemState, CodingReviewItem } from "@/types/contest";

export interface CodeInspectorTabProps {
  problems: CodingReviewItem[];
  codingState?: Record<string, CodingProblemState>;
}

export const CodeInspectorTab: React.FC<CodeInspectorTabProps> = ({
  problems,
  codingState,
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [selectedLangByProblem, setSelectedLangByProblem] = useState<Record<string, string>>({});

  const copyCode = async (qid: string, code: string) => {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    await navigator.clipboard.writeText(code);
    setCopiedId(qid);
    setTimeout(() => setCopiedId((prev) => (prev === qid ? null : prev)), 2500);
  };

  if (problems.length === 0) {
    return (
      <div className="py-12 text-center text-xs text-[var(--muted)]">
        No coding problems recorded for this candidate.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {problems.map((p, idx) => {
        const probState = codingState?.[p.questionId];
        const savedLangs = Object.keys(probState?.code || {}).filter((lang) =>
          Boolean(probState?.code?.[lang]?.trim())
        );
        const activeLang =
          selectedLangByProblem[p.questionId] ||
          probState?.lastLanguage ||
          savedLangs[0] ||
          "python";
        const sourceCode =
          probState?.code?.[activeLang] || "// No code saved for this problem.";
        const diffMeta = getDifficultyStyle(p.difficulty);

        return (
          <div
            key={p.questionId}
            className="bg-[var(--inset)] border border-[var(--border)] rounded-xl p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border)]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-sm text-[var(--ink)]">
                  P{idx + 1}. {p.title}
                </span>
                <span className={`text-[10px] font-mono px-2 py-0.5 rounded font-semibold ${diffMeta.className}`}>
                  {diffMeta.label}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant={p.status === "ACCEPTED" ? "easy" : "info"}
                  className="font-mono font-semibold"
                >
                  {contestItemLabel(p.status) ?? formatVerdictLabel(p.status)} ({p.score}%)
                </Badge>
                {p.pending && <Badge variant="info" className="font-mono">Still checking</Badge>}
                {p.systemError && <Badge variant="danger" className="font-mono" title="A submission for this question ended in a system error and got no marks.">System Error</Badge>}
                {typeof p.totalTestCases === "number" && p.totalTestCases > 0 && (
                  <Badge variant="neutral" className="font-mono">
                    {p.passedTestCases ?? 0}/{p.totalTestCases} tests
                  </Badge>
                )}
                <Button
                  variant="secondary"
                  size="xs"
                  leftIcon={
                    copiedId === p.questionId ? (
                      <Check className="w-3 h-3 text-[var(--easy)]" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )
                  }
                  onClick={() => void copyCode(p.questionId, sourceCode)}
                >
                  {copiedId === p.questionId ? "Copied" : "Copy Code"}
                </Button>
              </div>
            </div>

            {savedLangs.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-[var(--muted)]">Saved languages:</span>
                {savedLangs.map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() =>
                      setSelectedLangByProblem((prev) => ({ ...prev, [p.questionId]: lang }))
                    }
                    className={`px-2 py-0.5 rounded font-mono uppercase cursor-pointer border transition-colors ${
                      activeLang === lang
                        ? "bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent-border)] font-semibold"
                        : "bg-[var(--surface)] text-[var(--muted)] border-[var(--border)] hover:text-[var(--ink)]"
                    }`}
                  >
                    {lang}
                  </button>
                ))}
              </div>
            )}

            <div className="rounded-xl overflow-hidden border border-[var(--border)] bg-[var(--bg-elevated)]">
              <div className="px-3 py-1.5 bg-[var(--surface)] border-b border-[var(--border)] flex items-center justify-between text-[10px] font-mono text-[var(--muted)]">
                <span>Language: {activeLang.toUpperCase()}</span>
                <span>Verdict: {contestItemLabel(p.status) ?? formatVerdictLabel(probState?.bestVerdict || p.status)}</span>
              </div>
              <pre className="p-4 text-xs font-mono text-[var(--ink)] overflow-x-auto leading-relaxed max-h-80">
                <code>{sourceCode}</code>
              </pre>
            </div>
          </div>
        );
      })}
    </div>
  );
};
