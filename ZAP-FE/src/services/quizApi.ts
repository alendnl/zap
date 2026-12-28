import { api } from "@/lib/apiClient";
import type {
  CreateLiveQuizPayload,
  LiveQuizAdminDetail,
  LiveQuizStudentStateResponse,
  LiveQuizSummary,
  StudentAnswerState,
} from "@/types/quiz";

export const quizApi = {
  getConfig: (signal?: AbortSignal) =>
    api.get<{ enabled: boolean }>("/api/v1/live-quiz/config", { signal }),

  // Student endpoints
  listStudentQuizzes: (signal?: AbortSignal) =>
    api.get<LiveQuizSummary[]>("/api/v1/live-quiz", { signal }),

  joinQuiz: (
    quizId: string,
    payload: {
      studentId: string;
      studentEmail: string;
      studentName: string;
      collegeName?: string;
    }
  ) =>
    api.post<LiveQuizStudentStateResponse>(`/api/v1/live-quiz/${encodeURIComponent(quizId)}/join`, {
      body: payload,
    }),

  getStudentState: (quizId: string, _studentId: string, signal?: AbortSignal) =>
    api.get<LiveQuizStudentStateResponse>(
      `/api/v1/live-quiz/${encodeURIComponent(quizId)}/state`,
      { signal }
    ),

  submitAnswer: (
    quizId: string,
    payload: { studentId: string; questionIndex: number; selectedIndex: number }
  ) =>
    api.post<StudentAnswerState>(`/api/v1/live-quiz/${encodeURIComponent(quizId)}/answer`, {
      body: payload,
    }),

  // Admin endpoints
  listAdminQuizzes: (_adminEmail: string, signal?: AbortSignal) =>
    api.get<LiveQuizSummary[]>("/api/v1/admin/live-quiz", { signal }),

  getAdminQuiz: (quizId: string, _adminEmail: string, signal?: AbortSignal) =>
    api.get<LiveQuizAdminDetail>(`/api/v1/admin/live-quiz/${encodeURIComponent(quizId)}`, {
      signal,
    }),

  createQuiz: (payload: CreateLiveQuizPayload, _adminEmail: string) =>
    api.post<LiveQuizAdminDetail>("/api/v1/admin/live-quiz", { body: payload }),

  deleteQuiz: (quizId: string, _adminEmail: string) =>
    api.delete<void>(`/api/v1/admin/live-quiz/${encodeURIComponent(quizId)}`),

  openLobby: (quizId: string, _adminEmail: string) =>
    api.post<LiveQuizAdminDetail>(
      `/api/v1/admin/live-quiz/${encodeURIComponent(quizId)}/open-lobby`
    ),

  startQuiz: (quizId: string, _adminEmail: string) =>
    api.post<LiveQuizAdminDetail>(
      `/api/v1/admin/live-quiz/${encodeURIComponent(quizId)}/start`
    ),

  closeQuestion: (quizId: string, _adminEmail: string) =>
    api.post<LiveQuizAdminDetail>(
      `/api/v1/admin/live-quiz/${encodeURIComponent(quizId)}/close-question`
    ),

  nextQuestion: (quizId: string, _adminEmail: string) =>
    api.post<LiveQuizAdminDetail>(
      `/api/v1/admin/live-quiz/${encodeURIComponent(quizId)}/next-question`
    ),

  finishQuiz: (quizId: string, _adminEmail: string) =>
    api.post<LiveQuizAdminDetail>(
      `/api/v1/admin/live-quiz/${encodeURIComponent(quizId)}/finish`
    ),

  resetQuiz: (quizId: string, _adminEmail: string) =>
    api.post<LiveQuizAdminDetail>(
      `/api/v1/admin/live-quiz/${encodeURIComponent(quizId)}/reset`
    ),
};
