export type SubmissionStatus = "QUEUED" | "RUNNING" | "COMPLETED" | "FAILED";

export type SubmissionVerdict =
  | "ACCEPTED"
  | "WRONG_ANSWER"
  | "COMPILE_ERROR"
  | "RUNTIME_ERROR"
  | "TIME_LIMIT_EXCEEDED"
  | "MEMORY_LIMIT_EXCEEDED"
  | "OUTPUT_LIMIT_EXCEEDED"
  | "SYSTEM_ERROR"
  | "CANCELLED";

export type SubmissionMode = "RUN" | "SUBMIT";

export interface SubmissionCreateRequest {
  questionId: string;
  language: string;
  mode: SubmissionMode;
  sourceCode: string;
  userId?: string;
  contestId?: string;
  submittedAt?: string;
  timeSpentSeconds?: number;
  customInput?: string;
}

export interface SubmissionCreateResponse {
  submissionId: string;
  status: SubmissionStatus;
}

export interface SubmissionTestsSummary {
  total: number;
  passed: number;
  failed: number;
}

export interface SubmissionTestCaseResult {
  id: string;
  visibility: "PUBLIC" | "HIDDEN" | string;
  passed: boolean;
  status: string;
  executionTimeMs?: number;
  input?: string | null;
  expectedOutput?: string | null;
  actualOutput?: string | null;
  error?: string | null;
}

export interface SubmissionSummary {
  id: string;
  userId: string;
  userEmail?: string;
  contestId?: string;
  questionId: string;
  language: string;
  mode: SubmissionMode;
  status: SubmissionStatus;
  verdict?: SubmissionVerdict;
  executionTimeMs?: number;
  memoryUsedBytes?: number;
  tests: SubmissionTestsSummary;
  createdAt: string;
  submittedAt?: string;
  timeSpentSeconds?: number;
  customInput?: string;
}

export interface Submission {
  id: string;
  userId: string;
  userEmail?: string;
  contestId?: string;
  questionId: string;
  language: string;
  mode: SubmissionMode;
  sourceCode?: string;
  customInput?: string;
  status: SubmissionStatus;
  verdict?: SubmissionVerdict;
  executionTimeMs?: number;
  memoryUsedBytes?: number;
  tests: SubmissionTestsSummary;
  testResults?: SubmissionTestCaseResult[];
  compileOutput?: string;
  errorMessage?: string;
  createdAt: string;
  submittedAt?: string;
  timeSpentSeconds?: number;
  startedAt?: string;
  completedAt?: string;
}

export interface CompilerRunRequest {
  language: string;
  sourceCode: string;
  stdin?: string;
  timeoutMs?: number;
}

export interface CompilerRunResult {
  status:
    | "SUCCESS"
    | "COMPILE_ERROR"
    | "RUNTIME_ERROR"
    | "TIME_LIMIT_EXCEEDED"
    | "ERROR";
  stdout: string;
  stderr: string;
  exitCode: number;
  executionTimeMs: number;
  timedOut?: boolean;
}

export interface SavedSnippet {
  id: string;
  language: string;
  code: string;
  savedAt: string;
}

/** TERMINAL statuses — polling must stop when the submission reaches one of these. */
export const TERMINAL_STATUSES: readonly SubmissionStatus[] = [
  "COMPLETED",
  "FAILED",
];

export function isTerminalStatus(status: SubmissionStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}
