import secrets
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import get_optional_user, require_customer
from app.core.rate_limit import get_client_ip, rate_limiter
from app.core.security import hash_token
from app.db.session import get_db
from app.models import (
    Booking,
    BookingStatusHistory,
    Destination,
    PricingRule,
    SiteSetting,
    User,
    Vehicle,
)
from app.schemas.booking import (
    BookingCancelRequest,
    BookingCreateRequest,
    BookingLookupRequest,
    BookingOut,
    QuotePreviewRequest,
)
from app.services.audit import log_audit, notify
from app.services.email import send_email
from app.services.pricing import compute_authoritative_quote

router = APIRouter(prefix="/bookings", tags=["Bookings"])


def _generate_booking_reference() -> str:
    today = datetime.now(timezone.utc).strftime("%Y%m%d")
    suffix = secrets.token_hex(3).upper()
    return f"AUR-{today}-{suffix}"


@router.post("/quote")
async def preview_quote(
    payload: QuotePreviewRequest,
    db: AsyncSession = Depends(get_db),
) -> dict[str, str | Decimal]:
    vehicle = await db.scalar(select(Vehicle).where(Vehicle.id == payload.vehicle_id, Vehicle.is_available.is_(True)))
    if not vehicle:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Selected vehicle is not available.")

    rule = await db.scalar(select(PricingRule).where(PricingRule.trip_type == payload.trip_type))
    dest = None
    if payload.destination_id:
        dest = await db.scalar(select(Destination).where(Destination.id == payload.destination_id))

    quote = compute_authoritative_quote(
        vehicle=vehicle,
        trip_type=payload.trip_type,
        travel_date=payload.travel_date,
        return_date=payload.return_date,
        pickup_time=payload.pickup_time,
        pricing_rule=rule,
        destination=dest,
    )
    sys_setting = await db.scalar(select(SiteSetting).where(SiteSetting.key == "system_settings"))
    currency = (sys_setting.value.get("currency") if sys_setting else "INR") or "INR"
    return {"quoted_price": quote, "currency": currency}


@router.post("", response_model=BookingOut, status_code=status.HTTP_201_CREATED)
async def create_booking(
    payload: BookingCreateRequest,
    request: Request,
    current_user: User = Depends(require_customer),
    db: AsyncSession = Depends(get_db),
) -> BookingOut:
    ip = get_client_ip(request)
    await rate_limiter.check(f"booking:ip:{ip}", limit=12, window_seconds=300)

    vehicle = await db.scalar(
        select(Vehicle).where(Vehicle.id == payload.vehicle_id, Vehicle.is_available.is_(True)).with_for_update()
    )
    if not vehicle:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Selected vehicle is unavailable.")

    if payload.passengers > vehicle.passenger_capacity:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Selected vehicle accommodates at most {vehicle.passenger_capacity} passengers.",
        )

    rule = await db.scalar(select(PricingRule).where(PricingRule.trip_type == payload.trip_type))
    dest = None
    if payload.destination_id:
        dest = await db.scalar(select(Destination).where(Destination.id == payload.destination_id, Destination.is_active.is_(True)))

    quoted_price = compute_authoritative_quote(
        vehicle=vehicle,
        trip_type=payload.trip_type,
        travel_date=payload.travel_date,
        return_date=payload.return_date,
        pickup_time=payload.pickup_time,
        pricing_rule=rule,
        destination=dest,
    )
    sys_setting = await db.scalar(select(SiteSetting).where(SiteSetting.key == "system_settings"))
    currency = (sys_setting.value.get("currency") if sys_setting else "INR") or "INR"

    ref = _generate_booking_reference()
    raw_tracking = secrets.token_urlsafe(24)

    booking = Booking(
        booking_reference=ref,
        customer_id=current_user.id if current_user else None,
        vehicle_id=vehicle.id,
        destination_id=dest.id if dest else None,
        trip_type=payload.trip_type,
        pickup_location=payload.pickup_location,
        destination_text=payload.destination,
        travel_date=payload.travel_date,
        return_date=payload.return_date,
        pickup_time=payload.pickup_time,
        passengers=payload.passengers,
        customer_name=payload.customer_name,
        customer_phone=payload.customer_phone,
        customer_email=payload.customer_email.lower(),
        requirements=payload.requirements,
        quoted_price=quoted_price,
        currency=currency,
        status="pending",
        tracking_token_hash=hash_token(raw_tracking),
    )
    db.add(booking)
    await db.flush()

    db.add(
        BookingStatusHistory(
            booking_id=booking.id,
            from_status=None,
            to_status="pending",
            changed_by_id=current_user.id if current_user else None,
            note="Reservation request submitted.",
        )
    )
    await notify(
        db,
        recipient_role="admin",
        title=f"New Reservation {ref}",
        message=f"{payload.customer_name} requested {vehicle.name} ({payload.trip_type}) for {payload.travel_date}.",
        category="booking",
        related_booking_id=booking.id,
    )
    await send_email(
        db,
        recipient_email=booking.customer_email,
        subject=f"KGR Travels Booking Received — {ref}",
        body_text=(
            f"Dear {booking.customer_name},\n\n"
            f"We have received your booking request ({ref}) for {vehicle.name} on {booking.travel_date}.\n"
            f"Estimated Fare: {currency} {quoted_price}\n"
            f"Status: Pending Confirmation\n"
        ),
    )
    await log_audit(
        db,
        action="BOOKING_CREATED",
        resource_type="booking",
        resource_id=str(booking.id),
        actor_id=current_user.id if current_user else None,
        actor_email=booking.customer_email,
        request=request,
        details={"reference": ref, "quoted_price": str(quoted_price)},
    )
    await db.commit()

    created = await db.scalar(
        select(Booking)
        .options(selectinload(Booking.vehicle), selectinload(Booking.driver), selectinload(Booking.status_history))
        .where(Booking.id == booking.id)
    )
    return BookingOut.model_validate(created)


