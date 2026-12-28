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
    password: str = Field(..., min_length=8, max_length=100)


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
    faceEnrolled: bool = False
    faceEnrolledAt: Optional[str] = None
    createdAt: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())


class FaceEnrollRequest(BaseModel):
    userId: Optional[str] = Field(default=None, max_length=120)
    email: Optional[str] = Field(default=None, max_length=150)
    faceSignature: list[float] = Field(..., min_length=64, max_length=512)


class FaceStatusResponse(BaseModel):
    faceEnrolled: bool
    faceEnrolledAt: Optional[str] = None
    student: Optional[StudentProfile] = None


class AuthResponse(BaseModel):
    token: str
    student: StudentProfile


class AuthMeResponse(BaseModel):
    student: StudentProfile
    isAdmin: bool
    faceAuthEnabled: bool


class CollegesCatalogResponse(BaseModel):
    colleges: list[str]


class PasswordCodeRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=150)


class PasswordCodeResponse(BaseModel):
    validSeconds: int = 300
    resendSeconds: int = 60


class PasswordResetRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=150)
    code: str = Field(..., min_length=1, max_length=32)
    newPassword: str = Field(..., min_length=1, max_length=200)
