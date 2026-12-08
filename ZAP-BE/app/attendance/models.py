from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal, Optional
import uuid

from pydantic import BaseModel, Field


RollingInterval = Literal[5, 10, 15, 20]
SessionStatus = Literal["ACTIVE", "CLOSED"]
AttendanceStatus = Literal["PRESENT"]


class CreateAttendanceSessionRequest(BaseModel):
    classBatch: str = Field(..., min_length=1, max_length=100)
    subject: str = Field(..., min_length=1, max_length=120)
    sessionDate: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    rollingIntervalSeconds: RollingInterval = Field(default=10)
    maxCapacity: int = Field(..., ge=1, le=5000)


class AttendanceSessionSummary(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    classBatch: str
    subject: str
    sessionDate: str
    rollingIntervalSeconds: RollingInterval
    maxCapacity: int
    markedCount: int = 0
    status: SessionStatus = "ACTIVE"
    createdByEmail: str
    createdAt: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    closedAt: Optional[str] = None


class RollingQrPayload(BaseModel):
    sessionId: str
    qrToken: str
    epoch: int
    rollingIntervalSeconds: int
    secondsRemaining: int
    expiresAt: str
    markedCount: int
    maxCapacity: int
    status: SessionStatus


class VerifyQrRequest(BaseModel):
    qrToken: str = Field(..., min_length=8, max_length=512)
    userId: Optional[str] = Field(default=None, max_length=120)
    email: Optional[str] = Field(default=None, max_length=150)


class VerifyQrResponse(BaseModel):
    valid: bool
    alreadyMarked: bool = False
    qrChallengeToken: Optional[str] = None
    challengeId: Optional[str] = None
    sessionId: str
    classBatch: str
    subject: str
    sessionDate: str
    epoch: int
    markedCount: int
    maxCapacity: int
    message: str
    record: Optional["AttendanceRecord"] = None


class CancelChallengeRequest(BaseModel):
    qrChallengeToken: str = Field(..., min_length=8, max_length=512)
    userId: Optional[str] = Field(default=None, max_length=120)
    email: Optional[str] = Field(default=None, max_length=150)


class AttendanceConfigResponse(BaseModel):
    faceAuthEnabled: bool = True


class MarkAttendanceRequest(BaseModel):
    qrChallengeToken: Optional[str] = Field(default=None, min_length=8, max_length=512)
    faceSignature: Optional[list[float]] = Field(default=None, min_length=64, max_length=512)
    qrToken: Optional[str] = Field(default=None, min_length=8, max_length=512)
    userId: Optional[str] = Field(default=None, max_length=120)
    email: Optional[str] = Field(default=None, max_length=150)


class AttendanceRecord(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    sessionId: str
    classBatch: str
    subject: str
    sessionDate: str
    studentName: str
    email: str
    studentId: str
    fcfsRank: int
    epoch: int
    status: AttendanceStatus = "PRESENT"
    verificationMethod: str = "QR+FACE"
    faceMatchScore: Optional[float] = None
    markedAt: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())


class MarkAttendanceResponse(BaseModel):
    marked: bool
    alreadyMarked: bool = False
    message: str
    record: AttendanceRecord
    markedCount: int
    maxCapacity: int


class AttendanceAttemptLog(BaseModel):
    id: str
    sessionId: str
    email: str
    studentName: str
    studentId: str
    reason: str
    epoch: Optional[int] = None
    attemptedAt: str


class AttendanceRecordsPage(BaseModel):
    items: list[AttendanceRecord]
    total: int
    page: int
    limit: int
    totalPages: int


class StudentAttendanceAggregate(BaseModel):
    email: str
    studentName: str
    studentId: str
    attendedCount: int
    totalMatchingSessions: int
    attendanceRate: float
    subjects: list[str]
    lastMarkedAt: str


class StudentReportsResponse(BaseModel):
    items: list[StudentAttendanceAggregate]
    total: int
    page: int
    limit: int
    totalPages: int


class AttendanceDashboardOverview(BaseModel):
    totalRecords: int
    totalSessions: int
    activeSessions: int
    uniqueStudents: int
    rejectedAttempts: int
    batches: list[str]
    subjects: list[str]


class StudentAttendanceHistoryResponse(BaseModel):
    items: list[AttendanceRecord]
    subjects: list[str]
    totalPresent: int


class DeleteAttendanceRecordsResponse(BaseModel):
    deletedCount: int
    message: str
