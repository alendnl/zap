"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  Contest, ContestStartResponse, ProctoringConfig, ProctoringDelta, ProctoringTelemetry, ProctoringViolation,
} from "@/types/contest";

export interface WarningToastState {
  message: string;
  type: "WARN" | "BLOCKED";
}

export interface UseContestProctoringOptions {
  contest: Contest;
  initialSession?: ContestStartResponse;
  isSubmitted: boolean;
  isSubmitting: boolean;
  isTimeUp: boolean;
  onSyncProctoringDelta: (
    updater: (prev: ProctoringTelemetry) => { next: ProctoringTelemetry; delta: ProctoringDelta }
  ) => void;
}

const TAB_SWITCH_COOLDOWN_MS = 300;

export function useContestProctoring({
  contest, initialSession, isSubmitted, isSubmitting, isTimeUp, onSyncProctoringDelta,
}: UseContestProctoringOptions) {
  const [proctoringConfig] = useState<ProctoringConfig>(() => ({
    tabSwitchEnabled: initialSession?.proctoringConfig?.tabSwitchEnabled ?? contest.proctoringConfig?.tabSwitchEnabled ?? true,
    copyPasteInterceptionEnabled: initialSession?.proctoringConfig?.copyPasteInterceptionEnabled ?? contest.proctoringConfig?.copyPasteInterceptionEnabled ?? true,
    fullscreenExitEnabled: initialSession?.proctoringConfig?.fullscreenExitEnabled ?? contest.proctoringConfig?.fullscreenExitEnabled ?? true,
    onScreenKeyboardEnabled: initialSession?.proctoringConfig?.onScreenKeyboardEnabled ?? contest.proctoringConfig?.onScreenKeyboardEnabled ?? false,
    syntaxHelperEnabled: initialSession?.proctoringConfig?.syntaxHelperEnabled ?? contest.proctoringConfig?.syntaxHelperEnabled ?? false,
  }));

  const [hasEnteredFullscreen, setHasEnteredFullscreen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [warningToast, setWarningToast] = useState<WarningToastState | null>(null);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTabSwitchAtRef = useRef<number>(0);
  const suppressFullscreenExitRef = useRef(false);
  const isSubmittingRef = useRef(isSubmitting);
  isSubmittingRef.current = isSubmitting;
  const isTimeUpRef = useRef(isTimeUp);
  isTimeUpRef.current = isTimeUp;
  const isSubmittedRef = useRef(isSubmitted);
  isSubmittedRef.current = isSubmitted;
  const syncDeltaRef = useRef(onSyncProctoringDelta);
  syncDeltaRef.current = onSyncProctoringDelta;

  const showWarningToast = useCallback((message: string, type: "WARN" | "BLOCKED", durationMs = 4000) => {
    setWarningToast({ message, type });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setWarningToast(null), durationMs);
  }, []);

  const dismissWarningToast = useCallback(() => {
    if (toastTimerRef.current) { clearTimeout(toastTimerRef.current); toastTimerRef.current = null; }
    setWarningToast(null);
  }, []);

  useEffect(() => () => { if (toastTimerRef.current) clearTimeout(toastTimerRef.current); }, []);

  const enterFullscreenAndStart = useCallback(async () => {
    if (proctoringConfig.fullscreenExitEnabled && typeof document !== "undefined") {
      try { await document.documentElement.requestFullscreen?.(); } catch (err) { console.warn("Fullscreen request failed:", err); }
      setIsFullscreen(!document.documentElement.requestFullscreen || Boolean(document.fullscreenElement));
    } else {
      setIsFullscreen(true);
    }
    setHasEnteredFullscreen(true);
  }, [proctoringConfig.fullscreenExitEnabled]);

  const resumeFullscreen = useCallback(async () => {
    if (typeof document === "undefined") return;
    try {
      await document.documentElement.requestFullscreen?.();
      setIsFullscreen(!document.documentElement.requestFullscreen || Boolean(document.fullscreenElement));
    } catch (err) { console.warn("Failed to resume fullscreen:", err); }
  }, []);

  const exitFullscreenSafely = useCallback(async () => {
    if (typeof document === "undefined") return;
    suppressFullscreenExitRef.current = true;
    try { if (document.fullscreenElement && document.exitFullscreen) await document.exitFullscreen(); } catch {}
  }, []);

  useEffect(() => {
    if (isSubmitted || !hasEnteredFullscreen || !proctoringConfig.fullscreenExitEnabled) return;
    const onFullscreenChange = () => {
      const full = Boolean(document.fullscreenElement);
      setIsFullscreen(full);
      if (!full && !suppressFullscreenExitRef.current && !isSubmittingRef.current && !isTimeUpRef.current && !isSubmittedRef.current) {
        const violation: ProctoringViolation = { type: "FULLSCREEN_EXIT", timestamp: new Date().toISOString(), details: "Candidate exited fullscreen mode" };
        syncDeltaRef.current((prev) => {
          const count = prev.fullscreenExitCount + 1;
          return { next: { ...prev, fullscreenExitCount: count, violationsLog: [...prev.violationsLog, violation] }, delta: { fullscreenExitCount: count, newViolation: violation } };
        });
      }
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, [hasEnteredFullscreen, isSubmitted, proctoringConfig.fullscreenExitEnabled]);

  useEffect(() => {
    if (isSubmitted || !hasEnteredFullscreen || !proctoringConfig.copyPasteInterceptionEnabled) return;
    const blockClipboard = (e: Event, actionType: string) => {
      e.preventDefault();
      e.stopPropagation();
      showWarningToast(`Action Blocked: ${actionType} is strictly disabled during the assessment.`, "BLOCKED", 3500);
      const violation: ProctoringViolation = { type: "COPY_PASTE", timestamp: new Date().toISOString(), details: `Attempted ${actionType}` };
      syncDeltaRef.current((prev) => {
        const count = prev.copyPasteAttempts + 1;
        return { next: { ...prev, copyPasteAttempts: count, violationsLog: [...prev.violationsLog, violation] }, delta: { copyPasteAttempts: count, newViolation: violation } };
      });
    };
    const onCopy = (e: ClipboardEvent) => blockClipboard(e, "Copy");
    const onCut = (e: ClipboardEvent) => blockClipboard(e, "Cut");
    const onPaste = (e: ClipboardEvent) => blockClipboard(e, "Paste");
    const onContext = (e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); };
    document.addEventListener("copy", onCopy, true);
    document.addEventListener("cut", onCut, true);
    document.addEventListener("paste", onPaste, true);
    document.addEventListener("contextmenu", onContext, true);
    return () => {
      document.removeEventListener("copy", onCopy, true);
      document.removeEventListener("cut", onCut, true);
      document.removeEventListener("paste", onPaste, true);
      document.removeEventListener("contextmenu", onContext, true);
    };
  }, [hasEnteredFullscreen, isSubmitted, proctoringConfig.copyPasteInterceptionEnabled, showWarningToast]);

  useEffect(() => {
    if (isSubmitted || !hasEnteredFullscreen || !proctoringConfig.tabSwitchEnabled) return;
    const recordTabSwitch = (reason: string) => {
      if (isSubmittingRef.current || isTimeUpRef.current || isSubmittedRef.current) return;
      const now = Date.now();
      if (now - lastTabSwitchAtRef.current < TAB_SWITCH_COOLDOWN_MS) return;
      lastTabSwitchAtRef.current = now;
      const violation: ProctoringViolation = { type: "TAB_SWITCH", timestamp: new Date().toISOString(), details: reason };
      syncDeltaRef.current((prev) => {
        const count = prev.tabSwitchCount + 1;
        return { next: { ...prev, tabSwitchCount: count, violationsLog: [...prev.violationsLog, violation] }, delta: { tabSwitchCount: count, newViolation: violation } };
      });
    };
    const onVis = () => {
      if (document.visibilityState === "hidden") recordTabSwitch("Tab hidden or user switched applications");
      else if (document.visibilityState === "visible") showWarningToast("Warning: Switching tabs is not allowed. Violation recorded.", "WARN", 4500);
    };
    const onBlur = () => {
      if (document.visibilityState === "visible") {
        recordTabSwitch("Window lost focus");
        showWarningToast("Warning: Assessment window lost focus. Violation recorded.", "WARN", 4500);
      }
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("blur", onBlur);
    };
  }, [hasEnteredFullscreen, isSubmitted, proctoringConfig.tabSwitchEnabled, showWarningToast]);

  return {
    proctoringConfig, hasEnteredFullscreen, isFullscreen, warningToast,
    dismissWarningToast, enterFullscreenAndStart, resumeFullscreen, exitFullscreenSafely,
  };
}
