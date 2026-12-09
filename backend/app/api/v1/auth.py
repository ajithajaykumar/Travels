import time as time_mod
import uuid
from datetime import datetime, timedelta, timezone

import pyotp
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, require_admin
from app.core.config import get_settings
from app.core.rate_limit import get_client_ip, rate_limiter
from app.core.security import (
    MFA_PENDING_COOKIE_NAME,
    REAUTH_COOKIE_NAME,
    REFRESH_COOKIE_NAME,
    CSRF_COOKIE_NAME,
    clear_auth_cookies,
    create_jwt_token,
    decode_jwt_token,
    decrypt_mfa_secret,
    generate_csrf_token,
    generate_opaque_token,
    hash_password,
    hash_token,
    needs_rehash,
    set_auth_cookies,
    verify_password,
    verify_totp_code,
)
from app.db.session import get_db
from app.models import Booking, User, UserSession, VerificationToken
from app.schemas.auth import (
    AuthResponse,
    ForgotPasswordRequest,
    LoginRequest,
    MfaVerifyRequest,
    ReauthRequest,
    RegisterRequest,
    ResendVerificationRequest,
    ResetPasswordRequest,
    UserPublic,
    VerifyEmailRequest,
)
from app.services.audit import log_audit
from app.services.email import send_email

router = APIRouter(prefix="/auth", tags=["Authentication"])
settings = get_settings()

# Pre-computed dummy Argon2id hash to equalize timing when email does not exist
_DUMMY_HASH = hash_password("Dummy!Password#TimingGuard99")
_PASSWORD_ONLY_ADMIN_REFRESH_PREFIX = "password-only."


@router.get("/csrf")
async def get_csrf_token(request: Request, response: Response) -> dict[str, str]:
    existing = request.cookies.get(CSRF_COOKIE_NAME)
    token = existing if existing and "." in existing else generate_csrf_token()
    response.set_cookie(
        key=CSRF_COOKIE_NAME,
        value=token,
        httponly=False,
        max_age=settings.REFRESH_TOKEN_EXPIRE_SECONDS,
        path="/",
        secure=settings.COOKIE_SECURE,
        samesite=settings.COOKIE_SAMESITE,
        domain=settings.COOKIE_DOMAIN or None,
    )
    return {"csrf_token": token}


async def _issue_session(
    *,
    db: AsyncSession,
    response: Response,
    request: Request,
    user: User,
    mfa_verified: bool,
) -> str:
    raw_refresh = generate_opaque_token(32)
    if user.role in {"admin", "super_admin"} and not mfa_verified:
        raw_refresh = _PASSWORD_ONLY_ADMIN_REFRESH_PREFIX + raw_refresh
    session_row = UserSession(
        user_id=user.id,
        token_family=uuid.uuid4(),
        refresh_token_hash=hash_token(raw_refresh),
        user_agent=request.headers.get("User-Agent", "")[:250],
        ip_address=get_client_ip(request),
        expires_at=datetime.now(timezone.utc) + timedelta(seconds=settings.REFRESH_TOKEN_EXPIRE_SECONDS),
    )
    db.add(session_row)
    access_jwt = create_jwt_token(
        subject=str(user.id),
        token_type="access",
        expires_seconds=settings.ACCESS_TOKEN_EXPIRE_SECONDS,
        extra_claims={"role": user.role, "mfa_verified": mfa_verified},
    )
    return set_auth_cookies(response, access_jwt, raw_refresh)


