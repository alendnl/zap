"use client";

import React from "react";
import { AlertTriangle, Loader2, Lock, Maximize2, Timer, X } from "lucide-react";
import { ThemeToggle } from "@/components/layout/ThemeToggle";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import type { WarningToastState } from "./hooks/useContestProctoring";

export interface ContestOverlaysProps {
  isTimeUp: boolean;
  isSubmitted: boolean;
  /** Tries to finish after the end that did not reach the server. */
  finishRetries: number;
  /** The server refused to finish, so trying again by itself does not help. */
  finishError: string | null;
  onRetryFinish: () => void;
  onExit: () => void;
  fullscreenExitEnabled: boolean;
  isFullscreen: boolean;
  fullscreenExitCount: number;
  onResumeFullscreen: () => void;
  warningToast: WarningToastState | null;
  onDismissToast: () => void;
}

export const ContestOverlays: React.FC<ContestOverlaysProps> = ({
  isTimeUp,
  isSubmitted,
  finishRetries,
  finishError,
  onRetryFinish,
  onExit,
  fullscreenExitEnabled,
  isFullscreen,
  fullscreenExitCount,
  onResumeFullscreen,
  warningToast,
  onDismissToast,
}) => {
  const showTimeExpiredOverlay = isTimeUp && !isSubmitted;
  const showFullscreenLockOverlay =
    !showTimeExpiredOverlay && !isSubmitted && fullscreenExitEnabled && !isFullscreen;

  return (
    <>
      {showTimeExpiredOverlay && (
        <div className="fixed inset-0 z-50 bg-[var(--bg)]/95 backdrop-blur-md flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-[var(--bg-elevated)] border border-[var(--hard)]/40 rounded-2xl p-6 sm:p-8 text-center space-y-5 shadow-2xl">
            <div className="w-14 h-14 rounded-full bg-[var(--hard-bg)] text-[var(--hard)] mx-auto flex items-center justify-center">
              <Timer className="w-7 h-7 animate-pulse" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-lg font-bold text-[var(--ink)]">Contest Time Expired</h3>
              <p className="text-xs text-[var(--muted)] leading-relaxed">
                {finishError
                  ? "Your contest could not be finished from this page. All code you submitted and all answers that were saved before the end count."
                  : finishRetries > 0
                    ? "We cannot reach the server at the moment. All code you submitted and all answers that were saved before the end count. This page keeps trying. You can also close it and open the contest again later."
                    : "Your allocated assessment duration has elapsed. Controls are now locked while the system evaluates and submits your synced work."}
              </p>
            </div>
            {finishError ? (
              <div className="space-y-3">
                <p role="alert" className="p-3 rounded-xl bg-[var(--inset)] border border-[var(--hard)]/25 text-xs text-[var(--hard)]">{finishError}</p>
                <div className="flex justify-center gap-2">
                  <Button variant="secondary" size="sm" onClick={onExit}>Return to Contests</Button>
                  <Button variant="primary" size="sm" onClick={onRetryFinish}>Try again</Button>
                </div>
              </div>
            ) : (
              <div role="status" className="flex items-center justify-center gap-2 text-xs font-semibold text-[var(--accent)] py-1">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{finishRetries > 0 ? "Trying again..." : <>Finalizing submission &amp; generating scorecard...</>}</span>
              </div>
            )}
          </div>
        </div>
      )}

      {showFullscreenLockOverlay && (
        <div className="fixed inset-0 z-50 bg-[var(--bg)] flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-[var(--bg-elevated)] border border-[var(--hard)]/40 rounded-2xl p-6 sm:p-8 text-center space-y-5 shadow-2xl relative">
            <div className="absolute top-4 right-4">
              <ThemeToggle />
            </div>
            <div className="w-14 h-14 rounded-full bg-[var(--hard-bg)] text-[var(--hard)] mx-auto flex items-center justify-center">
              <Lock className="w-7 h-7" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-lg font-bold text-[var(--ink)]">
                Assessment Content Locked
              </h3>
              <p className="text-xs text-[var(--muted)] leading-relaxed">
                You exited fullscreen mode. Questions and code editors remain hidden until fullscreen is restored.
              </p>
            </div>
            <div className="p-3 rounded-xl bg-[var(--inset)] border border-[var(--hard)]/25 text-xs text-[var(--hard)] font-mono tabular-nums">
              Fullscreen Exits Recorded: {fullscreenExitCount}
            </div>
            <Button
              variant="primary"
              size="lg"
              className="w-full"
              onClick={onResumeFullscreen}
              leftIcon={<Maximize2 className="w-4 h-4" />}
            >
              Return to Fullscreen Assessment
            </Button>
          </div>
        </div>
      )}

      {warningToast && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 max-w-md w-full px-4 pointer-events-none">
          <div
            role="alert"
            className={cn(
              "pointer-events-auto p-3.5 rounded-xl shadow-2xl border flex items-center gap-3 text-xs bg-[var(--bg-elevated)]",
              warningToast.type === "BLOCKED"
                ? "border-[var(--hard)]/50 text-[var(--hard)]"
                : "border-[var(--med)]/50 text-[var(--med)]"
            )}
          >
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span className="flex-1 font-semibold text-[var(--ink)]">
              {warningToast.message}
            </span>
            <button
              type="button"
              onClick={onDismissToast}
              aria-label="Dismiss warning"
              className="text-[var(--muted)] hover:text-[var(--ink)] p-0.5 rounded cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </>
  );
};
