"use client";

import React from "react";
import { Check, Layers } from "lucide-react";
import { cn } from "@/lib/cn";

export interface StructureTogglesProps {
  hasMcq: boolean;
  hasCoding: boolean;
  onToggleMcq: () => void;
  onToggleCoding: () => void;
}

export const StructureToggles: React.FC<StructureTogglesProps> = ({
  hasMcq,
  hasCoding,
  onToggleMcq,
  onToggleCoding,
}) => {
  return (
    <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-4">
      <div className="pb-3 border-b border-[var(--border)]">
        <h2 className="text-sm font-semibold text-[var(--ink)] flex items-center gap-2">
          <Layers className="w-4 h-4 text-[var(--accent)]" />
          <span>2. Contest Structure &amp; Section Toggles</span>
        </h2>
        <p className="mt-1 text-xs text-[var(--muted)]">
          Choose whether this assessment includes conceptual MCQs, hands-on coding challenges, or both (scored on a normalized 100-pt scale).
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <button
          type="button"
          onClick={onToggleMcq}
          aria-pressed={hasMcq}
          className={cn(
            "p-4 rounded-xl border text-left transition-colors flex items-start gap-3.5 cursor-pointer",
            hasMcq
              ? "border-[var(--info)]/50 bg-[var(--info-bg)]"
              : "border-[var(--border)] bg-[var(--inset)] opacity-65 hover:opacity-90"
          )}
        >
          <span
            className={cn(
              "w-5 h-5 rounded-md flex items-center justify-center shrink-0 mt-0.5 border",
              hasMcq
                ? "bg-[var(--info)] border-transparent text-[#082017]"
                : "border-[var(--border-strong)]"
            )}
          >
            {hasMcq && <Check className="w-3.5 h-3.5 stroke-[3]" />}
          </span>
          <div>
            <h4 className="text-xs font-semibold text-[var(--ink)]">
              Include MCQ Section
            </h4>
            <p className="text-[11px] text-[var(--muted)] mt-0.5 leading-relaxed">
              Conceptual multiple-choice questions across DSA, DBMS, Networks, OOPS, and OS.
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={onToggleCoding}
          aria-pressed={hasCoding}
          className={cn(
            "p-4 rounded-xl border text-left transition-colors flex items-start gap-3.5 cursor-pointer",
            hasCoding
              ? "border-[var(--accent-border)] bg-[var(--accent-soft)]"
              : "border-[var(--border)] bg-[var(--inset)] opacity-65 hover:opacity-90"
          )}
        >
          <span
            className={cn(
              "w-5 h-5 rounded-md flex items-center justify-center shrink-0 mt-0.5 border",
              hasCoding
                ? "bg-[var(--accent)] border-transparent text-[var(--accent-ink)]"
                : "border-[var(--border-strong)]"
            )}
          >
            {hasCoding && <Check className="w-3.5 h-3.5 stroke-[3]" />}
          </span>
          <div>
            <h4 className="text-xs font-semibold text-[var(--ink)]">
              Include Coding Section
            </h4>
            <p className="text-[11px] text-[var(--muted)] mt-0.5 leading-relaxed">
              Hands-on algorithmic problems with Monaco editor, testcase execution, and judge evaluation.
            </p>
          </div>
        </button>
      </div>
    </section>
  );
};
