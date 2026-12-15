export type LiveQuizStatus =
  | "DRAFT"
  | "WAITING"
  | "QUESTION_ACTIVE"
  | "QUESTION_LEADERBOARD"
  | "FINAL_LEADERBOARD"
  | "ARCHIVED";

export interface LiveQuizQuestionInput {
  question: string;
  options: string[];
  correctIndex: number;
  timeLimitSeconds: number;
  explanation?: string | null;
}

export interface LiveQuizQuestionPublic {
  index: number;
  question: string;
  options: string[];
  timeLimitSeconds: number;
}

export interface LiveQuizQuestionRevealed {
  index: number;
  question: string;
  options: string[];
  correctIndex: number;
  timeLimitSeconds: number;
  explanation?: string | null;
}

export interface LeaderboardEntry {
  rank: number;
  studentId: string;
  studentName: string;
  studentEmail: string;
  collegeName?: string | null;
  totalScore: number;
  correctCount: number;
  totalResponseMs: number;
  questionScore: number;
  questionResponseMs?: number | null;
  questionCorrect?: boolean | null;
}

export interface StudentAnswerState {
  questionIndex: number;
  selectedIndex: number;
  submittedAt: string;
  responseTimeMs: number;
  isCorrect?: boolean | null;
  pointsEarned?: number | null;
}

export interface LiveQuizSummary {
  id: string;
  title: string;
  description: string;
  status: LiveQuizStatus;
  questionCount: number;
  currentQuestionIndex: number;
  participantCount: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface LiveQuizAdminDetail extends LiveQuizSummary {
  defaultTimeLimitSeconds: number;
  questions: LiveQuizQuestionRevealed[];
  questionStartedAt?: string | null;
  questionEndsAt?: string | null;
  serverNow: string;
  answeredCurrentCount: number;
  leaderboardTop10: LeaderboardEntry[];
  finalTop3: LeaderboardEntry[];
  finalNext3: LeaderboardEntry[];
}

export interface LiveQuizStudentStateResponse {
  quizId: string;
  title: string;
  description: string;
  status: LiveQuizStatus;
  questionCount: number;
  currentQuestionIndex: number;
  participantCount: number;
  serverNow: string;
  questionStartedAt?: string | null;
  questionEndsAt?: string | null;
  activeQuestion?: LiveQuizQuestionPublic | null;
  revealedQuestion?: LiveQuizQuestionRevealed | null;
  myAnswer?: StudentAnswerState | null;
  myRank?: number | null;
  myTotalScore: number;
  myCorrectCount: number;
  leaderboardTop10: LeaderboardEntry[];
  finalTop3: LeaderboardEntry[];
  finalNext3: LeaderboardEntry[];
}

export interface CreateLiveQuizPayload {
  title: string;
  description: string;
  defaultTimeLimitSeconds: number;
  questions: LiveQuizQuestionInput[];
}
