from enum import Enum
from typing import Optional
from pydantic import BaseModel, Field, ConfigDict, model_serializer
from datetime import datetime, timezone
import uuid


class SubmissionStatus(str, Enum):
    QUEUED = "QUEUED"
    RUNNING = "RUNNING"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"


class SubmissionVerdict(str, Enum):
    ACCEPTED = "ACCEPTED"
    WRONG_ANSWER = "WRONG_ANSWER"
    COMPILE_ERROR = "COMPILE_ERROR"
    RUNTIME_ERROR = "RUNTIME_ERROR"
    TIME_LIMIT_EXCEEDED = "TIME_LIMIT_EXCEEDED"
    MEMORY_LIMIT_EXCEEDED = "MEMORY_LIMIT_EXCEEDED"
    OUTPUT_LIMIT_EXCEEDED = "OUTPUT_LIMIT_EXCEEDED"
    SYSTEM_ERROR = "SYSTEM_ERROR"
    CANCELLED = "CANCELLED"


class SubmissionMode(str, Enum):
    RUN = "RUN"
    SUBMIT = "SUBMIT"


class SubmissionTestsSummary(BaseModel):
    total: int = 0
    passed: int = 0
    failed: int = 0


class SubmissionTestCaseResult(BaseModel):
    id: str
    visibility: str = "PUBLIC"
    passed: bool
    status: str
    executionTimeMs: int = 0
    input: Optional[str] = None
    expectedOutput: Optional[str] = None
    actualOutput: Optional[str] = None
    error: Optional[str] = None


class SubmissionCreateRequest(BaseModel):
    questionId: str
    language: str
    mode: SubmissionMode = SubmissionMode.SUBMIT
    sourceCode: str
    userId: Optional[str] = None
    contestId: Optional[str] = None
    submittedAt: Optional[str] = None
    timeSpentSeconds: Optional[int] = None
    customInput: Optional[str] = Field(default=None, max_length=50_000)


class SubmissionCreateResponse(BaseModel):
    submissionId: str
    status: SubmissionStatus


class Submission(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    userId: str = Field(default_factory=lambda: str(uuid.uuid4()))
    userEmail: Optional[str] = None
    contestId: Optional[str] = None
    questionId: str
    questionVersion: int = 1
    language: str
    # Legacy read-only field: new submissions do not save languageVersion.
    languageVersion: Optional[str] = None
    mode: SubmissionMode = SubmissionMode.SUBMIT
    sourceCode: Optional[str] = None
    customInput: Optional[str] = None
    status: SubmissionStatus = SubmissionStatus.QUEUED
    verdict: Optional[SubmissionVerdict] = None
    executionTimeMs: Optional[int] = None
    memoryUsedBytes: Optional[int] = None
    tests: SubmissionTestsSummary = Field(default_factory=SubmissionTestsSummary)
    testResults: list[SubmissionTestCaseResult] = Field(default_factory=list)
    compileOutput: Optional[str] = None
    # Legacy read-only field: new submissions do not save errorCode.
    errorCode: Optional[str] = None
    errorMessage: Optional[str] = None
    createdAt: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    submittedAt: Optional[str] = None
    timeSpentSeconds: Optional[int] = None
    startedAt: Optional[str] = None
    completedAt: Optional[str] = None
    # Real BSON Date set ONLY on RUN submissions (createdAt + 24h) for MongoDB TTL cleanup.
    # SUBMIT submissions never get this field.
    expiresAt: Optional[datetime] = None

    @model_serializer(mode="wrap")
    def _omit_unused_none_fields(self, handler):
        data = handler(self)
        if isinstance(data, dict):
            for key in ("expiresAt", "errorCode", "languageVersion"):
                if data.get(key) is None:
                    data.pop(key, None)
        return data

    model_config = ConfigDict(populate_by_name=True)


class SubmissionSummary(BaseModel):
    id: str
    userId: str
    userEmail: Optional[str] = None
    contestId: Optional[str] = None
    questionId: str
    language: str
    mode: SubmissionMode = SubmissionMode.SUBMIT
    status: SubmissionStatus = SubmissionStatus.QUEUED
    verdict: Optional[SubmissionVerdict] = None
    executionTimeMs: Optional[int] = None
    memoryUsedBytes: Optional[int] = None
    tests: SubmissionTestsSummary = Field(default_factory=SubmissionTestsSummary)
    createdAt: str
    submittedAt: Optional[str] = None
    timeSpentSeconds: Optional[int] = None

    model_config = ConfigDict(populate_by_name=True)

