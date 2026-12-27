import pytest
from app.compiler.rate_limiter import compiler_rate_limiter
from app.submissions.rate_limiter import get_submission_rate_limiter


@pytest.fixture(autouse=True)
def reset_rate_limiter():
    get_submission_rate_limiter().reset()
    compiler_rate_limiter.reset()
    yield
    get_submission_rate_limiter().reset()
    compiler_rate_limiter.reset()
