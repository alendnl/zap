"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { isTerminalStatus, submissionsApi } from "@/services/submissionsApi";
import type { Submission, SubmissionCreateRequest, SubmissionMode } from "@/types/compiler";

const POLL_INTERVAL_MS = 5000;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_ATTEMPTS = 4;
const MAX_POLL_ATTEMPTS = 60;
const RATE_LIMIT_MESSAGE =
  "Too many attempts, please wait for one minute or try after one minute.";

export interface ActiveSubmissionState extends Partial<Submission> {
  status: Submission["status"];
  mode?: SubmissionMode;
}

export interface UseSubmissionPollingOptions {
  onStatusUpdate?: (submission: Submission) => void;
  onComplete?: (submission: Submission) => void;
  onError?: (message: string) => void;
}

export interface UseSubmissionPollingResult {
  currentSubmission: ActiveSubmissionState | null;
  isRunning: boolean;
  isCancelling: boolean;
  error: string | null;
  rateLimitWarning: string | null;
  execute: (req: SubmissionCreateRequest) => Promise<Submission | null>;
  cancel: (submissionId?: string) => Promise<Submission | null>;
  reset: (nextSubmission?: ActiveSubmissionState | null) => void;
  clearError: () => void;
  clearWarning: () => void;
}

function isRateLimitError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("too many attempts") ||
    lower.includes("too many submissions") ||
    message.includes("429")
  );
}

/**
 * Manages code execution dispatch, client-side 4/minute rate limiting,
 * sequential 5-second non-overlapping polling latch, and cancellation.
 */