@router.post("/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
async def register(
    payload: RegisterRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> AuthResponse:
    ip = get_client_ip(request)
    await rate_limiter.check(f"register:ip:{ip}", limit=10, window_seconds=300)

    email = payload.email.lower()
    existing = await db.scalar(select(User).where(User.email == email))
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )

    user = User(
        email=email,
        full_name=payload.full_name,
        phone=payload.phone,
        password_hash=hash_password(payload.password),
        role="customer",  # Always hardcoded; never trust client input
        is_active=True,
        email_verified=False,
    )
    db.add(user)
    await db.flush()

    raw_token = generate_opaque_token(32)
    db.add(
        VerificationToken(
            user_id=user.id,
            purpose="email_verify",
            token_hash=hash_token(raw_token),
            expires_at=datetime.now(timezone.utc) + timedelta(hours=24),
        )
    )
    verify_url = f"{settings.FRONTEND_URL}/verify-email?token={raw_token}"
    await send_email(
        db,
        recipient_email=user.email,
        subject="Verify your KGR Travels account",
        body_text=f"Welcome to KGR Travels.\n\nPlease verify your email address:\n{verify_url}\n\nThis link expires in 24 hours.",
    )
    await log_audit(
        db,
        action="USER_REGISTERED",
        resource_type="user",
        resource_id=str(user.id),
        actor_id=user.id,
        actor_email=user.email,
        request=request,
    )
    await db.commit()
    await db.refresh(user)
    return AuthResponse(
        user=UserPublic.model_validate(user),
        message="Account created. Please verify your email address to activate full concierge features.",
    )


@router.post("/verify-email")
async def verify_email(
    payload: VerifyEmailRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    ip = get_client_ip(request)
    await rate_limiter.check(f"verify:ip:{ip}", limit=20, window_seconds=300)

    token_h = hash_token(payload.token)
    vtok = await db.scalar(
        select(VerificationToken).where(
            VerificationToken.token_hash == token_h,
            VerificationToken.purpose == "email_verify",
        )
    )
    now = datetime.now(timezone.utc)
    if not vtok or vtok.used_at is not None or vtok.expires_at < now:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid or expired verification token.")

    user = await db.scalar(select(User).where(User.id == vtok.user_id))
    if not user:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid verification token.")

    vtok.used_at = now
    user.email_verified = True

    # Link any prior guest bookings submitted with this verified email
    await db.execute(
        update(Booking)
        .where(Booking.customer_email == user.email, Booking.customer_id.is_(None))
        .values(customer_id=user.id)
    )
    await log_audit(
        db,
        action="EMAIL_VERIFIED",
        resource_type="user",
        resource_id=str(user.id),
        actor_id=user.id,
        actor_email=user.email,
        request=request,
    )
    await db.commit()
    return {"message": "Email verified successfully. You may now sign in."}


@router.post("/resend-verification")
async def resend_verification(
    payload: ResendVerificationRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    ip = get_client_ip(request)
    await rate_limiter.check(f"resend:ip:{ip}", limit=5, window_seconds=300)
    email = payload.email.lower()
    user = await db.scalar(select(User).where(User.email == email))
    if user and not user.email_verified and user.is_active:
        raw_token = generate_opaque_token(32)
        db.add(
            VerificationToken(
                user_id=user.id,
                purpose="email_verify",
                token_hash=hash_token(raw_token),
                expires_at=datetime.now(timezone.utc) + timedelta(hours=24),
            )
        )
        verify_url = f"{settings.FRONTEND_URL}/verify-email?token={raw_token}"
        await send_email(
            db,
            recipient_email=user.email,
            subject="Verify your KGR Travels account",
            body_text=f"Verify your email address:\n{verify_url}\n\nExpires in 24 hours.",
        )
        await db.commit()
    return {"message": "If an unverified account matches that email, a verification link has been sent."}


@router.post("/login", response_model=AuthResponse)
async def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> AuthResponse:
    ip = get_client_ip(request)
    email = payload.email.lower()

    await rate_limiter.check(f"login:ip:{ip}", limit=settings.RATE_LIMIT_LOGIN_PER_MIN * 2, window_seconds=60)
    await rate_limiter.check(f"login:email:{email}", limit=settings.RATE_LIMIT_LOGIN_PER_MIN, window_seconds=60)

    user = await db.scalar(select(User).where(User.email == email))
    now = datetime.now(timezone.utc)

    if not user:
        verify_password(payload.password, _DUMMY_HASH)
        await log_audit(
            db,
            action="LOGIN_FAILED_UNKNOWN",
            resource_type="auth",
            actor_email=email,
            request=request,
        )
        await db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password.")

    if user.locked_until and user.locked_until > now:
        await log_audit(
            db,
            action="LOGIN_BLOCKED_LOCKED",
            resource_type="user",
            resource_id=str(user.id),
            actor_id=user.id,
            actor_email=user.email,
            request=request,
        )
        await db.commit()
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Account temporarily locked due to repeated failed attempts. Try again later.",
        )

    if not verify_password(payload.password, user.password_hash):
        user.failed_login_attempts += 1
        if user.failed_login_attempts >= 5:
            user.locked_until = now + timedelta(minutes=15)
        await log_audit(
            db,
            action="LOGIN_FAILED_PASSWORD",
            resource_type="user",
            resource_id=str(user.id),
            actor_id=user.id,
            actor_email=user.email,
            request=request,
            details={"failed_attempts": user.failed_login_attempts},
        )
        await db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password.")

    if not user.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Account is suspended.")

    if user.role == "customer" and not user.email_verified:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Please verify your email address before signing in.",
        )

    if needs_rehash(user.password_hash):
        user.password_hash = hash_password(payload.password)

    user.failed_login_attempts = 0
    user.locked_until = None

    if settings.ADMIN_MFA_REQUIRED and user.role in {"admin", "super_admin"}:
        if not user.mfa_enabled or not user.mfa_secret_encrypted:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Administrator MFA is not configured. Contact a super administrator.",
            )
        mfa_pending = create_jwt_token(
            subject=str(user.id),
            token_type="mfa_pending",
            expires_seconds=300,
            extra_claims={"role": user.role},
        )
        response.set_cookie(
            key=MFA_PENDING_COOKIE_NAME,
            value=mfa_pending,
            httponly=True,
            max_age=300,
            path="/api/v1/auth",
            secure=settings.COOKIE_SECURE,
            samesite=settings.COOKIE_SAMESITE,
            domain=settings.COOKIE_DOMAIN or None,
        )
        await log_audit(
            db,
            action="ADMIN_MFA_CHALLENGE_ISSUED",
            resource_type="user",
            resource_id=str(user.id),
            actor_id=user.id,
            actor_email=user.email,
            request=request,
        )
        await db.commit()
        return AuthResponse(user=None, mfa_required=True, message="MFA verification required.")

    user.last_login_at = now
    csrf = await _issue_session(db=db, response=response, request=request, user=user, mfa_verified=False)
    await log_audit(
        db,
        action="LOGIN_SUCCESS",
        resource_type="user",
        resource_id=str(user.id),
        actor_id=user.id,
        actor_email=user.email,
        request=request,
    )
    await db.commit()
    await db.refresh(user)
    return AuthResponse(user=UserPublic.model_validate(user), mfa_required=False, csrf_token=csrf)


