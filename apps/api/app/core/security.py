"""Password hashing and JWT utilities.

Implemented with the Python standard library only so no new dependencies are
required. Passwords use PBKDF2-HMAC-SHA256 with a per-user random salt. Access
tokens are signed JSON Web Tokens using HS256 (HMAC-SHA256).
"""

import base64
import hashlib
import hmac
import json
import os
import time
from typing import Any, Dict, Optional

from app.core.config import get_settings
from app.core.errors import VeritasError

_PBKDF2_ITERATIONS = 210_000
_PBKDF2_SALT_BYTES = 16
_HASH_ALGORITHM = "pbkdf2_sha256"


def _b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64url_decode(value: str) -> bytes:
    padding = "=" * (-len(value) % 4)
    return base64.urlsafe_b64decode(value + padding)


def hash_password(password: str) -> str:
    """Return a self-describing password hash: pbkdf2_sha256$iterations$salt$hash."""
    salt = os.urandom(_PBKDF2_SALT_BYTES)
    derived = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, _PBKDF2_ITERATIONS
    )
    return "$".join(
        [
            _HASH_ALGORITHM,
            str(_PBKDF2_ITERATIONS),
            _b64url_encode(salt),
            _b64url_encode(derived),
        ]
    )


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        algorithm, iterations_str, salt_b64, hash_b64 = stored_hash.split("$")
        if algorithm != _HASH_ALGORITHM:
            return False
        iterations = int(iterations_str)
        salt = _b64url_decode(salt_b64)
        expected = _b64url_decode(hash_b64)
    except (ValueError, TypeError):
        return False
    derived = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, iterations
    )
    return hmac.compare_digest(derived, expected)


def create_access_token(
    subject: str,
    role: str,
    extra: Optional[Dict[str, Any]] = None,
    expires_minutes: Optional[int] = None,
) -> str:
    settings = get_settings()
    minutes = expires_minutes or settings.ACCESS_TOKEN_EXPIRE_MINUTES
    now = int(time.time())
    payload: Dict[str, Any] = {
        "sub": subject,
        "role": role,
        "iat": now,
        "exp": now + minutes * 60,
    }
    if extra:
        payload.update(extra)

    header = {"alg": "HS256", "typ": "JWT"}
    segments = [
        _b64url_encode(json.dumps(header, separators=(",", ":")).encode("utf-8")),
        _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8")),
    ]
    signing_input = ".".join(segments).encode("ascii")
    signature = hmac.new(
        settings.SECRET_KEY.encode("utf-8"), signing_input, hashlib.sha256
    ).digest()
    segments.append(_b64url_encode(signature))
    return ".".join(segments)


def decode_access_token(token: str) -> Dict[str, Any]:
    settings = get_settings()
    credentials_error = VeritasError(
        "Invalid or expired authentication token.",
        status_code=401,
        code="INVALID_TOKEN",
    )
    try:
        header_b64, payload_b64, signature_b64 = token.split(".")
    except ValueError:
        raise credentials_error

    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    expected_sig = hmac.new(
        settings.SECRET_KEY.encode("utf-8"), signing_input, hashlib.sha256
    ).digest()
    try:
        provided_sig = _b64url_decode(signature_b64)
    except (ValueError, TypeError):
        raise credentials_error

    if not hmac.compare_digest(expected_sig, provided_sig):
        raise credentials_error

    try:
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
    except (ValueError, TypeError):
        raise credentials_error

    if int(payload.get("exp", 0)) < int(time.time()):
        raise VeritasError(
            "Authentication token has expired. Please sign in again.",
            status_code=401,
            code="TOKEN_EXPIRED",
        )
    return payload


def generate_secure_token(nbytes: int = 32) -> str:
    return _b64url_encode(os.urandom(nbytes))
