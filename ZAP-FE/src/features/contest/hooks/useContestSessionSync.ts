"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isTemporary } from "@/lib/submissionPolling";
import { contestApi } from "@/services/contestApi";
import { SaveQueue, type SaveQueueStatus, type SyncBatch } from "../lib/saveQueue";
import type {
  ContestClock, CodingDelta, CodingProblemState, ContestCodingQuestion, ContestSessionSyncRequest,
  ContestStartResponse, ContestSubmitResponse, MCQDelta, ProctoringDelta, ProctoringTelemetry, ReviewDelta,
} from "@/types/contest";

interface LocalContestCache {
  sessionId?: string;
  startedAt?: string;
  savedAt?: number;
  pendingMcqSync?: boolean;
  mcqAnswers?: Record<string, string>;
  mcqSubmittedAt?: Record<string, string>;
  reviewedQuestionIds?: string[];
  codingState?: Record<string, CodingProblemState>;
  proctoring?: ProctoringTelemetry;
  timeSpentSeconds?: number;
}

const RESEND_AFTER_MS = 10_000;

const STATUS_RANK: Record<string, number> = { UNATTEMPTED: 0, ATTEMPTED: 1, SUBMITTED: 2, ACCEPTED: 3 };

function mergeCodingStates(
  questions: ContestCodingQuestion[],
  serverMap?: Record<string, CodingProblemState>,
  cacheMap?: Record<string, CodingProblemState>
): Record<string, CodingProblemState> {
  const merged: Record<string, CodingProblemState> = {};
  const allIds = new Set<string>([...questions.map((q) => q.id), ...Object.keys(serverMap || {}), ...Object.keys(cacheMap || {})]);
  for (const qid of allIds) {
    const q = questions.find((item) => item.id === qid);
    const server = serverMap?.[qid];
    const cache = cacheMap?.[qid];
    const serverRank = STATUS_RANK[server?.status || "UNATTEMPTED"] ?? 0;
    const cacheRank = STATUS_RANK[cache?.status || "UNATTEMPTED"] ?? 0;
    const primary = serverRank >= cacheRank ? server : cache;
    const secondary = serverRank >= cacheRank ? cache : server;
    merged[qid] = {
      code: { ...(q?.starterCode || {}), ...(server?.code || {}), ...(cache?.code || {}) },
      lastLanguage: cache?.lastLanguage || server?.lastLanguage || "python",
      status: primary?.status || "UNATTEMPTED",
      bestVerdict: primary?.bestVerdict ?? secondary?.bestVerdict,
      lastSubmissionId: primary?.lastSubmissionId ?? secondary?.lastSubmissionId,
      passedTestCases: primary?.passedTestCases ?? secondary?.passedTestCases,
      totalTestCases: primary?.totalTestCases ?? secondary?.totalTestCases,
      passPercentage: Math.max(server?.passPercentage ?? 0, cache?.passPercentage ?? 0),
      submittedAt: primary?.submittedAt ?? secondary?.submittedAt,
      timeSpentSeconds: primary?.timeSpentSeconds ?? secondary?.timeSpentSeconds,
    };
  }
  return merged;
}

