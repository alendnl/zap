"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, RefreshCw, WifiOff, Zap } from "lucide-react";
import { api } from "@/lib/apiClient";
import { buildLoginHref } from "@/lib/authRedirect";
import {
  AUTH_CHANGE_EVENT,
  STUDENT_STORAGE_KEY,
  TOKEN_STORAGE_KEY,
  authApi,
  clearStoredSession,
  getStoredStudent,
  getStoredToken,
  type AuthApiError,
} from "@/services/authApi";
import type { Student } from "@/types/auth";

export interface AuthContextValue {
  student: Student | null;
  isAuthenticated: boolean;
  isAdmin: boolean;
  faceAuthEnabled: boolean;
  faceEnrolled: boolean;
  faceChecking: boolean;
  authInitializing: boolean;
  adminChecking: boolean;
  refreshAdminStatus: () => Promise<boolean>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function isPublicPath(pathname: string | null): boolean {
  return (
    pathname === "/login" ||
    pathname === "/login/" ||
    pathname === "/forgot-password" ||
    pathname === "/forgot-password/"
  );
}

function getCurrentPathWithSearch(): string {
  if (typeof window === "undefined") return "/";
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const publicRoute = isPublicPath(pathname);

  const [student, setStudent] = useState<Student | null>(null);
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [faceAuthEnabled, setFaceAuthEnabled] = useState<boolean>(false);
  const [authInitializing, setAuthInitializing] = useState<boolean>(true);
  const [networkError, setNetworkError] = useState<string | null>(null);
  const verifyingRef = useRef<string | null>(null);
  const verifiedTokenRef = useRef<string | null>(null);

  const redirectToLogin = useCallback(() => {
    const href = buildLoginHref(getCurrentPathWithSearch());
    router.replace(href);
  }, [router]);

  useEffect(() => {
    api.setUnauthorizedHandler(() => {
      verifiedTokenRef.current = null;
      setStudent(null);
      setIsAdmin(false);
      setFaceAuthEnabled(false);
      setNetworkError(null);
      clearStoredSession();
      queryClient.clear();
      if (!isPublicPath(window.location.pathname)) {
        router.replace(buildLoginHref(getCurrentPathWithSearch()));
      }
    });
    return () => {
      api.setUnauthorizedHandler(null);
    };
  }, [queryClient, router]);

  const verifySession = useCallback(
    async (force = false): Promise<boolean> => {
      const token = getStoredToken();
      if (!token) {
        setStudent(null);
        setIsAdmin(false);
        setFaceAuthEnabled(false);
        setNetworkError(null);
        verifiedTokenRef.current = null;
        setAuthInitializing(false);
        if (!isPublicPath(pathname)) {
          redirectToLogin();
        }
        return false;
      }

      if (!force && verifiedTokenRef.current === token && student) {
        setAuthInitializing(false);
        return isAdmin;
      }
      if (verifyingRef.current === token && !force) {
        return isAdmin;
      }

      verifyingRef.current = token;
      setNetworkError(null);
      try {
        const res = await authApi.me();
        if (getStoredToken() !== token) return false;
        verifiedTokenRef.current = token;
        setStudent(res.student);
        setIsAdmin(Boolean(res.isAdmin));
        setFaceAuthEnabled(Boolean(res.faceAuthEnabled));
        setNetworkError(null);
        return Boolean(res.isAdmin);
      } catch (err: unknown) {
        if (getStoredToken() !== token) return false;
        const status = (err as AuthApiError | undefined)?.status;
        if (status === 401) {
          verifiedTokenRef.current = null;
          setStudent(null);
          setIsAdmin(false);
          setFaceAuthEnabled(false);
          setNetworkError(null);
          clearStoredSession();
          if (!isPublicPath(pathname)) {
            redirectToLogin();
          }
          return false;
        }
        setNetworkError(
          err instanceof Error && err.message
            ? err.message
            : "Could not reach the server. Check your connection and try again."
        );
        return false;
      } finally {
        if (verifyingRef.current === token) {
          verifyingRef.current = null;
        }
        setAuthInitializing(false);
      }
    },
    [isAdmin, pathname, redirectToLogin, student]
  );

  useEffect(() => {
    if (publicRoute) {
      const token = getStoredToken();
      if (!token) {
        setStudent(null);
        setIsAdmin(false);
        setNetworkError(null);
        verifiedTokenRef.current = null;
        setAuthInitializing(false);
        return;
      }
      setStudent(getStoredStudent());
      setAuthInitializing(false);
      return;
    }

    void verifySession(false);
  }, [publicRoute, verifySession]);

  useEffect(() => {
    const handleSync = () => {
      const token = getStoredToken();
      const stored = getStoredStudent();
      if (!token) {
        verifiedTokenRef.current = null;
        setStudent(null);
        setIsAdmin(false);
        setFaceAuthEnabled(false);
        setNetworkError(null);
        if (!isPublicPath(pathname)) {
          redirectToLogin();
        }
        return;
      }
      setStudent(stored);
      // authApi.me() dispatches AUTH_CHANGE_EVENT before verifySession sets verifiedTokenRef.
      if (
        verifiedTokenRef.current !== token &&
        verifyingRef.current !== token &&
        !isPublicPath(pathname)
      ) {
        void verifySession(true);
      }
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key === STUDENT_STORAGE_KEY || event.key === TOKEN_STORAGE_KEY) {
        handleSync();
      }
    };

    window.addEventListener(AUTH_CHANGE_EVENT, handleSync);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener(AUTH_CHANGE_EVENT, handleSync);
      window.removeEventListener("storage", handleStorage);
    };
  }, [pathname, redirectToLogin, verifySession]);

  const logout = useCallback(async () => {
    verifiedTokenRef.current = null;
    await authApi.logout();
    queryClient.clear();
    setStudent(null);
    setIsAdmin(false);
    setFaceAuthEnabled(false);
    setNetworkError(null);
    router.replace("/login");
  }, [queryClient, router]);

  const refreshAdminStatus = useCallback(async (): Promise<boolean> => {
    return verifySession(true);
  }, [verifySession]);

  const value = useMemo<AuthContextValue>(
    () => ({
      student,
      isAuthenticated: Boolean(student),
      isAdmin,
      faceAuthEnabled,
      faceEnrolled: Boolean(student?.faceEnrolled),
      faceChecking: false,
      authInitializing,
      adminChecking: authInitializing,
      refreshAdminStatus,
      logout,
    }),
    [student, isAdmin, faceAuthEnabled, authInitializing, refreshAdminStatus, logout]
  );

  if (!publicRoute && networkError && !student) {
    return (
      <AuthContext.Provider value={value}>
        <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)] flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center space-y-4">
            <div className="mx-auto w-11 h-11 rounded-xl bg-[var(--hard-bg)] border border-[var(--hard)]/30 text-[var(--hard)] flex items-center justify-center">
              <WifiOff className="w-5 h-5" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-base font-semibold text-[var(--ink)]">
                Connection problem
              </h1>
              <p className="text-xs text-[var(--muted)] leading-relaxed">
                {networkError}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setAuthInitializing(true);
                void verifySession(true);
              }}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] px-4 py-2 text-xs font-semibold transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Try again</span>
            </button>
          </div>
        </div>
      </AuthContext.Provider>
    );
  }

  if (!publicRoute && (authInitializing || !student)) {
    return (
      <AuthContext.Provider value={value}>
        <div className="min-h-screen bg-[var(--bg)] flex items-center justify-center">
          <div className="flex flex-col items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[var(--accent)] text-[var(--accent-ink)] flex items-center justify-center animate-pulse">
              <Zap className="w-5 h-5 fill-current" />
            </div>
            <p className="text-xs text-[var(--muted)] flex items-center gap-1.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" />
              <span>Loading workspace...</span>
            </p>
          </div>
        </div>
      </AuthContext.Provider>
    );
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuthContext(): AuthContextValue | null {
  return useContext(AuthContext);
}
