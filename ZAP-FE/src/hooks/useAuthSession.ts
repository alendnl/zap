"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { DEFAULT_FACE_AUTH_ENABLED } from "@/config/attendance";
import { adminApi } from "@/services/adminApi";
import { AUTH_CHANGE_EVENT, authApi, getStoredStudent, setStoredStudent } from "@/services/authApi";
import type { Student } from "@/types/auth";

export interface UseAuthSessionOptions {
  /** Skip network verification of admin access when the caller supplies or doesn't need admin state. */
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
 * Syncs client authentication state with `localStorage` and `AUTH_CHANGE_EVENT`,
 * and verifies admin privileges authoritatively via `adminApi.checkAdmin`
 * without relying on client email-string heuristics.
 */
export function useAuthSession(
  options: UseAuthSessionOptions = {}
): UseAuthSessionResult {
  const { skipAdminCheck = false } = options;
  const [student, setStudent] = useState<Student | null>(null);
  const [authInitializing, setAuthInitializing] = useState<boolean>(true);
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [adminChecking, setAdminChecking] = useState<boolean>(false);
  const [faceChecking, setFaceChecking] = useState<boolean>(false);
  const latestEmailRef = useRef<string>("");
  const syncedFaceKeyRef = useRef<string>("");

  const verifyAdmin = useCallback(async (email?: string | null): Promise<boolean> => {
    const cleanEmail = email?.trim() ?? "";
    latestEmailRef.current = cleanEmail;

    if (!cleanEmail) {
      setIsAdmin(false);
      setAdminChecking(false);
      return false;
    }

    setAdminChecking(true);
    try {
      const allowed = await adminApi.checkAdmin(cleanEmail);
      if (latestEmailRef.current === cleanEmail) {
        setIsAdmin(allowed);
      }
      return allowed;
    } catch {
      if (latestEmailRef.current === cleanEmail) {
        setIsAdmin(false);
      }
      return false;
    } finally {
      if (latestEmailRef.current === cleanEmail) {
        setAdminChecking(false);
      }
    }
  }, []);

  useEffect(() => {
    const syncSession = () => {
      const current = getStoredStudent();
      setStudent(current);
      setAuthInitializing(false);
      if (!current?.email) {
        latestEmailRef.current = "";
        setIsAdmin(false);
        setAdminChecking(false);
      }
    };

    syncSession();

    const handleAuthChange = () => syncSession();
    const handleStorage = (event: StorageEvent) => {
      if (event.key === "zap.student.user" || event.key === "zap.student.token") {
        syncSession();
      }
    };

    window.addEventListener(AUTH_CHANGE_EVENT, handleAuthChange);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener(AUTH_CHANGE_EVENT, handleAuthChange);
      window.removeEventListener("storage", handleStorage);
    };
  }, []);

  useEffect(() => {
    if (authInitializing) return;
    if (skipAdminCheck) return;
    void verifyAdmin(student?.email);
  }, [authInitializing, skipAdminCheck, student?.email, verifyAdmin]);

  useEffect(() => {
    if (!DEFAULT_FACE_AUTH_ENABLED || authInitializing || !student?.email) {
      syncedFaceKeyRef.current = "";
      setFaceChecking(false);
      return;
    }
    const key = `${student.id}:${student.email}`;
    if (syncedFaceKeyRef.current === key) return;
    syncedFaceKeyRef.current = key;

    let active = true;
    setFaceChecking(true);
    authApi
      .getFaceStatus({ userId: student.id, email: student.email })
      .then((res) => {
        if (!active || !res.student) return;
        if (
          student.faceEnrolled !== res.faceEnrolled ||
          student.faceEnrolledAt !== res.faceEnrolledAt
        ) {
          setStoredStudent({
            ...student,
            faceEnrolled: res.faceEnrolled,
            faceEnrolledAt: res.faceEnrolledAt ?? null,
          });
        }
      })
      .catch(() => {
        // Keep cached student state if status check fails transiently
      })
      .finally(() => {
        if (active) setFaceChecking(false);
      });

    return () => {
      active = false;
    };
  }, [authInitializing, student]);

  const refreshAdminStatus = useCallback(async (): Promise<boolean> => {
    if (!student?.email) {
      setIsAdmin(false);
      return false;
    }
    return verifyAdmin(student.email);
  }, [student?.email, verifyAdmin]);

  const logout = useCallback(() => {
    authApi.logout();
  }, []);

  return {
    student,
    isAuthenticated: Boolean(student),
    isAdmin,
    faceEnrolled: Boolean(student?.faceEnrolled),
    faceChecking,
    authInitializing,
    adminChecking,
    refreshAdminStatus,
    logout,
  };
}