function mergeProctoring(server?: ProctoringTelemetry, cache?: ProctoringTelemetry): ProctoringTelemetry {
  if (!server && !cache) return { tabSwitchCount: 0, copyPasteAttempts: 0, fullscreenExitCount: 0, violationsLog: [] };
  const seen = new Set<string>();
  const combinedLog = [...(server?.violationsLog || []), ...(cache?.violationsLog || [])].filter((item) => {
    const key = `${item.type}|${item.timestamp}|${item.details || ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return {
    tabSwitchCount: Math.max(server?.tabSwitchCount ?? 0, cache?.tabSwitchCount ?? 0),
    copyPasteAttempts: Math.max(server?.copyPasteAttempts ?? 0, cache?.copyPasteAttempts ?? 0),
    fullscreenExitCount: Math.max(server?.fullscreenExitCount ?? 0, cache?.fullscreenExitCount ?? 0),
    violationsLog: combinedLog,
  };
}

export interface UseContestSessionSyncOptions {
  contestIdOrSlug: string;
  contestId: string;
  studentId: string;
  studentEmail?: string;
  studentName?: string;
  codingQuestions: ContestCodingQuestion[];
  initialSession?: ContestStartResponse;
  isSubmitted: boolean;
  getTimeSpent: () => number;
  onSessionFinalized: (submission?: ContestSubmitResponse | null) => void;
  onClock: (clock: ContestClock) => void;
}

export function useContestSessionSync({
  contestIdOrSlug, contestId, studentId, studentEmail, studentName, codingQuestions,
  initialSession, isSubmitted, getTimeSpent, onSessionFinalized, onClock,
}: UseContestSessionSyncOptions) {
  const storageKey = `zap.contest.${contestId}.${studentId}`;

  const validCache = useMemo<LocalContestCache | null>(() => {
    if (typeof window === "undefined" || initialSession?.alreadySubmitted) return null;
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as LocalContestCache;
      if (parsed.sessionId && initialSession?.sessionId && parsed.sessionId !== initialSession.sessionId) return null;
      if (parsed.startedAt && initialSession?.startedAt && parsed.startedAt !== initialSession.startedAt) return null;
      return parsed;
    } catch { return null; }
  }, [initialSession?.alreadySubmitted, initialSession?.sessionId, initialSession?.startedAt, storageKey]);

  const [mcqAnswers, setMcqAnswers] = useState<Record<string, string>>(() => {
    const srv = initialSession?.mcqAnswers;
    const srvHas = Boolean(srv && Object.keys(srv).length > 0);
    if (validCache?.pendingMcqSync && validCache.mcqAnswers) return validCache.mcqAnswers;
    if (srvHas) return { ...(validCache?.mcqAnswers || {}), ...srv };
    return validCache?.mcqAnswers || srv || {};
  });

  const [mcqSubmittedAt, setMcqSubmittedAt] = useState<Record<string, string>>(() => {
    const srv = initialSession?.mcqSubmittedAt;
    const srvHas = Boolean(srv && Object.keys(srv).length > 0);
    if (validCache?.pendingMcqSync && validCache.mcqSubmittedAt) return validCache.mcqSubmittedAt;
    if (srvHas) return { ...(validCache?.mcqSubmittedAt || {}), ...srv };
    return validCache?.mcqSubmittedAt || srv || {};
  });

  const [reviewedQuestionIds, setReviewedQuestionIds] = useState<Set<string>>(() => {
    const srv = initialSession?.reviewedQuestionIds;
    const srvHas = Boolean(srv && srv.length > 0);
    if (validCache?.pendingMcqSync && validCache.reviewedQuestionIds) return new Set(validCache.reviewedQuestionIds);
    if (srvHas) return new Set([...(validCache?.reviewedQuestionIds || []), ...(srv || [])]);
    return new Set(validCache?.reviewedQuestionIds || srv || []);
  });

  const [codingState, setCodingState] = useState<Record<string, CodingProblemState>>(() =>
    mergeCodingStates(codingQuestions, initialSession?.codingState, validCache?.codingState)
  );
  const [codingSubmissions, setCodingSubmissions] = useState<Record<string, string>>(() => {
    const subs: Record<string, string> = {};
    for (const [qid, st] of Object.entries(codingState)) if (st.lastSubmissionId) subs[qid] = st.lastSubmissionId;
    return subs;
  });
  const [proctoring, setProctoring] = useState<ProctoringTelemetry>(() =>
    mergeProctoring(initialSession?.proctoring, validCache?.proctoring)
  );
  const [saveStatus, setSaveStatus] = useState<SaveQueueStatus>("idle");

  const activeRef = useRef(true);
  const initialSyncDoneRef = useRef(false);
  const getTimeSpentRef = useRef(getTimeSpent);
  getTimeSpentRef.current = getTimeSpent;
  const onFinalizedRef = useRef(onSessionFinalized);
  onFinalizedRef.current = onSessionFinalized;
  const onClockRef = useRef(onClock);
  onClockRef.current = onClock;

  const snapshotRef = useRef({ mcqAnswers, mcqSubmittedAt, reviewedQuestionIds, codingState, codingSubmissions, proctoring });
  snapshotRef.current = { mcqAnswers, mcqSubmittedAt, reviewedQuestionIds, codingState, codingSubmissions, proctoring };

  useEffect(() => {
    activeRef.current = !isSubmitted;
    return () => { activeRef.current = false; };
  }, [isSubmitted]);

  const persistCache = useCallback((patch: Partial<LocalContestCache>) => {
    if (!activeRef.current || typeof window === "undefined") return;
    try {
      const snap = snapshotRef.current;
      localStorage.setItem(storageKey, JSON.stringify({
        sessionId: initialSession?.sessionId, startedAt: initialSession?.startedAt, savedAt: Date.now(),
        mcqAnswers: patch.mcqAnswers ?? snap.mcqAnswers,
        mcqSubmittedAt: patch.mcqSubmittedAt ?? snap.mcqSubmittedAt,
        reviewedQuestionIds: patch.reviewedQuestionIds ?? Array.from(snap.reviewedQuestionIds),
        codingState: patch.codingState ?? snap.codingState,
        proctoring: patch.proctoring ?? snap.proctoring,
        pendingMcqSync: patch.pendingMcqSync,
        timeSpentSeconds: patch.timeSpentSeconds ?? getTimeSpentRef.current(),
      }));
    } catch {}
  }, [initialSession?.sessionId, initialSession?.startedAt, storageKey]);

  const clearCache = useCallback(() => {
    try { if (typeof window !== "undefined") localStorage.removeItem(storageKey); } catch {}
  }, [storageKey]);

  const resendTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveAllRef = useRef<() => void>(() => {});
  useEffect(() => () => { if (resendTimerRef.current) clearTimeout(resendTimerRef.current); }, []);

  const sendSync = useCallback(async (
    payload: Omit<ContestSessionSyncRequest, "studentId" | "studentEmail" | "studentName" | "timeSpentSeconds">,
    options?: { keepalive?: boolean }
  ) => {
    if (!activeRef.current) return;
    const res = await contestApi.sync(
      contestIdOrSlug,
      { studentId, studentEmail, studentName, timeSpentSeconds: getTimeSpentRef.current(), ...payload },
      options
    );
    if (!activeRef.current) return;
    if (res?.endsAt && res.serverNow) onClockRef.current({ endsAt: res.endsAt, serverNow: res.serverNow, receivedAt: Date.now() });
    if (res?.alreadySubmitted || res?.timeExpired || res?.status === "SUBMITTED") onFinalizedRef.current(res.submission ?? null);
  }, [contestIdOrSlug, studentEmail, studentId, studentName]);

  const sendSyncRef = useRef(sendSync);
  sendSyncRef.current = sendSync;
  const persistCacheRef = useRef(persistCache);
  persistCacheRef.current = persistCache;

  const saveQueueRef = useRef<SaveQueue | null>(null);
  if (!saveQueueRef.current) {
    saveQueueRef.current = new SaveQueue({
      send: async (batch: SyncBatch, options?: { keepalive?: boolean }) => {
        await sendSyncRef.current({ isDelta: true, ...batch }, options);
        if (!options?.keepalive && !saveQueueRef.current?.hasPendingAnswers()) {
          persistCacheRef.current({ pendingMcqSync: false });
        }
      },
      isTemporaryError: isTemporary,
      onStatusChange: (status) => {
        if (activeRef.current) setSaveStatus(status);
      },
    });
  }

  useEffect(() => {
    const queue = saveQueueRef.current;
    queue?.reactivate();
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") queue?.flushKeepalive({ includeProctoring: false });
    };
    const onPageHide = () => queue?.flushKeepalive({ includeProctoring: true });
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", onPageHide);
      queue?.dispose();
    };
  }, [isSubmitted]);

  const saveAll = useCallback(() => {
    const snap = snapshotRef.current;
    void sendSyncRef.current({
      isDelta: false,
      mcqAnswers: snap.mcqAnswers,
      mcqSubmittedAt: snap.mcqSubmittedAt,
      reviewedQuestionIds: Array.from(snap.reviewedQuestionIds),
      codingState: snap.codingState,
      proctoring: snap.proctoring,
    })
      .then(() => persistCacheRef.current({ pendingMcqSync: false }))
      .catch((err) => {
        console.warn("Contest initial sync warning:", err);
        if (!isTemporary(err) || resendTimerRef.current) return;
        resendTimerRef.current = setTimeout(() => { resendTimerRef.current = null; saveAllRef.current(); }, RESEND_AFTER_MS);
      });
  }, []);
  saveAllRef.current = saveAll;

  const runInitialSync = useCallback(() => {
    if (isSubmitted || initialSyncDoneRef.current) return;
    initialSyncDoneRef.current = true;
    saveAll();
  }, [isSubmitted, saveAll]);

  const flushQueue = useCallback(async () => {
    await saveQueueRef.current?.flushNow();
  }, []);

  const hasPending = useCallback(() => Boolean(saveQueueRef.current?.hasPending()), []);

  const syncMcqDelta = useCallback((next: Record<string, string>, mcqDelta: MCQDelta) => {
    const nextTimes = { ...snapshotRef.current.mcqSubmittedAt };
    const submittedAt = mcqDelta.selectedOptionId ? (mcqDelta.submittedAt || new Date().toISOString()) : undefined;
    if (submittedAt) {
      nextTimes[mcqDelta.questionId] = submittedAt;
    } else {
      delete nextTimes[mcqDelta.questionId];
    }
    const deltaWithTime: MCQDelta = submittedAt ? { ...mcqDelta, submittedAt } : mcqDelta;
    setMcqAnswers(next);
    setMcqSubmittedAt(nextTimes);
    snapshotRef.current.mcqAnswers = next;
    snapshotRef.current.mcqSubmittedAt = nextTimes;
    persistCache({ mcqAnswers: next, mcqSubmittedAt: nextTimes, pendingMcqSync: true });
    saveQueueRef.current?.enqueueMcq(deltaWithTime);
  }, [persistCache]);

  const syncReviewDelta = useCallback((next: Set<string>, reviewDelta: ReviewDelta) => {
    setReviewedQuestionIds(next);
    snapshotRef.current.reviewedQuestionIds = next;
    persistCache({ reviewedQuestionIds: Array.from(next), pendingMcqSync: true });
    saveQueueRef.current?.enqueueReview(reviewDelta);
  }, [persistCache]);

  const updateCodingDraft = useCallback((updater: (prev: Record<string, CodingProblemState>) => Record<string, CodingProblemState>) => {
    setCodingState((prev) => {
      const next = updater(prev);
      snapshotRef.current.codingState = next;
      persistCache({ codingState: next });
      return next;
    });
  }, [persistCache]);

  const syncCodingDelta = useCallback((codingDelta: CodingDelta) => {
    saveQueueRef.current?.enqueueCoding(codingDelta);
  }, []);

  const syncProctoringDelta = useCallback((updater: (prev: ProctoringTelemetry) => { next: ProctoringTelemetry; delta: ProctoringDelta }) => {
    setProctoring((prev) => {
      const { next, delta } = updater(prev);
      snapshotRef.current.proctoring = next;
      persistCache({ proctoring: next });
      saveQueueRef.current?.enqueueProctoring(delta);
      return next;
    });
  }, [persistCache]);

  return {
    mcqAnswers, mcqSubmittedAt, reviewedQuestionIds, codingState, codingSubmissions, setCodingSubmissions,
    proctoring, saveStatus, snapshotRef, runInitialSync, flushQueue, hasPending, syncMcqDelta, syncReviewDelta, updateCodingDraft,
    syncCodingDelta, syncProctoringDelta, clearCache,
  };
}
