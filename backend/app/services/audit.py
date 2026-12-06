from typing import Any, Optional
from uuid import UUID

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.rate_limit import get_client_ip
from app.models import AuditLog, Notification


async def log_audit(
    db: AsyncSession,
    *,
    action: str,
    resource_type: str,
    resource_id: Optional[str] = None,
    actor_id: Optional[UUID] = None,
    actor_email: Optional[str] = None,
    request: Optional[Request] = None,
    details: Optional[dict[str, Any]] = None,
) -> None:
    ip = get_client_ip(request) if request else None
    ua = request.headers.get("User-Agent", "")[:250] if request else None
    entry = AuditLog(
        actor_id=actor_id,
        actor_email=actor_email,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        ip_address=ip,
        user_agent=ua,
        details=details or {},
    )
    db.add(entry)


async def notify(
    db: AsyncSession,
    *,
    recipient_role: str,
    title: str,
    message: str,
    category: str = "booking",
    recipient_user_id: Optional[UUID] = None,
    related_booking_id: Optional[UUID] = None,
) -> None:
    n = Notification(
        recipient_role=recipient_role,
        recipient_user_id=recipient_user_id,
        title=title[:160],
        message=message,
        category=category,
        related_booking_id=related_booking_id,
    )
    db.add(n)
