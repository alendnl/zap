import { ApiError, api } from "@/lib/apiClient";
import type { CompilerRunRequest, CompilerRunResult } from "@/types/compiler";

export type { CompilerRunRequest, CompilerRunResult };

// Longer than the API waits for a run (45 s), so that normally the API answers first.
const TIMEOUT_MS = 50_000;

/** What to show when the API gives no reason of its own. */
const MESSAGES: Record<number, string> = {
  413: "Your code or input is too big to run.",
  429: "Too many runs in a short time. Please wait a minute and try again.",
  502: "The compiler is not available right now. Please try again in a moment.",
  503: "The compiler is busy. Please try again in a moment.",
  504: "Running your code took too long. Please try again.",
};

/** The code did not run, or its result is unknown. Never looks like the result of a program. */
function notRun(message: string): CompilerRunResult {
  return { status: "ERROR", stdout: "", stderr: message, exitCode: 1, executionTimeMs: 0 };
}

export const compilerApi = {
  async run(req: CompilerRunRequest, signal?: AbortSignal): Promise<CompilerRunResult> {
    try {
      const data = await api.post<CompilerRunResult>("/api/v1/compiler/run", {
        body: req,
        timeoutMs: TIMEOUT_MS,
        signal,
      });
      if (!data || typeof data.status !== "string") {
        return notRun("The compiler sent an answer that cannot be read. Please try again.");
      }
      return data;
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        if (err.status === 0) {
          return notRun(
            /timed out/i.test(err.message)
              ? MESSAGES[504]
              : "Could not reach the compiler. Check your internet connection and try again."
          );
        }
        return notRun(
          err.message ||
            MESSAGES[err.status] ||
            `Your code could not be run (error ${err.status}). Please try again.`
        );
      }
      return notRun("Could not reach the compiler. Check your internet connection and try again.");
    }
  },
};
