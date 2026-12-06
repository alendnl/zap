"use client";

import React from "react";
import type { CandidateSubmissionItem } from "@/types/contest";

export interface OverviewTabProps {
  student: CandidateSubmissionItem;
  formatDuration: (seconds: number) => string;
}

export const OverviewTab: React.FC<OverviewTabProps> = ({
  student,
  formatDuration,
}) => {
  const proctoring = student.proctoring;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="p-3.5 rounded-xl bg-[var(--inset)] border border-[var(--border)]">
          <span className="text-[10px] text-[var(--subtle)] uppercase font-mono">
            Status
          </span>
          <div className="text-base font-bold font-mono text-[var(--ink)] mt-1">
            {student.status}
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-[var(--inset)] border border-[var(--border)]">
          <span className="text-[10px] text-[var(--subtle)] uppercase font-mono">
            Time Spent
          </span>
          <div className="text-base font-bold font-mono text-[var(--accent)] mt-1 tabular-nums">
            {formatDuration(student.timeSpentSeconds || 0)}
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-[var(--inset)] border border-[var(--border)]">
          <span className="text-[10px] text-[var(--subtle)] uppercase font-mono">
            MCQ Score
          </span>
          <div className="text-base font-bold font-mono text-[var(--info)] mt-1 tabular-nums">
            {student.mcqScore} pts
            {typeof student.maxMcqScore === "number" && (
              <span className="text-xs font-normal text-[var(--muted)]">
                {" "}
                / {student.maxMcqScore}
              </span>
            )}
          </div>
          <div className="text-[11px] text-[var(--muted)] mt-0.5 tabular-nums">
            {student.mcqCorrectCount} / {student.mcqTotalCount} correct
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-[var(--inset)] border border-[var(--border)]">
          <span className="text-[10px] text-[var(--subtle)] uppercase font-mono">
            Coding Score
          </span>
          <div className="text-base font-bold font-mono text-[var(--easy)] mt-1 tabular-nums">
            {student.codingScore} pts
            {typeof student.maxCodingScore === "number" && (
              <span className="text-xs font-normal text-[var(--muted)]">
                {" "}
                / {student.maxCodingScore}
              </span>
            )}
          </div>
          <div className="text-[11px] text-[var(--muted)] mt-0.5 tabular-nums">
            {student.codingProblemsAttempted} / {student.codingTotalCount} attempted
          </div>
        </div>
      </div>

      <div className="p-4 rounded-xl bg-[var(--inset)] border border-[var(--border)] space-y-3">
        <span className="text-xs font-semibold text-[var(--ink)] block">
          Proctoring Telemetry Recap
        </span>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <div className="p-3 rounded-xl bg-[var(--surface)] border border-[var(--border)]">
            <span className="text-[10px] text-[var(--muted)]">Tab Switches</span>
            <div className="text-lg font-bold font-mono text-[var(--ink)] tabular-nums mt-0.5">
              {proctoring?.tabSwitchCount || 0}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-[var(--surface)] border border-[var(--border)]">
            <span className="text-[10px] text-[var(--muted)]">Copy/Paste Attempts</span>
            <div className="text-lg font-bold font-mono text-[var(--hard)] tabular-nums mt-0.5">
              {proctoring?.copyPasteAttempts || 0}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-[var(--surface)] border border-[var(--border)]">
            <span className="text-[10px] text-[var(--muted)]">Fullscreen Exits</span>
            <div className="text-lg font-bold font-mono text-[var(--med)] tabular-nums mt-0.5">
              {proctoring?.fullscreenExitCount || 0}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
