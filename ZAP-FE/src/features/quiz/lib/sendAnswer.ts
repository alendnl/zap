import type { OwnAnswer } from "@/types/quiz";

const TRIES = 3;
const PAUSE_MS = 400;

interface Failure {
  status?: number;
  body?: unknown;
}

/**
 * Sends an answer, and again if the network failed and time is left. The service keeps the
 * first one, so a repeat does no harm. If another answer is locked already, that one comes back.
 */
export async function sendAnswer(
  send: () => Promise<OwnAnswer>,
  timeLeftMs: () => number,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms))
): Promise<OwnAnswer> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await send();
    } catch (error: unknown) {
      const { status, body } = error as Failure;
      const locked = (body as { answer?: OwnAnswer } | null | undefined)?.answer;
      if (status === 409 && locked) return locked;
      const again = status === 0 || status === 429 || (status !== undefined && status >= 500);
      if (!again || attempt >= TRIES || timeLeftMs() <= 0) throw error;
      await wait(PAUSE_MS * attempt);
    }
  }
}
