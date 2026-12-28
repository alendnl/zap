"use client";

import { useEffect, useMemo, useState } from "react";
import { localDeadline } from "@/lib/contestFinish";
import type { ContestClock } from "@/types/contest";

export interface UseContestTimerOptions {
  durationMinutes?: number;
  startedAt?: string;
  serverNow?: string;
  initialTimeSpentSeconds?: number;
  /** When serverNow arrived. */
  receivedAt?: number;
  /** The latest end the server has told. An admin can change it during the contest. */
  clock?: ContestClock | null;
  disabled?: boolean;
}

export interface UseContestTimerResult {
  secondsRemaining: number;
  timeSpent: number;
  isTimeUp: boolean;
}

export function formatContestTimer(secs: number): string {
  const clamped = Math.max(0, Math.floor(secs));
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const s = clamped % 60;
  if (hrs > 0) {
    return `${hrs.toString().padStart(2, "0")}:${mins.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  }
  return `${mins.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

export function useContestTimer({
  durationMinutes, startedAt, serverNow, receivedAt, initialTimeSpentSeconds, clock, disabled = false,
}: UseContestTimerOptions): UseContestTimerResult {
  const totalMs = Math.max(1, (durationMinutes || 90) * 60) * 1000;

  // Everything below is in this computer's time, however wrong its clock is.
  const startMs = useMemo(() => {
    const here = receivedAt ?? Date.now();
    const started = startedAt ? Date.parse(startedAt) : NaN;
    if (Number.isNaN(started)) return here - Math.max(0, initialTimeSpentSeconds ?? 0) * 1000;
    const server = serverNow ? Date.parse(serverNow) : NaN;
    return Number.isNaN(server) ? started : here - (server - started);
  }, [initialTimeSpentSeconds, receivedAt, serverNow, startedAt]);
  // An API of before December 2026 does not send the end.
  const endMs = clock ? localDeadline(clock) : startMs + totalMs;

  const [nowMs, setNowMs] = useState(() => Date.now());
  const isTimeUp = nowMs >= endMs;

  useEffect(() => {
    if (disabled || isTimeUp) return;
    const interval = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [disabled, isTimeUp]);

  return {
    secondsRemaining: Math.max(0, Math.ceil((endMs - nowMs) / 1000)),
    timeSpent: Math.floor(Math.min(totalMs, Math.max(0, nowMs - startMs)) / 1000),
    isTimeUp,
  };
}
