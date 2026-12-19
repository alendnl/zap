"use client";

import React from "react";
import {
  BookOpen,
  Calendar,
  Clock,
  Code2,
  Eye,
  Keyboard,
  Maximize2,
  Play,
  ShieldCheck,
  Trophy,
} from "lucide-react";
import { Badge, type BadgeVariant } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import type { ContestSummary, ProctoringConfig } from "@/types/contest";

export type ContestTimingState = "LIVE" | "UPCOMING" | "ENDED";

export const TIMING_BADGE_MAP: Record<
  ContestTimingState,
  { label: string; variant: BadgeVariant; dot: boolean }
> = {
  LIVE: { label: "Live", variant: "easy", dot: true },
  UPCOMING: { label: "Upcoming", variant: "info", dot: false },
  ENDED: { label: "Ended", variant: "neutral", dot: false },
};

export function getContestTimingState(contest: ContestSummary): ContestTimingState {
  if (contest.status === "ARCHIVED" || contest.status === "COMPLETED") return "ENDED";
  const now = Date.now();
  const startMs = contest.startTime ? Date.parse(contest.startTime) : NaN;
  const endMs = contest.endTime ? Date.parse(contest.endTime) : NaN;
  if (Number.isFinite(startMs) && now < startMs) return "UPCOMING";
  if (Number.isFinite(endMs) && now > endMs) return "ENDED";
  return "LIVE";
}

export function formatScheduleWindow(startTime?: string, endTime?: string): string {
  if (!startTime && !endTime) return "Open window · Start anytime";
  const fmt = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  const startLabel = startTime ? fmt.format(new Date(startTime)) : "Now";
  const endLabel = endTime ? fmt.format(new Date(endTime)) : "No close date";
  return `${startLabel} – ${endLabel}`;
}

export interface ContestOverviewModalProps {
  contest: ContestSummary | null;
  onClose: () => void;
  onEnterContest: (contest: ContestSummary) => Promise<void> | void;
  entering?: boolean;
}

function getProctoringRules(config?: ProctoringConfig) {
  return [
    { label: "Fullscreen mode required during assessment", enabled: config?.fullscreenExitEnabled ?? true, icon: Maximize2 },
    { label: "Tab switching and window focus monitored", enabled: config?.tabSwitchEnabled ?? true, icon: Eye },
    { label: "Copy, cut, and paste intercepted in code editor", enabled: config?.copyPasteInterceptionEnabled ?? true, icon: ShieldCheck },
    { label: "On-screen virtual keyboard enabled in coding view", enabled: config?.onScreenKeyboardEnabled ?? false, icon: Keyboard },
    { label: "Language syntax helper enabled in coding view", enabled: config?.syntaxHelperEnabled ?? false, icon: BookOpen },
  ];
}

export const ContestOverviewModal: React.FC<ContestOverviewModalProps> = ({
  contest,
  onClose,
  onEnterContest,
  entering = false,
}) => {
  if (!contest) return null;

  const timing = getContestTimingState(contest);
  const timingMeta = TIMING_BADGE_MAP[timing];
  const rules = getProctoringRules(contest.proctoringConfig);

  return (
    <Modal
      open={Boolean(contest)}
      onClose={entering ? () => {} : onClose}
      size="lg"
      closeOnBackdrop={!entering}
      closeOnEscape={!entering}
      title={contest.title}
      subtitle={`${contest.durationMinutes} Minutes · ${contest.totalPoints} Total Points`}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose} disabled={entering}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            loading={entering}
            leftIcon={!entering ? <Play className="w-3.5 h-3.5 fill-current" /> : undefined}
            onClick={() => void onEnterContest(contest)}
          >
            {entering ? "Preparing Workspace…" : timing === "ENDED" ? "Open Assessment / Scorecard" : "Start Assessment"}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={timingMeta.variant} dot={timingMeta.dot}>
            {timingMeta.label}
          </Badge>
          <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--inset)] px-2.5 py-1 text-[11px] font-mono text-[var(--muted)]">
            <Calendar className="w-3 h-3 text-[var(--subtle)]" />
            <span>{formatScheduleWindow(contest.startTime, contest.endTime)}</span>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--inset)] px-2.5 py-1 text-[11px] font-mono text-[var(--muted)]">
            <Clock className="w-3 h-3 text-[var(--subtle)]" />
            <span>{contest.durationMinutes} min</span>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--inset)] px-2.5 py-1 text-[11px] font-mono text-[var(--muted)]">
            <Trophy className="w-3 h-3 text-[var(--subtle)]" />
            <span>{contest.totalPoints} pts</span>
          </span>
        </div>

        {contest.description && (
          <p className="text-xs text-[var(--muted)] leading-relaxed whitespace-pre-line">
            {contest.description}
          </p>
        )}

        <div className="space-y-2.5">
          <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--subtle)]">
            Assessment Sections
          </p>
          {contest.hasMcq && (
            <div className="flex items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--info-bg)] text-[var(--info)]">
                <BookOpen className="w-4 h-4" />
              </div>
              <div>
                <h4 className="text-xs font-semibold text-[var(--ink)]">
                  Multiple Choice Questions ({contest.mcqQuestionsCount})
                </h4>
                <p className="mt-0.5 text-[11px] text-[var(--muted)] leading-relaxed">
                  Conceptual questions with palette navigation and review flagging.
                </p>
              </div>
            </div>
          )}
          {contest.hasCoding && (
            <div className="flex items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                <Code2 className="w-4 h-4" />
              </div>
              <div>
                <h4 className="text-xs font-semibold text-[var(--ink)]">
                  Coding Challenges ({contest.codingQuestionsCount})
                </h4>
                <p className="mt-0.5 text-[11px] text-[var(--muted)] leading-relaxed">
                  Monaco judge workspace with public test runs and multi-language submission evaluation.
                </p>
              </div>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[var(--border)] bg-[var(--inset)] p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
            <ShieldCheck className="w-4 h-4 text-[var(--accent)]" />
            <span>Proctoring &amp; Session Rules</span>
          </div>
          <ul className="space-y-1.5 text-[11px] text-[var(--muted)]">
            <li className="flex items-center gap-2">
              <Clock className="w-3.5 h-3.5 text-[var(--subtle)] shrink-0" />
              <span>Countdown starts as soon as you enter the assessment.</span>
            </li>
            {rules.map(({ label, enabled, icon: Icon }) => (
              <li key={label} className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <Icon className="w-3.5 h-3.5 text-[var(--subtle)] shrink-0" />
                  <span>{label}</span>
                </span>
                <span className={enabled ? "font-mono text-[10px] font-semibold text-[var(--med)]" : "font-mono text-[10px] text-[var(--subtle)]"}>
                  {enabled ? "Active" : "Off"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Modal>
  );
};
