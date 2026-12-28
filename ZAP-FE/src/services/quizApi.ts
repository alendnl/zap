import { api } from "@/lib/apiClient";
import type {
  CreateLiveQuizPayload,
  LiveQuizAdminDetail,
  LiveQuizStudentStateResponse,
  LiveQuizSummary,
  StudentAnswerState,
} from "@/types/quiz";

function adminHeaders(adminEmail: string): Record<string, string> {
  return adminEmail ? { "X-Admin-Email": adminEmail } : {};
}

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

  getStudentState: (quizId: string, studentId: string, signal?: AbortSignal) =>
    api.get<LiveQuizStudentStateResponse>(
      `/api/v1/live-quiz/${encodeURIComponent(quizId)}/state?studentId=${encodeURIComponent(studentId)}`,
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
  listAdminQuizzes: (adminEmail: string, signal?: AbortSignal) =>
    api.get<LiveQuizSummary[]>("/api/v1/admin/live-quiz", {
      headers: adminHeaders(adminEmail),
      signal,
    }),

  getAdminQuiz: (quizId: string, adminEmail: string, signal?: AbortSignal) =>
    api.get<LiveQuizAdminDetail>(`/api/v1/admin/live-quiz/${encodeURIComponent(quizId)}`, {
      headers: adminHeaders(adminEmail),
      signal,
    }),

  createQuiz: (payload: CreateLiveQuizPayload, adminEmail: string) =>
    api.post<LiveQuizAdminDetail>("/api/v1/admin/live-quiz", {
      body: payload,
      headers: adminHeaders(adminEmail),
    }),

  deleteQuiz: (quizId: string, adminEmail: string) =>
    api.delete<void>(`/api/v1/admin/live-quiz/${encodeURIComponent(quizId)}`, {
      headers: adminHeaders(adminEmail),
    }),

  openLobby: (quizId: string, adminEmail: string) =>
    api.post<LiveQuizAdminDetail>(
      `/api/v1/admin/live-quiz/${encodeURIComponent(quizId)}/open-lobby`,
      { headers: adminHeaders(adminEmail) }
    ),

  startQuiz: (quizId: string, adminEmail: string) =>
    api.post<LiveQuizAdminDetail>(
      `/api/v1/admin/live-quiz/${encodeURIComponent(quizId)}/start`,
      { headers: adminHeaders(adminEmail) }
    ),

  closeQuestion: (quizId: string, adminEmail: string) =>
    api.post<LiveQuizAdminDetail>(
      `/api/v1/admin/live-quiz/${encodeURIComponent(quizId)}/close-question`,
      { headers: adminHeaders(adminEmail) }
    ),

  nextQuestion: (quizId: string, adminEmail: string) =>
    api.post<LiveQuizAdminDetail>(
      `/api/v1/admin/live-quiz/${encodeURIComponent(quizId)}/next-question`,
      { headers: adminHeaders(adminEmail) }
    ),

  finishQuiz: (quizId: string, adminEmail: string) =>
    api.post<LiveQuizAdminDetail>(
      `/api/v1/admin/live-quiz/${encodeURIComponent(quizId)}/finish`,
      { headers: adminHeaders(adminEmail) }
    ),

  resetQuiz: (quizId: string, adminEmail: string) =>
    api.post<LiveQuizAdminDetail>(
      `/api/v1/admin/live-quiz/${encodeURIComponent(quizId)}/reset`,
      { headers: adminHeaders(adminEmail) }
    ),
};
