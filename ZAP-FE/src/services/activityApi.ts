import { api } from "@/lib/apiClient";

export interface ProblemActivitySummary {
  status: "ATTEMPTED" | "SOLVED";
  attemptsCount: number;
  submitsCount: number;
  runsCount: number;
  bestVerdict?: string | null;
  latestSubmissionId?: string | null;
  latestVerdict?: string | null;
  firstAttemptedAt: string;
  lastAttemptedAt: string;
  solvedAt?: string | null;
}

export interface SubmissionActivityBrief {
  submissionId: string;
  questionId: string;
  language: string;
  mode: string;
  status: string;
  verdict?: string | null;
  createdAt: string;
}

export interface UserActivity {
  id: string;
  userId: string;
  totalSolved: number;
  totalAttempted: number;
  solvedQuestionIds: string[];
  attemptedQuestionIds: string[];
  problems: Record<string, ProblemActivitySummary>;
  recentSubmissions: SubmissionActivityBrief[];
  createdAt: string;
  updatedAt: string;
}

export interface UserActivitySummary {
  userId: string;
  totalSolved: number;
  totalAttempted: number;
  solvedQuestionIds: string[];
  attemptedQuestionIds: string[];
}

export const activityApi = {
  getSummary: (userId: string, signal?: AbortSignal): Promise<UserActivitySummary> =>
    api.get(`/api/v1/users/${encodeURIComponent(userId)}/activity/summary`, {
      cache: "no-store",
      signal,
    }),

  getActivity: (userId: string, signal?: AbortSignal): Promise<UserActivity> =>
    api.get(`/api/v1/users/${encodeURIComponent(userId)}/activity`, {
      cache: "no-store",
      signal,
    }),
};
