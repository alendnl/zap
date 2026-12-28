// ZAP Submission API client — wired to ZAP-BE submission endpoints
import { ENVIRONMENT_HEADER, getEnvironment } from "./environment";
import type {
  SubmissionStatus,
  SubmissionVerdict,
  SubmissionMode,
  SubmissionCreateRequest,
  SubmissionCreateResponse,
  SubmissionTestsSummary,
  SubmissionTestCaseResult,
  SubmissionSummary,
  Submission,
} from "@/types/compiler";
import { TERMINAL_STATUSES, isTerminalStatus } from "@/types/compiler";

export type {
  SubmissionStatus,
  SubmissionVerdict,
  SubmissionMode,
  SubmissionCreateRequest,
  SubmissionCreateResponse,
  SubmissionTestsSummary,
  SubmissionTestCaseResult,
  SubmissionSummary,
  Submission,
};
export { TERMINAL_STATUSES, isTerminalStatus };

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, "") ||
  (process.env.NODE_ENV === "development" ? "http://localhost:8000" : "");

function extractDetail(err: unknown, fallback: string): string {
  if (typeof err === "object" && err !== null && "detail" in err) {
    const detail = (err as { detail?: unknown }).detail;
    if (typeof detail === "string" && detail.trim()) return detail;
  }
  return fallback;
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  if (!API_BASE) {
    throw new Error("NEXT_PUBLIC_API_URL is not configured for this deployment.");
  }

  const headers = new Headers(init?.headers);
  if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  headers.set(ENVIRONMENT_HEADER, getEnvironment());
  const token = typeof localStorage !== "undefined" ? localStorage.getItem("zap.student.token") : null;
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const res = await fetch(`${API_BASE}${path}`, {
    cache: "no-store",
    ...init,
    headers,
  });
  if (!res.ok) {
    const err: unknown = await res.json().catch(() => ({ detail: res.statusText }));
    // The status tells pollSubmission whether asking again can help.
    throw Object.assign(new Error(extractDetail(err, `API error: ${res.status}`)), { status: res.status });
  }
  return res.json() as Promise<T>;
}

export const submissionsApi = {
  create: (req: SubmissionCreateRequest): Promise<SubmissionCreateResponse> =>
    apiFetch("/api/v1/submissions", { method: "POST", body: JSON.stringify(req) }),

  get: (submissionId: string): Promise<Submission> =>
    apiFetch(`/api/v1/submissions/${encodeURIComponent(submissionId)}`, { cache: "no-store" }),

  cancel: (submissionId: string): Promise<Submission> =>
    apiFetch(`/api/v1/submissions/${encodeURIComponent(submissionId)}/cancel`, {
      method: "POST",
    }),

  list: (params?: {
    questionId?: string;
    userId?: string;
    mode?: SubmissionMode;
    contestId?: string;
    limit?: number;
    skip?: number;
  }): Promise<SubmissionSummary[]> => {
    const searchParams = new URLSearchParams();
    if (params?.questionId) searchParams.set("questionId", params.questionId);
    if (params?.userId) searchParams.set("userId", params.userId);
    if (params?.mode) searchParams.set("mode", params.mode);
    if (params?.contestId) searchParams.set("contestId", params.contestId);
    if (params?.limit) searchParams.set("limit", String(params.limit));
    if (params?.skip) searchParams.set("skip", String(params.skip));
    const qs = searchParams.toString();
    return apiFetch(`/api/v1/submissions${qs ? `?${qs}` : ""}`, {
      cache: "no-store",
      headers: { "Cache-Control": "no-cache" },
    });
  },
};
