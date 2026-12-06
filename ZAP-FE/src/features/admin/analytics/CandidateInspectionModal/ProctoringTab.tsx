"use client";

import React from "react";
import { ShieldCheck } from "lucide-react";
import type { ProctoringViolation } from "@/types/contest";

export interface ProctoringTabProps {
  violations: ProctoringViolation[];
}

export const ProctoringTab: React.FC<ProctoringTabProps> = ({ violations }) => {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between pb-2 border-b border-[var(--border)]">
        <h4 className="text-xs font-semibold uppercase font-mono text-[var(--muted)]">
          Chronological Violation Events Log
        </h4>
        <span className="text-xs font-mono font-semibold text-[var(--hard)] tabular-nums">
          {violations.length} Events Flagged
        </span>
      </div>

      {violations.length === 0 ? (
        <div className="py-12 text-center text-xs text-[var(--easy)] space-y-2">
          <ShieldCheck className="w-8 h-8 mx-auto" />
          <p className="font-bold">Zero Violations Recorded</p>
          <p className="text-[11px] text-[var(--muted)]">
            Candidate maintained fullscreen and window integrity throughout the session.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {violations.map((v, i) => (
            <div
              key={`${v.type}-${v.timestamp}-${i}`}
              className="p-3 rounded-xl border border-[var(--hard)]/25 bg-[var(--hard-bg)] flex items-start justify-between gap-3 text-xs"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <span className="w-6 h-6 rounded-md bg-[var(--surface)] border border-[var(--hard)]/30 text-[var(--hard)] flex items-center justify-center text-[10px] font-bold shrink-0 mt-0.5">
                  #{i + 1}
                </span>
                <div className="min-w-0">
                  <strong className="block text-[var(--ink)] font-mono">
                    {v.type}
                  </strong>
                  <span className="text-[11px] text-[var(--muted)] break-words">
                    {v.details || "Integrity violation recorded"}
                  </span>
                </div>
              </div>
              <span className="text-[10px] font-mono text-[var(--muted)] shrink-0">
                {new Date(v.timestamp).toLocaleTimeString()}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
