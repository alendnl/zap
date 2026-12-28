import hashlib
import math
import secrets
from typing import Optional, Tuple
from datetime import datetime, timedelta, timezone
import uuid

from pymongo.errors import DuplicateKeyError

from app.auth.models import (
    FaceStatusResponse,
    StudentLoginRequest,
    StudentProfile,
    StudentSignUpRequest,
)

SESSION_DURATION = timedelta(days=30)

# In-memory fallback for environments/tests without MongoDB.
_MEMORY_SESSIONS: dict[str, dict] = {}


class AmbiguousStudentIdError(ValueError):
    """Raised when more than one account shares the same studentId."""


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    key = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), 100000).hex()
    return f"{salt}:{key}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        parts = stored_hash.split(":")
        if len(parts) != 2:
            return False
        salt, key = parts
        calc_key = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), 100000).hex()
        return secrets.compare_digest(calc_key, key)
    except Exception:
        return False


class AuthService:
    def __init__(self, db):
        self.db = db
        self._memory_users = {}

    def _get_collection(self):
        if self.db is not None and hasattr(self.db, "users"):
            return self.db.users
        return None

    def _get_sessions_collection(self):
        if self.db is not None and hasattr(self.db, "sessions"):
            return self.db.sessions
        return None

    def create_session(self, user_id: str) -> str:
        token = secrets.token_urlsafe(32)
        now = datetime.now(timezone.utc)
        expires_at = now + SESSION_DURATION
        doc = {
            "_id": hash_token(token),
            "userId": user_id,
            "createdAt": now,
            "expiresAt": expires_at,
        }
        sessions_coll = self._get_sessions_collection()
        if sessions_coll is not None:
            sessions_coll.insert_one(doc)
        else:
            _MEMORY_SESSIONS[doc["_id"]] = doc
        return token

    def delete_session(self, token: str) -> None:
        token_h = hash_token(token)
        sessions_coll = self._get_sessions_collection()
        if sessions_coll is not None:
            sessions_coll.delete_one({"_id": token_h})
        _MEMORY_SESSIONS.pop(token_h, None)

    def sign_up(self, req: StudentSignUpRequest) -> Tuple[StudentProfile, str]:
        email_clean = req.email.strip().lower()
        student_id_clean = req.studentId.strip()
        coll = self._get_collection()

        # Check existing email or studentId
        if coll is not None:
            existing = coll.find_one(
                {
                    "$or": [
                        {"email": email_clean},
                        {"studentId": student_id_clean},
                    ]
                },
                {"_id": 0, "email": 1, "studentId": 1},
            )
            if existing:
                if existing.get("email") == email_clean:
                    raise ValueError(f"An account with email '{req.email}' already exists.")
                raise ValueError(f"An account with Student ID '{req.studentId}' already exists.")
        else:
            for u in self._memory_users.values():
                if u.get("email") == email_clean:
                    raise ValueError(f"An account with email '{req.email}' already exists.")
                if u.get("studentId") == student_id_clean:
                    raise ValueError(f"An account with Student ID '{req.studentId}' already exists.")

        user_id = str(uuid.uuid4())
        now = datetime.now(timezone.utc).isoformat()
        pwd_hash = hash_password(req.password)

        doc = {
            "_id": user_id,
            "id": user_id,
            "name": req.name.strip(),
            "studentId": student_id_clean,
            "collegeName": req.collegeName.strip(),
            "passingYear": req.passingYear,
            "email": email_clean,
            "passwordHash": pwd_hash,
            "faceEnrolled": False,
            "faceSignature": None,
            "faceEnrolledAt": None,
            "createdAt": now,
        }

        if coll is not None:
            try:
                coll.insert_one(doc)
            except DuplicateKeyError:
                raise ValueError(f"An account with email '{req.email}' already exists.")
        else:
            self._memory_users[user_id] = doc

        token = self.create_session(user_id)
        profile = self._doc_to_profile(doc)
        return profile, token

    def login(self, req: StudentLoginRequest) -> Tuple[StudentProfile, str]:
        ident = req.email.strip()
        ident_lower = ident.lower()
        coll = self._get_collection()
        matches: list[dict] = []

        if coll is not None:
            cursor = coll.find(
                {
                    "$or": [
                        {"email": ident_lower},
                        {"studentId": ident},
                    ]
                },
                {
                    "_id": 1,
                    "id": 1,
                    "name": 1,
                    "studentId": 1,
                    "collegeName": 1,
                    "passingYear": 1,
                    "email": 1,
                    "passwordHash": 1,
                    "faceEnrolled": 1,
                    "faceEnrolledAt": 1,
                    "createdAt": 1,
                },
            ).limit(2)
            matches = list(cursor)
        else:
            for u in self._memory_users.values():
                if u.get("email") == ident_lower or u.get("studentId") == ident:
                    matches.append(u)
                    if len(matches) >= 2:
                        break

        if not matches:
            raise ValueError("Invalid email/ID or password.")

        exact_email = [m for m in matches if m.get("email") == ident_lower]
        if exact_email:
            user_doc = exact_email[0]
        elif len(matches) > 1:
            raise AmbiguousStudentIdError("Please sign in with your email.")
        else:
            user_doc = matches[0]

        if not verify_password(req.password, user_doc.get("passwordHash", "")):
            raise ValueError("Invalid email/ID or password.")

        user_id = str(user_doc.get("id") or user_doc.get("_id") or "")
        token = self.create_session(user_id)
        profile = self._doc_to_profile(user_doc)
        return profile, token

    @staticmethod
    def _doc_to_profile(user_doc: dict) -> StudentProfile:
        sig = user_doc.get("faceSignature")
        has_sig = isinstance(sig, list) and len(sig) >= 64
        return StudentProfile(
            id=str(user_doc.get("id") or user_doc.get("_id") or ""),
            name=user_doc["name"],
            studentId=user_doc["studentId"],
            collegeName=user_doc["collegeName"],
            passingYear=user_doc.get("passingYear"),
            email=user_doc["email"],
            faceEnrolled=bool(user_doc.get("faceEnrolled") or has_sig),
            faceEnrolledAt=user_doc.get("faceEnrolledAt"),
            createdAt=user_doc.get("createdAt", datetime.now(timezone.utc).isoformat()),
        )

    def _find_user_doc(
        self,
        identifier: Optional[str] = None,
        email: Optional[str] = None,
    ) -> Optional[dict]:
        coll = self._get_collection()
        clauses: list[dict[str, str]] = []
        if identifier and identifier.strip():
            ident = identifier.strip()
            clauses.extend(
                [
                    {"id": ident},
                    {"_id": ident},
                    {"email": ident.lower()},
                    {"studentId": ident},
                ]
            )
        if email and email.strip():
            clauses.append({"email": email.strip().lower()})
        if not clauses:
            return None

        if coll is not None:
            return coll.find_one({"$or": clauses})

        ident_lower = identifier.strip().lower() if identifier else ""
        email_lower = email.strip().lower() if email else ""
        for u in self._memory_users.values():
            if (
                (identifier and (u.get("id") == identifier.strip() or u.get("email") == ident_lower or u.get("studentId") == identifier.strip()))
                or (email_lower and u.get("email") == email_lower)
            ):
                return u
        return None

    def get_profile(self, identifier: str) -> Optional[StudentProfile]:
        user_doc = self._find_user_doc(identifier=identifier)
        if not user_doc:
            return None
        return self._doc_to_profile(user_doc)

    def get_face_status(
        self,
        user_id: Optional[str] = None,
        email: Optional[str] = None,
    ) -> FaceStatusResponse:
        user_doc = self._find_user_doc(identifier=user_id, email=email)
        if not user_doc:
            return FaceStatusResponse(faceEnrolled=False, faceEnrolledAt=None, student=None)
        profile = self._doc_to_profile(user_doc)
        return FaceStatusResponse(
            faceEnrolled=profile.faceEnrolled,
            faceEnrolledAt=profile.faceEnrolledAt,
            student=profile,
        )

    def enroll_face(
        self,
        face_signature: list[float],
        user_id: Optional[str] = None,
        email: Optional[str] = None,
    ) -> StudentProfile:
        if not face_signature or len(face_signature) < 64:
            raise ValueError("Invalid face signature vector.")
        if not all(isinstance(v, (int, float)) and math.isfinite(float(v)) for v in face_signature):
            raise ValueError("Face signature contains non-finite values.")
        norm = math.sqrt(sum(float(v) * float(v) for v in face_signature))
        if norm < 0.1:
            raise ValueError("Face signature vector is empty or invalid.")

        user_doc = self._find_user_doc(identifier=user_id, email=email)
        if not user_doc:
            raise ValueError("Student account not found.")

        now_iso = datetime.now(timezone.utc).isoformat()
        clean_sig = [round(float(v), 6) for v in face_signature]
        coll = self._get_collection()
        if coll is not None:
            coll.update_one(
                {"_id": user_doc["_id"]},
                {
                    "$set": {
                        "faceSignature": clean_sig,
                        "faceEnrolled": True,
                        "faceEnrolledAt": now_iso,
                    }
                },
            )
            updated = coll.find_one({"_id": user_doc["_id"]}) or user_doc
        else:
            user_doc["faceSignature"] = clean_sig
            user_doc["faceEnrolled"] = True
            user_doc["faceEnrolledAt"] = now_iso
            updated = user_doc
        return self._doc_to_profile(updated)

    def reset_face(self, identifier: str) -> StudentProfile:
        user_doc = self._find_user_doc(identifier=identifier)
        if not user_doc:
            raise ValueError("Student account not found.")
        coll = self._get_collection()
        if coll is not None:
            coll.update_one(
                {"_id": user_doc["_id"]},
                {"$set": {"faceSignature": None, "faceEnrolled": False, "faceEnrolledAt": None}},
            )
            updated = coll.find_one({"_id": user_doc["_id"]}) or user_doc
        else:
            user_doc["faceSignature"] = None
            user_doc["faceEnrolled"] = False
            user_doc["faceEnrolledAt"] = None
            updated = user_doc
        return self._doc_to_profile(updated)

    def get_colleges_catalog(self) -> list[str]:
        """Fetch the colleges list from the `catalog` collection (key='colleges')."""
        if self.db is None or not hasattr(self.db, "catalog"):
            return []

        doc = self.db.catalog.find_one({"key": "colleges"})
        if not isinstance(doc, dict):
            return []

        raw_list = None
        for candidate_field in ("colleges", "items", "values", "options", "list", "data"):
            value = doc.get(candidate_field)
            if isinstance(value, list):
                raw_list = value
                break

        if raw_list is None:
            for field_name, value in doc.items():
                if field_name != "_id" and isinstance(value, list):
                    raw_list = value
                    break

        if not raw_list:
            return []

        seen: set[str] = set()
        colleges: list[str] = []
        for entry in raw_list:
            if isinstance(entry, str):
                name = entry.strip()
            elif isinstance(entry, dict):
                name = str(entry.get("name") or entry.get("label") or entry.get("value") or "").strip()
            else:
                continue
            if name and name not in seen and name.lower() != "others":
                seen.add(name)
                colleges.append(name)
        return colleges
