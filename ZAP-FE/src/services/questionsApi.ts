import { api } from "@/lib/apiClient";
import { IOSchema, Question, QuestionFormData, QuestionSummary } from "@/types/question";

export const questionsApi = {
  list: (
    status?: string,
    summary: boolean = true,
    page?: number,
    limit?: number,
    difficulty?: string,
    search?: string,
    signal?: AbortSignal
  ): Promise<QuestionSummary[]> => {
    const params = new URLSearchParams();
    if (status && status !== "ALL") params.append("status", status);
    params.append("summary", summary ? "true" : "false");
    if (page) params.append("page", String(page));
    if (limit) params.append("limit", String(limit));
    if (difficulty && difficulty !== "ALL") params.append("difficulty", difficulty);
    if (search && search.trim()) params.append("search", search.trim());
    return api.get(`/api/v1/questions?${params.toString()}`, { signal });
  },

  get: (id: string, includeHidden: boolean = false, signal?: AbortSignal): Promise<Question> =>
    api.get(`/api/v1/questions/${encodeURIComponent(id)}${includeHidden ? "?include_hidden=true" : ""}`, {
      signal,
    }),

  create: (data: QuestionFormData): Promise<Question> =>
    api.post("/api/v1/questions", { body: data }),

  update: (id: string, data: Partial<QuestionFormData>): Promise<Question> =>
    api.put(`/api/v1/questions/${encodeURIComponent(id)}`, { body: data }),

  delete: (id: string): Promise<void> =>
    api.delete(`/api/v1/questions/${encodeURIComponent(id)}`),

  generateStarterCode: (schema: IOSchema): Promise<Record<string, string>> =>
    api.post("/api/v1/questions/starter-code", { body: schema }),
};