@router.post("/mfa-verify", response_model=AuthResponse)
async def verify_admin_mfa(
    payload: MfaVerifyRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> AuthResponse:
    ip = get_client_ip(request)
    await rate_limiter.check(f"mfa:ip:{ip}", limit=10, window_seconds=60)

    pending_tok = request.cookies.get(MFA_PENDING_COOKIE_NAME)
    if not pending_tok:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="MFA challenge expired or missing.")

    claims = decode_jwt_token(pending_tok, expected_type="mfa_pending")
    if not claims:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired MFA challenge.")

    user = await db.scalar(select(User).where(User.id == uuid.UUID(claims["sub"])))
    if not user or not user.is_active or user.role not in {"admin", "super_admin"} or not user.mfa_secret_encrypted:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Unauthorized.")

    now = datetime.now(timezone.utc)
    if user.locked_until and user.locked_until > now:
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Account temporarily locked due to repeated failed attempts.")

    secret = decrypt_mfa_secret(user.mfa_secret_encrypted)
    current_timestep = int(time_mod.time() // 30)
    if user.mfa_last_timestep == current_timestep:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="This MFA code was already used. Wait for the next code.")

    if not verify_totp_code(secret, payload.code):
        user.failed_login_attempts += 1
        if user.failed_login_attempts >= 5:
            user.locked_until = now + timedelta(minutes=15)
        await log_audit(
            db,
            action="ADMIN_MFA_FAILED",
            resource_type="user",
            resource_id=str(user.id),
            actor_id=user.id,
            actor_email=user.email,
            request=request,
        )
        await db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid MFA code.")

    user.failed_login_attempts = 0
    user.locked_until = None
    user.mfa_last_timestep = current_timestep
    user.last_login_at = now
    response.delete_cookie(key=MFA_PENDING_COOKIE_NAME, path="/api/v1/auth")
    csrf = await _issue_session(db=db, response=response, request=request, user=user, mfa_verified=True)
    await log_audit(
        db,
        action="ADMIN_LOGIN_SUCCESS",
        resource_type="user",
        resource_id=str(user.id),
        actor_id=user.id,
        actor_email=user.email,
        request=request,
    )
    await db.commit()
    await db.refresh(user)
    return AuthResponse(user=UserPublic.model_validate(user), mfa_required=False, csrf_token=csrf)


