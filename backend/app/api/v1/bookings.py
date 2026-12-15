import re
import secrets
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, status
from sqlalchemy import ColumnElement, and_, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import get_optional_user, require_customer
from app.core.config import get_settings
from app.core.logging import log_security_event, track_security_anomaly
from app.core.rate_limit import get_client_ip, rate_limiter
from app.core.security import compute_otp_hmac, hash_token, verify_otp_hmac
from app.db.session import AsyncSessionLocal, get_db
from app.models import (
    Booking,
    BookingLookupOtp,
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
    BookingHistoryPhoneSearch,
    BookingLookupRequest,
    BookingOut,
    BookingPhoneLookupRequest,
    BookingPhoneOtpChallengeOut,
    BookingPhoneOtpRequest,
    BookingReferenceRecoveryRequest,
    BookingReferenceSummaryOut,
    CabRequestCreate,
    CabRequestReceipt,
    PublicBookingLookupOut,
    QuotePreviewOut,
    QuotePreviewRequest,
)
from app.services.audit import log_audit, notify
from app.services.email import send_email
from app.services.fleet import refresh_driver_status
from app.services.messaging import normalize_phone_digits, send_booking_lookup_otp, send_booking_reference_to_mobile
from app.services.pricing import compute_authoritative_quote, get_ac_surcharge
from app.services.routing import estimate_outstation_route, issue_route_estimate_token, quoted_route_distance

router = APIRouter(prefix="/bookings", tags=["Bookings"])


def _generate_booking_reference() -> str:
    today = datetime.now(timezone.utc).strftime("%Y%m%d")
    suffix = secrets.token_hex(3).upper()
    return f"AUR-{today}-{suffix}"


@router.post("/quote", response_model=QuotePreviewOut)
async def preview_quote(
    payload: QuotePreviewRequest,
    db: AsyncSession = Depends(get_db),
) -> QuotePreviewOut:
    vehicle = await db.scalar(select(Vehicle).where(Vehicle.id == payload.vehicle_id, Vehicle.is_available.is_(True)))
    if not vehicle:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Selected vehicle is not available.")

    rule = await db.scalar(select(PricingRule).where(PricingRule.trip_type == payload.trip_type, PricingRule.is_active.is_(True)))
    dest = None
    if payload.destination_id:
        dest = await db.scalar(select(Destination).where(Destination.id == payload.destination_id, Destination.is_active.is_(True)))

    route = await estimate_outstation_route(payload, dest.slug if dest else None)
    one_way = payload.trip_type == "outstation" and payload.return_date is None
    quote = None
    # The legacy quote API also supports callers that omit pickup and destination text.
    if not one_way or payload.pickup_location is None or dest is not None or route is not None:
        quote = compute_authoritative_quote(
            vehicle=vehicle,
            trip_type=payload.trip_type,
            travel_date=payload.travel_date,
            return_date=payload.return_date,
            pickup_time=payload.pickup_time,
            pricing_rule=rule,
            destination=dest,
            route_distance_km=Decimal(str(route.distance_km)) if route else None,
            cabin_preference=payload.cabin_preference,
        )
    sys_setting = await db.scalar(select(SiteSetting).where(SiteSetting.key == "system_settings"))
    currency = (sys_setting.value.get("currency") if sys_setting else "INR") or "INR"
    return QuotePreviewOut(
        quoted_price=quote,
        currency=currency,
        ac_surcharge=get_ac_surcharge(vehicle, payload.cabin_preference) if quote is not None else Decimal("0"),
        route=route,
        route_estimate_token=issue_route_estimate_token(payload, route) if route else None,
        standard_route=one_way and route is None and dest is not None,
    )


@router.post("", response_model=BookingOut, status_code=status.HTTP_201_CREATED)
async def create_booking(
    payload: BookingCreateRequest,
    request: Request,
    current_user: User = Depends(require_customer),
    db: AsyncSession = Depends(get_db),
) -> BookingOut:
    booking, _ = await _save_booking(payload, request, current_user, db)
    created = await db.scalar(
        select(Booking)
        .options(selectinload(Booking.vehicle), selectinload(Booking.driver), selectinload(Booking.status_history))
        .where(Booking.id == booking.id)
    )
    return BookingOut.model_validate(created)