export function useSubmissionPolling(
  options: UseSubmissionPollingOptions = {}
): UseSubmissionPollingResult {
  const [currentSubmission, setCurrentSubmission] = useState<ActiveSubmissionState | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rateLimitWarning, setRateLimitWarning] = useState<string | null>(null);

  const pollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const warningTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activePollIdRef = useRef(0);
  const activeSubmissionIdRef = useRef<string | null>(null);
  const executionTimestampsRef = useRef<number[]>([]);
  const callbacksRef = useRef(options);
  callbacksRef.current = options;

  const cleanupPolling = useCallback(() => {
    if (pollTimeoutRef.current) {
      clearTimeout(pollTimeoutRef.current);
      pollTimeoutRef.current = null;
    }
    activePollIdRef.current += 1;
  }, []);

  const triggerRateLimitWarning = useCallback((warning: string) => {
    setRateLimitWarning(warning);
    setError(warning);
    if (warningTimeoutRef.current) clearTimeout(warningTimeoutRef.current);
    warningTimeoutRef.current = setTimeout(() => {
      setRateLimitWarning(null);
    }, RATE_LIMIT_WINDOW_MS);
  }, []);

  useEffect(() => {
    return () => {
      cleanupPolling();
      if (warningTimeoutRef.current) {
        clearTimeout(warningTimeoutRef.current);
        warningTimeoutRef.current = null;
      }
    };
  }, [cleanupPolling]);

  const execute = useCallback(
    async (req: SubmissionCreateRequest): Promise<Submission | null> => {
      if (isRunning) return null;

      const now = Date.now();
      executionTimestampsRef.current = executionTimestampsRef.current.filter(
        (timestamp) => now - timestamp < RATE_LIMIT_WINDOW_MS
      );
      if (executionTimestampsRef.current.length >= RATE_LIMIT_MAX_ATTEMPTS) {
        triggerRateLimitWarning(RATE_LIMIT_MESSAGE);
        callbacksRef.current.onError?.(RATE_LIMIT_MESSAGE);
        return null;
      }

      setRateLimitWarning(null);
      setError(null);
      cleanupPolling();
      setIsRunning(true);
      setCurrentSubmission({ status: "QUEUED", mode: req.mode });

      const currentPollId = ++activePollIdRef.current;

      try {
        const createRes = await submissionsApi.create(req);
        if (activePollIdRef.current !== currentPollId) return null;

        executionTimestampsRef.current.push(Date.now());
        const subId = createRes.submissionId;
        activeSubmissionIdRef.current = subId;
        setCurrentSubmission({ id: subId, status: createRes.status, mode: req.mode });

        let attempts = 0;
        while (attempts < MAX_POLL_ATTEMPTS && activePollIdRef.current === currentPollId) {
          attempts += 1;
          const callStart = Date.now();
          let sub: Submission;

          try {
            sub = await submissionsApi.get(subId);
          } catch (pollErr: unknown) {
            if (activePollIdRef.current !== currentPollId) return null;
            const msg = pollErr instanceof Error ? pollErr.message : "Unknown polling error.";
            const displayMsg = `Failed to fetch status for submission ${subId}: ${msg}`;
            setCurrentSubmission((prev) => (prev ? { ...prev, errorMessage: displayMsg } : prev));
            setError(displayMsg);
            callbacksRef.current.onError?.(displayMsg);
            return null;
          }

          if (activePollIdRef.current !== currentPollId) return null;
          setCurrentSubmission(sub);
          callbacksRef.current.onStatusUpdate?.(sub);

          if (isTerminalStatus(sub.status)) {
            activeSubmissionIdRef.current = null;
            callbacksRef.current.onComplete?.(sub);
            return sub;
          }

          const waitTime = Math.max(0, POLL_INTERVAL_MS - (Date.now() - callStart));
          if (waitTime > 0) {
            await new Promise<void>((resolve) => {
              pollTimeoutRef.current = setTimeout(resolve, waitTime);
            });
          }
        }

        if (attempts >= MAX_POLL_ATTEMPTS && activePollIdRef.current === currentPollId) {
          const timeoutMsg = "Execution timed out. Please try running again.";
          setError(timeoutMsg);
          callbacksRef.current.onError?.(timeoutMsg);
        }
        return null;
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : "Unknown submission error.";
        if (isRateLimitError(message)) {
          triggerRateLimitWarning(RATE_LIMIT_MESSAGE);
          callbacksRef.current.onError?.(RATE_LIMIT_MESSAGE);
        } else {
          setError(message);
          callbacksRef.current.onError?.(message);
        }
        setCurrentSubmission((prev) => ({ ...(prev ?? {}), status: "FAILED", errorMessage: message }));
        return null;
      } finally {
        if (activePollIdRef.current === currentPollId) {
          activeSubmissionIdRef.current = null;
          setIsRunning(false);
        }
      }
    },
    [cleanupPolling, isRunning, triggerRateLimitWarning]
  );

  const cancel = useCallback(
    async (submissionId?: string): Promise<Submission | null> => {
      const targetId = submissionId ?? activeSubmissionIdRef.current ?? currentSubmission?.id;
      cleanupPolling();
      activeSubmissionIdRef.current = null;
      setIsRunning(false);
      if (!targetId) return null;

      setIsCancelling(true);
      try {
        const cancelled = await submissionsApi.cancel(targetId);
        setCurrentSubmission(cancelled);
        callbacksRef.current.onComplete?.(cancelled);
        return cancelled;
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Unable to cancel submission.");
        return null;
      } finally {
        setIsCancelling(false);
      }
    },
    [cleanupPolling, currentSubmission?.id]
  );

  const reset = useCallback(
    (nextSubmission: ActiveSubmissionState | null = null) => {
      cleanupPolling();
      activeSubmissionIdRef.current = null;
      setIsRunning(false);
      setIsCancelling(false);
      setError(null);
      setRateLimitWarning(null);
      setCurrentSubmission(nextSubmission);
    },
    [cleanupPolling]
  );

  const clearError = useCallback(() => setError(null), []);
  const clearWarning = useCallback(() => setRateLimitWarning(null), []);

  return {
    currentSubmission,
    isRunning,
    isCancelling,
    error,
    rateLimitWarning,
    execute,
    cancel,
    reset,
    clearError,
    clearWarning,
  };
}
