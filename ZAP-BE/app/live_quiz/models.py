from __future__ import annotations

from datetime import datetime
from enum import Enum
from typing import Optional
from pydantic import BaseModel, Field, field_validator, model_validator


class LiveQuizStatus(str, Enum):
    DRAFT = "DRAFT"
    WAITING = "WAITING"
    QUESTION_ACTIVE = "QUESTION_ACTIVE"
    QUESTION_LEADERBOARD = "QUESTION_LEADERBOARD"
    FINAL_LEADERBOARD = "FINAL_LEADERBOARD"
    ARCHIVED = "ARCHIVED"


class LiveQuizQuestionInput(BaseModel):
    question: str = Field(..., min_length=1, max_length=2000)
    options: list[str] = Field(..., min_length=2, max_length=6)
    correctIndex: int = Field(..., ge=0)
    timeLimitSeconds: int = Field(default=60, ge=5, le=600)
    explanation: Optional[str] = Field(default=None, max_length=2000)

    @field_validator("question")
    @classmethod
    def strip_question(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Question text cannot be empty.")
        return cleaned

    @field_validator("options")
    @classmethod
    def validate_options(cls, values: list[str]) -> list[str]:
        cleaned = [opt.strip() for opt in values]
        if any(not opt for opt in cleaned):
            raise ValueError("All answer options must be non-empty.")
        return cleaned

    @model_validator(mode="after")
    def check_correct_index(self) -> "LiveQuizQuestionInput":
        if self.correctIndex >= len(self.options):
            raise ValueError(
                f"correctIndex ({self.correctIndex}) must be < number of options ({len(self.options)})."
            )
        return self


class LiveQuizQuestionPublic(BaseModel):
    """Sanitized question sent to students while QUESTION_ACTIVE (no correctIndex/explanation)."""
    index: int
    question: str
    options: list[str]
    timeLimitSeconds: int


class LiveQuizQuestionRevealed(BaseModel):
    """Revealed question details shown during QUESTION_LEADERBOARD."""
    index: int
    question: str
    options: list[str]
    correctIndex: int
    timeLimitSeconds: int
    explanation: Optional[str] = None


class CreateLiveQuizRequest(BaseModel):
    title: str = Field(..., min_length=2, max_length=200)
    description: str = Field(default="", max_length=1000)
    defaultTimeLimitSeconds: int = Field(default=60, ge=5, le=600)
    questions: list[LiveQuizQuestionInput] = Field(..., min_length=1, max_length=200)


class UpdateLiveQuizRequest(BaseModel):
    title: Optional[str] = Field(default=None, min_length=2, max_length=200)
    description: Optional[str] = Field(default=None, max_length=1000)
    defaultTimeLimitSeconds: Optional[int] = Field(default=None, ge=5, le=600)
    questions: Optional[list[LiveQuizQuestionInput]] = Field(default=None, min_length=1, max_length=200)


class JoinLiveQuizRequest(BaseModel):
    studentId: str = Field(..., min_length=1, max_length=128)
    studentEmail: str = Field(..., min_length=3, max_length=256)
    studentName: str = Field(..., min_length=1, max_length=150)
    collegeName: Optional[str] = Field(default=None, max_length=200)


class SubmitLiveQuizAnswerRequest(BaseModel):
    studentId: str = Field(..., min_length=1, max_length=128)
    questionIndex: int = Field(..., ge=0)
    selectedIndex: int = Field(..., ge=0, le=5)


class LeaderboardEntry(BaseModel):
    rank: int
    studentId: str
    studentName: str
    studentEmail: str
    collegeName: Optional[str] = None
    totalScore: float
    correctCount: int
    totalResponseMs: int
    questionScore: float = 0.0
    questionResponseMs: Optional[int] = None
    questionCorrect: Optional[bool] = None


class StudentAnswerState(BaseModel):
    questionIndex: int
    selectedIndex: int
    submittedAt: datetime
    responseTimeMs: int
    isCorrect: Optional[bool] = None
    pointsEarned: Optional[float] = None


class LiveQuizSummary(BaseModel):
    id: str
    title: str
    description: str
    status: LiveQuizStatus
    questionCount: int
    currentQuestionIndex: int
    participantCount: int
    createdBy: str
    createdAt: datetime
    updatedAt: datetime


class LiveQuizAdminDetail(LiveQuizSummary):
    defaultTimeLimitSeconds: int
    questions: list[LiveQuizQuestionRevealed]
    questionStartedAt: Optional[datetime] = None
    questionEndsAt: Optional[datetime] = None
    serverNow: datetime
    answeredCurrentCount: int = 0
    leaderboardTop10: list[LeaderboardEntry] = Field(default_factory=list)
    finalTop3: list[LeaderboardEntry] = Field(default_factory=list)
    finalNext3: list[LeaderboardEntry] = Field(default_factory=list)


class LiveQuizStudentStateResponse(BaseModel):
    quizId: str
    title: str
    description: str
    status: LiveQuizStatus
    questionCount: int
    currentQuestionIndex: int
    participantCount: int
    serverNow: datetime
    questionStartedAt: Optional[datetime] = None
    questionEndsAt: Optional[datetime] = None
    activeQuestion: Optional[LiveQuizQuestionPublic] = None
    revealedQuestion: Optional[LiveQuizQuestionRevealed] = None
    myAnswer: Optional[StudentAnswerState] = None
    myRank: Optional[int] = None
    myTotalScore: float = 0.0
    myCorrectCount: int = 0
    leaderboardTop10: list[LeaderboardEntry] = Field(default_factory=list)
    finalTop3: list[LeaderboardEntry] = Field(default_factory=list)
    finalNext3: list[LeaderboardEntry] = Field(default_factory=list)


class LiveQuizConfigResponse(BaseModel):
    enabled: bool
