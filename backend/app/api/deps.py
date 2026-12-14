from datetime import datetime, timezone
from typing import Optional
from uuid import UUID

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.security import (
    ACCESS_COOKIE_NAME,
    CSRF_COOKIE_NAME,
    REAUTH_COOKIE_NAME,
    decode_jwt_token,
    verify_csrf_token,
)
from app.db.session import get_db
from app.models import User, UserSession

settings = get_settings()


async def require_csrf(request: Request) -> None:
    if request.method in {"POST", "PUT", "PATCH", "DELETE"}:
        cookie_val = request.cookies.get(CSRF_COOKIE_NAME)
        header_val = request.headers.get("X-CSRF-Token")
        if not verify_csrf_token(cookie_val, header_val):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="CSRF validation failed.",
            )


async def get_optional_user(
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> Optional[User]:
    token = request.cookies.get(ACCESS_COOKIE_NAME)
    if not token:
        return None
    payload = decode_jwt_token(token, expected_type="access")
    if not payload:
        return None
    try:
        user_id = UUID(payload["sub"])
        session_id = UUID(payload["sid"])
    except (ValueError, KeyError, TypeError):
        return None
    now = datetime.now(timezone.utc)
    active_session = await db.scalar(
        select(UserSession).where(
            UserSession.id == session_id,
            UserSession.user_id == user_id,
            UserSession.revoked_at.is_(None),
            UserSession.expires_at > now,
        )
    )
    if not active_session:
        return None
    user = await db.scalar(select(User).where(User.id == user_id))
    if not user or not user.is_active:
        return None
    if settings.ADMIN_MFA_REQUIRED and user.role in {"admin", "super_admin"} and not payload.get("mfa_verified"):
        return None
    return user


async def get_current_user(
    user: Optional[User] = Depends(get_optional_user),
) -> User:
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )
    return user


async def require_customer(
    user: User = Depends(get_current_user),
) -> User:
    if user.role not in {"customer", "admin", "super_admin"}:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied.")
    return user


async def _resolve_direct_admin(request: Request, db: AsyncSession) -> Optional[User]:
    if settings.ADMIN_AUTH_REQUIRED:
        return None
    existing = await get_optional_user(request, db)
    if existing and existing.role not in {"admin", "super_admin"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator privileges required.",
        )
    if existing and existing.role in {"admin", "super_admin"}:
        return existing
    adm = await db.scalar(
        select(User).where(User.role == "super_admin", User.is_active.is_(True)).limit(1)
    )
    if not adm:
        adm = await db.scalar(
            select(User).where(User.role == "admin", User.is_active.is_(True)).limit(1)
        )
    return adm


async def require_admin(
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> User:
    direct = await _resolve_direct_admin(request, db)
    if direct:
        return direct

    user = await get_optional_user(request, db)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )
    if user.role not in {"admin", "super_admin"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator privileges required.",
        )
    return user


async def require_super_admin(
    admin: User = Depends(require_admin),
) -> User:
    if admin.role != "super_admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Super administrator privileges required.",
        )
    return admin


async def require_admin_reauth(
    request: Request,
    admin: User = Depends(require_admin),
) -> User:
    if not settings.ADMIN_AUTH_REQUIRED:
        return admin
    reauth_token = request.cookies.get(REAUTH_COOKIE_NAME)
    payload = decode_jwt_token(reauth_token or "", expected_type="reauth") if reauth_token else None
    if not payload or payload.get("sub") != str(admin.id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="REAUTH_REQUIRED: Please re-verify your credentials for this sensitive action.",
        )
    return admin
