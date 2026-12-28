import { isTemporary } from "./submissionPolling.ts";
import type { ContestClock, ContestResultUpdate, ContestSubmitResponse } from "@/types/contest";

/** How long the student waits for running code on a clear screen before the scorecard opens. */
export const RESULT_WAIT_MS = 30_000;
const RESULT_POLL_MS = 2_000;
/** Afterwards, while the scorecard is open and on screen. */
const LATE_POLL_MS = 20_000;

/** How long a finish waits for a Submit that was just pressed and has not reached the server. */
const SENDING_WAIT_MS = 10_000;
const RETRY_MS = 5_000;
/** After this the finish button gives the page back. When the time is up, the page never stops trying. */
const BUTTON_RETRY_MS = 15_000;

type Wait = (ms: number) => Promise<void>;

export type FinishOutcome =
  | { kind: "finished"; result: ContestSubmitResponse }
  /** The page's clock was wrong, or an admin gave more time. */
  | { kind: "not-ended"; clock: ContestClock }
  | { kind: "failed"; error: unknown };

export interface FinishOptions {
  /** Submits on their way to the server. */
  sending: Promise<unknown>[];
  /** Saves answers and drafts. Needed only if the finish has to wait, because it could then come too late for them. */
  save: () => Promise<unknown>;
  finish: () => Promise<ContestSubmitResponse>;
  isTimeUp: boolean;
  onRetry: () => void;
  wait: Wait;
  now?: () => number;
}

/** Finishes the contest. Safe to repeat: the server keeps the first result. */
export async function finishContest({
  sending, save, finish, isTimeUp, onRetry, wait, now = Date.now,
}: FinishOptions): Promise<FinishOutcome> {
  if (sending.length > 0) {
    await Promise.race([Promise.allSettled([save(), ...sending]), wait(SENDING_WAIT_MS)]);
  }
  const start = now();
  for (;;) {
    try {
      return { kind: "finished", result: await finish() };
    } catch (error: unknown) {
      const { status, detail } = (error ?? {}) as { status?: number; detail?: Partial<ContestClock> };
      if (status === 409 && detail?.endsAt && detail.serverNow) {
        return { kind: "not-ended", clock: { endsAt: detail.endsAt, serverNow: detail.serverNow, receivedAt: now() } };
      }
      if (!isTemporary(error) || (!isTimeUp && now() - start >= BUTTON_RETRY_MS)) return { kind: "failed", error };
    }
    onRetry();
    await wait(RETRY_MS);
  }
}

/**
 * Sends a Submit that was on its way when the contest was finished again if it got lost, because
 * the student cannot press the button any more. If it was not lost there are two, and the best counts.
 */
export async function sendUntilArrived<T>(first: Promise<T>, send: () => Promise<T>, isFinishing: () => boolean, wait: Wait): Promise<T> {
  let attempt = first;
  for (let tries = 0; ; tries += 1) {
    try {
      return await attempt;
    } catch (error: unknown) {
      if (!isFinishing() || !isTemporary(error) || tries >= 5) throw error;
    }
    await wait(1_000);
    attempt = send();
  }
}

export interface PollMarksOptions {
  result: ContestSubmitResponse;
  get: (waitingFor: string[]) => Promise<ContestResultUpdate>;
  onUpdate: (result: ContestSubmitResponse) => void;
  isActive: () => boolean;
  isVisible: () => boolean;
  wait: Wait;
  now?: () => number;
}

/** Asks for late results until the marks are final, one request at a time. */
export async function pollMarks({ result, get, onUpdate, isActive, isVisible, wait, now = Date.now }: PollMarksOptions): Promise<void> {
  const start = now();
  let current = result;
  while (current.pendingSubmits?.length) {
    await wait(now() - start < RESULT_WAIT_MS ? RESULT_POLL_MS : LATE_POLL_MS);
    if (!isActive()) return;
    if (!isVisible()) continue;
    try {
      const update = await get(current.pendingSubmits);
      if (!isActive()) return;
      if (update.changed && update.submission) {
        // The answer has no drafts: the page has them already.
        current = { ...update.submission, codingState: current.codingState };
        onUpdate(current);
      }
    } catch (error: unknown) {
      if (!isTemporary(error)) return;
    }
  }
}

/** When the contest ends, by this computer's clock, however wrong that is. */
export function localDeadline(clock: ContestClock): number {
  return clock.receivedAt + Date.parse(clock.endsAt) - Date.parse(clock.serverNow);
}

const ITEM_LABELS: Record<string, string> = {
  UNATTEMPTED: "Unattempted", ATTEMPTED: "Attempted", SUBMITTED: "Submitted", PARTIAL: "Partial", CHECKING: "Checking",
};

/** The status of a question on the scorecard in plain words, or null if it is a verdict. */
export function contestItemLabel(status: string): string | null {
  return ITEM_LABELS[status] ?? null;
}
