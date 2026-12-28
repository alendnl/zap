"use client";

import { useCallback, useEffect, useRef } from "react";
import { sendUntilArrived } from "@/lib/contestFinish";
import { isTemporary } from "@/lib/submissionPolling";
import { isTerminalStatus, submissionsApi } from "@/services/submissionsApi";
import type { Submission, SubmissionCreateRequest, SubmissionCreateResponse } from "@/types/compiler";

const POLL_MS = 15_000;
/** The editor asks for a result itself, but stops after 5 minutes. */
const EDITOR_WATCHES_MS = 5 * 60_000 + POLL_MS;

export interface UseOpenSubmitsOptions {
  storageKey: string;
  disabled: boolean;
  /** Changes when the editor is closed or shows another question. Then it does not wait for its Submit any more. */
  editorKey: string;
  /** Calls close() when it has dealt with the result. */
  onFinished: (submission: Submission) => void;
}

const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

/**
 * Knows every Submit of this contest that has no result yet, also after a change of question or a
 * reload, so that the student's progress is right. The marks do not depend on it: the server
 * knows all Submits.
 */
export function useOpenSubmits({ storageKey, disabled, editorKey, onFinished }: UseOpenSubmitsOptions) {
  const sendingRef = useRef(new Set<Promise<unknown>>());
  const finishingRef = useRef(false);
  const openRef = useRef<Record<string, number> | null>(null);
  const editorWaitsForRef = useRef<string | null>(null);
  const editorsClosedRef = useRef(0);
  const onFinishedRef = useRef(onFinished);
  onFinishedRef.current = onFinished;

  const read = useCallback((): Record<string, number> => {
    if (!openRef.current) {
      try { openRef.current = JSON.parse(localStorage.getItem(storageKey) || "{}") as Record<string, number>; }
      catch { openRef.current = {}; }
    }
    return openRef.current;
  }, [storageKey]);

  const save = useCallback(() => {
    try {
      const open = read();
      if (Object.keys(open).length > 0) localStorage.setItem(storageKey, JSON.stringify(open));
      else localStorage.removeItem(storageKey);
    } catch {}
  }, [read, storageKey]);

  const close = useCallback((id: string) => { delete read()[id]; save(); }, [read, save]);

  const onSend = useCallback((req: SubmissionCreateRequest, created: Promise<SubmissionCreateResponse>) => {
    if (req.mode !== "SUBMIT") return;
    const arrived = sendUntilArrived(created, () => submissionsApi.create(req), () => finishingRef.current, wait);
    const editor = editorsClosedRef.current;
    sendingRef.current.add(arrived);
    arrived
      .then(({ submissionId }) => {
        read()[submissionId] = Date.now();
        if (editor === editorsClosedRef.current) editorWaitsForRef.current = submissionId;
        save();
      })
      .catch(() => {}) // the editor shows the error
      .finally(() => sendingRef.current.delete(arrived));
  }, [read, save]);

  useEffect(() => () => {
    editorsClosedRef.current += 1;
    editorWaitsForRef.current = null;
  }, [editorKey]);

  useEffect(() => {
    if (disabled) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      for (const [id, since] of Object.entries(read())) {
        if (!active) return;
        if (id === editorWaitsForRef.current && Date.now() - since < EDITOR_WATCHES_MS) continue;
        try {
          const submission = await submissionsApi.get(id, undefined, false);
          if (!active) return;
          if (!isTerminalStatus(submission.status)) continue;
          if (submission.verdict === "CANCELLED") close(id);
          else onFinishedRef.current(submission);
        } catch (error: unknown) {
          if (!isTemporary(error)) close(id);
        }
      }
      if (active) timer = setTimeout(() => void check(), POLL_MS);
    };
    timer = setTimeout(() => void check(), 1_000);
    return () => { active = false; clearTimeout(timer); };
  }, [close, disabled, read]);

  return {
    onSend,
    /** The result has arrived in the editor. */
    close,
    /** Submits on their way. From now until setFinishing(false), lost ones are sent again. */
    setFinishing: useCallback((finishing: boolean) => { finishingRef.current = finishing; }, []),
    sending: useCallback(() => [...sendingRef.current], []),
    clear: useCallback(() => { openRef.current = {}; save(); }, [save]),
  };
}
