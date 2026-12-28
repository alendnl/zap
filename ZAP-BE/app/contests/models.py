import uuid
from datetime import datetime, timezone
from enum import Enum
from typing import List, Optional, Dict, Any
from pydantic import BaseModel, Field, ConfigDict, field_validator, model_validator

from app.questions.limits import limits_by_language


class ContestStatus(str, Enum):
    DRAFT = "DRAFT"
    PUBLISHED = "PUBLISHED"
    COMPLETED = "COMPLETED"
    ARCHIVED = "ARCHIVED"


class SelectionMode(str, Enum):
    MANUAL = "MANUAL"
    RANDOM = "RANDOM"


class MCQRandomRule(BaseModel):
    category: str = "ALL"  # "DSA", "DBMS", "NETWORKS", "OOPS", "ALL"
    difficulty: str = "ALL"  # "EASY", "MEDIUM", "HARD", "ALL"
    count: int = 5


class CodingRandomRule(BaseModel):
    difficulty: str = "ALL"  # "EASY", "MEDIUM", "HARD", "ALL"
    tag: str = "ALL"  # e.g. "array", "string", "ALL"
    count: int = 1
    questionIds: List[str] = Field(default_factory=list)


class MCQSectionConfig(BaseModel):
    enabled: bool = True
    mode: SelectionMode = SelectionMode.MANUAL
    questionIds: List[str] = Field(default_factory=list)
    randomRules: List[MCQRandomRule] = Field(default_factory=list)
    totalQuestions: int = 25
    pointsPerQuestion: int = 1


class CodingSectionConfig(BaseModel):
    enabled: bool = True
    mode: SelectionMode = SelectionMode.MANUAL
    questionIds: List[str] = Field(default_factory=list)
    randomRules: List[CodingRandomRule] = Field(default_factory=list)
    totalQuestions: int = 3
    pointsPerQuestion: int = 10


class ProctoringConfig(BaseModel):
    tabSwitchEnabled: bool = True
    copyPasteInterceptionEnabled: bool = True
    fullscreenExitEnabled: bool = True
    onScreenKeyboardEnabled: bool = False
    syntaxHelperEnabled: bool = False


def _normalize_email_list(value: Any) -> List[str]:
    if value is None:
        return []
    raw_items = value.split(",") if isinstance(value, str) else list(value)
    seen = set()
    result: List[str] = []
    for item in raw_items:
        cleaned = str(item).strip().lower()
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            result.append(cleaned)
    return result


class ContestBase(BaseModel):
    title: str = Field(..., min_length=3, max_length=150)
    slug: str = Field(..., min_length=2, max_length=150)
    description: str = Field(..., min_length=1)
    durationMinutes: int = Field(default=90, ge=5, le=1440)
    hasMcq: bool = True
    hasCoding: bool = True
    mcqConfig: Optional[MCQSectionConfig] = None
    codingConfig: Optional[CodingSectionConfig] = None
    proctoringConfig: ProctoringConfig = Field(default_factory=ProctoringConfig)
    status: ContestStatus = ContestStatus.PUBLISHED
    revealPoolAfterCompletion: bool = False
    totalPoints: int = 55
    startTime: Optional[str] = None
    endTime: Optional[str] = None
    targetCollege: Optional[str] = None
    targetEmails: List[str] = Field(default_factory=list)

    @field_validator("targetCollege", mode="before")
    @classmethod
    def _normalize_target_college(cls, value):
        if value is None:
            return None
        cleaned = str(value).strip()
        if not cleaned or cleaned.upper() == "ALL":
            return None
        return cleaned

    @field_validator("targetEmails", mode="before")
    @classmethod
    def _normalize_target_emails(cls, value):
        return _normalize_email_list(value)


class ContestCreate(ContestBase):
    pass


class ContestUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=3, max_length=150)
    slug: Optional[str] = Field(default=None, min_length=2, max_length=150)
    description: Optional[str] = Field(default=None, min_length=1)
    durationMinutes: Optional[int] = Field(default=None, ge=5, le=1440)
    hasMcq: Optional[bool] = None
    hasCoding: Optional[bool] = None
    mcqConfig: Optional[MCQSectionConfig] = None
    codingConfig: Optional[CodingSectionConfig] = None
    proctoringConfig: Optional[ProctoringConfig] = None
    status: Optional[ContestStatus] = None
    revealPoolAfterCompletion: Optional[bool] = None
    totalPoints: Optional[int] = None
    startTime: Optional[str] = None
    endTime: Optional[str] = None
    targetCollege: Optional[str] = None
    targetEmails: Optional[List[str]] = None

    @field_validator("targetCollege", mode="before")
    @classmethod
    def _normalize_target_college(cls, value):
        if value is None:
            return None
        cleaned = str(value).strip()
        if not cleaned or cleaned.upper() == "ALL":
            return None
        return cleaned

    @field_validator("targetEmails", mode="before")
    @classmethod
    def _normalize_target_emails(cls, value):
        if value is None:
            return None
        return _normalize_email_list(value)


