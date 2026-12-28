import type {
  CreateLiveQuizPayload,
  LiveQuizAdminDetail,
  LiveQuizStudentStateResponse,
  LiveQuizSummary,
  StudentAnswerState,
} from "@/types/quiz";
import { ENVIRONMENT_HEADER, getEnvironment } from "./environment";

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, "") ||
  (process.env.NODE_ENV === "development" ? "http://localhost:8000" : "");

async function quizFetch<T>(
  path: string,
  init?: RequestInit & { adminEmail?: string }
): Promise<T> {
  if (!API_BASE) {
    throw new Error("NEXT_PUBLIC_API_URL is not configured for this deployment.");
  }
  const headers = new Headers(init?.headers);
  headers.set("Content-Type", "application/json");
  headers.set(ENVIRONMENT_HEADER, getEnvironment());
  if (init?.adminEmail) {
    headers.set("X-Admin-Email", init.adminEmail);
  }
  const token = typeof localStorage !== "undefined" ? localStorage.getItem("zap.student.token") : null;
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  });

  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { detail?: unknown; message?: string };
      if (typeof body.detail === "string") msg = body.detail;
      else if (Array.isArray(body.detail)) {
        msg = body.detail
          .map((item: { msg?: string; loc?: Array<string | number> }) =>
            item?.msg ? `${item.loc?.slice(-1)[0] ?? ""}: ${item.msg}` : JSON.stringify(item)
          )
          .join("; ");
      } else if (typeof body.message === "string") {
        msg = body.message;
      }
    } catch {
      // ignore non-JSON body
    }
    throw new Error(msg);
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return res.json() as Promise<T>;
}

export const quizApi = {
  getConfig: () => quizFetch<{ enabled: boolean }>("/api/v1/live-quiz/config"),

  // Student endpoints
  listStudentQuizzes: () => quizFetch<LiveQuizSummary[]>("/api/v1/live-quiz"),

  joinQuiz: (
    quizId: string,
    payload: {
      studentId: string;
      studentEmail: string;
      studentName: string;
      collegeName?: string;
    }
  ) =>
    quizFetch<LiveQuizStudentStateResponse>(`/api/v1/live-quiz/${encodeURIComponent(quizId)}/join`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getStudentState: (quizId: string, studentId: string) =>
    quizFetch<LiveQuizStudentStateResponse>(
      `/api/v1/live-quiz/${encodeURIComponent(quizId)}/state?studentId=${encodeURIComponent(studentId)}`
    ),

  submitAnswer: (
    quizId: string,
    payload: { studentId: string; questionIndex: number; selectedIndex: number }
  ) =>
    quizFetch<StudentAnswerState>(`/api/v1/live-quiz/${encodeURIComponent(quizId)}/answer`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  // Admin endpoints
  listAdminQuizzes: (adminEmail: string) =>
    quizFetch<LiveQuizSummary[]>("/api/v1/admin/live-quiz", { adminEmail }),

  getAdminQuiz: (quizId: string, adminEmail: string) =>
    quizFetch<LiveQuizAdminDetail>(`/api/v1/admin/live-quiz/${encodeURIComponent(quizId)}`, {
      adminEmail,
    }),

  createQuiz: (payload: CreateLiveQuizPayload, adminEmail: string) =>
    quizFetch<LiveQuizAdminDetail>("/api/v1/admin/live-quiz", {
      method: "POST",
      body: JSON.stringify(payload),
      adminEmail,
    }),

  deleteQuiz: (quizId: string, adminEmail: string) =>
    quizFetch<void>(`/api/v1/admin/live-quiz/${encodeURIComponent(quizId)}`, {
      method: "DELETE",
      adminEmail,
    }),

  openLobby: (quizId: string, adminEmail: string) =>
    quizFetch<LiveQuizAdminDetail>(
      `/api/v1/admin/live-quiz/${encodeURIComponent(quizId)}/open-lobby`,
      { method: "POST", adminEmail }
    ),

  startQuiz: (quizId: string, adminEmail: string) =>
    quizFetch<LiveQuizAdminDetail>(
      `/api/v1/admin/live-quiz/${encodeURIComponent(quizId)}/start`,
      { method: "POST", adminEmail }
    ),

  closeQuestion: (quizId: string, adminEmail: string) =>
    quizFetch<LiveQuizAdminDetail>(
      `/api/v1/admin/live-quiz/${encodeURIComponent(quizId)}/close-question`,
      { method: "POST", adminEmail }
    ),

  nextQuestion: (quizId: string, adminEmail: string) =>
    quizFetch<LiveQuizAdminDetail>(
      `/api/v1/admin/live-quiz/${encodeURIComponent(quizId)}/next-question`,
      { method: "POST", adminEmail }
    ),

  finishQuiz: (quizId: string, adminEmail: string) =>
    quizFetch<LiveQuizAdminDetail>(
      `/api/v1/admin/live-quiz/${encodeURIComponent(quizId)}/finish`,
      { method: "POST", adminEmail }
    ),

  resetQuiz: (quizId: string, adminEmail: string) =>
    quizFetch<LiveQuizAdminDetail>(
      `/api/v1/admin/live-quiz/${encodeURIComponent(quizId)}/reset`,
      { method: "POST", adminEmail }
    ),
};
