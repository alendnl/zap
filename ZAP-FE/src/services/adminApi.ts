import { api } from "@/lib/apiClient";
import type {
  AdminCheckResponse,
  SolvedDifficultyBreakdown,
  UserAdminStats,
  CollegeMetric,
  AdminUsersOverview,
  AdminUsersResponse,
  AdminContentCounts,
  AdminOverviewResponse,
  SolvedQuestionBrief,
  UserRecentSubmissionItem,
  UserDetailActivityResponse,
} from "@/types/admin";

export type {
  AdminCheckResponse,
  SolvedDifficultyBreakdown,
  UserAdminStats,
  CollegeMetric,
  AdminUsersOverview,
  AdminUsersResponse,
  AdminContentCounts,
  AdminOverviewResponse,
  SolvedQuestionBrief,
  UserRecentSubmissionItem,
  UserDetailActivityResponse,
};

export interface ExportUsersCsvOptions {
  email: string;
  college?: string;
  search?: string;
  sortBy?: string;
  limit?: number;
}

function escapeCsvCell(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function downloadUsersCsv(users: UserAdminStats[], collegeFilter?: string): number {
  if (!users || users.length === 0) return 0;

  const headers = [
    "Student ID",
    "Name",
    "Email",
    "College",
    "Total Solved",
    "Easy Solved",
    "Medium Solved",
    "Hard Solved",
    "Total Attempted",
    "Total Submissions",
    "Accuracy Rate (%)",
    "Joined At",
    "Last Active At",
  ];

  const rows = users.map((u) => [
    escapeCsvCell(u.studentId || ""),
    escapeCsvCell(u.name || ""),
    escapeCsvCell(u.email || ""),
    escapeCsvCell(u.collegeName || ""),
    u.totalSolved,
    u.solvedBreakdown?.easy ?? 0,
    u.solvedBreakdown?.medium ?? 0,
    u.solvedBreakdown?.hard ?? 0,
    u.totalAttempted,
    u.totalSubmissions,
    `${u.accuracyRate}%`,
    escapeCsvCell(u.createdAt || ""),
    escapeCsvCell(u.lastActiveAt || ""),
  ]);

  const csvContent = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const dateStr = new Date().toISOString().split("T")[0];
  const suffix =
    collegeFilter && collegeFilter !== "ALL"
      ? `_${collegeFilter.replace(/\s+/g, "_")}`
      : "";
  link.setAttribute("href", url);
  link.setAttribute("download", `zap_users_report${suffix}_${dateStr}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  return users.length;
}

function adminHeaders(email: string): Record<string, string> {
  return email ? { "X-Admin-Email": email } : {};
}

async function fetchUsersDashboard(
  email: string,
  college?: string,
  search?: string,
  page?: number,
  limit?: number,
  sortBy?: string,
  signal?: AbortSignal
): Promise<AdminUsersResponse> {
  const params = new URLSearchParams({ email });
  if (college && college !== "ALL") params.set("college", college);
  if (search && search.trim()) params.set("search", search.trim());
  if (page) params.set("page", String(page));
  if (limit) params.set("limit", String(limit));
  if (sortBy) params.set("sort_by", sortBy);

  return api.get<AdminUsersResponse>(`/api/v1/admin/users?${params.toString()}`, {
    headers: adminHeaders(email),
    signal,
  });
}

async function fetchAndExportFilteredUsersCsv(options: ExportUsersCsvOptions): Promise<number> {
  const pageSize = Math.max(1, Math.min(options.limit ?? 100, 10000));
  const collected: UserAdminStats[] = [];
  let currentPage = 1;
  let totalPages = 1;

  while (currentPage <= totalPages) {
    const res = await fetchUsersDashboard(
      options.email,
      options.college,
      options.search,
      currentPage,
      pageSize,
      options.sortBy
    );
    const batch = res.users ?? [];
    collected.push(...batch);

    totalPages = res.totalPages ?? 1;
    if (batch.length === 0 || currentPage >= totalPages) break;
    currentPage += 1;
  }

  return downloadUsersCsv(collected, options.college);
}

function exportUsersCsv(users: UserAdminStats[], collegeFilter?: string): void;
function exportUsersCsv(options: ExportUsersCsvOptions): Promise<number>;
function exportUsersCsv(
  usersOrOptions: UserAdminStats[] | ExportUsersCsvOptions,
  collegeFilter?: string
): void | Promise<number> {
  if (Array.isArray(usersOrOptions)) {
    downloadUsersCsv(usersOrOptions, collegeFilter);
    return;
  }
  return fetchAndExportFilteredUsersCsv(usersOrOptions);
}

export const adminApi = {
  checkAdmin: async (email: string): Promise<boolean> => {
    if (!email) return false;
    try {
      const res = await api.get<AdminCheckResponse>(
        `/api/v1/admin/check-access?email=${encodeURIComponent(email)}`,
        { headers: adminHeaders(email) }
      );
      return Boolean(res?.isAdmin);
    } catch {
      return false;
    }
  },

  getOverview: async (email: string, signal?: AbortSignal): Promise<AdminOverviewResponse> => {
    const params = new URLSearchParams({ email });
    return api.get<AdminOverviewResponse>(`/api/v1/admin/overview?${params.toString()}`, {
      headers: adminHeaders(email),
      signal,
    });
  },

  getUsersDashboard: fetchUsersDashboard,

  getUserDetails: async (
    email: string,
    userId: string,
    signal?: AbortSignal
  ): Promise<UserDetailActivityResponse> => {
    const params = new URLSearchParams({ email });
    return api.get<UserDetailActivityResponse>(
      `/api/v1/admin/users/${encodeURIComponent(userId)}?${params.toString()}`,
      { headers: adminHeaders(email), signal }
    );
  },

  exportFilteredUsersCsv: fetchAndExportFilteredUsersCsv,

  exportUsersCsv,
};
