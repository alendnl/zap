import { DEFAULT_FACE_AUTH_ENABLED } from "@/config/attendance";
import { ENVIRONMENT_HEADER, getEnvironment } from "./environment";
import type {
  AttendanceAttemptLog,
  AttendanceConfigResponse,
  AttendanceDashboardOverview,
  AttendanceRecord,
  AttendanceRecordsPage,
  AttendanceSessionSummary,
  CreateAttendanceSessionPayload,
  DeleteAttendanceRecordsResponse,
  MarkAttendancePayload,
  MarkAttendanceResponse,
  RollingQrPayload,
  StudentAttendanceHistoryResponse,
  StudentReportsResponse,
  VerifyQrPayload,
  VerifyQrResponse,
} from "@/types/attendance";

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

async function attendanceFetch<T>(
  path: string,
  init?: RequestInit,
  adminEmail?: string
): Promise<T> {
  if (!API_BASE) {
    throw new Error("NEXT_PUBLIC_API_URL is not configured.");
  }

  const headers = new Headers(init?.headers);
  if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  headers.set(ENVIRONMENT_HEADER, getEnvironment());
  if (adminEmail) headers.set("X-Admin-Email", adminEmail);

  const token =
    typeof localStorage !== "undefined" ? localStorage.getItem(TOKEN_STORAGE_KEY) : null;
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  });

  if (!res.ok) {
    const err: unknown = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(extractErrorDetail(err, `Attendance API error: ${res.status}`));
  }

  return res.json() as Promise<T>;
}

