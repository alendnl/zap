import os

# Tests never reach a real database. "localhost" means a database in memory, and this must be
# set before the app is imported: .env in the repository root has the address of the live one.
os.environ["MONGODB_URI"] = "mongodb://localhost:27017"

import pytest
from app.config import Settings

Settings.model_config["env_file"] = None

from app.compiler.rate_limiter import compiler_rate_limiter
from app.submissions.rate_limiter import get_submission_rate_limiter


@pytest.fixture(autouse=True)
def reset_rate_limiter():
    get_submission_rate_limiter().reset()
    compiler_rate_limiter.reset()
    yield
    get_submission_rate_limiter().reset()
    compiler_rate_limiter.reset()
