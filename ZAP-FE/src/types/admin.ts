export interface AdminCheckResponse {
  isAdmin: boolean;
  email: string;
}

export interface SolvedDifficultyBreakdown {
  easy: number;
  medium: number;
  hard: number;
}

export interface UserAdminStats {
  id: string;
  name: string;
  email: string;
  studentId: string;
  collegeName: string;
  createdAt: string;
  totalSolved: number;
  totalAttempted: number;
  totalSubmissions: number;
  accuracyRate: number;
  solvedBreakdown: SolvedDifficultyBreakdown;
  lastActiveAt?: string | null;
}

export interface CollegeMetric {
  collegeName: string;
  studentCount: number;
  totalSolved: number;
}

export interface AdminUsersOverview {
  totalStudents: number;
  totalColleges: number;
  totalSolvedQuestions: number;
  totalSubmissions: number;
  topColleges: CollegeMetric[];
  collegeCounts?: Record<string, number>;
  calculatedAt?: string;
}

export interface AdminUsersResponse {
  overview: AdminUsersOverview;
  users: UserAdminStats[];
  colleges: string[];
  collegeCounts?: Record<string, number>;
  totalUsers?: number;
  page?: number;
  limit?: number;
  totalPages?: number;
}

export interface AdminContentCounts {
  questions: number;
  publishedQuestions?: number;
  mcqs: number;
  publishedMcqs?: number;
  contests: number;
  publishedContests?: number;
}

export interface AdminOverviewResponse {
  users?: {
    totalStudents: number;
    totalColleges: number;
    totalSolvedQuestions: number;
    totalSubmissions: number;
  };
  questions?: {
    total: number;
    published: number;
    draft: number;
    archived: number;
    easy: number;
    medium: number;
    hard: number;
  };
  mcq?: {
    total: number;
    published: number;
    draft: number;
    archived: number;
    byCategory: Record<string, number>;
  };
  contests?: {
    total: number;
    published: number;
    draft: number;
    archived: number;
  };
  totalStudents?: number;
  totalColleges?: number;
  totalSolvedQuestions?: number;
  totalSubmissions?: number;
  questionsCount?: number;
  mcqsCount?: number;
  contestsCount?: number;
  publishedQuestionsCount?: number;
  publishedMcqsCount?: number;
  publishedContestsCount?: number;
  activeContestsCount?: number;
  topColleges?: CollegeMetric[];
  collegeCounts?: Record<string, number>;
  recentSubmissionsCount?: number;
  contentCounts?: AdminContentCounts;
  generatedAt?: string;
  calculatedAt?: string;
}

export interface SolvedQuestionBrief {
  id: string;
  title: string;
  slug: string;
  difficulty: string;
  solvedAt?: string | null;
}

export interface UserRecentSubmissionItem {
  id: string;
  questionId: string;
  questionTitle?: string;
  questionSlug?: string;
  language: string;
  mode: string;
  status: string;
  verdict?: string | null;
  executionTimeMs?: number | null;
  timeSpentSeconds?: number | null;
  createdAt: string;
}

export interface UserDetailActivityResponse {
  id: string;
  name: string;
  email: string;
  studentId: string;
  collegeName: string;
  createdAt: string;
  lastActiveAt?: string | null;
  totalSolved: number;
  totalAttempted: number;
  totalSubmissions: number;
  accuracyRate: number;
  solvedBreakdown: SolvedDifficultyBreakdown;
  solvedQuestions: SolvedQuestionBrief[];
  recentSubmissions: UserRecentSubmissionItem[];
}
