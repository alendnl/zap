"use client";

import { useEffect, useMemo, useRef, useState } from "react";

export interface UseContestTimerOptions {
  durationMinutes?: number;
  startedAt?: string;
  serverNow?: string;
  initialTimeSpentSeconds?: number;
  disabled?: boolean;
  onTimeUp: () => void;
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
  durationMinutes,
  startedAt,
  serverNow,
  initialTimeSpentSeconds,
  disabled = false,
  onTimeUp,
}: UseContestTimerOptions): UseContestTimerResult {
  const totalSeconds = Math.max(1, (durationMinutes || 90) * 60);

  const timingAnchor = useMemo(() => {
    const mountClientMs = Date.now();
    const parsedStart = startedAt ? new Date(startedAt).getTime() : 0;
    const hasValidStart = parsedStart > 0 && !Number.isNaN(parsedStart);
    const parsedServerNow = serverNow ? new Date(serverNow).getTime() : 0;
    const clockSkewMs =
      parsedServerNow > 0 && !Number.isNaN(parsedServerNow)
        ? parsedServerNow - mountClientMs
        : 0;

    const initialElapsed = hasValidStart
      ? Math.max(0, Math.floor((mountClientMs + clockSkewMs - parsedStart) / 1000))
      : Math.max(0, initialTimeSpentSeconds ?? 0);

    return {
      hasValidStart,
      startedAtMs: parsedStart,
      clockSkewMs,
      initialElapsed,
    };
  }, [startedAt, serverNow, initialTimeSpentSeconds]);

  const [timeSpent, setTimeSpent] = useState(() =>
    Math.min(totalSeconds, timingAnchor.initialElapsed)
  );
  const [secondsRemaining, setSecondsRemaining] = useState(() =>
    Math.max(0, totalSeconds - timingAnchor.initialElapsed)
  );
  const [isTimeUp, setIsTimeUp] = useState(
    () => totalSeconds - timingAnchor.initialElapsed <= 0
  );

  const onTimeUpRef = useRef(onTimeUp);
  onTimeUpRef.current = onTimeUp;
  const fallbackElapsedRef = useRef(timingAnchor.initialElapsed);
  const firedRef = useRef(false);

  useEffect(() => {
    fallbackElapsedRef.current = timingAnchor.initialElapsed;
    const initRem = Math.max(0, totalSeconds - timingAnchor.initialElapsed);
    setTimeSpent(Math.min(totalSeconds, timingAnchor.initialElapsed));
    setSecondsRemaining(initRem);
    setIsTimeUp(initRem <= 0);
    firedRef.current = false;
  }, [timingAnchor, totalSeconds]);

  useEffect(() => {
    if (disabled) return;

    if (secondsRemaining <= 0 || isTimeUp) {
      setIsTimeUp(true);
      if (!firedRef.current) {
        firedRef.current = true;
        onTimeUpRef.current();
      }
      return;
    }

    const interval = setInterval(() => {
      let elapsed: number;
      if (timingAnchor.hasValidStart) {
        elapsed = Math.max(
          0,
          Math.floor((Date.now() + timingAnchor.clockSkewMs - timingAnchor.startedAtMs) / 1000)
        );
      } else {
        fallbackElapsedRef.current += 1;
        elapsed = fallbackElapsedRef.current;
      }

      const nextRemaining = Math.max(0, totalSeconds - elapsed);
      setTimeSpent(Math.min(totalSeconds, elapsed));
      setSecondsRemaining(nextRemaining);

      if (nextRemaining <= 0) {
        clearInterval(interval);
        setIsTimeUp(true);
        if (!firedRef.current) {
          firedRef.current = true;
          onTimeUpRef.current();
        }
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [disabled, isTimeUp, secondsRemaining, timingAnchor, totalSeconds]);

  return { secondsRemaining, timeSpent, isTimeUp };
}