@router.post("/admin-reauth")
async def admin_reauthenticate(
    payload: ReauthRequest,
    request: Request,
    response: Response,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    if not verify_password(payload.password, admin.password_hash):
        await log_audit(
            db,
            action="ADMIN_REAUTH_FAILED",
            resource_type="user",
            resource_id=str(admin.id),
            actor_id=admin.id,
            actor_email=admin.email,
            request=request,
        )
        await db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid password.")

    if settings.ADMIN_MFA_REQUIRED and admin.mfa_enabled and admin.mfa_secret_encrypted:
        if not payload.totp_code:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="TOTP code required for re-authentication.")
        secret = decrypt_mfa_secret(admin.mfa_secret_encrypted)
        if not verify_totp_code(secret, payload.totp_code):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid MFA code.")

    reauth_tok = create_jwt_token(
        subject=str(admin.id),
        token_type="reauth",
        expires_seconds=settings.ADMIN_REAUTH_EXPIRE_SECONDS,
    )
    response.set_cookie(
        key=REAUTH_COOKIE_NAME,
        value=reauth_tok,
        httponly=True,
        max_age=settings.ADMIN_REAUTH_EXPIRE_SECONDS,
        path="/api/v1",
        secure=settings.COOKIE_SECURE,
        samesite=settings.COOKIE_SAMESITE,
        domain=settings.COOKIE_DOMAIN or None,
    )
    await log_audit(
        db,
        action="ADMIN_REAUTH_SUCCESS",
        resource_type="user",
        resource_id=str(admin.id),
        actor_id=admin.id,
        actor_email=admin.email,
        request=request,
    )
    await db.commit()
    return {"message": "Re-authentication verified."}


