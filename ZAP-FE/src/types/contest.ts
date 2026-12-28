import { Difficulty } from "./mcq";
import { ExecutionLimits, LanguageLimits } from "./question";

export type ContestStatus = "PUBLISHED" | "COMPLETED" | "DRAFT" | "ARCHIVED";
export type SelectionMode = "MANUAL" | "RANDOM";

export interface MCQRandomRule {
  category: string;
  difficulty: string;
  count: number;
}

export interface CodingRandomRule {
  difficulty: string;
  tag: string;
  count: number;
  questionIds?: string[];
}

export interface MCQSectionConfig {
  enabled: boolean;
  mode: SelectionMode;
  questionIds: string[];
  randomRules: MCQRandomRule[];
  totalQuestions: number;
  pointsPerQuestion: number;
}

export interface CodingSectionConfig {
  enabled: boolean;
  mode: SelectionMode;
  questionIds: string[];
  randomRules: CodingRandomRule[];
  totalQuestions: number;
  pointsPerQuestion: number;
}

export interface ProctoringConfig {
  tabSwitchEnabled: boolean;
  copyPasteInterceptionEnabled: boolean;
  fullscreenExitEnabled: boolean;
  onScreenKeyboardEnabled?: boolean;
  syntaxHelperEnabled?: boolean;
}