function escapeCsvCell(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

export function downloadAttendanceCsv(records: AttendanceRecord[], filenamePrefix = "zap-attendance"): number {
  if (!records.length) return 0;

  const headers = [
    "FCFS Rank",
    "Student Name",
    "Email",
    "College ID",
    "Class / Batch",
    "Subject",
    "Session Date",
    "Marked At",
    "Status",
    "Session ID",
  ];

  const rows = records.map((r) => [
    r.fcfsRank,
    escapeCsvCell(r.studentName || ""),
    escapeCsvCell(r.email || ""),
    escapeCsvCell(r.studentId || ""),
    escapeCsvCell(r.classBatch || ""),
    escapeCsvCell(r.subject || ""),
    escapeCsvCell(r.sessionDate || ""),
    escapeCsvCell(r.markedAt || ""),
    escapeCsvCell(r.status || "PRESENT"),
    escapeCsvCell(r.sessionId || ""),
  ]);

  const csvContent = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${filenamePrefix}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  return records.length;
}

export interface AttendanceRecordsQuery {
  classBatch?: string;
  subject?: string;
  sessionId?: string;
  dateRange?: string;
  exactDate?: string;
  search?: string;
  page?: number;
  limit?: number;
}

function buildRecordsParams(adminEmail: string, q: AttendanceRecordsQuery): string {
  const params = new URLSearchParams({ email: adminEmail });
  if (q.classBatch && q.classBatch !== "ALL") params.set("class_batch", q.classBatch);
  if (q.subject && q.subject !== "ALL") params.set("subject", q.subject);
  if (q.sessionId && q.sessionId !== "ALL") params.set("session_id", q.sessionId);
  if (q.dateRange && q.dateRange !== "all") params.set("date_range", q.dateRange);
  if (q.exactDate) params.set("exact_date", q.exactDate);
  if (q.search?.trim()) params.set("search", q.search.trim());
  if (q.page) params.set("page", String(q.page));
  if (q.limit) params.set("limit", String(q.limit));
  return params.toString();
}

export const attendanceApi = {
  createSession: (
    adminEmail: string,
    payload: CreateAttendanceSessionPayload
  ): Promise<AttendanceSessionSummary> =>
    attendanceFetch<AttendanceSessionSummary>(
      `/api/v1/admin/attendance/sessions?email=${encodeURIComponent(adminEmail)}`,
      { method: "POST", body: JSON.stringify(payload) },
      adminEmail
    ),

  listSessions: (
    adminEmail: string,
    status?: string
  ): Promise<AttendanceSessionSummary[]> => {
    const params = new URLSearchParams({ email: adminEmail });
    if (status && status !== "ALL") params.set("status", status);
    return attendanceFetch<AttendanceSessionSummary[]>(
      `/api/v1/admin/attendance/sessions?${params.toString()}`,
      undefined,
      adminEmail
    );
  },

  getRollingQr: (
    adminEmail: string,
    sessionId: string
  ): Promise<RollingQrPayload> =>
    attendanceFetch<RollingQrPayload>(
      `/api/v1/admin/attendance/sessions/${encodeURIComponent(sessionId)}/qr?email=${encodeURIComponent(adminEmail)}`,
      undefined,
      adminEmail
    ),

  closeSession: (
    adminEmail: string,
    sessionId: string
  ): Promise<AttendanceSessionSummary> =>
    attendanceFetch<AttendanceSessionSummary>(
      `/api/v1/admin/attendance/sessions/${encodeURIComponent(sessionId)}/close?email=${encodeURIComponent(adminEmail)}`,
      { method: "POST" },
      adminEmail
    ),

  getOverview: (adminEmail: string): Promise<AttendanceDashboardOverview> =>
    attendanceFetch<AttendanceDashboardOverview>(
      `/api/v1/admin/attendance/overview?email=${encodeURIComponent(adminEmail)}`,
      undefined,
      adminEmail
    ),

  listRecords: (
    adminEmail: string,
    query: AttendanceRecordsQuery
  ): Promise<AttendanceRecordsPage> =>
    attendanceFetch<AttendanceRecordsPage>(
      `/api/v1/admin/attendance/records?${buildRecordsParams(adminEmail, query)}`,
      undefined,
      adminEmail
    ),

  getStudentReports: (
    adminEmail: string,
    query: AttendanceRecordsQuery
  ): Promise<StudentReportsResponse> =>
    attendanceFetch<StudentReportsResponse>(
      `/api/v1/admin/attendance/reports?${buildRecordsParams(adminEmail, query)}`,
      undefined,
      adminEmail
    ),

  listAttempts: (
    adminEmail: string,
    sessionId?: string
  ): Promise<AttendanceAttemptLog[]> => {
    const params = new URLSearchParams({ email: adminEmail });
    if (sessionId && sessionId !== "ALL") params.set("session_id", sessionId);
    return attendanceFetch<AttendanceAttemptLog[]>(
      `/api/v1/admin/attendance/attempts?${params.toString()}`,
      undefined,
      adminEmail
    );
  },

  getConfig: async (): Promise<AttendanceConfigResponse> => {
    if (!DEFAULT_FACE_AUTH_ENABLED) {
      return { faceAuthEnabled: false };
    }
    try {
      return await attendanceFetch<AttendanceConfigResponse>("/api/v1/attendance/config");
    } catch {
      return { faceAuthEnabled: DEFAULT_FACE_AUTH_ENABLED };
    }
  },

  verifyQr: (payload: VerifyQrPayload): Promise<VerifyQrResponse> =>
    attendanceFetch<VerifyQrResponse>("/api/v1/attendance/verify-qr", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  cancelChallenge: (payload: {
    qrChallengeToken: string;
    userId?: string;
    email?: string;
  }): Promise<{ cancelled: boolean }> =>
    attendanceFetch<{ cancelled: boolean }>("/api/v1/attendance/cancel-challenge", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  markAttendance: (payload: MarkAttendancePayload): Promise<MarkAttendanceResponse> =>
    attendanceFetch<MarkAttendanceResponse>("/api/v1/attendance/mark", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getMyHistory: (params: {
    email?: string;
    userId?: string;
    subject?: string;
    month?: string;
    search?: string;
  }): Promise<StudentAttendanceHistoryResponse> => {
    const qs = new URLSearchParams();
    if (params.email) qs.set("email", params.email);
    if (params.userId) qs.set("user_id", params.userId);
    if (params.subject && params.subject !== "ALL") qs.set("subject", params.subject);
    if (params.month && params.month !== "ALL") qs.set("month", params.month);
    if (params.search?.trim()) qs.set("search", params.search.trim());
    return attendanceFetch<StudentAttendanceHistoryResponse>(
      `/api/v1/attendance/my-history?${qs.toString()}`
    );
  },

  deleteRecord: (
    adminEmail: string,
    recordId: string
  ): Promise<DeleteAttendanceRecordsResponse> =>
    attendanceFetch<DeleteAttendanceRecordsResponse>(
      `/api/v1/admin/attendance/records/${encodeURIComponent(recordId)}?email=${encodeURIComponent(adminEmail)}`,
      { method: "DELETE" },
      adminEmail
    ),

  deleteAllRecords: (
    adminEmail: string,
    scope?: { classBatch?: string; subject?: string; sessionId?: string }
  ): Promise<DeleteAttendanceRecordsResponse> => {
    const params = new URLSearchParams({ email: adminEmail });
    if (scope?.classBatch && scope.classBatch !== "ALL") params.set("class_batch", scope.classBatch);
    if (scope?.subject && scope.subject !== "ALL") params.set("subject", scope.subject);
    if (scope?.sessionId && scope.sessionId !== "ALL") params.set("session_id", scope.sessionId);
    return attendanceFetch<DeleteAttendanceRecordsResponse>(
      `/api/v1/admin/attendance/records?${params.toString()}`,
      { method: "DELETE" },
      adminEmail
    );
  },

  resetStudentFace: (adminEmail: string, identifier: string): Promise<void> =>
    attendanceFetch<unknown>(
      `/api/v1/admin/attendance/users/${encodeURIComponent(identifier)}/reset-face?email=${encodeURIComponent(adminEmail)}`,
      { method: "POST" },
      adminEmail
    ).then(() => undefined),
};