@router.post("/refresh", response_model=AuthResponse)
async def refresh_session(
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> AuthResponse:
    raw_refresh = request.cookies.get(REFRESH_COOKIE_NAME)
    if not raw_refresh:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing refresh token.")

    tok_hash = hash_token(raw_refresh)
    session_row = await db.scalar(select(UserSession).where(UserSession.refresh_token_hash == tok_hash))
    now = datetime.now(timezone.utc)

    if not session_row:
        clear_auth_cookies(response)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid session.")

    # Reuse detection: if an already-rotated token is presented again, revoke entire family
    if session_row.revoked_at is not None:
        await db.execute(
            update(UserSession)
            .where(UserSession.token_family == session_row.token_family, UserSession.revoked_at.is_(None))
            .values(revoked_at=now)
        )
        await log_audit(
            db,
            action="REFRESH_REUSE_DETECTED",
            resource_type="session",
            resource_id=str(session_row.id),
            actor_id=session_row.user_id,
            request=request,
        )
        await db.commit()
        clear_auth_cookies(response)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session compromised. Please sign in again.")

    if session_row.expires_at < now:
        clear_auth_cookies(response)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session expired.")

    user = await db.scalar(select(User).where(User.id == session_row.user_id))
    if not user or not user.is_active:
        clear_auth_cookies(response)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Account inactive.")

    is_admin = user.role in {"admin", "super_admin"}
    password_only = raw_refresh.startswith(_PASSWORD_ONLY_ADMIN_REFRESH_PREFIX)
    if is_admin and settings.ADMIN_MFA_REQUIRED and password_only:
        session_row.revoked_at = now
        await db.commit()
        clear_auth_cookies(response)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Sign in again to complete MFA.")

    session_row.revoked_at = now
    new_raw = generate_opaque_token(32)
    if password_only:
        new_raw = _PASSWORD_ONLY_ADMIN_REFRESH_PREFIX + new_raw
    db.add(
        UserSession(
            user_id=user.id,
            token_family=session_row.token_family,
            refresh_token_hash=hash_token(new_raw),
            user_agent=request.headers.get("User-Agent", "")[:250],
            ip_address=get_client_ip(request),
            expires_at=now + timedelta(seconds=settings.REFRESH_TOKEN_EXPIRE_SECONDS),
        )
    )
    mfa_verified = is_admin and not password_only
    access_jwt = create_jwt_token(
        subject=str(user.id),
        token_type="access",
        expires_seconds=settings.ACCESS_TOKEN_EXPIRE_SECONDS,
        extra_claims={"role": user.role, "mfa_verified": mfa_verified},
    )
    csrf = set_auth_cookies(response, access_jwt, new_raw)
    await db.commit()
    return AuthResponse(user=UserPublic.model_validate(user), csrf_token=csrf)


@router.post("/logout")
async def logout(
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    raw_refresh = request.cookies.get(REFRESH_COOKIE_NAME)
    if raw_refresh:
        tok_hash = hash_token(raw_refresh)
        session_row = await db.scalar(select(UserSession).where(UserSession.refresh_token_hash == tok_hash))
        if session_row and session_row.revoked_at is None:
            session_row.revoked_at = datetime.now(timezone.utc)
            await db.commit()
    clear_auth_cookies(response)
    return {"message": "Signed out safely."}


@router.post("/forgot-password")
async def forgot_password(
    payload: ForgotPasswordRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    ip = get_client_ip(request)
    await rate_limiter.check(f"forgot:ip:{ip}", limit=5, window_seconds=300)

    email = payload.email.lower()
    user = await db.scalar(select(User).where(User.email == email))
    if user and user.is_active:
        raw_token = generate_opaque_token(32)
        db.add(
            VerificationToken(
                user_id=user.id,
                purpose="password_reset",
                token_hash=hash_token(raw_token),
                expires_at=datetime.now(timezone.utc) + timedelta(minutes=30),
            )
        )
        reset_url = f"{settings.FRONTEND_URL}/reset-password?token={raw_token}"
        await send_email(
            db,
            recipient_email=user.email,
            subject="KGR Travels Password Reset",
            body_text=f"Reset your password using this secure link:\n{reset_url}\n\nThis link expires in 30 minutes.",
        )
        await log_audit(
            db,
            action="PASSWORD_RESET_REQUESTED",
            resource_type="user",
            resource_id=str(user.id),
            actor_id=user.id,
            actor_email=user.email,
            request=request,
        )
        await db.commit()

    return {"message": "If an account exists for that email, password reset instructions have been sent."}


@router.post("/reset-password")
async def reset_password(
    payload: ResetPasswordRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    ip = get_client_ip(request)
    await rate_limiter.check(f"reset:ip:{ip}", limit=10, window_seconds=300)

    tok_hash = hash_token(payload.token)
    vtok = await db.scalar(
        select(VerificationToken).where(
            VerificationToken.token_hash == tok_hash,
            VerificationToken.purpose == "password_reset",
        )
    )
    now = datetime.now(timezone.utc)
    if not vtok or vtok.used_at is not None or vtok.expires_at < now:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid or expired password reset token.")

    user = await db.scalar(select(User).where(User.id == vtok.user_id))
    if not user:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid token.")

    vtok.used_at = now
    user.password_hash = hash_password(payload.new_password)
    user.failed_login_attempts = 0
    user.locked_until = None

    # Revoke all existing sessions on password reset
    await db.execute(
        update(UserSession)
        .where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))
        .values(revoked_at=now)
    )
    await log_audit(
        db,
        action="PASSWORD_RESET_COMPLETED",
        resource_type="user",
        resource_id=str(user.id),
        actor_id=user.id,
        actor_email=user.email,
        request=request,
    )
    await db.commit()
    return {"message": "Password reset successfully. All previous sessions have been signed out."}


@router.get("/me", response_model=UserPublic)
async def get_me(user: User = Depends(get_current_user)) -> UserPublic:
    return UserPublic.model_validate(user)
