import { isTerminalStatus } from "../types/compiler.ts";
import type { Submission } from "@/types/compiler";

const POLL_INTERVAL_MS = 5000;
/** After this the page stops asking. The judge does not stop: it may try again for hours. */
const MAX_WAIT_MS = 5 * 60_000;

export type PollOutcome =
  | { kind: "finished"; submission: Submission }
  | { kind: "still-running" }
  | { kind: "failed"; error: unknown }
  | { kind: "stopped" };

export interface PollOptions {
  get: () => Promise<Submission>;
  onUpdate: (submission: Submission) => void;
  /** False after a cancel, a new submission or leaving the page. */
  isActive: () => boolean;
  wait: (ms: number) => Promise<void>;
  now?: () => number;
}

/** Asks for the result, one call after the other and at most every 5 seconds. */
export async function pollSubmission({ get, onUpdate, isActive, wait, now = Date.now }: PollOptions): Promise<PollOutcome> {
  const start = now();
  while (isActive()) {
    const callStart = now();
    let submission: Submission | null = null;
    try {
      submission = await get();
    } catch (error: unknown) {
      if (isActive() && !isTemporary(error)) return { kind: "failed", error };
    }
    if (!isActive()) break;
    if (submission) {
      onUpdate(submission);
      if (isTerminalStatus(submission.status)) return { kind: "finished", submission };
    }
    if (now() - start >= MAX_WAIT_MS) return { kind: "still-running" };
    await wait(Math.max(0, POLL_INTERVAL_MS - (now() - callStart)));
  }
  return { kind: "stopped" };
}

/** No connection, or the API or its database is down for a moment. The submission is safe. */
export function isTemporary(error: unknown): boolean {
  const status = (error as { status?: number } | null)?.status;
  return status === undefined || status === 0 || status >= 500 || status === 408 || status === 429;
}
