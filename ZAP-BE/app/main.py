from contextlib import asynccontextmanager
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from app.config import get_settings
from app.auth.router import router as auth_router
from app.questions.router import router as questions_router
from app.questions.stored_tests import StorageError
from app.submissions.router import router as submissions_router
from app.compiler.router import router as compiler_router
from app.activity.router import router as activity_router
from app.admin.router import router as admin_router
from app.admin.load_test.router import router as load_test_router
from app.mcq.router import router as mcq_router
from app.contests.router import router as contests_router
from app.attendance.router import router as attendance_router
from app.live_quiz.router import router as live_quiz_router

settings = get_settings()


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Initialize MongoClient lazily on first request so Cloud Run cold starts bind port 8080 immediately.
    yield

app = FastAPI(
    title=settings.APP_NAME,
    version="1.0.0",
    docs_url="/docs",
    redoc_url="/redoc",
    lifespan=lifespan
)

# CORS configuration
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_origin_regex=settings.CORS_ORIGIN_REGEX,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Total-Count", "X-Page", "X-Total-Pages"],
    max_age=7200,
)

@app.exception_handler(StorageError)
def storage_error(request: Request, exc: StorageError):
    return JSONResponse({"detail": str(exc)}, status_code=exc.status_code)


# Health endpoint
@app.get("/health")
def health_check():
    return {
        "status": "healthy",
        "service": "ZAP-BE",
        "environment": settings.ENVIRONMENT
    }

# Include Question CRUD, Submission, Auth, Compiler, and Activity routers
app.include_router(questions_router)
app.include_router(submissions_router)
app.include_router(auth_router)
app.include_router(compiler_router)
app.include_router(activity_router)
app.include_router(admin_router)
app.include_router(load_test_router)
app.include_router(mcq_router)
app.include_router(contests_router)
app.include_router(attendance_router)
app.include_router(live_quiz_router)

