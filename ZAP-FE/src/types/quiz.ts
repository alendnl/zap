/** What the live quiz service (ZAP-QUIZ) sends. See docs/architecture/live-quiz.md. */

export type QuizStatus = "DRAFT" | "LIVE" | "COMPLETED";
export type LiveStatus = "LOBBY" | "QUESTION" | "LEADERBOARD" | "FINISHED";

export interface QuizPlace {
  rank: number;
  name: string;
  college: string;
  points: number;
  right: number;
  timeMs: number;
  /** In the question that has just closed; null without an answer. */
  last?: { right: boolean; points: number; timeMs: number } | null;
}

export interface OwnAnswer {
  option: number;
  timeMs: number;
  /** Only after the question has closed. */
  right?: boolean;
  points?: number;
}

export interface QuizCounts {
  players: number;
  answered: number;
}

/** The complete state for a student. Times are milliseconds. */
export interface QuizState extends QuizCounts {
  type: "state";
  version: number;
  /** Another one after every reset. Versions of different runs cannot be compared. */
  run: string;
  now: number;
  quiz: { id: string; title: string; description: string; questionCount: number };
  status: LiveStatus;
  questionIndex: number;
  startedAt: number;
  endsAt: number;
  question: { text: string; options: string[]; seconds: number } | null;
  reveal: { correct: number; explanation: string } | null;
  leaderboard: QuizPlace[] | null;
  me: {
    rank: number | null;
    /** Index in the leaderboard that is shown, null if not in it. */
    position: number | null;
    points: number;
    right: number;
    answer: OwnAnswer | null;
  };
}

export interface QuizQuestion {
  text: string;
  options: string[];
  correct: number;
  seconds: number;
  explanation: string;
}

export interface QuestionStats {
  answered: number;
  right: number;
  averageMs: number;
  perOption: number[];
}

/** The complete state for the host. */
export interface HostQuizState extends Omit<QuizState, "me"> {
  connected: number;
  /** "" while the quiz runs. */
  saved: "" | "saving" | "failed" | "saved";
  questions: QuizQuestion[];
  stats?: QuestionStats;
  quizVersion: number;
}

export interface QuizSummary {
  id: string;
  title: string;
  description: string;
  questionCount: number;
  status: "LIVE" | "COMPLETED";
  /** "" for a quiz that is completed or was interrupted. */
  liveStatus: LiveStatus | "";
  players: number;
  updatedAt: string;
}

export interface QuizResults {
  quiz: { id: string; title: string; description: string; questionCount: number };
  finishedAt: string;
  playerCount: number;
  top: QuizPlace[];
  me: { rank: number; name: string; points: number; right: number; timeMs: number } | null;
}

export interface QuizContent {
  title: string;
  description: string;
  defaultSeconds: number;
  questions: QuizQuestion[];
}

export interface HostQuizSummary {
  id: string;
  title: string;
  status: QuizStatus;
  questionCount: number;
  liveStatus: LiveStatus | "";
  questionIndex: number;
  players: number;
}

export interface HostQuiz extends QuizContent {
  id: string;
  status: QuizStatus;
  questionCount: number;
  version: number;
  result: {
    startedAt: string;
    finishedAt: string;
    playerCount: number;
    questions: QuestionStats[];
    top: QuizPlace[];
  } | null;
  /** null if the quiz does not run. */
  live: HostQuizState | null;
}

export type HostAction = "open" | "start" | "close" | "next" | "finish" | "reset";

export interface HostResultsPage {
  players: Array<QuizPlace & { email?: string; studentId?: string }>;
  total: number;
  page: number;
  pageSize: number;
}
