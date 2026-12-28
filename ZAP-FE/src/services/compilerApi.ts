import { ENVIRONMENT_HEADER, getEnvironment } from "./environment";
import type { CompilerRunRequest, CompilerRunResult } from "@/types/compiler";

export type { CompilerRunRequest, CompilerRunResult };

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, "") ||
  (process.env.NODE_ENV === "development" ? "http://localhost:8000" : "");

// Longer than the API waits for a run (45 s), so that normally the API answers first.
const TIMEOUT_MS = 60_000;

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
  async run(req: CompilerRunRequest): Promise<CompilerRunResult> {
    if (!API_BASE) {
      return notRun("NEXT_PUBLIC_API_URL is not configured for this deployment.");
    }
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), TIMEOUT_MS);
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        [ENVIRONMENT_HEADER]: getEnvironment(),
      };
      const token = typeof localStorage !== "undefined" ? localStorage.getItem("zap.student.token") : null;
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await fetch(`${API_BASE}/api/v1/compiler/run`, {
        method: "POST",
        headers,
        body: JSON.stringify(req),
        signal: timeout.signal,
      });
      const data = await res.json().catch((err: unknown) => {
        if (err instanceof SyntaxError) return null; // not from our API, such as an HTML page
        throw err; // the connection broke or the time is up
      });
      if (!res.ok) {
        const detail: unknown = data?.detail;
        return notRun(
          typeof detail === "string" && detail
            ? detail
            : MESSAGES[res.status] ?? `Your code could not be run (error ${res.status}). Please try again.`
        );
      }
      if (typeof data?.status !== "string") {
        return notRun("The compiler sent an answer that cannot be read. Please try again.");
      }
      return data as CompilerRunResult;
    } catch {
      return notRun(
        timeout.signal.aborted
          ? MESSAGES[504]
          : "Could not reach the compiler. Check your internet connection and try again."
      );
    } finally {
      clearTimeout(timer);
    }
  },
};
