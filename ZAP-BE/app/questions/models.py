from enum import Enum
from typing import Any, List, Literal, Optional, Dict, Union
from pydantic import BaseModel, Field, ConfigDict, field_validator, model_serializer, model_validator
from datetime import datetime, timezone
import uuid
from app.questions.limits import limits_by_language
from app.questions.schema_utils import SUPPORTED_IO_TYPES, SUPPORTED_RETURN_TYPES


class DifficultyLevel(str, Enum):
    EASY = "EASY"
    MEDIUM = "MEDIUM"
    HARD = "HARD"


class TestCaseVisibility(str, Enum):
    PUBLIC = "PUBLIC"
    HIDDEN = "HIDDEN"


class QuestionStatus(str, Enum):
    DRAFT = "DRAFT"
    PUBLISHED = "PUBLISHED"
    ARCHIVED = "ARCHIVED"


class IOMode(str, Enum):
    FUNCTION = "FUNCTION"
    PROGRAM = "PROGRAM"


class CompareMode(str, Enum):
    EXACT = "EXACT"
    UNORDERED = "UNORDERED"
    FLOAT_1E6 = "FLOAT_1E6"


class OutputFormat(str, Enum):
    JSON = "JSON"
    LINES = "LINES"


class IOParam(BaseModel):
    name: str
    type: str

    @field_validator("type")
    @classmethod
    def validate_param_type(cls, value: str) -> str:
        if value not in SUPPORTED_IO_TYPES:
            raise ValueError(f"Unsupported parameter type '{value}'")
        return value


class IOSchema(BaseModel):
    mode: IOMode = IOMode.FUNCTION
    methodName: str = "solve"
    params: List[IOParam] = Field(default_factory=list)
    returnType: str = "void_stdout"
    mutateParamIndex: int = 0
    outputFormat: OutputFormat = OutputFormat.JSON
    compareMode: CompareMode = CompareMode.EXACT

    @field_validator("returnType")
    @classmethod
    def validate_return_type(cls, value: str) -> str:
        if value not in SUPPORTED_RETURN_TYPES:
            raise ValueError(f"Unsupported returnType '{value}'")
        return value


class Example(BaseModel):
    input: str
    output: str
    explanation: Optional[str] = None
    image: Optional[str] = None


class TestCase(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    visibility: TestCaseVisibility = TestCaseVisibility.PUBLIC
    input: str
    expectedOutput: str
    enabled: bool = True
    # Optional metadata populated on student detail for big public tests whose text is omitted.
    inputChars: Optional[int] = None
    expectedOutputChars: Optional[int] = None
    isBig: Optional[bool] = None

    @model_validator(mode="before")
    @classmethod
    def refuse_stored(cls, data: Any) -> Any:
        # Nobody may point to a file from outside. It also stops code that forgot load_tests,
        # which would see an empty test.
        if isinstance(data, dict) and data.get("stored") is not None:
            raise ValueError("A test case must have its full input and expectedOutput, not 'stored'")
        return data

    @model_serializer(mode="wrap")
    def _omit_empty_meta(self, handler):
        data = handler(self)
        if isinstance(data, dict):
            for key in ("inputChars", "expectedOutputChars", "isBig"):
                if data.get(key) is None:
                    data.pop(key, None)
        return data


class TestCaseKeep(BaseModel):
    """Used in PUT /questions/{id} to preserve a saved test's text or storage ref without resending it."""
    id: str
    visibility: TestCaseVisibility = TestCaseVisibility.PUBLIC
    enabled: bool = True
    keep: Literal[True]


class TestCounts(BaseModel):
    public: int = 0
    hidden: int = 0


TEST_PREVIEW_CHARS = 200


class AdminTestCaseSummary(BaseModel):
    id: str
    visibility: TestCaseVisibility = TestCaseVisibility.PUBLIC
    enabled: bool = True
    inputChars: int = 0
    expectedOutputChars: int = 0
    inputPreview: str = ""
    expectedOutputPreview: str = ""
    stored: bool = False


class TestCaseTextResponse(BaseModel):
    id: str
    visibility: TestCaseVisibility = TestCaseVisibility.PUBLIC
    enabled: bool = True
    input: str
    expectedOutput: str
    stored: bool = False


class Solution(BaseModel):
    """A reference solution. Never sent to students, see service.get_student_question."""
    language: str
    code: str
    visibility: str = "FACULTY_ONLY"
    kind: Literal["OPTIMAL", "BRUTE_FORCE"] = "OPTIMAL"
    explanation: str = ""  # Markdown: text, `code`, **bold** and ``` blocks


class ExecutionLimits(BaseModel):
    timeMs: int = 2000
    memoryMb: int = 256
    outputKb: int = 1024


DEFAULT_STARTER_CODE: Dict[str, str] = {
    "python": "class Solution:\n    def solve(self) -> None:\n        # Write your solution here\n        pass\n",
    "c": "#include <stdio.h>\n\nvoid solve(void) {\n    // Write your solution here\n}\n",
    "cpp": "#include <iostream>\nusing namespace std;\n\nclass Solution {\npublic:\n    void solve() {\n        // Write your solution here\n    }\n};\n",
    "java": "import java.util.*;\n\nclass Solution {\n    public void solve() {\n        // Write your solution here\n    }\n}\n",
    "node": "class Solution {\n    solve() {\n        // Write your solution here\n    }\n}\n",
}


class QuestionBase(BaseModel):
    slug: str
    title: str
    difficulty: DifficultyLevel = DifficultyLevel.EASY
    tags: List[str] = Field(default_factory=list)
    statement: str
    examples: List[Example] = Field(default_factory=list)
    constraints: List[str] = Field(default_factory=list)
    explanation: Optional[str] = None
    solutions: List[Solution] = Field(default_factory=list)
    testCases: List[TestCase] = Field(default_factory=list)
    executionLimits: ExecutionLimits = Field(default_factory=ExecutionLimits)
    supportedLanguages: List[str] = Field(
        default_factory=lambda: ["python", "c", "cpp", "java", "node"]
    )
    starterCode: Dict[str, str] = Field(default_factory=lambda: dict(DEFAULT_STARTER_CODE))
    ioSchema: Optional[IOSchema] = None
    status: QuestionStatus = QuestionStatus.PUBLISHED


class QuestionCreate(QuestionBase):
    # Checked by the service, like the test cases. Languages and numbers may be left out.
    languageLimits: Optional[Dict[str, Any]] = None


class QuestionUpdate(BaseModel):
    title: Optional[str] = None
    slug: Optional[str] = None
    difficulty: Optional[DifficultyLevel] = None
    tags: Optional[List[str]] = None
    statement: Optional[str] = None
    examples: Optional[List[Example]] = None
    constraints: Optional[List[str]] = None
    explanation: Optional[str] = None
    solutions: Optional[List[Solution]] = None
    testCases: Optional[List[Union[TestCaseKeep, TestCase]]] = None
    executionLimits: Optional[ExecutionLimits] = None
    languageLimits: Optional[Dict[str, Any]] = None  # what is left out stays as it is
    supportedLanguages: Optional[List[str]] = None
    starterCode: Optional[Dict[str, str]] = None
    ioSchema: Optional[IOSchema] = None
    status: Optional[QuestionStatus] = None
    version: Optional[int] = None  # optimistic concurrency check; omitted by older clients


def _fill_language_limits(data: Any) -> Any:
    return {**data, "languageLimits": limits_by_language(data)} if isinstance(data, dict) else data


class Question(QuestionBase):
    # The limits that the new judge applies, always all of them, whatever is saved.
    languageLimits: Dict[str, ExecutionLimits]
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    version: int = 1
    hiddenTestCasesCount: int = 0
    testCounts: Optional[TestCounts] = None
    createdBy: Optional[str] = "faculty-default"
    updatedBy: Optional[str] = "faculty-default"
    createdAt: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    updatedAt: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())

    _fill_limits = model_validator(mode="before")(_fill_language_limits)

    model_config = ConfigDict(populate_by_name=True)


