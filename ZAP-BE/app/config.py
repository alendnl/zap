from pydantic import BaseModel, Field, AliasChoices
from pydantic_settings import BaseSettings, SettingsConfigDict
from functools import lru_cache


class EnvironmentConfig(BaseModel):
    """Per-environment settings. Only the database name and queue name differ
    between QA and production; everything else is shared."""
    database_name: str
    queue_name: str


class Settings(BaseSettings):
    APP_NAME: str = "ZAP Backend API"
    ENVIRONMENT: str = "development"
    DEBUG: bool = True
    MONGODB_URI: str = Field(
        default="mongodb://localhost:27017",
        validation_alias=AliasChoices("MONGODB_URI", "MONGO_URI"),
    )
    CORS_ORIGINS: list[str] = [
        "http://localhost:3000",
        "https://codezap-arena.vercel.app",
        "https://www.codezap-arena.vercel.app",
        "https://run.codezap.in",
        "https://codezap.in",
        "https://www.codezap.in",
    ]
    CORS_ORIGIN_REGEX: str | None = (
        r"https://([a-z0-9-]+[.])?codezap[.]in|https://codezap-arena-[a-z0-9-]+-alendnl[.]vercel[.]app"
    )

    # Shared Cloud Tasks / executor config (single API + single executor)
    GCP_PROJECT_ID: str = ""
    GCP_LOCATION: str = "asia-south1"
    EXECUTOR_TASK_URL: str = "http://localhost:8080/internal/tasks/execute"
    EXECUTOR_COMPILER_URL: str = ""
    TASKS_OIDC_AUDIENCE: str = "http://localhost:8080"
    TASKS_SERVICE_ACCOUNT: str = ""
    API_SERVICE_ACCOUNT: str = ""
    TASKS_EXECUTION_LEASE_SECONDS: int = 120

    # Per-environment (only MongoDB database differs; single unified queue)
    DEFAULT_ENVIRONMENT: str = "production"
    QA_DATABASE_NAME: str = "zap_platform_lower"
    QA_QUEUE_NAME: str = "zap-submissions"
    PRODUCTION_DATABASE_NAME: str = "zap_platform_prod"
    PRODUCTION_QUEUE_NAME: str = "zap-submissions"

    # Submission & code execution rate limiting (combined RUN + SUBMIT max 4 per minute)
    RATE_LIMIT_BURST_WINDOW_SECONDS: int = 10
    RATE_LIMIT_BURST_MAX_SUBMISSIONS: int = 4
    RATE_LIMIT_BURST_WAIT_SECONDS: int = 60

    RATE_LIMIT_SUSTAINED_WINDOW_SECONDS: int = 60
    RATE_LIMIT_SUSTAINED_MAX_SUBMISSIONS: int = 4
    RATE_LIMIT_SUSTAINED_WAIT_SECONDS: int = 60

    # New judge (ZAP-JUDGE), one switch for each environment. Ask judge_v2_enabled().
    JUDGE_V2_ENABLED: bool = False
    JUDGE_V2_QA_ENABLED: bool = False
    # Queue and address (without a path) of the private service zap-judge. The address is also
    # the audience of the token, so the judge must have the same text in TASKS_OIDC_AUDIENCE.
    JUDGE_QUEUE_NAME: str = "zap-judge"
    JUDGE_URL: str = ""
    # Address of the private service zap-judge-play, without a path
    JUDGE_PLAY_URL: str = ""

    # Big tests of questions, see app/questions/stored_tests.py. The switch is only for saving:
    # tests that are in file storage can always be read, so the bucket must stay set.
    TEST_STORAGE_ENABLED: bool = False
    TEST_STORAGE_CAP_CHARS: int = 32_000  # input and expected output together; more is big
    TEST_STORAGE_BUCKET: str = ""  # Google Cloud Storage, the same as for ZAP-JUDGE
    TEST_STORAGE_DIR: str = ""  # a folder instead, for local development and tests

    # Plain compiler: runs per client address and minute on each instance, 0 for no limit.
    # 300 is 5 runs a minute for each of 60 students behind one school address.
    COMPILER_RATE_LIMIT_PER_MINUTE: int = 300

    # Face check of the attendance. Off: only the QR code is needed, and no face data is accepted.
    # The website has its own switch, NEXT_PUBLIC_ENABLE_FACE_AUTH.
    ENABLE_FACE_AUTH: bool = False

    # Store contest questions once in contest_papers instead of copying into every attempt.
    # Reading always supports both forms; turn on only after verifying the release.
    CONTEST_PAPERS_ENABLED: bool = False

    # Outgoing email for password reset. Modes: "off" (default), "file" (local/tests only), "smtp".
    MAIL_MODE: str = "off"
    MAIL_DIR: str = "tmp_mail"
    MAIL_HOST: str = "smtp.gmail.com"
    MAIL_PORT: int = 587
    MAIL_ADDRESS: str = ""
    MAIL_FROM_NAME: str = "ZAP"
    MAIL_PASSWORD: str = ""

    model_config = SettingsConfigDict(env_file=".env", extra="allow")

    def get_environment_config(self, env: str) -> EnvironmentConfig:
        """Return the per-environment config. Database differs; queue is unified."""
        if env == "qa":
            return EnvironmentConfig(
                database_name=self.QA_DATABASE_NAME,
                queue_name=self.PRODUCTION_QUEUE_NAME,
            )
        return EnvironmentConfig(
            database_name=self.PRODUCTION_DATABASE_NAME,
            queue_name=self.PRODUCTION_QUEUE_NAME,
        )

    def judge_v2_enabled(self, env: str) -> bool:
        """Whether code of this environment ("qa" or "production") runs on the new judge."""
        return self.JUDGE_V2_QA_ENABLED if env == "qa" else self.JUDGE_V2_ENABLED


@lru_cache()
def get_settings() -> Settings:
    return Settings()
