import { api } from "@/lib/apiClient";
import type {
  MCQQuestion,
  MCQFormData,
  MCQQuestionSummary,
  MCQCountsResponse,
} from "@/types/mcq";

export const mcqApi = {
  list: (
    category?: string,
    difficulty?: string,
    status?: string,
    search?: string,
    summary: boolean = true,
    page?: number,
    limit?: number,
    signal?: AbortSignal
  ): Promise<MCQQuestionSummary[]> => {
    const params = new URLSearchParams();
    if (category && category !== "ALL") params.append("category", category);
    if (difficulty && difficulty !== "ALL") params.append("difficulty", difficulty);
    if (status && status !== "ALL") params.append("status", status);
    if (search && search.trim()) params.append("search", search.trim());
    if (page) params.append("page", String(page));
    if (limit) params.append("limit", String(limit));
    params.append("summary", summary ? "true" : "false");
    return api.get(`/api/v1/mcq/questions?${params.toString()}`, { signal });
  },

  counts: (
    filters?: {
      category?: string;
      difficulty?: string;
      status?: string;
      search?: string;
    },
    signal?: AbortSignal
  ): Promise<MCQCountsResponse> => {
    const params = new URLSearchParams();
    if (filters?.category && filters.category !== "ALL") params.append("category", filters.category);
    if (filters?.difficulty && filters.difficulty !== "ALL") params.append("difficulty", filters.difficulty);
    if (filters?.status && filters.status !== "ALL") params.append("status", filters.status);
    if (filters?.search && filters.search.trim()) params.append("search", filters.search.trim());
    const qs = params.toString();
    return api.get<MCQCountsResponse>(`/api/v1/mcq/counts${qs ? `?${qs}` : ""}`, { signal });
  },

  get: (id: string, signal?: AbortSignal): Promise<MCQQuestion> =>
    api.get(`/api/v1/mcq/questions/${encodeURIComponent(id)}`, { signal }),

  create: (data: MCQFormData): Promise<MCQQuestion> =>
    api.post("/api/v1/mcq/questions", { body: data }),

  update: (id: string, data: Partial<MCQFormData>): Promise<MCQQuestion> =>
    api.put(`/api/v1/mcq/questions/${encodeURIComponent(id)}`, { body: data }),

  delete: (id: string): Promise<void> =>
    api.delete(`/api/v1/mcq/questions/${encodeURIComponent(id)}`),

  seed: (force: boolean = false): Promise<{ status: string; seeded: number; total: number }> =>
    api.post(`/api/v1/mcq/seed?force=${force ? "true" : "false"}`),
};