class Contest(ContestBase):
    id: str = Field(default_factory=lambda: f"contest-{uuid.uuid4().hex[:8]}")
    createdBy: Optional[str] = "admin"
    createdAt: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    updatedAt: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    # When an admin completed or archived it. This ends the contest for everybody.
    endedAt: Optional[str] = None

    model_config = ConfigDict(populate_by_name=True)


class ContestSummary(BaseModel):
    id: str
    title: str
    slug: str
    description: str
    durationMinutes: int
    hasMcq: bool
    hasCoding: bool
    mcqQuestionsCount: int
    codingQuestionsCount: int
    totalPoints: int
    status: ContestStatus
    revealPoolAfterCompletion: bool = False
    startTime: Optional[datetime] = None
    endTime: Optional[datetime] = None
    targetCollege: Optional[str] = None
    targetEmails: List[str] = Field(default_factory=list)
    proctoringConfig: Optional[ProctoringConfig] = None
    mcqMode: Optional[str] = None
    codingMode: Optional[str] = None
    createdAt: str
    updatedAt: str

    @field_validator("startTime", "endTime", mode="before")
    @classmethod
    def _coerce_empty_window_dt(cls, value):
        if value == "":
            return None
        return value

    model_config = ConfigDict(populate_by_name=True)


class ContestCodingQuestion(BaseModel):
    id: str
    slug: str = ""
    title: str = ""
    difficulty: str = "MEDIUM"
    tags: List[str] = Field(default_factory=list)
    statement: str = ""
    examples: List[Dict[str, Any]] = Field(default_factory=list)
    constraints: List[str] = Field(default_factory=list)
    starterCode: Dict[str, str] = Field(default_factory=dict)
    points: int = 10
    supportedLanguages: List[str] = Field(
        default_factory=lambda: ["python", "node", "java", "cpp", "c"]
    )
    executionLimits: Optional[Dict[str, int]] = None
    # Copies made before this field existed have only executionLimits.
    languageLimits: Dict[str, Dict[str, int]]

    @model_validator(mode="before")
    @classmethod
    def _fill_language_limits(cls, data: Any) -> Any:
        return {**data, "languageLimits": limits_by_language(data)} if isinstance(data, dict) else data

    model_config = ConfigDict(populate_by_name=True, extra="allow")


class ProctoringViolation(BaseModel):
    type: str  # "TAB_SWITCH", "COPY_PASTE", "FULLSCREEN_EXIT"
    timestamp: str
    details: Optional[str] = None


class ProctoringTelemetry(BaseModel):
    tabSwitchCount: int = 0
    copyPasteAttempts: int = 0
    fullscreenExitCount: int = 0
    violationsLog: List[ProctoringViolation] = Field(default_factory=list)


class CodingProblemState(BaseModel):
    code: Dict[str, str] = Field(default_factory=dict)  # language -> source code
    lastLanguage: str = "python"
    status: str = "UNATTEMPTED"  # "UNATTEMPTED", "ATTEMPTED", "SUBMITTED", "ACCEPTED"
    bestVerdict: Optional[str] = None
    lastSubmissionId: Optional[str] = None
    passedTestCases: int = 0
    totalTestCases: int = 0
    passPercentage: float = 0.0
    submittedAt: Optional[str] = None
    timeSpentSeconds: Optional[int] = None


class ContestStartResponse(BaseModel):
    contest: Contest
    mcqQuestions: List[Dict[str, Any]]
    codingQuestions: List[ContestCodingQuestion]
    startedAt: str
    serverNow: Optional[datetime] = None
    endsAt: Optional[datetime] = None  # for this student, by the server's clock
    sessionId: str
    alreadySubmitted: bool = False
    submission: Optional[Dict[str, Any]] = None
    mcqAnswers: Dict[str, str] = Field(default_factory=dict)
    mcqSubmittedAt: Dict[str, str] = Field(default_factory=dict)
    reviewedQuestionIds: List[str] = Field(default_factory=list)
    codingState: Dict[str, CodingProblemState] = Field(default_factory=dict)
    proctoring: Optional[ProctoringTelemetry] = None
    proctoringConfig: Optional[ProctoringConfig] = None
    timeSpentSeconds: int = 0
    codingQuestionPool: List[ContestCodingQuestion] = Field(default_factory=list)


