export type RollingInterval = 5 | 10 | 15 | 20;
export type AttendanceSessionStatus = "ACTIVE" | "CLOSED";

export interface CreateAttendanceSessionPayload {
  classBatch: string;
  subject: string;
  sessionDate: string;
  rollingIntervalSeconds: RollingInterval;
  maxCapacity: number;
}

export interface AttendanceSessionSummary {
  id: string;
  classBatch: string;
  subject: string;
  sessionDate: string;
  rollingIntervalSeconds: RollingInterval;
  maxCapacity: number;
  markedCount: number;
  status: AttendanceSessionStatus;
  createdByEmail: string;
  createdAt: string;
  closedAt?: string | null;
}

export interface RollingQrPayload {
  sessionId: string;
  qrToken: string;
  epoch: number;
  rollingIntervalSeconds: number;
  secondsRemaining: number;
  expiresAt: string;
  markedCount: number;
  maxCapacity: number;
  status: AttendanceSessionStatus;
}

export interface AttendanceRecord {
  id: string;
  sessionId: string;
  classBatch: string;
  subject: string;
  sessionDate: string;
  studentName: string;
  email: string;
  studentId: string;
  fcfsRank: number;
  epoch: number;
  status: "PRESENT";
  verificationMethod?: string;
  faceMatchScore?: number | null;
  markedAt: string;
}

export interface VerifyQrPayload {
  qrToken: string;
  userId?: string;
  email?: string;
}

export interface VerifyQrResponse {
  valid: boolean;
  alreadyMarked: boolean;
  qrChallengeToken?: string | null;
  challengeId?: string | null;
  sessionId: string;
  classBatch: string;
  subject: string;
  sessionDate: string;
  epoch: number;
  markedCount: number;
  maxCapacity: number;
  message: string;
  record?: AttendanceRecord | null;
}

export interface AttendanceConfigResponse {
  faceAuthEnabled: boolean;
}

export interface MarkAttendancePayload {
  qrChallengeToken?: string;
  faceSignature?: number[];
  qrToken?: string;
  userId?: string;
  email?: string;
}

export interface MarkAttendanceResponse {
  marked: boolean;
  alreadyMarked: boolean;
  message: string;
  record: AttendanceRecord;
  markedCount: number;
  maxCapacity: number;
}

export interface AttendanceAttemptLog {
  id: string;
  sessionId: string;
  email: string;
  studentName: string;
  studentId: string;
  reason: string;
  epoch?: number | null;
  attemptedAt: string;
}

export interface AttendanceRecordsPage {
  items: AttendanceRecord[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface StudentAttendanceAggregate {
  email: string;
  studentName: string;
  studentId: string;
  attendedCount: number;
  totalMatchingSessions: number;
  attendanceRate: number;
  subjects: string[];
  lastMarkedAt: string;
}

export interface StudentReportsResponse {
  items: StudentAttendanceAggregate[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface AttendanceDashboardOverview {
  totalRecords: number;
  totalSessions: number;
  activeSessions: number;
  uniqueStudents: number;
  rejectedAttempts: number;
  batches: string[];
  subjects: string[];
}

export interface StudentAttendanceHistoryResponse {
  items: AttendanceRecord[];
  subjects: string[];
  totalPresent: number;
}

export interface DeleteAttendanceRecordsResponse {
  deletedCount: number;
  message: string;
}
