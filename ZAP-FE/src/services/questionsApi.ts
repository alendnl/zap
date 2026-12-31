import { api } from "@/lib/apiClient";
import type {
  AdminQuestionDetail,
  IOSchema,
  PaginatedQuestions,
  Question,
  QuestionSolution,
  QuestionFormData,
  QuestionSummary,
  QuestionUpdatePayload,
  TestCaseTextResponse,
} from "@/types/question";

function buildListQuery(
  status?: string,
  summary: boolean = true,
  page?: number,
  limit?: number,
  difficulty?: string,
  search?: string
): string {
  const params = new URLSearchParams();
  if (status && status !== "ALL") params.append("status", status);
  params.append("summary", summary ? "true" : "false");
  if (page) params.append("page", String(page));
  if (limit) params.append("limit", String(limit));
  if (difficulty && difficulty !== "ALL") params.append("difficulty", difficulty);
  if (search && search.trim()) params.append("search", search.trim());
  return params.toString();
}

export const questionsApi = {
  list: (
    status?: string,
    summary: boolean = true,
    page?: number,
    limit?: number,
    difficulty?: string,
    search?: string,
    signal?: AbortSignal
  ): Promise<QuestionSummary[]> =>
    api.get(`/api/v1/questions?${buildListQuery(status, summary, page, limit, difficulty, search)}`, {
      signal,
    }),

  listPage: async (
    params: {
      status?: string;
      page: number;
      limit: number;
      difficulty?: string;
      search?: string;
    },
    signal?: AbortSignal
  ): Promise<PaginatedQuestions> => {
    const query = buildListQuery(
      params.status,
      true,
      params.page,
      params.limit,
      params.difficulty,
      params.search
    );
    const { data, headers } = await api.getWithHeaders<QuestionSummary[]>(
      `/api/v1/questions?${query}`,
      { signal }
    );
    const items = data ?? [];
    const total = Number.parseInt(headers.get("X-Total-Count") ?? "", 10);
    const pageNum = Number.parseInt(headers.get("X-Page") ?? "", 10);
    const totalPages = Number.parseInt(headers.get("X-Total-Pages") ?? "", 10);
    return {
      items,
      total: Number.isFinite(total) ? total : items.length,
      page: Number.isFinite(pageNum) ? pageNum : params.page,
      totalPages: Number.isFinite(totalPages) ? Math.max(1, totalPages) : 1,
    };
  },

  /** Fetches every summary page (limit 100 per call, capped at 20 pages / 2,000 items)
   * so admin bank counts/search and large catalogs are never cut off at 100. */
  listAll: async (
    status?: string,
    summary: boolean = true,
    signal?: AbortSignal
  ): Promise<QuestionSummary[]> => {
    const PAGE_SIZE = 100;
    const MAX_PAGES = 20;
    if (!summary) {
      return questionsApi.list(status, false, undefined, PAGE_SIZE, undefined, undefined, signal);
    }
    const first = await questionsApi.listPage({ status, page: 1, limit: PAGE_SIZE }, signal);
    const seen = new Set(first.items.map((q) => q.id));
    const all: QuestionSummary[] = [...first.items];
    const lastPage = Math.min(first.totalPages, MAX_PAGES);
    for (let page = 2; page <= lastPage; page += 1) {
      const next = await questionsApi.listPage({ status, page, limit: PAGE_SIZE }, signal);
      for (const item of next.items) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          all.push(item);
        }
      }
    }
    return all;
  },

  get: (id: string, includeHidden: boolean = false, signal?: AbortSignal): Promise<Question> =>
    api.get(`/api/v1/questions/${encodeURIComponent(id)}${includeHidden ? "?include_hidden=true" : ""}`, {
      signal,
    }),

  getAdminDetail: (id: string, signal?: AbortSignal): Promise<AdminQuestionDetail> =>
    api.get(`/api/v1/questions/${encodeURIComponent(id)}?include_hidden=true&slim_tests=true`, {
      signal,
    }),

  getTestCase: (id: string, testId: string, signal?: AbortSignal): Promise<TestCaseTextResponse> =>
    api.get(
      `/api/v1/questions/${encodeURIComponent(id)}/tests/${encodeURIComponent(testId)}`,
      { signal }
    ),

  /** Admin only. */
  getSolutions: (id: string, signal?: AbortSignal): Promise<QuestionSolution[]> =>
    api.get(`/api/v1/questions/${encodeURIComponent(id)}/solutions`, { signal }),

  create: (data: QuestionFormData): Promise<Question> =>
    api.post("/api/v1/questions", { body: data }),

  update: (id: string, data: QuestionUpdatePayload): Promise<Question> =>
    api.put(`/api/v1/questions/${encodeURIComponent(id)}`, { body: data }),

  delete: (id: string): Promise<void> =>
    api.delete(`/api/v1/questions/${encodeURIComponent(id)}`),

  generateStarterCode: (schema: IOSchema): Promise<Record<string, string>> =>
    api.post("/api/v1/questions/starter-code", { body: schema }),
};