class AdminQuestionDetail(BaseModel):
    """Admin editor view: all question fields, with slim summaries instead of full test texts."""
    id: str
    slug: str
    title: str
    difficulty: DifficultyLevel = DifficultyLevel.EASY
    tags: List[str] = Field(default_factory=list)
    statement: str
    examples: List[Example] = Field(default_factory=list)
    constraints: List[str] = Field(default_factory=list)
    explanation: Optional[str] = None
    solutions: List[Solution] = Field(default_factory=list)
    testCases: List[AdminTestCaseSummary] = Field(default_factory=list)
    executionLimits: ExecutionLimits = Field(default_factory=ExecutionLimits)
    languageLimits: Dict[str, ExecutionLimits]
    supportedLanguages: List[str] = Field(
        default_factory=lambda: ["python", "c", "cpp", "java", "node"]
    )
    starterCode: Dict[str, str] = Field(default_factory=lambda: dict(DEFAULT_STARTER_CODE))
    ioSchema: Optional[IOSchema] = None
    status: QuestionStatus = QuestionStatus.PUBLISHED
    version: int = 1
    hiddenTestCasesCount: int = 0
    testCounts: Optional[TestCounts] = None
    createdBy: Optional[str] = "faculty-default"
    updatedBy: Optional[str] = "faculty-default"
    createdAt: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    updatedAt: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())

    _fill_limits = model_validator(mode="before")(_fill_language_limits)

    model_config = ConfigDict(populate_by_name=True)


class QuestionSummary(BaseModel):
    id: str
    slug: str
    title: str
    difficulty: DifficultyLevel = DifficultyLevel.EASY
    tags: List[str] = Field(default_factory=list)
    status: QuestionStatus = QuestionStatus.PUBLISHED
    version: int = 1
    testCasesCount: int = 0
    publicTestCasesCount: int = 0
    hiddenTestCasesCount: int = 0
    executionLimits: Optional[ExecutionLimits] = None
    languageLimits: Dict[str, ExecutionLimits]
    updatedAt: Optional[datetime] = None
    supportedLanguages: List[str] = Field(
        default_factory=lambda: ["python", "c", "cpp", "java", "node"]
    )

    _fill_limits = model_validator(mode="before")(_fill_language_limits)

    @field_validator("updatedAt", mode="before")
    @classmethod
    def _coerce_empty_updated_at(cls, value):
        if value == "":
            return None
        return value

    model_config = ConfigDict(populate_by_name=True)

