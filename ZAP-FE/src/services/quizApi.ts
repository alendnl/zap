import { QUIZ_URL } from "@/config/quizService";
import { api, type ApiRequestOptions } from "@/lib/apiClient";
import type {
  HostAction,
  HostQuiz,
  HostQuizSummary,
  HostResultsPage,
  OwnAnswer,
  QuizContent,
  QuizResults,
  QuizState,
  QuizSummary,
} from "@/types/quiz";

const at = (options: ApiRequestOptions = {}): ApiRequestOptions => ({ ...options, baseUrl: QUIZ_URL });
const quizPath = (id: string) => `/v1/quizzes/${encodeURIComponent(id)}`;
const hostPath = (id: string) => `/v1/admin/quizzes/${encodeURIComponent(id)}`;

export const quizApi = {
  // Students
  list: (signal?: AbortSignal) => api.get<QuizSummary[]>("/v1/quizzes", at({ signal })),
  join: (id: string) => api.post<QuizState>(`${quizPath(id)}/join`, at()),
  state: (id: string) => api.get<QuizState>(`${quizPath(id)}/state`, at({ timeoutMs: 8000 })),
  answer: (id: string, questionIndex: number, option: number, timeoutMs: number) =>
    api.post<OwnAnswer>(`${quizPath(id)}/answers`, at({ body: { questionIndex, option }, timeoutMs })),
  results: (id: string, signal?: AbortSignal) =>
    api.get<QuizResults>(`${quizPath(id)}/results`, at({ signal })),

  // Host
  hostList: (signal?: AbortSignal) => api.get<HostQuizSummary[]>("/v1/admin/quizzes", at({ signal })),
  hostGet: (id: string, signal?: AbortSignal) => api.get<HostQuiz>(hostPath(id), at({ signal })),
  create: (content: QuizContent) => api.post<HostQuiz>("/v1/admin/quizzes", at({ body: content })),
  update: (id: string, version: number, content: QuizContent) =>
    api.put<HostQuiz>(hostPath(id), at({ body: { ...content, version } })),
  remove: (id: string) => api.delete<void>(hostPath(id), at()),
  act: (id: string, action: HostAction, version: number) =>
    api.post<HostQuiz>(`${hostPath(id)}/actions`, at({ body: { action, version } })),
  hostResults: (id: string, page: number, signal?: AbortSignal) =>
    api.get<HostResultsPage>(`${hostPath(id)}/results?page=${page}`, at({ signal })),
};
