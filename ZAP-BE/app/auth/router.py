from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status, Query
from fastapi.responses import JSONResponse
from app.admin.router import is_authorized_admin
from app.admin.service import AdminService
from app.auth.access import current_user, evict_session, extract_bearer_token
from app.auth.password_reset import (
    MailDisabledError,
    ResendWaitError,
    ResetCodeError,
    ResetValidationError,
    request_reset_code,
    reset_password_with_code,
)
from app.auth.rate_limiter import (
    login_rate_limiter,
    reset_code_rate_limiter,
    reset_confirm_rate_limiter,
)
from app.compiler.rate_limiter import client_address
from app.config import get_settings
from app.db.mongodb import get_database
from app.auth.models import (
    StudentSignUpRequest,
    StudentLoginRequest,
    StudentProfile,
    AuthMeResponse,
    AuthResponse,
    CollegesCatalogResponse,
    FaceEnrollRequest,
    FaceStatusResponse,
    PasswordCodeRequest,
    PasswordCodeResponse,
    PasswordResetRequest,
)
from app.auth.service import AmbiguousStudentIdError, AuthService

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


def get_auth_service(db = Depends(get_database)) -> AuthService:
    return AuthService(db)


@router.post("/signup", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
def signup(
    payload: StudentSignUpRequest,
    service: AuthService = Depends(get_auth_service),
):
    try:
        profile, token = service.sign_up(payload)
        return AuthResponse(token=token, student=profile)
    except ValueError as err:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(err)
        )


@router.post("/login", response_model=AuthResponse)
def login(
    payload: StudentLoginRequest,
    request: Request,
    service: AuthService = Depends(get_auth_service),
):
    addr = client_address(request)
    login_rate_limiter.check(payload.email, addr)
    try:
        profile, token = service.login(payload)
        login_rate_limiter.clear_identifier(payload.email)
        return AuthResponse(token=token, student=profile)
    except AmbiguousStudentIdError as err:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(err),
        )
    except ValueError as err:
        login_rate_limiter.record_failure(payload.email, addr)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(err),
        )


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(
    request: Request,
    user: StudentProfile = Depends(current_user),
    service: AuthService = Depends(get_auth_service),
):
    token = extract_bearer_token(request)
    if token:
        service.delete_session(token)
        evict_session(token)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/password/code", response_model=PasswordCodeResponse)
def send_password_reset_code(
    payload: PasswordCodeRequest,
    request: Request,
    db=Depends(get_database),
):
    reset_code_rate_limiter.check(client_address(request))
    try:
        return request_reset_code(db, payload.email)
    except MailDisabledError as err:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(err))
    except ResetValidationError as err:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(err))
    except ResendWaitError as err:
        return JSONResponse(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            content={"detail": str(err)},
            headers={"Retry-After": str(err.wait_seconds)},
        )
    except RuntimeError as err:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(err))


@router.post("/password/reset", status_code=status.HTTP_204_NO_CONTENT)
def confirm_password_reset(
    payload: PasswordResetRequest,
    request: Request,
    db=Depends(get_database),
):
    reset_confirm_rate_limiter.check(client_address(request))
    try:
        reset_password_with_code(db, payload.email, payload.code, payload.newPassword)
    except ResetValidationError as err:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(err))
    except ResetCodeError as err:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"detail": str(err), "triesLeft": err.tries_left},
        )
    except RuntimeError as err:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(err))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/me", response_model=AuthMeResponse)
def get_me(
    user: StudentProfile = Depends(current_user),
    db=Depends(get_database),
    service: AuthService = Depends(get_auth_service),
):
    settings = get_settings()
    face_enabled = bool(settings.ENABLE_FACE_AUTH)
    student = user
    if face_enabled:
        face_status = service.get_face_status(user_id=user.id)
        if face_status.student is not None:
            student = face_status.student
    is_admin = is_authorized_admin(AdminService(db), user.email)
    return AuthMeResponse(
        student=student,
        isAdmin=is_admin,
        faceAuthEnabled=face_enabled,
    )


@router.get("/profile", response_model=StudentProfile)
def get_profile(
    user: StudentProfile = Depends(current_user),
    service: AuthService = Depends(get_auth_service),
):
    profile = service.get_profile(user.id)
    if not profile:
        return user
    return profile


@router.get("/colleges", response_model=CollegesCatalogResponse)
def get_colleges(service: AuthService = Depends(get_auth_service)):
    return CollegesCatalogResponse(colleges=service.get_colleges_catalog())


@router.get("/face/status", response_model=FaceStatusResponse)
def get_face_status(
    user: StudentProfile = Depends(current_user),
    service: AuthService = Depends(get_auth_service),
):
    return service.get_face_status(user_id=user.id)


@router.post("/face/enroll", response_model=StudentProfile)
def enroll_face(
    payload: FaceEnrollRequest,
    user: StudentProfile = Depends(current_user),
    service: AuthService = Depends(get_auth_service),
):
    if not get_settings().ENABLE_FACE_AUTH:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="The face check is turned off.")
    try:
        return service.enroll_face(
            face_signature=payload.faceSignature,
            user_id=user.id,
        )
    except ValueError as err:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(err))
