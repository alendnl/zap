import { ENVIRONMENT_HEADER, getEnvironment } from "./environment";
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

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, "") ||
  (process.env.NODE_ENV === "development" ? "http://localhost:8000" : "");

const TOKEN_STORAGE_KEY = "zap.student.token";

function extractErrorDetail(err: unknown, fallback: string): string {
  if (typeof err === "object" && err !== null && "detail" in err) {
    const detail = (err as { detail?: unknown }).detail;
    if (typeof detail === "string" && detail.trim()) return detail;
  }
  return fallback;
}

async function adminFetch<T>(path: string, adminEmail: string, init?: RequestInit): Promise<T> {
  if (!API_BASE) {
    throw new Error("NEXT_PUBLIC_API_URL is not configured.");
  }

  const headers = new Headers(init?.headers);
  if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  headers.set(ENVIRONMENT_HEADER, getEnvironment());
  headers.set("X-Admin-Email", adminEmail);

  const token = typeof localStorage !== "undefined" ? localStorage.getItem(TOKEN_STORAGE_KEY) : null;
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  });

  if (!res.ok) {
    const err: unknown = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(extractErrorDetail(err, `Admin API error: ${res.status}`));
  }

  return res.json() as Promise<T>;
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

async function fetchUsersDashboard(
  email: string,
  college?: string,
  search?: string,
  page?: number,
  limit?: number,
  sortBy?: string
): Promise<AdminUsersResponse> {
  const params = new URLSearchParams({ email });
  if (college && college !== "ALL") params.set("college", college);
  if (search && search.trim()) params.set("search", search.trim());
  if (page) params.set("page", String(page));
  if (limit) params.set("limit", String(limit));
  if (sortBy) params.set("sort_by", sortBy);

  return adminFetch<AdminUsersResponse>(`/api/v1/admin/users?${params.toString()}`, email);
}

async function fetchAndExportFilteredUsersCsv(options: ExportUsersCsvOptions): Promise<number> {
  const pageSize = Math.max(1, Math.min(options.limit ?? 100, 10000));
  const collected: UserAdminStats[] = [];
  let currentPage = 1;
  let totalPages = 1;

  // Paginate safely across server pages so filtered exports include every matching student
  // even when the API enforces per-page limits (e.g. max 100/page).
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
      const res = await adminFetch<AdminCheckResponse>(
        `/api/v1/admin/check-access?email=${encodeURIComponent(email)}`,
        email
      );
      return Boolean(res?.isAdmin);
    } catch {
      return false;
    }
  },

  getOverview: async (email: string): Promise<AdminOverviewResponse> => {
    const params = new URLSearchParams({ email });
    return adminFetch<AdminOverviewResponse>(`/api/v1/admin/overview?${params.toString()}`, email);
  },

  getUsersDashboard: fetchUsersDashboard,

  getUserDetails: async (email: string, userId: string): Promise<UserDetailActivityResponse> => {
    const params = new URLSearchParams({ email });
    return adminFetch<UserDetailActivityResponse>(
      `/api/v1/admin/users/${encodeURIComponent(userId)}?${params.toString()}`,
      email
    );
  },

  exportFilteredUsersCsv: fetchAndExportFilteredUsersCsv,

  exportUsersCsv,
};