class MCQDelta(BaseModel):
    questionId: str
    selectedOptionId: Optional[str] = None  # None or empty string indicates unselecting / clearing
    submittedAt: Optional[str] = None


class ReviewDelta(BaseModel):
    questionId: str
    isReviewed: bool


class CodingDelta(BaseModel):
    questionId: str
    language: str
    code: str
    lastLanguage: Optional[str] = None
    status: Optional[str] = None
    bestVerdict: Optional[str] = None
    lastSubmissionId: Optional[str] = None
    passedTestCases: Optional[int] = None
    totalTestCases: Optional[int] = None
    passPercentage: Optional[float] = None
    submittedAt: Optional[str] = None
    timeSpentSeconds: Optional[int] = None


class ProctoringDelta(BaseModel):
    tabSwitchCount: Optional[int] = None
    copyPasteAttempts: Optional[int] = None
    fullscreenExitCount: Optional[int] = None
    newViolation: Optional[ProctoringViolation] = None


class ContestSessionSyncRequest(BaseModel):
    studentId: str
    studentEmail: Optional[str] = None
    studentName: Optional[str] = None
    isDelta: Optional[bool] = None

    # Granular delta fields (for minimal packet size syncs)
    mcqDelta: Optional[MCQDelta] = None
    reviewDelta: Optional[ReviewDelta] = None
    codingDelta: Optional[CodingDelta] = None
    proctoringDelta: Optional[ProctoringDelta] = None

    # Batched delta lists (newest entry wins per question)
    mcqDeltas: Optional[List[MCQDelta]] = None
    reviewDeltas: Optional[List[ReviewDelta]] = None
    codingDeltas: Optional[List[CodingDelta]] = None
    proctoringDeltas: Optional[List[ProctoringDelta]] = None

    # Full/bulk fields (for first-time initial sync & backward compatibility)
    mcqAnswers: Optional[Dict[str, str]] = None
    mcqSubmittedAt: Optional[Dict[str, str]] = None
    reviewedQuestionIds: Optional[List[str]] = None
    codingState: Optional[Dict[str, CodingProblemState]] = None
    proctoring: Optional[ProctoringTelemetry] = None
    timeSpentSeconds: Optional[int] = None


class ContestSubmitRequest(BaseModel):
    studentId: str
    studentEmail: Optional[str] = ""
    studentName: Optional[str] = None
    mcqAnswers: Dict[str, str] = Field(default_factory=dict)  # questionId -> selectedOptionId
    mcqSubmittedAt: Optional[Dict[str, str]] = None  # questionId -> ISO submission timestamp
    codingSubmissions: Dict[str, str] = Field(default_factory=dict)  # questionId -> submissionId
    codingState: Optional[Dict[str, CodingProblemState]] = None
    proctoring: Optional[ProctoringTelemetry] = None
    timeSpentSeconds: int = 0
    isAutoSubmitted: Optional[bool] = False
    # The page's clock ran out. If the server's has not (an admin gave more time), do not finish.
    onlyIfEnded: bool = False


class MCQReviewItem(BaseModel):
    questionId: str
    title: str
    category: str
    difficulty: str
    statement: str
    codeSnippet: Optional[str] = None
    codeLanguage: Optional[str] = None
    imageUrl: Optional[str] = None
    selectedOptionId: Optional[str] = None
    selectedOptionLabel: Optional[str] = None
    selectedOptionText: Optional[str] = None
    correctOptionId: str
    correctOptionLabel: Optional[str] = None
    correctOptionText: Optional[str] = None
    isCorrect: bool
    pointsAwarded: int
    explanation: Optional[str] = None
    options: List[Dict[str, Any]]
    submittedAt: Optional[str] = None


class CodingReviewItem(BaseModel):
    questionId: str
    title: str
    difficulty: str
    submissionId: Optional[str] = None
    status: str
    score: float = 0.0
    passedTestCases: int = 0
    totalTestCases: int = 0
    percentage: float = 0.0
    submittedAt: Optional[str] = None
    timeSpentSeconds: Optional[int] = None
    pending: bool = False  # a Submit is still running and can raise the score
    systemError: bool = False  # a Submit ended in a system error, which may have cost marks


