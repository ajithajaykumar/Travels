from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_customer
from app.core.rate_limit import rate_limiter
from app.core.security import hash_password, verify_password
from app.db.session import get_db
from app.models import Booking, Notification, Review, User, UserSession
from app.schemas.admin import NotificationOut
from app.schemas.auth import ChangePasswordRequest, UpdateProfileRequest, UserPublic
from app.schemas.booking import ReviewCreateRequest, ReviewOut
from app.services.audit import log_audit

router = APIRouter(prefix="/customer", tags=["Customer"])


@router.put("/profile", response_model=UserPublic)
async def update_profile(
    payload: UpdateProfileRequest,
    request: Request,
    current_user: User = Depends(require_customer),
    db: AsyncSession = Depends(get_db),
) -> UserPublic:
    current_user.full_name = payload.full_name
    current_user.phone = payload.phone
    await log_audit(
        db,
        action="PROFILE_UPDATED",
        resource_type="user",
        resource_id=str(current_user.id),
        actor_id=current_user.id,
        actor_email=current_user.email,
        request=request,
    )
    await db.commit()
    await db.refresh(current_user)
    return UserPublic.model_validate(current_user)


@router.post("/change-password")
async def change_password(
    payload: ChangePasswordRequest,
    request: Request,
    current_user: User = Depends(require_customer),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    # Limit guesses of the current password from a stolen or unattended session.
    await rate_limiter.check(f"change-password:user:{current_user.id}", limit=5, window_seconds=300)
    # 400, not 401: the session is valid, only the typed password is wrong (401 would make the
    # browser client try a session refresh and the admin UI treat it as a sign-out).
    if not verify_password(payload.current_password, current_user.password_hash):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Current password is incorrect.")
    if payload.new_password == payload.current_password:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="New password must be different from the current one.")

    current_user.password_hash = hash_password(payload.new_password)
    now = datetime.now(timezone.utc)
    await db.execute(
        update(UserSession)
        .where(UserSession.user_id == current_user.id, UserSession.revoked_at.is_(None))
        .values(revoked_at=now)
    )
    await log_audit(
        db,
        action="PASSWORD_CHANGED",
        resource_type="user",
        resource_id=str(current_user.id),
        actor_id=current_user.id,
        actor_email=current_user.email,
        request=request,
    )
    await db.commit()
    return {"message": "Password updated successfully."}


@router.get("/notifications", response_model=list[NotificationOut])
async def list_customer_notifications(
    current_user: User = Depends(require_customer),
    db: AsyncSession = Depends(get_db),
) -> list[NotificationOut]:
    rows = (
        await db.scalars(
            select(Notification)
            .where(Notification.recipient_user_id == current_user.id)
            .order_by(Notification.created_at.desc())
            .limit(40)
        )
    ).all()
    return [NotificationOut.model_validate(n) for n in rows]


@router.post("/notifications/{notification_id}/read")
async def mark_customer_notification_read(
    notification_id: UUID,
    current_user: User = Depends(require_customer),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    notif = await db.scalar(
        select(Notification).where(
            Notification.id == notification_id,
            Notification.recipient_user_id == current_user.id,
        )
    )
    if not notif:
        raise HTTPException(status_code=404, detail="Notification not found.")
    notif.is_read = True
    await db.commit()
    return {"message": "Marked as read."}


@router.get("/reviews", response_model=list[ReviewOut])
async def list_my_reviews(
    current_user: User = Depends(require_customer),
    db: AsyncSession = Depends(get_db),
) -> list[ReviewOut]:
    rows = (
        await db.scalars(
            select(Review).where(Review.customer_id == current_user.id).order_by(Review.created_at.desc())
        )
    ).all()
    return [ReviewOut.model_validate(r) for r in rows]


@router.post("/reviews", response_model=ReviewOut, status_code=status.HTTP_201_CREATED)
async def submit_review(
    payload: ReviewCreateRequest,
    request: Request,
    current_user: User = Depends(require_customer),
    db: AsyncSession = Depends(get_db),
) -> ReviewOut:
    if payload.booking_id:
        booking = await db.scalar(
            select(Booking).where(Booking.id == payload.booking_id, Booking.customer_id == current_user.id)
        )
        if not booking:
            raise HTTPException(status_code=404, detail="Referenced reservation not found.")
        if booking.status != "completed":
            raise HTTPException(status_code=400, detail="Reviews may be submitted once your journey is completed.")

    review = Review(
        booking_id=payload.booking_id,
        customer_id=current_user.id,
        author_name=current_user.full_name,
        author_title=payload.author_title,
        rating=payload.rating,
        title=payload.title,
        comment=payload.comment,
        is_published=False,  # Moderated by admin before public display
    )
    db.add(review)
    await log_audit(
        db,
        action="REVIEW_SUBMITTED",
        resource_type="review",
        actor_id=current_user.id,
        actor_email=current_user.email,
        request=request,
    )
    await db.commit()
    await db.refresh(review)
    return ReviewOut.model_validate(review)
