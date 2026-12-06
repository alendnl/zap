"use client";

import { useCallback, useState } from "react";
import { authApi } from "@/services/authApi";
import type { Student } from "@/types/auth";

export type AuthMode = "login" | "signup";

export interface UseAuthFormOptions {
  initialMode?: AuthMode;
  onSuccess: (student: Student) => void;
}

export interface UseAuthFormResult {
  mode: AuthMode;
  loading: boolean;
  error: string | null;
  name: string;
  studentId: string;
  collegeName: string;
  email: string;
  password: string;
  showPassword: boolean;
  setName: (value: string) => void;
  setStudentId: (value: string) => void;
  setCollegeName: (value: string) => void;
  setEmail: (value: string) => void;
  setPassword: (value: string) => void;
  setError: (value: string | null) => void;
  switchMode: (nextMode: AuthMode) => void;
  syncMode: (nextMode: AuthMode) => void;
  toggleShowPassword: () => void;
  handleSubmit: (event: React.FormEvent) => Promise<void>;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function useAuthForm({
  initialMode = "login",
  onSuccess,
}: UseAuthFormOptions): UseAuthFormResult {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [studentId, setStudentId] = useState("");
  const [collegeName, setCollegeName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const switchMode = useCallback((nextMode: AuthMode) => {
    setMode(nextMode);
    setError(null);
  }, []);

  const syncMode = useCallback((nextMode: AuthMode) => {
    setMode(nextMode);
    setError(null);
    setShowPassword(false);
  }, []);

  const toggleShowPassword = useCallback(() => {
    setShowPassword((prev) => !prev);
  }, []);

  const handleSubmit = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      setError(null);
      setLoading(true);

      try {
        if (mode === "signup") {
          const cleanName = name.trim();
          const cleanStudentId = studentId.trim();
          const cleanCollege = collegeName.trim();
          const cleanEmail = email.trim();

          if (!cleanName) {
            throw new Error("Please enter your full name.");
          }
          if (!cleanStudentId) {
            throw new Error("Please enter your Student ID / Roll Number.");
          }
          if (!cleanCollege) {
            throw new Error("Please enter your college name.");
          }
          if (!cleanEmail || !EMAIL_PATTERN.test(cleanEmail)) {
            throw new Error("Please enter a valid email address.");
          }
          if (password.length < 4) {
            throw new Error("Password must be at least 4 characters long.");
          }

          const res = await authApi.signUp({
            name: cleanName,
            studentId: cleanStudentId,
            collegeName: cleanCollege,
            email: cleanEmail,
            password,
          });
          onSuccess(res.student);
        } else {
          const cleanIdentifier = email.trim();
          if (!cleanIdentifier || !password) {
            throw new Error("Please enter your Email/Student ID and Password.");
          }

          const res = await authApi.login({
            email: cleanIdentifier,
            password,
          });
          onSuccess(res.student);
        }
      } catch (err: unknown) {
        setError(
          err instanceof Error
            ? err.message
            : "Authentication failed. Please verify credentials."
        );
      } finally {
        setLoading(false);
      }
    },
    [mode, name, studentId, collegeName, email, password, onSuccess]
  );

  return {
    mode,
    loading,
    error,
    name,
    studentId,
    collegeName,
    email,
    password,
    showPassword,
    setName,
    setStudentId,
    setCollegeName,
    setEmail,
    setPassword,
    setError,
    switchMode,
    syncMode,
    toggleShowPassword,
    handleSubmit,
  };
}
