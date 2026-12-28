export const queryKeys = {
  auth: {
    me: ["auth", "me"] as const,
    colleges: ["auth", "colleges"] as const,
  },
  questions: {
    all: ["questions"] as const,
    list: (filters: {
      status?: string;
      summary?: boolean;
      page?: number;
      limit?: number;
      difficulty?: string;
      search?: string;
    }) => ["questions", "list", filters] as const,
    detail: (id: string, includeHidden = false) =>
      ["questions", "detail", id, includeHidden] as const,
  },
  activity: {
    all: ["activity"] as const,
    summary: (userId: string) => ["activity", "summary", userId] as const,
    detail: (userId: string) => ["activity", "detail", userId] as const,
  },
  contests: {
    all: ["contests"] as const,
    list: (filters: {
      status?: string;
      summary?: boolean;
      studentId?: string;
      studentEmail?: string;
      studentCollege?: string;
    }) => ["contests", "list", filters] as const,
    detail: (idOrSlug: string) => ["contests", "detail", idOrSlug] as const,
    analytics: (idOrSlug: string, filters?: Record<string, unknown>) =>
      ["contests", "analytics", idOrSlug, filters ?? {}] as const,
    submissions: (idOrSlug: string, filters?: Record<string, unknown>) =>
      ["contests", "submissions", idOrSlug, filters ?? {}] as const,
  },
  mcq: {
    all: ["mcq"] as const,
    list: (filters: Record<string, unknown>) => ["mcq", "list", filters] as const,
    counts: (filters?: Record<string, unknown>) => ["mcq", "counts", filters ?? {}] as const,
    detail: (id: string) => ["mcq", "detail", id] as const,
  },
  quizzes: {
    all: ["quizzes"] as const,
    studentList: ["quizzes", "student-list"] as const,
    adminList: ["quizzes", "admin-list"] as const,
    host: (id: string) => ["quizzes", "host", id] as const,
    hostResults: (id: string, page: number) => ["quizzes", "host-results", id, page] as const,
  },
  admin: {
    all: ["admin"] as const,
    overview: (email: string) => ["admin", "overview", email] as const,
    users: (filters: Record<string, unknown>) => ["admin", "users", filters] as const,
    userDetail: (email: string, userId: string) => ["admin", "user-detail", email, userId] as const,
  },
} as const;