@router.post("/lookup", response_model=BookingOut)
async def lookup_guest_booking(
    payload: BookingLookupRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> BookingOut:
    ip = get_client_ip(request)
    await rate_limiter.check(f"lookup:ip:{ip}", limit=15, window_seconds=300)

    booking = await db.scalar(
        select(Booking)
        .options(selectinload(Booking.vehicle), selectinload(Booking.driver), selectinload(Booking.status_history))
        .where(
            Booking.booking_reference == payload.booking_reference.upper(),
            Booking.customer_email == payload.customer_email.lower(),
        )
    )
    if not booking:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No matching reservation found.")
    return BookingOut.model_validate(booking)


@router.get("/my")
async def list_my_bookings(
    page: int = Query(default=1, ge=1, le=500),
    page_size: int = Query(default=20, ge=1, le=100),
    current_user: User = Depends(require_customer),
    db: AsyncSession = Depends(get_db),
) -> dict:
    total = await db.scalar(
        select(func.count(Booking.id)).where(Booking.customer_id == current_user.id)
    )
    rows = (
        await db.scalars(
            select(Booking)
            .options(selectinload(Booking.vehicle), selectinload(Booking.driver), selectinload(Booking.status_history))
            .where(Booking.customer_id == current_user.id)
            .order_by(Booking.created_at.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    ).all()
    return {
        "items": [BookingOut.model_validate(b) for b in rows],
        "total": total or 0,
        "page": page,
        "page_size": page_size,
    }


@router.get("/my/{booking_id}", response_model=BookingOut)
async def get_my_booking_detail(
    booking_id: UUID,
    current_user: User = Depends(require_customer),
    db: AsyncSession = Depends(get_db),
) -> BookingOut:
    booking = await db.scalar(
        select(Booking)
        .options(selectinload(Booking.vehicle), selectinload(Booking.driver), selectinload(Booking.status_history))
        .where(Booking.id == booking_id, Booking.customer_id == current_user.id)
    )
    if not booking:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Reservation not found.")
    return BookingOut.model_validate(booking)


@router.post("/my/{booking_id}/cancel", response_model=BookingOut)
async def cancel_my_booking(
    booking_id: UUID,
    payload: BookingCancelRequest,
    request: Request,
    current_user: User = Depends(require_customer),
    db: AsyncSession = Depends(get_db),
) -> BookingOut:
    booking = await db.scalar(
        select(Booking)
        .options(selectinload(Booking.vehicle), selectinload(Booking.driver), selectinload(Booking.status_history))
        .where(Booking.id == booking_id, Booking.customer_id == current_user.id)
        .with_for_update()
    )
    if not booking:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Reservation not found.")

    if booking.status not in {"pending", "confirmed", "assigned"}:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Reservations in '{booking.status}' state cannot be cancelled online.",
        )

    # Enforce cancellation policy window for already-confirmed/assigned bookings
    rule = await db.scalar(select(PricingRule).where(PricingRule.trip_type == booking.trip_type))
    window_hours = rule.cancellation_window_hours if rule else 12
    pickup_dt = datetime.combine(booking.travel_date, booking.pickup_time, tzinfo=timezone.utc)
    if booking.status in {"confirmed", "assigned"} and (pickup_dt - datetime.now(timezone.utc)) < timedelta(hours=window_hours):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Confirmed charters cannot be cancelled within {window_hours} hours of departure. Please contact concierge.",
        )

    prev_status = booking.status
    booking.status = "cancelled"
    booking.cancellation_reason = payload.reason
    db.add(
        BookingStatusHistory(
            booking_id=booking.id,
            from_status=prev_status,
            to_status="cancelled",
            changed_by_id=current_user.id,
            note=f"Cancelled by client: {payload.reason}",
        )
    )
    await notify(
        db,
        recipient_role="admin",
        title=f"Reservation {booking.booking_reference} Cancelled",
        message=f"Client {current_user.full_name} cancelled reservation {booking.booking_reference}.",
        category="booking",
        related_booking_id=booking.id,
    )
    await log_audit(
        db,
        action="BOOKING_CANCELLED_BY_CUSTOMER",
        resource_type="booking",
        resource_id=str(booking.id),
        actor_id=current_user.id,
        actor_email=current_user.email,
        request=request,
        details={"reason": payload.reason},
    )
    await db.commit()
    await db.refresh(booking)
    return BookingOut.model_validate(booking)
