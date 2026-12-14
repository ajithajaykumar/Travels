import hashlib
import hmac
import json
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

import jwt
import pyotp
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from cryptography.fernet import Fernet
from fastapi import Request, Response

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
MFA_ENROLL_COOKIE_NAME = "aurelia_mfa_enroll"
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
    return totp.verify(code.strip(), valid_window=1)


def _hash_recovery_code(raw_code: str) -> str:
    normalized = raw_code.strip().upper().replace("-", "")
    return hmac.new(
        settings.CSRF_SECRET_KEY.encode("utf-8"),
        f"mfa-recovery-v1:{normalized}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def generate_mfa_recovery_codes(count: int = 8) -> tuple[list[str], str]:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    plain_codes: list[str] = []
    hashed_codes: list[str] = []
    for _ in range(count):
        part1 = "".join(secrets.choice(alphabet) for _ in range(4))
        part2 = "".join(secrets.choice(alphabet) for _ in range(4))
        code = f"{part1}-{part2}"
        plain_codes.append(code)
        hashed_codes.append(_hash_recovery_code(code))
    return plain_codes, json.dumps(hashed_codes)


def consume_mfa_recovery_code(stored_json: Optional[str], candidate_code: str) -> tuple[bool, Optional[str]]:
    if not stored_json:
        return False, stored_json
    try:
        hashes = json.loads(stored_json)
    except ValueError:
        return False, stored_json
    if not isinstance(hashes, list) or not hashes:
        return False, stored_json
    target = _hash_recovery_code(candidate_code)
    matched_idx = -1
    for idx, stored_hash in enumerate(hashes):
        if isinstance(stored_hash, str) and hmac.compare_digest(stored_hash, target):
            matched_idx = idx
            break
    if matched_idx < 0:
        return False, stored_json
    remaining = [h for idx, h in enumerate(hashes) if idx != matched_idx]
    return True, json.dumps(remaining)


def compute_otp_hmac(challenge_id: str, phone_hash: str, otp_code: str) -> str:
    msg = f"booking-otp-v1:{challenge_id}:{phone_hash}:{otp_code.strip()}".encode("utf-8")
    return hmac.new(settings.CSRF_SECRET_KEY.encode("utf-8"), msg, hashlib.sha256).hexdigest()


def verify_otp_hmac(challenge_id: str, phone_hash: str, otp_code: str, expected_hmac: str) -> bool:
    computed = compute_otp_hmac(challenge_id, phone_hash, otp_code)
    return hmac.compare_digest(computed, expected_hmac)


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


def is_secure_request(request: Optional[Request] = None) -> bool:
    if settings.COOKIE_SECURE or settings.ENVIRONMENT == "production":
        return True
    if request is None:
        return False
    forwarded_proto = request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower()
    return request.url.scheme == "https" or forwarded_proto == "https"


def _cookie_kwargs(
    request: Optional[Request] = None,
    samesite: Optional[str] = None,
) -> dict[str, Any]:
    kwargs: dict[str, Any] = {
        "secure": is_secure_request(request),
        "samesite": samesite or settings.COOKIE_SAMESITE,
    }
    if settings.COOKIE_DOMAIN:
        kwargs["domain"] = settings.COOKIE_DOMAIN
    return kwargs


def set_auth_cookies(
    response: Response,
    access_token: str,
    refresh_token: str,
    csrf_token: Optional[str] = None,
    request: Optional[Request] = None,
) -> str:
    base = _cookie_kwargs(request=request)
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


def clear_auth_cookies(response: Response, request: Optional[Request] = None) -> None:
    base = _cookie_kwargs(request=request)
    strict_base = _cookie_kwargs(request=request, samesite="strict")
    for name, path, cfg in [
        (ACCESS_COOKIE_NAME, "/", base),
        (REFRESH_COOKIE_NAME, "/api/v1/auth", base),
        (CSRF_COOKIE_NAME, "/", base),
        (MFA_PENDING_COOKIE_NAME, "/api/v1/auth", strict_base),
        (MFA_ENROLL_COOKIE_NAME, "/api/v1/auth", strict_base),
        (REAUTH_COOKIE_NAME, "/api/v1", strict_base),
    ]:
        response.delete_cookie(key=name, path=path, **cfg)
