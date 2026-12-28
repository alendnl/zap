"use client";

import { useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "@/lib/queryKeys";
import { authApi } from "@/services/authApi";
import type { Student } from "@/types/auth";

export type AuthMode = "login" | "signup";

export const OTHER_COLLEGE_OPTION = "Others";
export const MIN_PASSING_YEAR = 1995;

export function getPassingYearOptions(): number[] {
  const maxYear = new Date().getFullYear() + 4;
  const years: number[] = [];
  for (let y = maxYear; y >= MIN_PASSING_YEAR; y -= 1) {
    years.push(y);
  }
  return years;
}

export interface UseAuthFormOptions {
  initialMode?: AuthMode;
  initialEmail?: string;
  onSuccess: (student: Student) => void;
}

export interface UseAuthFormResult {
  mode: AuthMode;
  loading: boolean;
  error: string | null;
  name: string;
  studentId: string;
  passingYear: string;
  selectedCollege: string;
  customCollegeName: string;
  colleges: string[];
  collegesLoading: boolean;
  email: string;
  password: string;
  showPassword: boolean;
  setName: (value: string) => void;
  setStudentId: (value: string) => void;
  setPassingYear: (value: string) => void;
  setSelectedCollege: (value: string) => void;
  setCustomCollegeName: (value: string) => void;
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
  initialEmail = "",
  onSuccess,
}: UseAuthFormOptions): UseAuthFormResult {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [studentId, setStudentId] = useState("");
  const [passingYear, setPassingYear] = useState("");
  const [selectedCollege, setSelectedCollege] = useState("");
  const [customCollegeName, setCustomCollegeName] = useState("");
  const { data: colleges = [], isLoading: collegesLoading } = useQuery({
    queryKey: queryKeys.auth.colleges,
    queryFn: ({ signal }) => authApi.getColleges(signal),
    staleTime: 5 * 60_000,
  });
  const [email, setEmail] = useState(initialEmail);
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
          const parsedYear = Number(passingYear);
          const maxYear = new Date().getFullYear() + 4;
          const cleanCollege =
            selectedCollege === OTHER_COLLEGE_OPTION
              ? customCollegeName.trim()
              : selectedCollege.trim();
          const cleanEmail = email.trim();

          if (!cleanName) {
            throw new Error("Please enter your full name.");
          }
          if (!cleanStudentId) {
            throw new Error("Please enter your Student ID / Roll Number.");
          }
          if (
            !passingYear ||
            !Number.isInteger(parsedYear) ||
            parsedYear < MIN_PASSING_YEAR ||
            parsedYear > maxYear
          ) {
            throw new Error("Please select your year of passing out.");
          }
          if (!selectedCollege) {
            throw new Error("Please select your college / university.");
          }
          if (selectedCollege === OTHER_COLLEGE_OPTION && !cleanCollege) {
            throw new Error("Please enter your college / university name.");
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
            passingYear: parsedYear,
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
    [
      mode,
      name,
      studentId,
      passingYear,
      selectedCollege,
      customCollegeName,
      email,
      password,
      onSuccess,
    ]
  );

  return {
    mode,
    loading,
    error,
    name,
    studentId,
    passingYear,
    selectedCollege,
    customCollegeName,
    colleges,
    collegesLoading,
    email,
    password,
    showPassword,
    setName,
    setStudentId,
    setPassingYear,
    setSelectedCollege,
    setCustomCollegeName,
    setEmail,
    setPassword,
    setError,
    switchMode,
    syncMode,
    toggleShowPassword,
    handleSubmit,
  };
}
