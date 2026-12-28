// ZAP Submission API client — wired to ZAP-BE submission endpoints
import { api } from "@/lib/apiClient";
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

export const submissionsApi = {
  create: (req: SubmissionCreateRequest): Promise<SubmissionCreateResponse> =>
    api.post("/api/v1/submissions", { body: req, cache: "no-store" }),

  get: (
    submissionId: string,
    signal?: AbortSignal,
    includeCode: boolean = true
  ): Promise<Submission> =>
    api.get(
      `/api/v1/submissions/${encodeURIComponent(submissionId)}${includeCode ? "" : "?include_code=false"}`,
      {
        cache: "no-store",
        signal,
      }
    ),

  cancel: (submissionId: string): Promise<Submission> =>
    api.post(`/api/v1/submissions/${encodeURIComponent(submissionId)}/cancel`, {
      cache: "no-store",
    }),

  list: (
    params?: {
      questionId?: string;
      userId?: string;
      mode?: SubmissionMode;
      contestId?: string;
      limit?: number;
      skip?: number;
    },
    signal?: AbortSignal
  ): Promise<SubmissionSummary[]> => {
    const searchParams = new URLSearchParams();
    if (params?.questionId) searchParams.set("questionId", params.questionId);
    if (params?.userId) searchParams.set("userId", params.userId);
    if (params?.mode) searchParams.set("mode", params.mode);
    if (params?.contestId) searchParams.set("contestId", params.contestId);
    if (params?.limit) searchParams.set("limit", String(params.limit));
    if (params?.skip) searchParams.set("skip", String(params.skip));
    const qs = searchParams.toString();
    return api.get(`/api/v1/submissions${qs ? `?${qs}` : ""}`, {
      cache: "no-store",
      headers: { "Cache-Control": "no-cache" },
      signal,
    });
  },
};
