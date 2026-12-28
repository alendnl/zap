"use client";

import { useEffect, useRef, useState } from "react";
import { pollMarks, RESULT_WAIT_MS } from "@/lib/contestFinish";
import { contestApi } from "@/services/contestApi";
import type { ContestSubmitResponse } from "@/types/contest";

/**
 * Keeps the result up to date while code is still running. isWaiting is true for the first 30
 * seconds after the first result.
 */
export function useMarksUpdate(result: ContestSubmitResponse | null, onUpdate: (result: ContestSubmitResponse) => void) {
  const [waitIsOver, setWaitIsOver] = useState(false);
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;
  const latestRef = useRef(result);
  latestRef.current = result;
  const isPending = Boolean(result?.pendingSubmits?.length);

  useEffect(() => {
    const current = latestRef.current;
    if (!isPending || !current) return;
    let active = true;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const wait = (ms: number) => new Promise<void>((resolve) => { timers.add(setTimeout(resolve, ms)); });
    void wait(RESULT_WAIT_MS).then(() => setWaitIsOver(true));
    void pollMarks({
      result: current,
      get: (waitingFor) => contestApi.result(current.contestId, current.submissionId, waitingFor),
      onUpdate: (next) => onUpdateRef.current(next),
      isActive: () => active,
      isVisible: () => document.visibilityState === "visible",
      wait,
    });
    return () => { active = false; timers.forEach(clearTimeout); };
  }, [isPending]);

  return { isWaiting: isPending && !waitIsOver };
}
