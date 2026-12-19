"use client";

import React from "react";
import {
  AlertTriangle,
  BookOpen,
  ChevronRight,
  EyeOff,
  Keyboard,
  Loader2,
  Lock,
  Maximize2,
  ShieldAlert,
} from "lucide-react";
import { ThemeToggle } from "@/components/layout/ThemeToggle";
import { Button } from "@/components/ui/Button";
import type { Contest, ProctoringConfig } from "@/types/contest";

export interface ContestGroundRulesGateProps {
  contest: Contest;
  proctoringConfig: ProctoringConfig;
  isTimeUp: boolean;
  onStart: () => void;
  onExit: () => void;
}

export const ContestGroundRulesGate: React.FC<ContestGroundRulesGateProps> = ({
  contest,
  proctoringConfig,
  isTimeUp,
  onStart,
  onExit,
}) => {
  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)] flex items-center justify-center p-4">
      <div className="max-w-xl w-full bg-[var(--bg-elevated)] border border-[var(--border)] rounded-2xl p-6 sm:p-8 shadow-2xl space-y-6 relative">
        <div className="absolute top-5 right-5">
          <ThemeToggle />
        </div>

        <div className="flex items-center gap-3 pr-12">
          <div className="w-10 h-10 rounded-xl bg-[var(--accent-soft)] border border-[var(--accent-border)] flex items-center justify-center text-[var(--accent)] shrink-0">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[var(--ink)]">
              Assessment Integrity &amp; Ground Rules
            </h2>
            <p className="text-xs text-[var(--muted)] truncate">
              {contest.title} · {contest.durationMinutes} Minutes
            </p>
          </div>
        </div>

        <div className="space-y-2.5 text-xs leading-relaxed">
          {proctoringConfig.fullscreenExitEnabled && (
            <div className="p-3.5 rounded-xl bg-[var(--inset)] border border-[var(--border)] flex gap-3">
              <Maximize2 className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" />
              <div>
                <strong className="block text-[var(--ink)] mb-0.5">
                  Mandatory Fullscreen Mode
                </strong>
                <p className="text-[var(--muted)]">
                  The assessment runs in fullscreen. Exiting fullscreen locks assessment content until fullscreen is restored.
                </p>
              </div>
            </div>
          )}

          {proctoringConfig.copyPasteInterceptionEnabled && (
            <div className="p-3.5 rounded-xl bg-[var(--inset)] border border-[var(--border)] flex gap-3">
              <AlertTriangle className="w-4 h-4 text-[var(--med)] shrink-0 mt-0.5" />
              <div>
                <strong className="block text-[var(--ink)] mb-0.5">
                  Copy &amp; Paste Disabled
                </strong>
                <p className="text-[var(--muted)]">
                  Copy, cut, paste, and context menu actions are disabled and logged in your telemetry record.
                </p>
              </div>
            </div>
          )}

          {proctoringConfig.tabSwitchEnabled && (
            <div className="p-3.5 rounded-xl bg-[var(--inset)] border border-[var(--border)] flex gap-3">
              <EyeOff className="w-4 h-4 text-[var(--info)] shrink-0 mt-0.5" />
              <div>
                <strong className="block text-[var(--ink)] mb-0.5">
                  Tab Switching Monitored
                </strong>
                <p className="text-[var(--muted)]">
                  Switching tabs or moving focus away from the assessment window is recorded in real time.
                </p>
              </div>
            </div>
          )}

          {proctoringConfig.onScreenKeyboardEnabled && (
            <div className="p-3.5 rounded-xl bg-[var(--inset)] border border-[var(--border)] flex gap-3">
              <Keyboard className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" />
              <div>
                <strong className="block text-[var(--ink)] mb-0.5">
                  On-Screen Keyboard Enabled
                </strong>
                <p className="text-[var(--muted)]">
                  A clickable coding keypad is available in the bottom workspace drawer during coding challenges.
                </p>
              </div>
            </div>
          )}

          {proctoringConfig.syntaxHelperEnabled && (
            <div className="p-3.5 rounded-xl bg-[var(--inset)] border border-[var(--border)] flex gap-3">
              <BookOpen className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" />
              <div>
                <strong className="block text-[var(--ink)] mb-0.5">
                  Syntax Helper Enabled
                </strong>
                <p className="text-[var(--muted)]">
                  A language-specific syntax reference tab is available in the coding compiler for quick lookup.
                </p>
              </div>
            </div>
          )}

          <div className="p-3.5 rounded-xl bg-[var(--inset)] border border-[var(--border)] flex gap-3">
            <Lock className="w-4 h-4 text-[var(--easy)] shrink-0 mt-0.5" />
            <div>
              <strong className="block text-[var(--ink)] mb-0.5">
                Single-Attempt Policy
              </strong>
              <p className="text-[var(--muted)]">
                You have one attempt. Answers and code drafts sync automatically. Once submitted, the attempt is locked.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--border-muted)]">
          <Button variant="secondary" size="sm" onClick={onExit}>
            Cancel &amp; Return
          </Button>

          {isTimeUp ? (
            <div className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[var(--med-bg)] border border-[var(--med)]/30 text-[var(--med)] font-semibold text-xs">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Contest Time Expired · Submitting...</span>
            </div>
          ) : (
            <Button
              variant="primary"
              size="md"
              onClick={onStart}
              leftIcon={
                proctoringConfig.fullscreenExitEnabled ? (
                  <Maximize2 className="w-4 h-4" />
                ) : (
                  <ChevronRight className="w-4 h-4" />
                )
              }
            >
              {proctoringConfig.fullscreenExitEnabled
                ? "I Understand & Enter Fullscreen"
                : "I Understand & Start Assessment"}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
};
