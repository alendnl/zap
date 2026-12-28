"use client";

import { useCallback } from "react";
import { useAuthContext } from "@/context/AuthProvider";
import { authApi } from "@/services/authApi";
import type { Student } from "@/types/auth";

export interface UseAuthSessionOptions {
  /** Kept for compatibility with callers; `/auth/me` already returns `isAdmin`. */
  skipAdminCheck?: boolean;
}

export interface UseAuthSessionResult {
  student: Student | null;
  isAuthenticated: boolean;
  isAdmin: boolean;
  faceEnrolled: boolean;
  faceChecking: boolean;
  authInitializing: boolean;
  adminChecking: boolean;
  refreshAdminStatus: () => Promise<boolean>;
  logout: () => void;
}

/**
 * Reads the authenticated session verified by `AuthProvider` via `GET /api/v1/auth/me`.
 */
export function useAuthSession(
  _options: UseAuthSessionOptions = {}
): UseAuthSessionResult {
  const ctx = useAuthContext();

  const fallbackLogout = useCallback(() => {
    void authApi.logout();
  }, []);

  if (ctx) {
    return {
      student: ctx.student,
      isAuthenticated: ctx.isAuthenticated,
      isAdmin: ctx.isAdmin,
      faceEnrolled: ctx.faceEnrolled,
      faceChecking: ctx.faceChecking,
      authInitializing: ctx.authInitializing,
      adminChecking: ctx.adminChecking,
      refreshAdminStatus: ctx.refreshAdminStatus,
      logout: () => {
        void ctx.logout();
      },
    };
  }

  return {
    student: null,
    isAuthenticated: false,
    isAdmin: false,
    faceEnrolled: false,
    faceChecking: false,
    authInitializing: true,
    adminChecking: false,
    refreshAdminStatus: async () => false,
    logout: fallbackLogout,
  };
}
