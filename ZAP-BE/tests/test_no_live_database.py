"""Tests must never reach a real database, whatever .env or the shell says. See conftest.py."""
import mongomock
import pytest

from app.config import Settings
from app.db.mongodb import db_manager, get_database_for_env


def test_env_file_is_not_read(tmp_path, monkeypatch):
    (tmp_path / ".env").write_text("MONGODB_URI=mongodb://live.invalid\nJUDGE_URL=https://live.invalid\n")
    monkeypatch.chdir(tmp_path)
    monkeypatch.delenv("JUDGE_URL", raising=False)
    settings = Settings()
    assert settings.MONGODB_URI == "mongodb://localhost:27017"
    assert settings.JUDGE_URL == ""


@pytest.mark.parametrize("env", ["production", "qa"])
def test_database_is_in_memory(env, monkeypatch):
    # Other tests leave their own database here, so start without one.
    monkeypatch.setattr(db_manager, "dbs", {})
    monkeypatch.setattr(db_manager, "clients", {})
    assert isinstance(get_database_for_env(env), mongomock.Database)
