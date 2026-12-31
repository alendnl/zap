"use client";

import React, { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { getLanguageConfig, normalizeLanguageId } from "@/config/languages";
import { cn } from "@/lib/cn";
import { questionsApi } from "@/services/questionsApi";
import type { QuestionSolution } from "@/types/question";
import { renderStatementBlocks } from "./QuestionPane";

const SECTIONS: { kind: QuestionSolution["kind"]; title: string }[] = [
  { kind: "BRUTE_FORCE", title: "Brute force" },
  { kind: "OPTIMAL", title: "Optimal" },
];

function SolutionSection({ title, solutions, preferred }: { title: string; solutions: QuestionSolution[]; preferred: string }) {
  const [picked, setPicked] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const fallback = Math.max(0, solutions.findIndex((s) => normalizeLanguageId(s.language) === preferred));
  const current = solutions[picked ?? fallback] ?? solutions[0];
  const explanation = current.explanation || solutions.find((s) => s.explanation)?.explanation;

  const copy = () => {
    void navigator.clipboard?.writeText(current.code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <section className="space-y-3">
      <h2 className="text-base font-bold text-[var(--ink)]">{title}</h2>
      {explanation && (
        <div className="text-[14px] leading-relaxed text-[var(--ink)]/90 space-y-2">{renderStatementBlocks(explanation)}</div>
      )}
      <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--inset)]">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-2 py-1.5">
          <div className="flex flex-wrap gap-1">
            {solutions.map((s, i) => (
              <button
                key={`${s.language}-${i}`}
                type="button"
                aria-pressed={s === current}
                onClick={() => setPicked(i)}
                className={cn(
                  "rounded-md px-2 py-0.5 text-[11px] font-semibold cursor-pointer transition-colors",
                  s === current ? "bg-[var(--surface)] text-[var(--ink)] border border-[var(--border)]" : "text-[var(--muted)] hover:text-[var(--ink)]",
                )}
              >
                {getLanguageConfig(normalizeLanguageId(s.language)).shortLabel}
              </button>
            ))}
          </div>
          <button type="button" onClick={copy} title="Copy code" className="rounded-md p-1 text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer">
            {copied ? <Check className="w-3.5 h-3.5 text-[var(--easy)]" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
        </div>
        <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed text-[var(--ink)]">{current.code}</pre>
      </div>
    </section>
  );
}

/** Brute force, then optimal: each with its explanation and its code in every language. */
export function SolutionsView({ solutions, language }: { solutions: QuestionSolution[]; language: string }) {
  if (!solutions.length) return <p className="text-xs text-[var(--muted)]">This question has no saved solutions.</p>;
  return (
    <div className="space-y-6">
      {SECTIONS.map(({ kind, title }) => {
        // Solutions saved before kinds existed are optimal ones.
        const ofKind = solutions.filter((s) => (s.kind ?? "OPTIMAL") === kind);
        return ofKind.length ? <SolutionSection key={kind} title={title} solutions={ofKind} preferred={language} /> : null;
      })}
    </div>
  );
}

/** The reference solutions of a saved question, loaded for the practice workspace. Admins only. */
export function SolutionsPane({ questionId, language }: { questionId: string; language: string }) {
  const [loaded, setLoaded] = useState<{ id: string; solutions: QuestionSolution[] } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    questionsApi.getSolutions(questionId, controller.signal)
      .then((solutions) => setLoaded({ id: questionId, solutions }))
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [questionId]);

  return (
    <div className="h-full overflow-y-auto p-4">
      {loaded?.id === questionId ? (
        <SolutionsView key={questionId} solutions={loaded.solutions} language={language} />
      ) : (
        <p className="text-xs text-[var(--muted)]">{failed ? "Could not load the solutions." : "Loading…"}</p>
      )}
    </div>
  );
}
