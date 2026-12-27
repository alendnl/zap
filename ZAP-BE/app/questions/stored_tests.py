"""Big tests are kept in file storage and not in the question, because the free database has
only 0.5 GB. Everything that writes tests uses save_tests, everything that reads their texts
uses load_tests.

A test whose texts are stored has this in the question, with input and expectedOutput empty:

    stored: {object: "<sha256>.json", inputChars: 1200000, expectedOutputChars: 7}

The object is the JSON document {"input": "...", "expectedOutput": "..."} in UTF-8, named after
the SHA-256 of its bytes. ZAP-JUDGE/internal/teststore reads the same objects. They are never
changed or deleted: a copy of the question or a running submission may still need one.
"""
import hashlib
import json
import logging
import os
import re
import threading
import time
from functools import lru_cache
from pathlib import Path
from typing import Any, Collection, Dict, List
from urllib.parse import quote

from app.config import get_settings

logger = logging.getLogger(__name__)

MAX_OBJECT_BYTES = 32 << 20  # the judge reads no more
_OBJECT_NAME = re.compile(r"[0-9a-f]{64}\.json")


class StorageError(Exception):
    """Students can see the text, so it says nothing about the test. Details are in the log."""

    def __init__(self, message: str, status_code: int):
        super().__init__(message)
        self.status_code = status_code


def _unreachable(detail: Any) -> StorageError:
    logger.error("Test storage failed: %s", detail)
    return StorageError("The file storage for big tests cannot be reached. Please try again in a minute.", 503)


def _damaged(name: Any, detail: str) -> StorageError:
    logger.error("Stored test %s: %s", name, detail)
    return StorageError("A big test of this question is missing or damaged in the file storage.", 500)


def save_tests(tests: List[Dict[str, Any]], known: Collection[str] = ()) -> List[Dict[str, Any]]:
    """Return the tests as the question keeps them, after uploading the big ones.

    While TEST_STORAGE_ENABLED is off, a big test stays in the question. Only one that the
    question already has in file storage (its object is in known) keeps its reference.
    """
    settings = get_settings()
    saved = []
    for test in tests:
        text, expected = test["input"], test["expectedOutput"]
        if len(text) + len(expected) > settings.TEST_STORAGE_CAP_CHARS and (settings.TEST_STORAGE_ENABLED or known):
            data = json.dumps({"input": text, "expectedOutput": expected}, ensure_ascii=False).encode()
            name = hashlib.sha256(data).hexdigest() + ".json"
            if settings.TEST_STORAGE_ENABLED:
                if len(data) > MAX_OBJECT_BYTES:
                    raise ValueError(f"Test case '{test.get('id', 'unknown')}' is larger than {MAX_OBJECT_BYTES >> 20} MB")
                _write(name, data)
            if settings.TEST_STORAGE_ENABLED or name in known:
                stored = {"object": name, "inputChars": len(text), "expectedOutputChars": len(expected)}
                test = {**test, "input": "", "expectedOutput": "", "stored": stored}
        saved.append(test)
    return saved


def load_tests(tests: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Return the tests of a question with all texts. Works whatever TEST_STORAGE_ENABLED says."""
    return [_load(test) if test.get("stored") else test for test in tests]


def _load(test: Dict[str, Any]) -> Dict[str, Any]:
    name = test["stored"].get("object")
    if not isinstance(name, str) or not _OBJECT_NAME.fullmatch(name):
        raise _damaged(name, "not an object name")
    data = _read(name)
    if hashlib.sha256(data).hexdigest() + ".json" != name:
        raise _damaged(name, "the content does not match the name")
    file = json.loads(data)
    test = {**test, "input": file["input"], "expectedOutput": file["expectedOutput"]}
    del test["stored"]
    return test


def _read(name: str) -> bytes:
    if get_settings().TEST_STORAGE_BUCKET:
        response = _google("GET", f"/storage/v1/b/{{bucket}}/o/{name}?alt=media")
        if response.status_code == 404:
            raise _damaged(name, "not found")
        if response.status_code != 200:
            raise _unreachable(f"reading was answered with {response.status_code}")
        return response.content
    try:
        return (_folder() / name).read_bytes()
    except FileNotFoundError:
        raise _damaged(name, "not found") from None
    except OSError as exc:
        raise _unreachable(exc) from exc


def _write(name: str, data: bytes) -> None:
    if get_settings().TEST_STORAGE_BUCKET:
        # Looking first saves the upload of a test that did not change.
        if _google("GET", f"/storage/v1/b/{{bucket}}/o/{name}?fields=name").status_code == 200:
            return
        response = _google("POST", f"/upload/storage/v1/b/{{bucket}}/o?uploadType=media&ifGenerationMatch=0&name={name}",
                           data=data, headers={"Content-Type": "application/json"})
        if response.status_code not in (200, 412):  # 412: it exists by now
            raise _unreachable(f"saving was answered with {response.status_code}")
        return
    folder = _folder()
    try:
        if not (folder / name).exists():
            folder.mkdir(parents=True, exist_ok=True)
            part = folder / f"{name}.{os.getpid()}-{threading.get_ident()}"
            part.write_bytes(data)
            part.replace(folder / name)
    except OSError as exc:
        raise _unreachable(exc) from exc


def _folder() -> Path:
    settings = get_settings()
    # On Google Cloud a folder would be lost with the machine.
    if not settings.TEST_STORAGE_DIR or settings.GCP_PROJECT_ID:
        raise _unreachable("TEST_STORAGE_BUCKET is not set")
    return Path(settings.TEST_STORAGE_DIR)


@lru_cache
def _google_session() -> Any:
    import google.auth
    from google.auth.transport.requests import AuthorizedSession

    credentials, _ = google.auth.default(scopes=["https://www.googleapis.com/auth/devstorage.read_write"])
    return AuthorizedSession(credentials)


def _google(method: str, path: str, **more: Any) -> Any:
    """One request, sent again if storage does not really answer. All of them can be repeated."""
    url = "https://storage.googleapis.com" + path.format(bucket=quote(get_settings().TEST_STORAGE_BUCKET, safe=""))
    for pause in (0.2, 0.4, None):
        try:
            response = _google_session().request(method, url, timeout=30, **more)
            if response.status_code < 500 and response.status_code not in (408, 429):
                return response
            problem = f"answered with {response.status_code}"
        except Exception as exc:  # no connection or no access token
            problem = repr(exc)
        if pause:
            time.sleep(pause)
    raise _unreachable(problem)
