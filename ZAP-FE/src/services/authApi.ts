import { api } from "@/lib/apiClient";
import { Student, SignUpData, LoginData, AuthResponse, AuthMeResponse, FaceStatusResponse } from "@/types/auth";

export const STUDENT_STORAGE_KEY = "zap.student.user";
export const TOKEN_STORAGE_KEY = "zap.student.token";
export const AUTH_CHANGE_EVENT = "zap:auth-change";

export interface AuthApiError extends Error {
  status?: number;
}

export function getStoredToken(): string | null {
  if (typeof localStorage === "undefined") return null;
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function getStoredStudent(): Student | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(STUDENT_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Student) : null;
  } catch {
    return null;
  }
}

export function setStoredStudent(student: Student): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(STUDENT_STORAGE_KEY, JSON.stringify(student));
  } catch {
    // Storage may be blocked; keep event dispatch so the current tab stays usable.
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(AUTH_CHANGE_EVENT, { detail: student }));
  }
}

export function setStoredSession(student: Student, token: string): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(STUDENT_STORAGE_KEY, JSON.stringify(student));
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } catch {
    // Storage may be blocked; keep event dispatch so the current tab stays usable.
  }
  api.resetUnauthorizedGuard();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(AUTH_CHANGE_EVENT, { detail: student }));
  }
}

export function clearStoredSession(): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(STUDENT_STORAGE_KEY);
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(AUTH_CHANGE_EVENT, { detail: null }));
  }
}

export const authApi = {
  signUp: async (data: SignUpData): Promise<AuthResponse> => {
    const res = await api.post<AuthResponse>("/api/v1/auth/signup", {
      body: data,
      skipAuthRedirect: true,
    });
    setStoredSession(res.student, res.token);
    return res;
  },

  login: async (data: LoginData): Promise<AuthResponse> => {
    const res = await api.post<AuthResponse>("/api/v1/auth/login", {
      body: data,
      skipAuthRedirect: true,
    });
    setStoredSession(res.student, res.token);
    return res;
  },

  me: async (signal?: AbortSignal): Promise<AuthMeResponse> => {
    const res = await api.get<AuthMeResponse>("/api/v1/auth/me", {
      skipAuthRedirect: true,
      signal,
    });
    setStoredStudent(res.student);
    return res;
  },

  logout: async (): Promise<void> => {
    try {
      if (getStoredToken()) {
        await api.post<void>("/api/v1/auth/logout", { skipAuthRedirect: true });
      }
    } catch {
      // Clear local session even if the network request fails.
    } finally {
      clearStoredSession();
    }
  },

  getColleges: async (signal?: AbortSignal): Promise<string[]> => {
    try {
      const res = await api.get<{ colleges?: string[] }>("/api/v1/auth/colleges", {
        skipAuthRedirect: true,
        skipAuthHeader: true,
        signal,
      });
      return Array.isArray(res?.colleges) ? res.colleges : [];
    } catch {
      return [];
    }
  },

  getFaceStatus: async (params: {
    userId?: string;
    email?: string;
  }): Promise<FaceStatusResponse> => {
    const qs = new URLSearchParams();
    if (params.userId) qs.set("user_id", params.userId);
    if (params.email) qs.set("email", params.email);
    return api.get<FaceStatusResponse>(`/api/v1/auth/face/status?${qs.toString()}`);
  },

  enrollFace: async (payload: {
    userId?: string;
    email?: string;
    faceSignature: number[];
  }): Promise<Student> => {
    const updated = await api.post<Student>("/api/v1/auth/face/enroll", {
      body: payload,
    });
    setStoredStudent(updated);
    return updated;
  },

  requestPasswordCode: async (
    email: string
  ): Promise<{ validSeconds: number; resendSeconds: number }> =>
    api.post<{ validSeconds: number; resendSeconds: number }>("/api/v1/auth/password/code", {
      body: { email },
      skipAuthRedirect: true,
      skipAuthHeader: true,
    }),

  resetPassword: async (payload: {
    email: string;
    code: string;
    newPassword: string;
  }): Promise<void> =>
    api.post<void>("/api/v1/auth/password/reset", {
      body: payload,
      skipAuthRedirect: true,
      skipAuthHeader: true,
    }),
};
