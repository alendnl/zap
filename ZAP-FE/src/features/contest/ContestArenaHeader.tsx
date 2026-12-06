"use client";

import React from "react";
import { BookOpen, Clock, Code2, Send, ShieldCheck, Zap } from "lucide-react";
import { ThemeToggle } from "@/components/layout/ThemeToggle";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import type { ProctoringTelemetry } from "@/types/contest";
import { formatContestTimer } from "./hooks/useContestTimer";

export interface ContestArenaHeaderProps {
  title: string;
  activeSection: "mcq" | "coding";
  onSectionChange: (section: "mcq" | "coding") => void;
  mcqTotal: number;
  mcqAnswered: number;
  codingTotal: number;
  codingAccepted: number;
  proctoring: ProctoringTelemetry;
  secondsRemaining: number;
  isTimeUp: boolean;
  isSubmitting: boolean;
  onOpenSubmit: () => void;
}

export const ContestArenaHeader: React.FC<ContestArenaHeaderProps> = ({
  title,
  activeSection,
  onSectionChange,
  mcqTotal,
  mcqAnswered,
  codingTotal,
  codingAccepted,
  proctoring,
  secondsRemaining,
  isTimeUp,
  isSubmitting,
  onOpenSubmit,
}) => {
  const totalInfractions =
    proctoring.tabSwitchCount + proctoring.copyPasteAttempts + proctoring.fullscreenExitCount;

  const isUrgent = isTimeUp || secondsRemaining <= 0;
  const isWarning = !isUrgent && secondsRemaining < 600;

  return (
    <header className="sticky top-0 z-30 shrink-0 h-[52px] border-b border-[var(--border)] bg-[var(--bg-elevated)] px-2.5 sm:px-4 flex items-center justify-between gap-2">
      <div className="flex items-center gap-2 min-w-0">
        <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] shrink-0">
          <Zap className="w-4 h-4 fill-current" />
        </span>
        <span className="hidden sm:inline font-bold text-xs md:text-sm tracking-tight text-[var(--ink)] truncate max-w-[140px] md:max-w-[220px] lg:max-w-xs">
          {title}
        </span>
      </div>

      {(mcqTotal > 0 || codingTotal > 0) && (
        <div
          role="tablist"
          aria-label="Contest sections"
          className="flex items-center gap-1 bg-[var(--inset)] p-1 rounded-lg border border-[var(--border)] text-xs shrink-0"
        >
          {mcqTotal > 0 && (
            <button
              type="button"
              role="tab"
              aria-selected={activeSection === "mcq"}
              onClick={() => onSectionChange("mcq")}
              className={cn(
                "flex items-center gap-1.5 px-2 sm:px-3 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap",
                activeSection === "mcq"
                  ? "bg-[var(--surface)] text-[var(--ink)] font-semibold border border-[var(--border)]"
                  : "text-[var(--muted)] hover:text-[var(--ink)] border border-transparent"
              )}
            >
              <BookOpen className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
              <span>MCQs</span>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] tabular-nums">
                {mcqAnswered}/{mcqTotal}
              </span>
            </button>
          )}

          {codingTotal > 0 && (
            <button
              type="button"
              role="tab"
              aria-selected={activeSection === "coding"}
              onClick={() => onSectionChange("coding")}
              className={cn(
                "flex items-center gap-1.5 px-2 sm:px-3 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap",
                activeSection === "coding"
                  ? "bg-[var(--surface)] text-[var(--ink)] font-semibold border border-[var(--border)]"
                  : "text-[var(--muted)] hover:text-[var(--ink)] border border-transparent"
              )}
            >
              <Code2 className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
              <span>Coding</span>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--easy-bg)] text-[var(--easy)] tabular-nums">
                {codingAccepted}/{codingTotal}
              </span>
            </button>
          )}
        </div>
      )}

      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        <div
          title="Proctoring telemetry: Tab switches · Copy attempts · Fullscreen exits"
          className={cn(
            "hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-mono tabular-nums",
            totalInfractions > 0
              ? "bg-[var(--med-bg)] border-[var(--med)]/30 text-[var(--med)]"
              : "bg-[var(--surface)] border-[var(--border)] text-[var(--muted)]"
          )}
        >
          <ShieldCheck className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
          <span>Tabs {proctoring.tabSwitchCount}</span>
          <span aria-hidden="true">·</span>
          <span>Copy {proctoring.copyPasteAttempts}</span>
          <span aria-hidden="true">·</span>
          <span>FS {proctoring.fullscreenExitCount}</span>
        </div>

        <div
          title="Time remaining"
          className={cn(
            "inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border font-mono text-xs font-semibold tabular-nums",
            isUrgent
              ? "bg-[var(--hard-bg)] text-[var(--hard)] border-[var(--hard)]/40"
              : isWarning
                ? "bg-[var(--hard-bg)] text-[var(--hard)] border-[var(--hard)]/30 animate-pulse"
                : "bg-[var(--surface)] text-[var(--ink)] border-[var(--border)]"
          )}
        >
          <Clock className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />
          <span>{isUrgent ? "00:00" : formatContestTimer(secondsRemaining)}</span>
        </div>

        <ThemeToggle className="w-8 h-8" />

        <Button
          variant="primary"
          size="sm"
          loading={isSubmitting}
          disabled={isTimeUp || isSubmitting}
          onClick={onOpenSubmit}
          leftIcon={<Send className="w-3.5 h-3.5" />}
        >
          <span className="hidden sm:inline">{isSubmitting ? "Submitting..." : "Submit"}</span>
          <span className="sm:hidden">{isSubmitting ? "..." : "Submit"}</span>
        </Button>
      </div>
    </header>
  );
};
