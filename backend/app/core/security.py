import hashlib
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError

from app.core.config import settings

_ph = PasswordHasher()


def hash_password(password: str) -> str:
    return _ph.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return _ph.verify(password_hash, password)
    except VerifyMismatchError:
        return False


def generate_refresh_token() -> str:
    return secrets.token_urlsafe(48)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def create_access_token(user_id: str, session_id: str) -> str:
    now = datetime.now(timezone.utc)
    expire = now + timedelta(minutes=settings.access_token_expire_minutes)
    payload: dict[str, Any] = {
        "sub": user_id,
        "sid": session_id,
        "type": "access",
        "iat": int(now.timestamp()),
        "exp": int(expire.timestamp()),
    }
    return jwt.encode(payload, settings.secret_key, algorithm=settings.jwt_algorithm)


def decode_access_token(token: str) -> dict[str, Any] | None:
    try:
        payload = jwt.decode(
            token,
            settings.secret_key,
            algorithms=[settings.jwt_algorithm],
        )
        if payload.get("type") != "access":
            return None
        return payload
    except jwt.PyJWTError:
        return None


def generate_invite_code() -> str:
    return secrets.token_urlsafe(12)


_REG_KEY_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"


def generate_registration_key() -> str:
    """Generate a human-readable 12-character one-time registration key."""
    raw = "".join(secrets.choice(_REG_KEY_ALPHABET) for _ in range(12))
    return f"{raw[:4]}-{raw[4:8]}-{raw[8:12]}"


def create_registration_token(registration_key_id: str) -> tuple[str, datetime]:
    """Issue a short-lived JWT authorizing step 2 of registration for a validated key."""
    now = datetime.now(timezone.utc)
    expire = now + timedelta(minutes=settings.registration_token_expire_minutes)
    payload: dict[str, Any] = {
        "kid": registration_key_id,
        "type": "registration",
        "iat": int(now.timestamp()),
        "exp": int(expire.timestamp()),
    }
    token = jwt.encode(payload, settings.secret_key, algorithm=settings.jwt_algorithm)
    return token, expire


def decode_registration_token(token: str) -> dict[str, Any] | None:
    """Validate and decode a short-lived registration JWT."""
    try:
        payload = jwt.decode(
            token,
            settings.secret_key,
            algorithms=[settings.jwt_algorithm],
        )
        if payload.get("type") != "registration":
            return None
        kid = payload.get("kid")
        if not isinstance(kid, str) or not kid:
            return None
        return payload
    except jwt.PyJWTError:
        return None