export interface Contest {
  id: string;
  title: string;
  slug: string;
  description: string;
  durationMinutes: number;
  hasMcq: boolean;
  hasCoding: boolean;
  mcqConfig?: MCQSectionConfig;
  codingConfig?: CodingSectionConfig;
  proctoringConfig?: ProctoringConfig;
  status: ContestStatus;
  revealPoolAfterCompletion?: boolean;
  totalPoints: number;
  startTime?: string;
  endTime?: string;
  targetCollege?: string | null;
  targetEmails?: string[];
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ContestSummary {
  id: string;
  title: string;
  slug: string;
  description: string;
  durationMinutes: number;
  hasMcq: boolean;
  hasCoding: boolean;
  mcqQuestionsCount: number;
  codingQuestionsCount: number;
  totalPoints: number;
  status: ContestStatus;
  revealPoolAfterCompletion?: boolean;
  startTime?: string;
  endTime?: string;
  targetCollege?: string | null;
  targetEmails?: string[];
  proctoringConfig?: ProctoringConfig;
  mcqMode?: SelectionMode;
  codingMode?: SelectionMode;
  createdAt: string;
  updatedAt: string;
}

export interface ContestFormData {
  title: string;
  slug: string;
  description: string;
  durationMinutes: number;
  hasMcq: boolean;
  hasCoding: boolean;
  mcqConfig: MCQSectionConfig;
  codingConfig: CodingSectionConfig;
  proctoringConfig: ProctoringConfig;
  status: ContestStatus;
  revealPoolAfterCompletion?: boolean;
  targetCollege?: string | null;
  targetEmails?: string[];
  totalPoints: number;
}

export interface MaskedMCQOption {
  id: string;
  type: string;
  text?: string;
  code?: string;
  codeLanguage?: string;
  imageUrl?: string;
}

export interface ContestMCQQuestion {
  id: string;
  title: string;
  slug?: string;
  category: string;
  difficulty: Difficulty;
  tags: string[];
  questionType: string;
  statement: string;
  codeSnippet?: string;
  codeLanguage?: string;
  imageUrl?: string;
  options: MaskedMCQOption[];
  points: number;
}

export interface ContestCodingQuestion {
  id: string;
  slug: string;
  title: string;
  difficulty: string;
  tags: string[];
  statement: string;
  examples: Array<{ input: string; output: string; explanation?: string }>;
  constraints: string[];
  starterCode?: Record<string, string>;
  supportedLanguages?: string[];
  executionLimits?: ExecutionLimits;
  languageLimits?: LanguageLimits;
  points: number;
}

export interface ProctoringViolation {
  type: "TAB_SWITCH" | "COPY_PASTE" | "FULLSCREEN_EXIT" | string;
  timestamp: string;
  details?: string;
}

export interface ProctoringTelemetry {
  tabSwitchCount: number;
  copyPasteAttempts: number;
  fullscreenExitCount: number;
  violationsLog: ProctoringViolation[];
}

export interface CodingProblemState {
  code: Record<string, string>; // language -> code
  lastLanguage: string;
  status: "UNATTEMPTED" | "ATTEMPTED" | "SUBMITTED" | "ACCEPTED" | string;
  bestVerdict?: string;
  lastSubmissionId?: string;
  passedTestCases?: number;
  totalTestCases?: number;
  passPercentage?: number;
  submittedAt?: string;
  timeSpentSeconds?: number;
}

/** The student's end and the time now by the server's clock, and when this arrived by the computer's. */
export interface ContestClock {
  endsAt: string;
  serverNow: string;
  receivedAt: number;
}

export interface ContestStartResponse {
  contest: Contest;
  mcqQuestions: ContestMCQQuestion[];
  codingQuestions: ContestCodingQuestion[];
  startedAt: string;
  serverNow?: string;
  /** Missing from an API of before December 2026. */
  endsAt?: string | null;
  /** Set by contestApi, see ContestClock. */
  receivedAt?: number;
  sessionId: string;
  alreadySubmitted?: boolean;
  submission?: ContestSubmitResponse | null;
  mcqAnswers?: Record<string, string>;
  mcqSubmittedAt?: Record<string, string>;
  reviewedQuestionIds?: string[];
  codingState?: Record<string, CodingProblemState>;
  proctoring?: ProctoringTelemetry;
  proctoringConfig?: ProctoringConfig;
  timeSpentSeconds?: number;
  codingQuestionPool?: ContestCodingQuestion[];
}

export interface MCQDelta {
  questionId: string;
  selectedOptionId?: string | null;
  submittedAt?: string;
}

export interface ReviewDelta {
  questionId: string;
  isReviewed: boolean;
}

export interface CodingDelta {
  questionId: string;
  language: string;
  code: string;
  lastLanguage?: string;
  status?: string;
  bestVerdict?: string;
  lastSubmissionId?: string;
  passedTestCases?: number;
  totalTestCases?: number;
  passPercentage?: number;
  submittedAt?: string;
  timeSpentSeconds?: number;
}

export interface ProctoringDelta {
  tabSwitchCount?: number;
  copyPasteAttempts?: number;
  fullscreenExitCount?: number;
  newViolation?: ProctoringViolation;
}

export interface ContestSessionSyncRequest {
  studentId: string;
  studentEmail?: string;
  studentName?: string;
  isDelta?: boolean;
  mcqDelta?: MCQDelta;
  reviewDelta?: ReviewDelta;
  codingDelta?: CodingDelta;
  proctoringDelta?: ProctoringDelta;
  mcqDeltas?: MCQDelta[];
  reviewDeltas?: ReviewDelta[];
  codingDeltas?: CodingDelta[];
  proctoringDeltas?: ProctoringDelta[];
  mcqAnswers?: Record<string, string>;
  mcqSubmittedAt?: Record<string, string>;
  reviewedQuestionIds?: string[];
  codingState?: Record<string, CodingProblemState>;
  proctoring?: ProctoringTelemetry;
  proctoringConfig?: ProctoringConfig;
  timeSpentSeconds?: number;
  codingQuestionPool?: ContestCodingQuestion[];
}

export interface ContestSubmitRequest {
  studentId: string;
  studentEmail: string;
  studentName?: string;
  mcqAnswers: Record<string, string>; // questionId -> selectedOptionId
  mcqSubmittedAt?: Record<string, string>; // questionId -> ISO submission timestamp
  codingSubmissions?: Record<string, string>; // questionId -> submissionId
  codingState?: Record<string, CodingProblemState>;
  proctoring?: ProctoringTelemetry;
  timeSpentSeconds: number;
  isAutoSubmitted?: boolean;
  /** Answered with 409 and the real end if the server's clock says that there is time left. */
  onlyIfEnded?: boolean;
}

export interface MCQReviewOption {
  id: string;
  type: string;
  text?: string;
  code?: string;
  codeLanguage?: string;
  imageUrl?: string;
  isCorrect: boolean;
  explanation?: string;
}

export interface MCQReviewItem {
  questionId: string;
  title: string;
  category: string;
  difficulty: string;
  questionType?: string;
  statement: string;
  codeSnippet?: string;
  codeLanguage?: string;
  imageUrl?: string;
  selectedOptionId?: string;
  selectedOptionLabel?: string;
  selectedOptionText?: string;
  correctOptionId: string;
  correctOptionLabel?: string;
  correctOptionText?: string;
  isCorrect: boolean;
  pointsAwarded: number;
  points?: number;
  explanation?: string;
  options: MCQReviewOption[];
  submittedAt?: string;
}

export interface CodingReviewItem {
  questionId: string;
  title: string;
  difficulty: string;
  submissionId?: string;
  status: string;
  score: number;
  passedTestCases?: number;
  totalTestCases?: number;
  percentage?: number;
  submittedAt?: string;
  timeSpentSeconds?: number;
  /** Code is still running and can raise the score. */
  pending?: boolean;
  /** A system error may have cost marks. */
  systemError?: boolean;
}

export interface ContestResultUpdate {
  changed: boolean;
  submission?: ContestSubmitResponse | null;
}

export interface ContestSubmitResponse {
  submissionId: string;
  contestId: string;
  studentId: string;
  studentEmail: string;
  status?: string;
  totalScore: number;
  maxTotalScore: number;
  mcqScore: number;
  maxMcqScore: number;
  mcqCorrectCount: number;
  mcqTotalCount: number;
  mcqPercentage?: number;
  codingScore: number;
  maxCodingScore: number;
  codingProblemsAttempted: number;
  codingTotalCount: number;
  percentage: number;
  timeSpentSeconds: number;
  submittedAt: string;
  mcqBreakdown: MCQReviewItem[];
  codingBreakdown: CodingReviewItem[];
  proctoring?: ProctoringTelemetry;
  codingState?: Record<string, CodingProblemState>;
  isAutoSubmitted?: boolean;
  /** Submits that are still running. Empty or missing: the marks are final. */
  pendingSubmits?: string[];
}

export interface ScoreBucket {
  range: string;
  count: number;
  percentage: number;
}

export interface QuestionAccuracyStat {
  questionId: string;
  title: string;
  category: string;
  difficulty: string;
  totalAttempts: number;
  correctCount: number;
  accuracyRate: number;
}

export interface ProblemAcceptanceStat {
  questionId: string;
  title: string;
  difficulty: string;
  attemptedCount: number;
  acceptedCount: number;
  acceptanceRate: number;
  languagesUsed: Record<string, number>;
}

export interface ProctoringSummaryStats {
  totalTabSwitches: number;
  totalCopyPasteAttempts: number;
  totalFullscreenExits: number;
  totalInfractions: number;
  cleanCandidatesCount: number;
  flaggedCandidatesCount: number;
  highRiskCandidatesCount: number;
  cleanRate: number;
}

export interface CandidateSubmissionItem {
  id: string;
  submissionId?: string;
  contestId: string;
  studentId: string;
  studentEmail: string;
  studentName?: string;
  rank?: number;
  /** The score, and so the rank, can still rise. */
  checking?: boolean;
  /** Ids of questions where a system error may have cost marks. */
  systemErrors?: string[];
  status: "SUBMITTED" | "IN_PROGRESS" | string;
  isAutoSubmitted?: boolean;
  startedAt?: string;
  submittedAt?: string;
  updatedAt?: string;
  totalScore: number;
  maxTotalScore: number;
  percentage: number;
  mcqScore: number;
  maxMcqScore?: number;
  mcqCorrectCount: number;
  mcqTotalCount: number;
  codingScore: number;
  maxCodingScore?: number;
  codingProblemsAttempted: number;
  codingTotalCount: number;
  timeSpentSeconds: number;
  proctoring?: ProctoringTelemetry;
  mcqAnswers?: Record<string, string>;
  mcqBreakdown?: MCQReviewItem[];
  codingBreakdown?: CodingReviewItem[];
  codingState?: Record<string, CodingProblemState>;
}

export interface ContestAnalyticsResponse {
  contest: ContestSummary;
  totalCandidates: number;
  completedCount: number;
  inProgressCount: number;
  completionRate: number;
  averageScore: number;
  medianScore: number;
  highestScore: number;
  lowestScore: number;
  averagePercentage: number;
  averageTimeSpentSeconds: number;
  scoreDistribution: ScoreBucket[];
  mcqStats: {
    totalQuestions: number;
    questions: QuestionAccuracyStat[];
  };
  codingStats: {
    totalProblems: number;
    problems: ProblemAcceptanceStat[];
  };
  proctoringStats: ProctoringSummaryStats;
  submissions: CandidateSubmissionItem[];
  totalSubmissions?: number;
  page?: number;
  limit?: number;
  totalPages?: number;
  checkingCount?: number;
}

export interface ContestSubmissionsResponse {
  submissions: CandidateSubmissionItem[];
  totalSubmissions: number;
  page: number;
  limit: number;
  totalPages: number;
  /** Finished students of the whole contest whose code is still running. */
  checkingCount?: number;
}
