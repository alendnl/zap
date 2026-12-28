import type {
  Contest,
  ContestSummary,
  ContestFormData,
  ContestStartResponse,
  ContestSubmitRequest,
  ContestSubmitResponse,
  ContestResultUpdate,
  ContestSessionSyncRequest,
  ContestAnalyticsResponse,
  ContestSubmissionsResponse,
  CandidateSubmissionItem,
} from "@/types/contest";
import { ENVIRONMENT_HEADER, getEnvironment } from "./environment";

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, "") ||
  (process.env.NODE_ENV === "development" ? "http://localhost:8000" : "");

/** So that a request that hangs is repeated. Finishing with many students at once is slower than usual. */
const FINISH_TIMEOUT_MS = 20_000;

interface ValidationErrorItem {
  loc?: Array<string | number>;
  msg?: string;
}

function formatErrorMessage(err: unknown, status: number): string {
  if (!err) return `API error: ${status}`;
  if (typeof err === "string") return err;
  if (typeof err !== "object") return `API error: ${status}`;

  const record = err as Record<string, unknown>;
  const detail = record.detail ?? record.message ?? record.error;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((item: unknown) => {
        if (typeof item === "string") return item;
        if (typeof item === "object" && item !== null) {
          const v = item as ValidationErrorItem;
          if (v.loc && v.msg) {
            const field = v.loc[v.loc.length - 1];
            return `${field ? `${String(field)}: ` : ""}${v.msg}`;
          }
          if (v.msg) return v.msg;
        }
        return JSON.stringify(item);
      })
      .join("; ");
  }
  if (typeof detail === "object" && detail !== null) {
    const nested = detail as Record<string, unknown>;
    if (typeof nested.message === "string") return nested.message;
    if (typeof nested.msg === "string") return nested.msg;
    return JSON.stringify(detail);
  }
  return `API error: ${status}`;
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  if (!API_BASE) {
    throw new Error("NEXT_PUBLIC_API_URL is not configured for this deployment.");
  }

  const headers = new Headers(init?.headers);
  if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  headers.set(ENVIRONMENT_HEADER, getEnvironment());

  if (typeof localStorage !== "undefined") {
    const token = localStorage.getItem("zap.student.token");
    if (token) headers.set("Authorization", `Bearer ${token}`);
    try {
      const studentRaw = localStorage.getItem("zap.student.user");
      if (studentRaw) {
        const student = JSON.parse(studentRaw) as { email?: string };
        if (student?.email) headers.set("X-Admin-Email", student.email);
      }
    } catch {
      // Ignore malformed stored student JSON
    }
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  });
  if (!res.ok) {
    const err: unknown = await res.json().catch(() => ({ detail: res.statusText }));
    // The status tells whether trying again can help.
    throw Object.assign(new Error(formatErrorMessage(err, res.status)), {
      status: res.status, detail: (err as { detail?: unknown } | null)?.detail,
    });
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export const contestApi = {
  list: (
    status?: string,
    summary: boolean = true,
    studentId?: string,
    studentEmail?: string,
    studentCollege?: string
  ): Promise<ContestSummary[]> => {
    const params = new URLSearchParams();
    if (status && status !== "ALL") params.append("status", status);
    params.append("summary", summary ? "true" : "false");
    if (studentId) params.append("student_id", studentId);
    if (studentEmail) params.append("student_email", studentEmail);
    if (studentCollege) params.append("student_college", studentCollege);
    return apiFetch(`/api/v1/contests?${params.toString()}`);
  },

  get: (idOrSlug: string): Promise<Contest> =>
    apiFetch(`/api/v1/contests/${encodeURIComponent(idOrSlug)}`),

  create: (data: ContestFormData): Promise<Contest> =>
    apiFetch("/api/v1/contests", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  update: (id: string, data: Partial<ContestFormData>): Promise<Contest> =>
    apiFetch(`/api/v1/contests/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  delete: (id: string): Promise<void> =>
    apiFetch(`/api/v1/contests/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  seedSample: (force: boolean = false): Promise<Contest> =>
    apiFetch(`/api/v1/contests/seed-sample?force=${force ? "true" : "false"}`, {
      method: "POST",
    }),

  start: (
    idOrSlug: string,
    studentId?: string,
    studentEmail?: string,
    studentName?: string,
    studentCollege?: string
  ): Promise<ContestStartResponse> => {
    const params = new URLSearchParams();
    if (studentId) params.append("student_id", studentId);
    if (studentEmail) params.append("student_email", studentEmail);
    if (studentName) params.append("student_name", studentName);
    if (studentCollege) params.append("student_college", studentCollege);
    return apiFetch<ContestStartResponse>(`/api/v1/contests/${encodeURIComponent(idOrSlug)}/start?${params.toString()}`, {
      method: "POST",
    }).then((session) => ({ ...session, receivedAt: Date.now() }));
  },

  sync: (
    idOrSlug: string,
    payload: ContestSessionSyncRequest
  ): Promise<{
    ok: boolean;
    status: string;
    alreadySubmitted?: boolean;
    timeExpired?: boolean;
    submission?: ContestSubmitResponse;
    endsAt?: string;
    serverNow?: string;
  }> =>
    apiFetch(`/api/v1/contests/${encodeURIComponent(idOrSlug)}/sync`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  submit: (
    idOrSlug: string,
    payload: ContestSubmitRequest
  ): Promise<ContestSubmitResponse> =>
    apiFetch(`/api/v1/contests/${encodeURIComponent(idOrSlug)}/submit`, {
      method: "POST",
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout?.(FINISH_TIMEOUT_MS),
    }),

  /** For a scorecard that waits for running code. */
  result: (contestId: string, sessionId: string, waitingFor: string[]): Promise<ContestResultUpdate> =>
    apiFetch(
      `/api/v1/contests/${encodeURIComponent(contestId)}/results/${encodeURIComponent(sessionId)}?waiting_for=${waitingFor.join(",")}`,
      { signal: AbortSignal.timeout?.(FINISH_TIMEOUT_MS) }
    ),

  getAnalytics: (
    idOrSlug: string,
    page?: number,
    limit?: number,
    search?: string,
    status?: string,
    sortBy?: string,
    includeSubmissions: boolean = false,
    integrity?: string
  ): Promise<ContestAnalyticsResponse> => {
    const params = new URLSearchParams();
    if (page) params.append("page", String(page));
    if (limit) params.append("limit", String(limit));
    if (search && search.trim()) params.append("search", search.trim());
    if (status && status !== "ALL") params.append("status", status);
    if (sortBy) params.append("sort_by", sortBy);
    if (!includeSubmissions) params.append("include_submissions", "false");
    if (integrity && integrity !== "ALL") params.append("integrity", integrity);
    const qs = params.toString();
    return apiFetch(`/api/v1/contests/${encodeURIComponent(idOrSlug)}/analytics${qs ? `?${qs}` : ""}`);
  },

  getSubmissions: (
    idOrSlug: string,
    page: number = 1,
    limit: number = 10,
    search?: string,
    status?: string,
    sortBy?: string,
    integrity?: string
  ): Promise<ContestSubmissionsResponse> => {
    const params = new URLSearchParams();
    params.append("page", String(page));
    params.append("limit", String(limit));
    if (search && search.trim()) params.append("search", search.trim());
    if (status && status !== "ALL") params.append("status", status);
    if (sortBy) params.append("sort_by", sortBy);
    if (integrity && integrity !== "ALL") params.append("integrity", integrity);
    const qs = params.toString();
    return apiFetch(`/api/v1/contests/${encodeURIComponent(idOrSlug)}/submissions${qs ? `?${qs}` : ""}`);
  },

  getCandidateSubmission: (
    idOrSlug: string,
    studentIdOrSubId: string
  ): Promise<CandidateSubmissionItem> =>
    apiFetch(
      `/api/v1/contests/${encodeURIComponent(idOrSlug)}/submissions/${encodeURIComponent(studentIdOrSubId)}`
    ),

  resetCandidate: (
    idOrSlug: string,
    studentIdOrSubId: string
  ): Promise<{ ok: boolean; message: string }> =>
    apiFetch(
      `/api/v1/contests/${encodeURIComponent(idOrSlug)}/submissions/${encodeURIComponent(studentIdOrSubId)}`,
      {
        method: "DELETE",
      }
    ),
};
