import { Student, SignUpData, LoginData, AuthResponse, AuthMeResponse, FaceStatusResponse } from "@/types/auth";
import { ENVIRONMENT_HEADER, getEnvironment } from "./environment";

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, "") ||
  (process.env.NODE_ENV === "development" ? "http://localhost:8000" : "");

export const STUDENT_STORAGE_KEY = "zap.student.user";
export const TOKEN_STORAGE_KEY = "zap.student.token";
export const AUTH_CHANGE_EVENT = "zap:auth-change";

export interface AuthApiError extends Error {
  status?: number;
}

interface ErrorDetailItem {
  loc?: Array<string | number>;
  msg?: string;
}

function formatErrorMessage(err: unknown, status: number): string {
  if (!err) return `Auth error: ${status}`;
  if (typeof err === "string") return err;
  if (typeof err !== "object") return `Auth error: ${status}`;
  const rec = err as Record<string, unknown>;
  const detail = rec.detail ?? rec.message ?? rec.error;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((item: unknown) => {
        if (typeof item === "string") return item;
        if (typeof item === "object" && item !== null) {
          const entry = item as ErrorDetailItem;
          if (entry.loc && entry.msg) {
            const field = entry.loc[entry.loc.length - 1];
            return `${field ? `${String(field)}: ` : ""}${entry.msg}`;
          }
          if (entry.msg) return entry.msg;
        }
        return JSON.stringify(item);
      })
      .join("; ");
  }
  if (typeof detail === "object" && detail !== null) {
    const nested = detail as Record<string, unknown>;
    if (typeof nested.message === "string") return nested.message;
    if (typeof nested.msg === "string") return nested.msg;
    return JSON.stringify(detail);
  }
  return `Auth error: ${status}`;
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  if (!API_BASE) {
    throw new Error("NEXT_PUBLIC_API_URL is not configured for this deployment.");
  }

  const headers = new Headers(init?.headers);
  if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  headers.set(ENVIRONMENT_HEADER, getEnvironment());

  const token = getStoredToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  });

  if (!res.ok) {
    const err: unknown = await res.json().catch(() => ({ detail: res.statusText }));
    const error: AuthApiError = new Error(formatErrorMessage(err, res.status));
    error.status = res.status;
    throw error;
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return res.json() as Promise<T>;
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
  localStorage.setItem(STUDENT_STORAGE_KEY, JSON.stringify(student));
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(AUTH_CHANGE_EVENT, { detail: student }));
  }
}

export function setStoredSession(student: Student, token: string): void {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(STUDENT_STORAGE_KEY, JSON.stringify(student));
  localStorage.setItem(TOKEN_STORAGE_KEY, token);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(AUTH_CHANGE_EVENT, { detail: student }));
  }
}

export function clearStoredSession(): void {
  if (typeof localStorage === "undefined") return;
  localStorage.removeItem(STUDENT_STORAGE_KEY);
  localStorage.removeItem(TOKEN_STORAGE_KEY);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(AUTH_CHANGE_EVENT, { detail: null }));
  }
}

export const authApi = {
  signUp: async (data: SignUpData): Promise<AuthResponse> => {
    const res = await apiFetch<AuthResponse>("/api/v1/auth/signup", {
      method: "POST",
      body: JSON.stringify(data),
    });
    setStoredSession(res.student, res.token);
    return res;
  },

  login: async (data: LoginData): Promise<AuthResponse> => {
    const res = await apiFetch<AuthResponse>("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify(data),
    });
    setStoredSession(res.student, res.token);
    return res;
  },

  me: async (): Promise<AuthMeResponse> => {
    const res = await apiFetch<AuthMeResponse>("/api/v1/auth/me");
    setStoredStudent(res.student);
    return res;
  },

  logout: async (): Promise<void> => {
    const token = getStoredToken();
    try {
      if (token && API_BASE) {
        const headers = new Headers();
        headers.set(ENVIRONMENT_HEADER, getEnvironment());
        headers.set("Authorization", `Bearer ${token}`);
        await fetch(`${API_BASE}/api/v1/auth/logout`, {
          method: "POST",
          headers,
        });
      }
    } catch {
      // Clear local session even if the network request fails.
    } finally {
      clearStoredSession();
    }
  },

  getColleges: async (): Promise<string[]> => {
    try {
      const res = await apiFetch<{ colleges?: string[] }>("/api/v1/auth/colleges");
      return Array.isArray(res.colleges) ? res.colleges : [];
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
    return apiFetch<FaceStatusResponse>(`/api/v1/auth/face/status?${qs.toString()}`);
  },

  enrollFace: async (payload: {
    userId?: string;
    email?: string;
    faceSignature: number[];
  }): Promise<Student> => {
    const updated = await apiFetch<Student>("/api/v1/auth/face/enroll", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    setStoredStudent(updated);
    return updated;
  },
};