@router.post("/request", response_model=CabRequestReceipt, status_code=status.HTTP_201_CREATED)
async def request_cab(
    payload: CabRequestCreate,
    request: Request,
    current_user: User | None = Depends(get_optional_user),
    db: AsyncSession = Depends(get_db),
) -> CabRequestReceipt:
    booking, mobile_status = await _save_booking(payload, request, current_user, db)
    return CabRequestReceipt(
        booking_reference=booking.booking_reference,
        mobile_dispatch_status=mobile_status,
    )


async def _find_cab_request(db: AsyncSession, request_id: UUID, customer_email: str) -> Booking | None:
    booking = await db.scalar(select(Booking).where(Booking.request_id == request_id))
    if booking and booking.customer_email != customer_email:
        raise HTTPException(status_code=409, detail="This request could not be retried. Please contact KGR Travels.")
    return booking


async def _save_booking(
    payload: BookingCreateRequest,
    request: Request,
    current_user: User | None,
    db: AsyncSession,
) -> tuple[Booking, str]:
    ip = get_client_ip(request)
    await rate_limiter.check(f"booking:ip:{ip}", limit=12, window_seconds=300)
    customer_email = payload.customer_email.lower()
    cab_request = payload if isinstance(payload, CabRequestCreate) else None
    request_id = cab_request.request_id if cab_request else None
    if request_id:
        existing = await _find_cab_request(db, request_id, customer_email)
        if existing:
            return existing, "already_dispatched"

    dest = None
    if payload.destination_id:
        dest = await db.scalar(select(Destination).where(Destination.id == payload.destination_id, Destination.is_active.is_(True)))
    route_distance_km = quoted_route_distance(cab_request) if cab_request else None
    if cab_request and route_distance_km is None:
        # Resolve the route before taking the vehicle lock so provider latency cannot block other bookings.
        route = await estimate_outstation_route(payload, dest.slug if dest else None)
        route_distance_km = Decimal(str(route.distance_km)) if route else None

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

    rule = await db.scalar(select(PricingRule).where(PricingRule.trip_type == payload.trip_type, PricingRule.is_active.is_(True)))
    cabin_preference = payload.cabin_preference
    requirements = payload.requirements
    if requirements:
        first_note, _, other_notes = requirements.partition(" | ")
        if first_note in {"Cabin: AC", "Cabin: Non-AC"}:
            cabin_preference = cabin_preference or first_note.removeprefix("Cabin: ")
            requirements = other_notes or None
    if cabin_preference:
        requirements = f"Cabin: {cabin_preference}" + (f" | {requirements}" if requirements else "")

    quoted_price = None
    if (
        cab_request is None
        or (payload.trip_type == "outstation" and payload.return_date is None and (route_distance_km is not None or dest is not None))
        or (payload.trip_type == "local" and cab_request.local_hours == (rule.min_hours if rule else 4))
    ):
        quoted_price = compute_authoritative_quote(
            vehicle=vehicle,
            trip_type=payload.trip_type,
            travel_date=payload.travel_date,
            return_date=payload.return_date,
            pickup_time=payload.pickup_time,
            pricing_rule=rule,
            destination=dest,
            route_distance_km=route_distance_km,
            cabin_preference=cabin_preference,
        )
    sys_setting = await db.scalar(select(SiteSetting).where(SiteSetting.key == "system_settings"))
    currency = (sys_setting.value.get("currency") if sys_setting else "INR") or "INR"

    ref = f"KGR-{secrets.token_hex(12).upper()}" if cab_request else _generate_booking_reference()
    raw_tracking = secrets.token_urlsafe(24)

    booking = Booking(
        booking_reference=ref,
        request_id=request_id,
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
        customer_email=customer_email,
        requirements=requirements,
        quoted_price=quoted_price,
        currency=currency,
        status="pending",
        tracking_token_hash=hash_token(raw_tracking),
    )
    db.add(booking)
    try:
        await db.flush()
    except IntegrityError:
        if request_id:
            await db.rollback()
            existing = await _find_cab_request(db, request_id, customer_email)
            if existing:
                return existing, "already_dispatched"
        raise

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
    if cab_request is None or (current_user and current_user.email_verified and current_user.email.lower() == customer_email):
        fare_text = f"Estimated fare: {currency} {quoted_price}" if quoted_price is not None else "KGR Travels will confirm the fare."
        await send_email(
            db,
            recipient_email=booking.customer_email,
            subject=f"KGR Travels Booking Received — {ref}",
            body_text=(
                f"Dear {booking.customer_name},\n\n"
                f"We have received your booking request ({ref}) for {vehicle.name} on {booking.travel_date}.\n"
                f"{fare_text}\n"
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
        details={"reference": ref, "quoted_price": str(quoted_price) if quoted_price is not None else None},
    )
    await db.commit()

    mobile_status = await send_booking_reference_to_mobile(
        customer_phone=booking.customer_phone,
        customer_name=booking.customer_name,
        booking_reference=ref,
        vehicle_name=vehicle.name,
        travel_date=booking.travel_date.isoformat(),
        pickup_time=booking.pickup_time.strftime("%H:%M"),
    )

    return booking, mobile_status


@router.post("/lookup", response_model=PublicBookingLookupOut)
async def lookup_guest_booking(
    payload: BookingLookupRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> PublicBookingLookupOut:
    ip = get_client_ip(request)
    await rate_limiter.check(f"lookup:ip:{ip}", limit=15, window_seconds=300)

    input_digits = normalize_phone_digits(payload.customer_phone)
    if len(input_digits) < 8:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No matching reservation found.")
    await rate_limiter.check(f"lookup:phone:{hash_token(input_digits)}", limit=10, window_seconds=300)

    booking = await db.scalar(
        select(Booking)
        .options(selectinload(Booking.vehicle), selectinload(Booking.driver), selectinload(Booking.status_history))
        .where(Booking.booking_reference == payload.booking_reference.upper())
    )
    if not booking or normalize_phone_digits(booking.customer_phone) != input_digits:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No matching reservation found.")
    return PublicBookingLookupOut.model_validate(booking)


@router.post("/find-by-phone/request-otp", response_model=BookingPhoneOtpChallengeOut)
async def request_booking_phone_otp(
    payload: BookingPhoneOtpRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> BookingPhoneOtpChallengeOut:
    ip = get_client_ip(request)
    await rate_limiter.check(f"find_phone_otp:ip:{ip}", limit=5, window_seconds=300)

    input_digits = normalize_phone_digits(payload.customer_phone)
    challenge_id = secrets.token_urlsafe(24)
    generic_msg = "If bookings exist for this mobile number, a 6-digit verification OTP has been dispatched."
    if len(input_digits) < 10:
        return BookingPhoneOtpChallengeOut(challenge_id=challenge_id, expires_in_seconds=300, message=generic_msg)

    phone_hash = hash_token(input_digits)
    await rate_limiter.check(f"find_phone_otp:num:{phone_hash}", limit=3, window_seconds=300)

    tail10 = input_digits[-10:]
    candidates = (
        await db.scalars(
            select(Booking)
            .where(func.regexp_replace(Booking.customer_phone, "[^0-9]", "", "g").endswith(tail10))
            .order_by(Booking.created_at.desc())
            .limit(20)
        )
    ).all()
    matched = [b for b in candidates if normalize_phone_digits(b.customer_phone) == input_digits]
    if not matched:
        return BookingPhoneOtpChallengeOut(challenge_id=challenge_id, expires_in_seconds=300, message=generic_msg)

    now = datetime.now(timezone.utc)
    # Invalidate prior unconsumed OTPs for this phone so older codes cannot be accepted
    await db.execute(
        update(BookingLookupOtp)
        .where(BookingLookupOtp.phone_hash == phone_hash, BookingLookupOtp.used_at.is_(None))
        .values(used_at=now)
    )
    otp_code = f"{secrets.randbelow(1_000_000):06d}"
    otp_hmac = compute_otp_hmac(challenge_id, phone_hash, otp_code)
    db.add(
        BookingLookupOtp(
            challenge_id=challenge_id,
            phone_hash=phone_hash,
            otp_hash=otp_hmac,
            expires_at=now + timedelta(minutes=5),
        )
    )
    await db.commit()
    await send_booking_lookup_otp(customer_phone=payload.customer_phone, otp_code=otp_code)
    return BookingPhoneOtpChallengeOut(challenge_id=challenge_id, expires_in_seconds=300, message=generic_msg)


@router.post("/find-by-phone", response_model=list[BookingReferenceSummaryOut])
async def find_bookings_by_phone(
    payload: BookingPhoneLookupRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> list[BookingReferenceSummaryOut]:
    ip = get_client_ip(request)
    await rate_limiter.check(f"find_phone:ip:{ip}", limit=10, window_seconds=300)

    input_digits = normalize_phone_digits(payload.customer_phone)
    if len(input_digits) < 10:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired verification code.")
    phone_hash = hash_token(input_digits)
    await rate_limiter.check(f"find_phone:num:{phone_hash}", limit=5, window_seconds=300)

    now = datetime.now(timezone.utc)
    otp_row = await db.scalar(
        select(BookingLookupOtp)
        .where(BookingLookupOtp.challenge_id == payload.challenge_id)
        .with_for_update()
    )
    if (
        not otp_row
        or otp_row.phone_hash != phone_hash
        or otp_row.used_at is not None
        or otp_row.expires_at <= now
        or otp_row.attempts >= 5
    ):
        log_security_event("BOOKING_OTP_FAILED", severity="WARNING", ip=ip, path=request.url.path)
        track_security_anomaly("booking_otp_fail", ip, threshold=5, window_seconds=300, ip=ip)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired verification code.")

    if not verify_otp_hmac(payload.challenge_id, phone_hash, payload.otp_code, otp_row.otp_hash):
        otp_row.attempts += 1
        if otp_row.attempts >= 5:
            otp_row.used_at = now
        await db.commit()
        log_security_event("BOOKING_OTP_MISMATCH", severity="WARNING", ip=ip, path=request.url.path)
        track_security_anomaly("booking_otp_fail", ip, threshold=5, window_seconds=300, ip=ip)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired verification code.")

    otp_row.used_at = now
    tail10 = input_digits[-10:]
    candidates = (
        await db.scalars(
            select(Booking)
            .where(func.regexp_replace(Booking.customer_phone, "[^0-9]", "", "g").endswith(tail10))
            .order_by(Booking.created_at.desc())
            .limit(20)
        )
    ).all()
    matched = [b for b in candidates if normalize_phone_digits(b.customer_phone) == input_digits]
    await db.commit()
    if not matched:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No booking found for this mobile number.")
    return [BookingReferenceSummaryOut.model_validate(b) for b in matched]


def _account_booking_scope(user: User) -> ColumnElement[bool]:
    owned = Booking.customer_id == user.id
    if not user.email_verified:
        return owned

    matching_guest = and_(
        Booking.customer_id.is_(None),
        func.lower(Booking.customer_email) == user.email.lower(),
    )
    return or_(owned, matching_guest)


def _allow_demo_phone_search(request: Request, client_ip: str) -> bool:
    settings = get_settings()
    loopback = {"localhost", "127.0.0.1", "::1"}
    return (
        settings.ENVIRONMENT == "development"
        and settings.DEMO_BOOKING_PHONE_LOOKUP
        and request.client is not None
        and request.client.host in loopback
        and request.url.hostname in loopback
        and client_ip in loopback
    )


@router.post("/history-by-phone", response_model=list[BookingReferenceSummaryOut])
async def search_booking_history(
    payload: BookingHistoryPhoneSearch,
    request: Request,
    current_user: User | None = Depends(get_optional_user),
    db: AsyncSession = Depends(get_db),
) -> list[BookingReferenceSummaryOut]:
    ip = get_client_ip(request)
    await rate_limiter.check(f"booking-history:ip:{ip}", limit=10, window_seconds=300)
    number = normalize_phone_digits(payload.customer_phone)
    if not 10 <= len(number) <= 15:
        raise HTTPException(status_code=422, detail="Enter the mobile number you used when booking.")
    await rate_limiter.check(f"booking-history:number:{hash_token(number)}", limit=6, window_seconds=300)

    phone_forms = [number]
    if len(number) == 12 and number.startswith("91"):
        phone_forms.extend([number[2:], f"0{number[2:]}"])
    stored_digits = func.regexp_replace(Booking.customer_phone, "[^0-9]", "", "g")
    query = select(Booking).where(stored_digits.in_(phone_forms))

    if not _allow_demo_phone_search(request, ip):
        scope = []
        if current_user is not None:
            scope.append(_account_booking_scope(current_user))
        # Current guest references carry 96 bits of randomness. Legacy references remain available through Track Booking.
        guest_references = [ref.upper() for ref in payload.saved_references if re.fullmatch(r"KGR-[0-9A-F]{24}", ref, re.IGNORECASE)]
        if guest_references:
            scope.append(Booking.booking_reference.in_(guest_references))
        if not scope:
            return []
        query = query.where(or_(*scope))

    rows = (await db.scalars(query.order_by(Booking.created_at.desc(), Booking.id.desc()).limit(20))).all()
    return [BookingReferenceSummaryOut.model_validate(booking) for booking in rows]


async def _email_booking_references(customer_email: str, booking_scope: ColumnElement[bool]) -> None:
    async with AsyncSessionLocal() as db:
        references = (await db.execute(
            select(Booking.booking_reference, Booking.travel_date)
            .where(booking_scope)
            .order_by(Booking.created_at.desc(), Booking.id.desc())
            .limit(5)
        )).all()
        if not references:
            return

        summary = "\n".join(f"{reference} — pickup {pickup:%d %b %Y}" for reference, pickup in references)
        await send_email(
            db,
            recipient_email=customer_email,
            subject="Your recent KGR Travels booking references",
            body_text=(
                "Here are the booking references for your most recent KGR Travels requests:\n\n"
                f"{summary}\n\n"
                "On the KGR Travels website, open Track Booking and enter a reference and this email address."
            ),
        )
        await db.commit()


@router.post("/recover-reference", status_code=status.HTTP_202_ACCEPTED)
async def recover_booking_reference(
    payload: BookingReferenceRecoveryRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(require_customer),
) -> dict[str, str]:
    email = current_user.email.lower()
    if not current_user.email_verified or payload.customer_email.lower() != email:
        raise HTTPException(status_code=403, detail="Use your verified account email to recover booking references.")

    if not get_settings().SMTP_HOST.strip():
        raise HTTPException(status_code=503, detail="Email recovery is unavailable. Call KGR Travels for help finding your booking.")

    await rate_limiter.check(f"booking-recovery:ip:{get_client_ip(request)}", limit=8, window_seconds=900)
    await rate_limiter.check(f"booking-recovery:email:{hash_token(email)}", limit=2, window_seconds=900)
    background_tasks.add_task(_email_booking_references, email, _account_booking_scope(current_user))
    return {"message": "If this email matches a booking, we'll send your recent references."}


@router.get("/my")
async def list_my_bookings(
    page: int = Query(default=1, ge=1, le=500),
    page_size: int = Query(default=20, ge=1, le=100),
    current_user: User = Depends(require_customer),
    db: AsyncSession = Depends(get_db),
) -> dict:
    booking_scope = _account_booking_scope(current_user)
    total = await db.scalar(select(func.count(Booking.id)).where(booking_scope))
    rows = (
        await db.scalars(
            select(Booking)
            .options(selectinload(Booking.vehicle), selectinload(Booking.driver), selectinload(Booking.status_history))
            .where(booking_scope)
            .order_by(Booking.created_at.desc(), Booking.id.desc())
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
        .where(Booking.id == booking_id, _account_booking_scope(current_user))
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
        .where(Booking.id == booking_id, _account_booking_scope(current_user))
        .with_for_update()
    )
    if not booking:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Reservation not found.")

    if booking.status not in {"pending", "confirmed", "assigned"}:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Reservations in '{booking.status}' state cannot be cancelled online.",
        )

    # Enforce cancellation policy window for already-confirmed/assigned bookings (India time)
    rule = await db.scalar(select(PricingRule).where(PricingRule.trip_type == booking.trip_type, PricingRule.is_active.is_(True)))
    if rule:
        window_hours = rule.cancellation_window_hours
    else:
        # No active rule for this trip type: use Settings → "Default Cancellation Window".
        sys_setting = await db.scalar(select(SiteSetting).where(SiteSetting.key == "system_settings"))
        window_hours = int((sys_setting.value if sys_setting else {}).get("default_cancellation_hours", 12))
    india_tz = timezone(timedelta(hours=5, minutes=30))
    pickup_dt = datetime.combine(booking.travel_date, booking.pickup_time, tzinfo=india_tz)
    if booking.status in {"confirmed", "assigned"} and (pickup_dt - datetime.now(india_tz)) < timedelta(hours=window_hours):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Confirmed charters cannot be cancelled within {window_hours} hours of departure. Please contact concierge.",
        )

    prev_status = booking.status
    booking.status = "cancelled"
    booking.cancellation_reason = payload.reason
    await refresh_driver_status(db, booking.driver_id)
    db.add(
        BookingStatusHistory(
            booking_id=booking.id,
            from_status=prev_status,
            to_status="cancelled",
            changed_by_id=current_user.id,
            note=f"Cancelled by client: {payload.reason}"[:300],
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