class ContestSubmitResponse(BaseModel):
    submissionId: str
    contestId: str
    studentId: str
    studentEmail: str
    status: str = "SUBMITTED"
    totalScore: float = 0.0
    maxTotalScore: float = 100.0
    mcqScore: float = 0.0
    maxMcqScore: float = 100.0
    mcqCorrectCount: int = 0
    mcqTotalCount: int = 0
    mcqPercentage: float = 0.0
    codingScore: float = 0.0
    maxCodingScore: float = 100.0
    codingProblemsAttempted: int = 0
    codingTotalCount: int = 0
    percentage: float = 0.0
    timeSpentSeconds: int = 0
    submittedAt: str
    mcqBreakdown: List[MCQReviewItem]
    codingBreakdown: List[CodingReviewItem]
    proctoring: Optional[ProctoringTelemetry] = None
    codingState: Optional[Dict[str, Any]] = None
    isAutoSubmitted: bool = False
    pendingSubmits: List[str] = Field(default_factory=list)  # empty: the marks are final


class ContestResultUpdate(BaseModel):
    changed: bool
    submission: Optional[ContestSubmitResponse] = None


class ScoreBucket(BaseModel):
    range: str
    count: int
    percentage: float


class QuestionAccuracyStat(BaseModel):
    questionId: str
    title: str
    category: str
    difficulty: str
    totalAttempts: int
    correctCount: int
    accuracyRate: float


class ProblemAcceptanceStat(BaseModel):
    questionId: str
    title: str
    difficulty: str
    attemptedCount: int
    acceptedCount: int
    acceptanceRate: float
    languagesUsed: Dict[str, int] = Field(default_factory=dict)


class ProctoringSummaryStats(BaseModel):
    totalTabSwitches: int = 0
    totalCopyPasteAttempts: int = 0
    totalFullscreenExits: int = 0
    totalInfractions: int = 0
    cleanCandidatesCount: int = 0
    flaggedCandidatesCount: int = 0
    highRiskCandidatesCount: int = 0
    cleanRate: float = 100.0


class CandidateSubmissionItem(BaseModel):
    id: str
    submissionId: Optional[str] = None
    contestId: str
    studentId: Optional[str] = None
    studentEmail: Optional[str] = None
    studentName: Optional[str] = None
    status: Optional[str] = None
    isAutoSubmitted: bool = False
    startedAt: Optional[str] = None
    submittedAt: Optional[str] = None
    updatedAt: Optional[str] = None
    totalScore: float = 0.0
    maxTotalScore: float = 100.0
    percentage: float = 0.0
    mcqScore: float = 0.0
    maxMcqScore: float = 0.0
    mcqCorrectCount: int = 0
    mcqTotalCount: int = 0
    codingScore: float = 0.0
    maxCodingScore: float = 0.0
    codingProblemsAttempted: int = 0
    codingTotalCount: int = 0
    timeSpentSeconds: int = 0
    rank: Optional[int] = None
    checking: bool = False  # the score, and so the rank, can still rise
    systemErrors: List[str] = Field(default_factory=list)  # question ids
    proctoring: Optional[ProctoringTelemetry] = None
    mcqAnswers: Optional[Dict[str, str]] = None
    mcqBreakdown: Optional[List[MCQReviewItem]] = None
    codingBreakdown: Optional[List[CodingReviewItem]] = None
    codingState: Optional[Dict[str, CodingProblemState]] = None

    model_config = ConfigDict(populate_by_name=True, extra="allow")


class ContestSubmissionsResponse(BaseModel):
    submissions: List[CandidateSubmissionItem]
    totalSubmissions: int
    page: int
    limit: int
    totalPages: int
    checkingCount: int = 0  # finished students of the whole contest whose code is still running

    model_config = ConfigDict(populate_by_name=True)


class ContestAnalyticsResponse(BaseModel):
    contest: ContestSummary
    totalCandidates: int
    completedCount: int
    inProgressCount: int
    completionRate: float
    averageScore: float
    medianScore: float
    highestScore: float = 0.0
    lowestScore: float = 0.0
    averagePercentage: float
    averageTimeSpentSeconds: int
    scoreDistribution: List[ScoreBucket]
    mcqStats: Dict[str, Any]
    codingStats: Dict[str, Any]
    proctoringStats: ProctoringSummaryStats
    submissions: List[CandidateSubmissionItem] = Field(default_factory=list)
    totalSubmissions: Optional[int] = None
    page: Optional[int] = None
    limit: Optional[int] = None
    totalPages: Optional[int] = None
    checkingCount: int = 0
