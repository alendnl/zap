import { DEFAULT_FACE_AUTH_ENABLED } from "@/config/attendance";
import { api } from "@/lib/apiClient";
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

function buildRecordsParams(q: AttendanceRecordsQuery): string {
  const params = new URLSearchParams();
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
    _adminEmail: string,
    payload: CreateAttendanceSessionPayload
  ): Promise<AttendanceSessionSummary> =>
    api.post<AttendanceSessionSummary>("/api/v1/admin/attendance/sessions", {
      body: payload,
    }),

  listSessions: (
    _adminEmail: string,
    status?: string,
    signal?: AbortSignal
  ): Promise<AttendanceSessionSummary[]> => {
    const params = new URLSearchParams();
    if (status && status !== "ALL") params.set("status", status);
    const qs = params.toString();
    return api.get<AttendanceSessionSummary[]>(
      `/api/v1/admin/attendance/sessions${qs ? `?${qs}` : ""}`,
      { signal }
    );
  },

  getRollingQr: (
    _adminEmail: string,
    sessionId: string
  ): Promise<RollingQrPayload> =>
    api.get<RollingQrPayload>(
      `/api/v1/admin/attendance/sessions/${encodeURIComponent(sessionId)}/qr`
    ),

  closeSession: (
    _adminEmail: string,
    sessionId: string
  ): Promise<AttendanceSessionSummary> =>
    api.post<AttendanceSessionSummary>(
      `/api/v1/admin/attendance/sessions/${encodeURIComponent(sessionId)}/close`
    ),

  getOverview: (_adminEmail: string, signal?: AbortSignal): Promise<AttendanceDashboardOverview> =>
    api.get<AttendanceDashboardOverview>("/api/v1/admin/attendance/overview", { signal }),

  listRecords: (
    _adminEmail: string,
    query: AttendanceRecordsQuery,
    signal?: AbortSignal
  ): Promise<AttendanceRecordsPage> => {
    const qs = buildRecordsParams(query);
    return api.get<AttendanceRecordsPage>(
      `/api/v1/admin/attendance/records${qs ? `?${qs}` : ""}`,
      { signal }
    );
  },

  getStudentReports: (
    _adminEmail: string,
    query: AttendanceRecordsQuery,
    signal?: AbortSignal
  ): Promise<StudentReportsResponse> => {
    const qs = buildRecordsParams(query);
    return api.get<StudentReportsResponse>(
      `/api/v1/admin/attendance/reports${qs ? `?${qs}` : ""}`,
      { signal }
    );
  },

  listAttempts: (
    _adminEmail: string,
    sessionId?: string,
    signal?: AbortSignal
  ): Promise<AttendanceAttemptLog[]> => {
    const params = new URLSearchParams();
    if (sessionId && sessionId !== "ALL") params.set("session_id", sessionId);
    const qs = params.toString();
    return api.get<AttendanceAttemptLog[]>(
      `/api/v1/admin/attendance/attempts${qs ? `?${qs}` : ""}`,
      { signal }
    );
  },

  getConfig: async (): Promise<AttendanceConfigResponse> => {
    if (!DEFAULT_FACE_AUTH_ENABLED) {
      return { faceAuthEnabled: false };
    }
    try {
      return await api.get<AttendanceConfigResponse>("/api/v1/attendance/config");
    } catch {
      return { faceAuthEnabled: DEFAULT_FACE_AUTH_ENABLED };
    }
  },

  verifyQr: (payload: VerifyQrPayload): Promise<VerifyQrResponse> =>
    api.post<VerifyQrResponse>("/api/v1/attendance/verify-qr", {
      body: payload,
    }),

  cancelChallenge: (payload: {
    qrChallengeToken: string;
    userId?: string;
    email?: string;
  }): Promise<{ cancelled: boolean }> =>
    api.post<{ cancelled: boolean }>("/api/v1/attendance/cancel-challenge", {
      body: payload,
    }),

  markAttendance: (payload: MarkAttendancePayload): Promise<MarkAttendanceResponse> =>
    api.post<MarkAttendanceResponse>("/api/v1/attendance/mark", {
      body: payload,
    }),

  getMyHistory: (params: {
    email?: string;
    userId?: string;
    subject?: string;
    month?: string;
    search?: string;
  }): Promise<StudentAttendanceHistoryResponse> => {
    const qs = new URLSearchParams();
    if (params.subject && params.subject !== "ALL") qs.set("subject", params.subject);
    if (params.month && params.month !== "ALL") qs.set("month", params.month);
    if (params.search?.trim()) qs.set("search", params.search.trim());
    const q = qs.toString();
    return api.get<StudentAttendanceHistoryResponse>(
      `/api/v1/attendance/my-history${q ? `?${q}` : ""}`
    );
  },

  deleteRecord: (
    _adminEmail: string,
    recordId: string
  ): Promise<DeleteAttendanceRecordsResponse> =>
    api.delete<DeleteAttendanceRecordsResponse>(
      `/api/v1/admin/attendance/records/${encodeURIComponent(recordId)}`
    ),

  deleteAllRecords: (
    _adminEmail: string,
    scope?: { classBatch?: string; subject?: string; sessionId?: string }
  ): Promise<DeleteAttendanceRecordsResponse> => {
    const params = new URLSearchParams();
    if (scope?.classBatch && scope.classBatch !== "ALL") params.set("class_batch", scope.classBatch);
    if (scope?.subject && scope.subject !== "ALL") params.set("subject", scope.subject);
    if (scope?.sessionId && scope.sessionId !== "ALL") params.set("session_id", scope.sessionId);
    const qs = params.toString();
    return api.delete<DeleteAttendanceRecordsResponse>(
      `/api/v1/admin/attendance/records${qs ? `?${qs}` : ""}`
    );
  },

  resetStudentFace: (_adminEmail: string, identifier: string): Promise<void> =>
    api
      .post<unknown>(
        `/api/v1/admin/attendance/users/${encodeURIComponent(identifier)}/reset-face`
      )
      .then(() => undefined),
};
