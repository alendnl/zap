from datetime import datetime
from typing import Dict, List, Optional
from pydantic import BaseModel, Field, ConfigDict, field_validator


class AdminCheckResponse(BaseModel):
    isAdmin: bool
    email: str

    model_config = ConfigDict(populate_by_name=True)


class SolvedDifficultyBreakdown(BaseModel):
    easy: int = 0
    medium: int = 0
    hard: int = 0

    model_config = ConfigDict(populate_by_name=True)


class UserAdminStats(BaseModel):
    id: str
    name: str
    email: str
    studentId: str
    collegeName: str
    createdAt: str
    totalSolved: int = 0
    totalAttempted: int = 0
    totalSubmissions: int = 0
    accuracyRate: float = 0.0
    solvedBreakdown: SolvedDifficultyBreakdown = Field(default_factory=SolvedDifficultyBreakdown)
    lastActiveAt: Optional[str] = None

    model_config = ConfigDict(populate_by_name=True)


class CollegeMetric(BaseModel):
    collegeName: str
    studentCount: int
    totalSolved: int

    model_config = ConfigDict(populate_by_name=True)


class AdminUsersOverview(BaseModel):
    totalStudents: int = 0
    totalColleges: int = 0
    totalSolvedQuestions: int = 0
    totalSubmissions: int = 0
    topColleges: List[CollegeMetric] = Field(default_factory=list)
    calculatedAt: Optional[str] = None

    model_config = ConfigDict(populate_by_name=True)


class AdminUsersResponse(BaseModel):
    overview: AdminUsersOverview
    users: List[UserAdminStats]
    colleges: List[str]
    collegeCounts: Dict[str, int] = Field(default_factory=dict)
    totalUsers: Optional[int] = None
    page: Optional[int] = None
    limit: Optional[int] = None
    totalPages: Optional[int] = None

    model_config = ConfigDict(populate_by_name=True)


class AdminOverviewUsers(BaseModel):
    totalStudents: int = 0
    totalColleges: int = 0
    totalSolvedQuestions: int = 0
    totalSubmissions: int = 0

    model_config = ConfigDict(populate_by_name=True)


class AdminOverviewQuestions(BaseModel):
    total: int = 0
    published: int = 0
    draft: int = 0
    archived: int = 0
    easy: int = 0
    medium: int = 0
    hard: int = 0

    model_config = ConfigDict(populate_by_name=True)


class AdminOverviewMCQ(BaseModel):
    total: int = 0
    published: int = 0
    draft: int = 0
    archived: int = 0
    byCategory: Dict[str, int] = Field(
        default_factory=lambda: {
            "DSA": 0,
            "DBMS": 0,
            "NETWORKS": 0,
            "OOPS": 0,
            "OS": 0,
            "GENERAL": 0,
        }
    )

    model_config = ConfigDict(populate_by_name=True)


class AdminOverviewContests(BaseModel):
    total: int = 0
    published: int = 0
    draft: int = 0
    archived: int = 0

    model_config = ConfigDict(populate_by_name=True)


class AdminOverviewResponse(BaseModel):
    users: AdminOverviewUsers = Field(default_factory=AdminOverviewUsers)
    questions: AdminOverviewQuestions = Field(default_factory=AdminOverviewQuestions)
    mcq: AdminOverviewMCQ = Field(default_factory=AdminOverviewMCQ)
    contests: AdminOverviewContests = Field(default_factory=AdminOverviewContests)
    calculatedAt: Optional[str] = None

    model_config = ConfigDict(populate_by_name=True)


class SolvedQuestionBrief(BaseModel):
    id: str
    title: str
    slug: str
    difficulty: str
    solvedAt: Optional[str] = None

    model_config = ConfigDict(populate_by_name=True)


class UserDetailActivityResponse(BaseModel):
    id: str
    name: str
    email: str
    studentId: str
    collegeName: str
    createdAt: str
    lastActiveAt: Optional[datetime] = None
    totalSolved: int
    totalAttempted: int
    totalSubmissions: int
    accuracyRate: float
    solvedBreakdown: SolvedDifficultyBreakdown
    solvedQuestions: List[SolvedQuestionBrief]
    recentSubmissions: List[dict]

    @field_validator("lastActiveAt", mode="before")
    @classmethod
    def _coerce_empty_last_active(cls, value):
        if value == "":
            return None
        return value

    model_config = ConfigDict(populate_by_name=True)
