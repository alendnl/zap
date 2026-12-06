from pydantic import BaseModel, Field
from typing import Optional
from datetime import datetime, timezone
import uuid


class StudentSignUpRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=100)
    studentId: str = Field(..., min_length=1, max_length=50)
    collegeName: str = Field(..., min_length=2, max_length=150)
    passingYear: Optional[int] = Field(default=None, ge=1995, le=2040)
    email: str = Field(..., min_length=3, max_length=100)
    password: str = Field(..., min_length=4, max_length=100)


class StudentLoginRequest(BaseModel):
    email: str = Field(..., min_length=3)
    password: str = Field(..., min_length=1)


class StudentProfile(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    name: str
    studentId: str
    collegeName: str
    passingYear: Optional[int] = None
    email: str
    createdAt: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())


class AuthResponse(BaseModel):
    token: str
    student: StudentProfile


class CollegesCatalogResponse(BaseModel):
    colleges: list[str]
