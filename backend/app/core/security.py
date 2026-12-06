import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

import jwt
import pyotp
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from cryptography.fernet import Fernet
from fastapi import Response

from app.core.config import get_settings

settings = get_settings()

_password_hasher = PasswordHasher(
    time_cost=3,
    memory_cost=65536,
    parallelism=4,
    hash_len=32,
    salt_len=16,
)

ACCESS_COOKIE_NAME = "aurelia_access"
REFRESH_COOKIE_NAME = "aurelia_refresh"
MFA_PENDING_COOKIE_NAME = "aurelia_mfa_pending"
REAUTH_COOKIE_NAME = "aurelia_reauth"
CSRF_COOKIE_NAME = "aurelia_csrf"


def hash_password(password: str) -> str:
    return _password_hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return _password_hasher.verify(password_hash, password)
    except (VerifyMismatchError, InvalidHashError):
        return False


def needs_rehash(password_hash: str) -> bool:
    return _password_hasher.check_needs_rehash(password_hash)


def hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def generate_opaque_token(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)


def _get_fernet() -> Fernet:
    return Fernet(settings.MFA_ENCRYPTION_KEY.encode("utf-8"))


def encrypt_mfa_secret(secret: str) -> str:
    return _get_fernet().encrypt(secret.encode("utf-8")).decode("utf-8")


def decrypt_mfa_secret(encrypted: str) -> str:
    return _get_fernet().decrypt(encrypted.encode("utf-8")).decode("utf-8")


def generate_totp_secret() -> str:
    return pyotp.random_base32()


def verify_totp_code(secret: str, code: str) -> bool:
    totp = pyotp.TOTP(secret)
    return totp.verify(code.strip(), valid_window=2)


def create_jwt_token(
    subject: str,
    token_type: str,
    expires_seconds: int,
    extra_claims: Optional[dict[str, Any]] = None,
) -> str:
    now = datetime.now(timezone.utc)
    payload: dict[str, Any] = {
        "sub": subject,
        "typ": token_type,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(seconds=expires_seconds)).timestamp()),
        "jti": secrets.token_hex(12),
    }
    if extra_claims:
        payload.update(extra_claims)
    return jwt.encode(payload, settings.JWT_SECRET_KEY, algorithm="HS256")


def decode_jwt_token(token: str, expected_type: str) -> Optional[dict[str, Any]]:
    try:
        payload = jwt.decode(
            token,
            settings.JWT_SECRET_KEY,
            algorithms=["HS256"],
            options={"require": ["exp", "sub", "typ", "iat"]},
        )
        if payload.get("typ") != expected_type:
            return None
        return payload
    except jwt.PyJWTError:
        return None


def generate_csrf_token() -> str:
    nonce = secrets.token_urlsafe(24)
    sig = hmac.new(
        settings.CSRF_SECRET_KEY.encode("utf-8"),
        nonce.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return f"{nonce}.{sig}"


def verify_csrf_token(cookie_val: Optional[str], header_val: Optional[str]) -> bool:
    if not cookie_val or not header_val:
        return False
    if not hmac.compare_digest(cookie_val, header_val):
        return False
    if "." not in cookie_val:
        return False
    nonce, sig = cookie_val.split(".", 1)
    expected_sig = hmac.new(
        settings.CSRF_SECRET_KEY.encode("utf-8"),
        nonce.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return hmac.compare_digest(sig, expected_sig)


def _cookie_kwargs() -> dict[str, Any]:
    kwargs: dict[str, Any] = {
        "secure": settings.COOKIE_SECURE,
        "samesite": settings.COOKIE_SAMESITE,
    }
    if settings.COOKIE_DOMAIN:
        kwargs["domain"] = settings.COOKIE_DOMAIN
    return kwargs


def set_auth_cookies(
    response: Response,
    access_token: str,
    refresh_token: str,
    csrf_token: Optional[str] = None,
) -> str:
    base = _cookie_kwargs()
    response.set_cookie(
        key=ACCESS_COOKIE_NAME,
        value=access_token,
        httponly=True,
        max_age=settings.ACCESS_TOKEN_EXPIRE_SECONDS,
        path="/",
        **base,
    )
    response.set_cookie(
        key=REFRESH_COOKIE_NAME,
        value=refresh_token,
        httponly=True,
        max_age=settings.REFRESH_TOKEN_EXPIRE_SECONDS,
        path="/api/v1/auth",
        **base,
    )
    csrf = csrf_token or generate_csrf_token()
    response.set_cookie(
        key=CSRF_COOKIE_NAME,
        value=csrf,
        httponly=False,
        max_age=settings.REFRESH_TOKEN_EXPIRE_SECONDS,
        path="/",
        **base,
    )
    return csrf


def clear_auth_cookies(response: Response) -> None:
    base = _cookie_kwargs()
    for name, path in [
        (ACCESS_COOKIE_NAME, "/"),
        (REFRESH_COOKIE_NAME, "/api/v1/auth"),
        (MFA_PENDING_COOKIE_NAME, "/api/v1/auth"),
        (REAUTH_COOKIE_NAME, "/api/v1"),
    ]:
        response.delete_cookie(key=name, path=path, **{k: v for k, v in base.items() if k == "domain"})
