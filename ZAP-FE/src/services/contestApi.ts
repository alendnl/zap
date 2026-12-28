import { api } from "@/lib/apiClient";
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

/** So that a request that hangs is repeated. Finishing with many students at once is slower than usual. */
const FINISH_TIMEOUT_MS = 20_000;

export const contestApi = {
  list: (
    status?: string,
    summary: boolean = true,
    studentId?: string,
    studentEmail?: string,
    studentCollege?: string,
    signal?: AbortSignal
  ): Promise<ContestSummary[]> => {
    const params = new URLSearchParams();
    if (status && status !== "ALL") params.append("status", status);
    params.append("summary", summary ? "true" : "false");
    if (studentId) params.append("student_id", studentId);
    if (studentEmail) params.append("student_email", studentEmail);
    if (studentCollege) params.append("student_college", studentCollege);
    return api.get(`/api/v1/contests?${params.toString()}`, { signal });
  },

  get: (idOrSlug: string, signal?: AbortSignal): Promise<Contest> =>
    api.get(`/api/v1/contests/${encodeURIComponent(idOrSlug)}`, { signal }),

  create: (data: ContestFormData): Promise<Contest> =>
    api.post("/api/v1/contests", { body: data }),

  update: (id: string, data: Partial<ContestFormData>): Promise<Contest> =>
    api.put(`/api/v1/contests/${encodeURIComponent(id)}`, { body: data }),

  delete: (id: string): Promise<void> =>
    api.delete(`/api/v1/contests/${encodeURIComponent(id)}`),

  seedSample: (force: boolean = false): Promise<Contest> =>
    api.post(`/api/v1/contests/seed-sample?force=${force ? "true" : "false"}`),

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
    return api
      .post<ContestStartResponse>(`/api/v1/contests/${encodeURIComponent(idOrSlug)}/start?${params.toString()}`)
      .then((session) => ({ ...session, receivedAt: Date.now() }));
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
    api.post(`/api/v1/contests/${encodeURIComponent(idOrSlug)}/sync`, {
      body: payload,
    }),

  submit: (
    idOrSlug: string,
    payload: ContestSubmitRequest
  ): Promise<ContestSubmitResponse> =>
    api.post(`/api/v1/contests/${encodeURIComponent(idOrSlug)}/submit`, {
      body: payload,
      timeoutMs: FINISH_TIMEOUT_MS,
    }),

  /** For a scorecard that waits for running code. */
  result: (contestId: string, sessionId: string, waitingFor: string[]): Promise<ContestResultUpdate> =>
    api.get(
      `/api/v1/contests/${encodeURIComponent(contestId)}/results/${encodeURIComponent(sessionId)}?waiting_for=${waitingFor.join(",")}`,
      { timeoutMs: FINISH_TIMEOUT_MS }
    ),

  getAnalytics: (
    idOrSlug: string,
    page?: number,
    limit?: number,
    search?: string,
    status?: string,
    sortBy?: string,
    includeSubmissions: boolean = false,
    integrity?: string,
    signal?: AbortSignal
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
    return api.get(`/api/v1/contests/${encodeURIComponent(idOrSlug)}/analytics${qs ? `?${qs}` : ""}`, {
      signal,
    });
  },

  getSubmissions: (
    idOrSlug: string,
    page: number = 1,
    limit: number = 10,
    search?: string,
    status?: string,
    sortBy?: string,
    integrity?: string,
    signal?: AbortSignal
  ): Promise<ContestSubmissionsResponse> => {
    const params = new URLSearchParams();
    params.append("page", String(page));
    params.append("limit", String(limit));
    if (search && search.trim()) params.append("search", search.trim());
    if (status && status !== "ALL") params.append("status", status);
    if (sortBy) params.append("sort_by", sortBy);
    if (integrity && integrity !== "ALL") params.append("integrity", integrity);
    const qs = params.toString();
    return api.get(`/api/v1/contests/${encodeURIComponent(idOrSlug)}/submissions${qs ? `?${qs}` : ""}`, {
      signal,
    });
  },

  getCandidateSubmission: (
    idOrSlug: string,
    studentIdOrSubId: string,
    signal?: AbortSignal
  ): Promise<CandidateSubmissionItem> =>
    api.get(
      `/api/v1/contests/${encodeURIComponent(idOrSlug)}/submissions/${encodeURIComponent(studentIdOrSubId)}`,
      { signal }
    ),

  resetCandidate: (
    idOrSlug: string,
    studentIdOrSubId: string
  ): Promise<{ ok: boolean; message: string }> =>
    api.delete(
      `/api/v1/contests/${encodeURIComponent(idOrSlug)}/submissions/${encodeURIComponent(studentIdOrSubId)}`
    ),
};
