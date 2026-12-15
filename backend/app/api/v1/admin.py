from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any, Optional
from uuid import UUID

import pyotp
from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile, status
from sqlalchemy import func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import require_admin, require_admin_reauth, require_super_admin
from app.core.logging import log_security_event
from app.core.security import encrypt_mfa_secret, generate_mfa_recovery_codes, generate_totp_secret, hash_password
from app.db.session import get_db
from app.models import (
    AuditLog,
    Booking,
    BookingStatusHistory,
    Destination,
    Driver,
    Notification,
    PricingRule,
    Review,
    SiteSetting,
    User,
    UserSession,
    Vehicle,
)
from app.schemas.admin import (
    AdminBookingStatusRequest,
    AdminBookingUpdateRequest,
    AdminCreateRequest,
    AdminUpdateRequest,
    AuditLogOut,
    ContactSettingsUpdateRequest,
    ContentSettingsUpdateRequest,
    CustomerStatusUpdateRequest,
    DestinationUpsertRequest,
    DriverOut,
    DriverUpsertRequest,
    NotificationOut,
    PricingRuleOut,
    PricingRuleUpdateRequest,
    ReviewModerateRequest,
    SystemSettingsUpdateRequest,
    VehicleUpsertRequest,
)
from app.schemas.auth import UserPublic
from app.schemas.booking import BookingOut, BookingStatus, DestinationOut, ReviewOut, VehicleOut
from app.services.audit import log_audit, notify
from app.services.email import send_email
from app.services.fleet import ACTIVE_TRIP_STATUSES, refresh_driver_status
from app.services.messaging import send_booking_status_whatsapp
from app.services.pricing import ALLOWED_STATUS_TRANSITIONS
from app.services.storage import save_validated_image

router = APIRouter(prefix="/admin", tags=["Administration"])


# ---------------------------------------------------------------------------
# 1. Dashboard Analytics
# ---------------------------------------------------------------------------
@router.get("/analytics")
async def get_analytics(
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    total_bookings = await db.scalar(select(func.count(Booking.id))) or 0
    pending_bookings = await db.scalar(select(func.count(Booking.id)).where(Booking.status == "pending")) or 0
    active_trips = await db.scalar(
        select(func.count(Booking.id)).where(Booking.status.in_(["confirmed", "assigned", "in_progress"]))
    ) or 0
    completed_revenue = await db.scalar(
        select(func.coalesce(func.sum(Booking.quoted_price), Decimal("0.00"))).where(
            Booking.status.in_(["confirmed", "assigned", "in_progress", "completed"])
        )
    )
    total_customers = await db.scalar(select(func.count(User.id)).where(User.role == "customer")) or 0
    available_vehicles = await db.scalar(select(func.count(Vehicle.id)).where(Vehicle.is_available.is_(True))) or 0
    available_drivers = await db.scalar(select(func.count(Driver.id)).where(Driver.status == "available")) or 0
    unread_notifications = await db.scalar(
        select(func.count(Notification.id)).where(Notification.recipient_role == "admin", Notification.is_read.is_(False))
    ) or 0

    status_rows = (
        await db.execute(select(Booking.status, func.count(Booking.id)).group_by(Booking.status))
    ).all()
    status_breakdown = {row[0]: row[1] for row in status_rows}

    return {
        "total_bookings": total_bookings,
        "pending_bookings": pending_bookings,
        "active_trips": active_trips,
        "projected_revenue": str(completed_revenue or Decimal("0.00")),
        "total_customers": total_customers,
        "available_vehicles": available_vehicles,
        "available_drivers": available_drivers,
        "unread_notifications": unread_notifications,
        "status_breakdown": status_breakdown,
    }


# ---------------------------------------------------------------------------
# 2. Booking Management
# ---------------------------------------------------------------------------
@router.get("/bookings")
async def admin_list_bookings(
    status_filter: Optional[BookingStatus] = Query(default=None, alias="status"),
    search: str = Query(default="", max_length=255),
    travel_date: date | None = Query(default=None),
    page: int = Query(default=1, ge=1, le=500),
    page_size: int = Query(default=25, ge=1, le=100),
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    filters = []
    if status_filter:
        filters.append(Booking.status == status_filter)
    if travel_date is not None:
        filters.append(Booking.travel_date == travel_date)

    term = search.strip()
    if term:
        matches = [
            column.icontains(term, autoescape=True)
            for column in (
                Booking.booking_reference, Booking.customer_name, Booking.customer_email,
                Booking.customer_phone, Booking.pickup_location, Booking.destination_text,
            )
        ]
        matches.append(Booking.vehicle.has(Vehicle.name.icontains(term, autoescape=True)))
        digits = term.translate(str.maketrans("", "", "+- ()\t"))
        if digits.isascii() and digits.isdecimal():
            matches.append(func.regexp_replace(Booking.customer_phone, "[^0-9]", "", "g").contains(digits))
        filters.append(or_(*matches))

    stmt = select(Booking).where(*filters).options(
        selectinload(Booking.vehicle), selectinload(Booking.driver), selectinload(Booking.status_history)
    )
    count_stmt = select(func.count(Booking.id)).where(*filters)
    total = await db.scalar(count_stmt) or 0
    rows = (
        await db.scalars(stmt.order_by(Booking.created_at.desc()).offset((page - 1) * page_size).limit(page_size))
    ).all()
    return {
        "items": [BookingOut.model_validate(b) for b in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.patch("/bookings/{booking_id}/status", response_model=BookingOut)
async def admin_update_booking_status(
    booking_id: UUID,
    payload: AdminBookingStatusRequest,
    request: Request,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> BookingOut:
    booking = await db.scalar(
        select(Booking)
        .options(selectinload(Booking.vehicle), selectinload(Booking.driver), selectinload(Booking.status_history))
        .where(Booking.id == booking_id)
        .with_for_update()
    )
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found.")

    allowed = ALLOWED_STATUS_TRANSITIONS.get(booking.status, set())
    if payload.status != booking.status and payload.status not in allowed:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot transition booking from '{booking.status}' to '{payload.status}'.",
        )

    if payload.vehicle_id:
        veh = await db.scalar(select(Vehicle).where(Vehicle.id == payload.vehicle_id))
        if not veh:
            raise HTTPException(status_code=404, detail="Assigned vehicle not found.")
        booking.vehicle_id = veh.id

    previous_driver_id = booking.driver_id
    if payload.driver_id:
        drv = await db.scalar(select(Driver).where(Driver.id == payload.driver_id))
        if not drv:
            raise HTTPException(status_code=404, detail="Assigned chauffeur not found.")
        booking.driver_id = drv.id

    if payload.status == "assigned" and not booking.driver_id:
        raise HTTPException(status_code=400, detail="Assign a chauffeur before marking status as assigned.")

    if payload.status == "rejected":
        booking.rejection_reason = payload.reason or "Fleet unavailable for requested window."
    elif payload.status == "cancelled":
        booking.cancellation_reason = payload.reason or "Cancelled by concierge administration."

    prev = booking.status
    booking.status = payload.status
    # Mark the driver busy or free again, including on cancel/reject and when the driver changed.
    await refresh_driver_status(db, previous_driver_id, booking.driver_id)
    db.add(
        BookingStatusHistory(
            booking_id=booking.id,
            from_status=prev,
            to_status=payload.status,
            changed_by_id=admin.id,
            note=payload.note or payload.reason or f"Status updated to {payload.status} by concierge.",
        )
    )

    if booking.customer_id:
        await notify(
            db,
            recipient_role="customer",
            recipient_user_id=booking.customer_id,
            title=f"Reservation {booking.booking_reference}: {payload.status.replace('_', ' ').title()}",
            message=payload.note or f"Your charter status is now {payload.status.replace('_', ' ')}.",
            category="booking",
            related_booking_id=booking.id,
        )

    await send_email(
        db,
        recipient_email=booking.customer_email,
        subject=f"KGR Travels Booking {booking.booking_reference} — {payload.status.replace('_', ' ').title()}",
        body_text=(
            f"Dear {booking.customer_name},\n\n"
            f"Your reservation {booking.booking_reference} has been updated to: {payload.status.upper()}.\n"
            f"{('Note: ' + (payload.note or payload.reason)) if (payload.note or payload.reason) else ''}\n"
        ),
    )

    await log_audit(
        db,
        action="BOOKING_STATUS_UPDATED",
        resource_type="booking",
        resource_id=str(booking.id),
        actor_id=admin.id,
        actor_email=admin.email,
        request=request,
        details={"from": prev, "to": payload.status, "driver_id": str(payload.driver_id) if payload.driver_id else None},
    )
    await db.commit()
    updated = await db.scalar(
        select(Booking)
        .options(selectinload(Booking.vehicle), selectinload(Booking.driver), selectinload(Booking.status_history))
        .where(Booking.id == booking.id)
        # The session keeps objects after commit; without this the old driver/vehicle would be reused.
        .execution_options(populate_existing=True)
    )
    if updated:
        await send_booking_status_whatsapp(
            customer_phone=updated.customer_phone,
            customer_name=updated.customer_name,
            booking_reference=updated.booking_reference,
            status_label=updated.status.replace("_", " ").title(),
            pickup_location=updated.pickup_location,
            destination_text=updated.destination_text,
            travel_date=updated.travel_date.isoformat(),
            pickup_time=updated.pickup_time.strftime("%H:%M"),
            vehicle_name=updated.vehicle.name if updated.vehicle else "Cab",
            driver_name=updated.driver.full_name if updated.driver else None,
            driver_phone=updated.driver.phone if updated.driver else None,
        )
    return BookingOut.model_validate(updated)


@router.put("/bookings/{booking_id}", response_model=BookingOut)
async def admin_update_booking_details(
    booking_id: UUID,
    payload: AdminBookingUpdateRequest,
    request: Request,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> BookingOut:
    booking = await db.scalar(
        select(Booking)
        .options(selectinload(Booking.vehicle), selectinload(Booking.driver), selectinload(Booking.status_history))
        .where(Booking.id == booking_id)
        .with_for_update()
    )
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found.")

    if payload.vehicle_id is not None:
        veh = await db.scalar(select(Vehicle).where(Vehicle.id == payload.vehicle_id))
        if not veh:
            raise HTTPException(status_code=404, detail="Selected vehicle not found.")
        booking.vehicle_id = veh.id

    previous_driver_id = booking.driver_id
    if "driver_id" in payload.model_fields_set:
        # An explicit null ("Unassigned" in the admin form) removes the driver.
        if payload.driver_id is None:
            booking.driver_id = None
        else:
            drv = await db.scalar(select(Driver).where(Driver.id == payload.driver_id))
            if not drv:
                raise HTTPException(status_code=404, detail="Selected driver not found.")
            booking.driver_id = drv.id

    old_status = booking.status
    if payload.status and payload.status != old_status:
        allowed = ALLOWED_STATUS_TRANSITIONS.get(old_status, set())
        if payload.status not in allowed:
            raise HTTPException(
                status_code=400,
                detail=f"Cannot transition booking from '{old_status}' to '{payload.status}'.",
            )
    target_status = payload.status or old_status
    if target_status == "assigned" and not booking.driver_id:
        raise HTTPException(status_code=400, detail="Assign a chauffeur before marking status as assigned.")

    data = payload.model_dump(exclude_unset=True, exclude={"note", "vehicle_id", "driver_id"})
    # An explicit null for a required column (status, passengers, ...) would fail in the database with a 500.
    data = {k: v for k, v in data.items() if v is not None or Booking.__table__.c[k].nullable}
    if target_status != old_status and target_status == "cancelled" and not booking.cancellation_reason:
        booking.cancellation_reason = payload.note or "Cancelled by KGR Travels."
    elif target_status != old_status and target_status == "rejected" and not booking.rejection_reason:
        booking.rejection_reason = payload.note or "Cab not available for the requested time."
    if "customer_email" in data and data["customer_email"] is not None:
        data["customer_email"] = str(data["customer_email"]).lower()
    for field_name, val in data.items():
        setattr(booking, field_name, val)

    await refresh_driver_status(db, previous_driver_id, booking.driver_id)

    target_veh = await db.scalar(select(Vehicle).where(Vehicle.id == booking.vehicle_id))
    if target_veh and booking.passengers > target_veh.passenger_capacity:
        raise HTTPException(
            status_code=400,
            detail=f"{target_veh.name} accommodates at most {target_veh.passenger_capacity} passengers.",
        )

    if payload.status and payload.status != old_status:
        db.add(
            BookingStatusHistory(
                booking_id=booking.id,
                from_status=old_status,
                to_status=payload.status,
                changed_by_id=admin.id,
                note=payload.note or "Booking details updated by admin.",
            )
        )
    elif payload.note:
        db.add(
            BookingStatusHistory(
                booking_id=booking.id,
                from_status=booking.status,
                to_status=booking.status,
                changed_by_id=admin.id,
                note=payload.note,
            )
        )

    await log_audit(
        db,
        action="BOOKING_EDITED",
        resource_type="booking",
        resource_id=str(booking.id),
        actor_id=admin.id,
        actor_email=admin.email,
        request=request,
        details={"updated_fields": list(payload.model_dump(exclude_unset=True).keys())},
    )
    await db.commit()

    updated = await db.scalar(
        select(Booking)
        .options(selectinload(Booking.vehicle), selectinload(Booking.driver), selectinload(Booking.status_history))
        .where(Booking.id == booking.id)
        # The session keeps objects after commit; without this the old driver/vehicle would be reused.
        .execution_options(populate_existing=True)
    )
    if updated and ((payload.status and payload.status != old_status) or booking.driver_id != previous_driver_id):
        await send_booking_status_whatsapp(
            customer_phone=updated.customer_phone,
            customer_name=updated.customer_name,
            booking_reference=updated.booking_reference,
            status_label=updated.status.replace("_", " ").title(),
            pickup_location=updated.pickup_location,
            destination_text=updated.destination_text,
            travel_date=updated.travel_date.isoformat(),
            pickup_time=updated.pickup_time.strftime("%H:%M"),
            vehicle_name=updated.vehicle.name if updated.vehicle else "Cab",
            driver_name=updated.driver.full_name if updated.driver else None,
            driver_phone=updated.driver.phone if updated.driver else None,
        )
    return BookingOut.model_validate(updated)


# ---------------------------------------------------------------------------
# 3. Customer Management
# ---------------------------------------------------------------------------
@router.get("/customers")
async def admin_list_customers(
    page: int = Query(default=1, ge=1, le=500),
    page_size: int = Query(default=25, ge=1, le=100),
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    total = await db.scalar(select(func.count(User.id)).where(User.role == "customer")) or 0
    rows = (
        await db.scalars(
            select(User)
            .where(User.role == "customer")
            .order_by(User.created_at.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    ).all()
    return {"items": [UserPublic.model_validate(u) for u in rows], "total": total, "page": page, "page_size": page_size}


@router.patch("/customers/{customer_id}", response_model=UserPublic)
async def admin_update_customer(
    customer_id: UUID,
    payload: CustomerStatusUpdateRequest,
    request: Request,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> UserPublic:
    cust = await db.scalar(select(User).where(User.id == customer_id, User.role == "customer"))
    if not cust:
        raise HTTPException(status_code=404, detail="Customer not found.")
    cust.is_active = payload.is_active
    await log_audit(
        db,
        action="CUSTOMER_STATUS_UPDATED",
        resource_type="user",
        resource_id=str(cust.id),
        actor_id=admin.id,
        actor_email=admin.email,
        request=request,
        details={"is_active": payload.is_active},
    )
    await db.commit()
    await db.refresh(cust)
    return UserPublic.model_validate(cust)


@router.delete("/customers/{customer_id}")
async def admin_delete_customer(
    customer_id: UUID,
    request: Request,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    cust = await db.scalar(select(User).where(User.id == customer_id, User.role == "customer"))
    if not cust:
        raise HTTPException(status_code=404, detail="Customer not found.")
    cust_email = cust.email
    await db.delete(cust)
    await log_audit(
        db,
        action="CUSTOMER_DELETED",
        resource_type="user",
        resource_id=str(customer_id),
        actor_id=admin.id,
        actor_email=admin.email,
        request=request,
        details={"email": cust_email},
    )
    await db.commit()
    return {"message": "Customer removed."}


# ---------------------------------------------------------------------------
# 4. Vehicle Management
# ---------------------------------------------------------------------------
@router.get("/vehicles", response_model=list[VehicleOut])
async def admin_list_vehicles(admin: User = Depends(require_admin), db: AsyncSession = Depends(get_db)) -> list[VehicleOut]:
    rows = (await db.scalars(select(Vehicle).order_by(Vehicle.sort_order, Vehicle.name))).all()
    return [VehicleOut.model_validate(v) for v in rows]


@router.post("/vehicles", response_model=VehicleOut, status_code=status.HTTP_201_CREATED)
async def admin_create_vehicle(
    payload: VehicleUpsertRequest,
    request: Request,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> VehicleOut:
    exists = await db.scalar(select(Vehicle).where(Vehicle.slug == payload.slug))
    if exists:
        raise HTTPException(status_code=409, detail="A car with this name already exists. Use a different name or edit the existing car.")
    v = Vehicle(**payload.model_dump())
    db.add(v)
    await db.flush()
    await log_audit(
        db, action="VEHICLE_CREATED", resource_type="vehicle", resource_id=str(v.id),
        actor_id=admin.id, actor_email=admin.email, request=request, details={"name": v.name},
    )
    await db.commit()
    await db.refresh(v)
    return VehicleOut.model_validate(v)


@router.put("/vehicles/{vehicle_id}", response_model=VehicleOut)
async def admin_update_vehicle(
    vehicle_id: UUID,
    payload: VehicleUpsertRequest,
    request: Request,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> VehicleOut:
    v = await db.scalar(select(Vehicle).where(Vehicle.id == vehicle_id))
    if not v:
        raise HTTPException(status_code=404, detail="Vehicle not found.")
    dup = await db.scalar(select(Vehicle).where(Vehicle.slug == payload.slug, Vehicle.id != vehicle_id))
    if dup:
        raise HTTPException(status_code=409, detail="A car with this name already exists. Use a different name or edit the existing car.")
    pricing_fields = {"ac_surcharge", "osrm_per_km_rate"}
    price_changes = {}
    for key, value in payload.model_dump().items():
        if key in pricing_fields:
            # Older admin clients and availability toggles can omit these fields.
            if key not in payload.model_fields_set:
                continue
            previous = getattr(v, key)
            if previous != value:
                price_changes[key] = {"from": str(previous) if previous is not None else None, "to": str(value) if value is not None else None}
        setattr(v, key, value)
    await log_audit(
        db, action="VEHICLE_UPDATED", resource_type="vehicle", resource_id=str(v.id),
        actor_id=admin.id, actor_email=admin.email, request=request, details=price_changes,
    )
    await db.commit()
    await db.refresh(v)
    return VehicleOut.model_validate(v)


@router.delete("/vehicles/{vehicle_id}")
async def admin_delete_vehicle(
    vehicle_id: UUID,
    request: Request,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    v = await db.scalar(select(Vehicle).where(Vehicle.id == vehicle_id))
    if not v:
        raise HTTPException(status_code=404, detail="Vehicle not found.")
    linked = await db.scalar(select(func.count(Booking.id)).where(Booking.vehicle_id == vehicle_id))
    if linked:
        raise HTTPException(status_code=400, detail="Cannot delete vehicle with existing reservations. Mark unavailable instead.")
    await db.delete(v)
    await log_audit(
        db, action="VEHICLE_DELETED", resource_type="vehicle", resource_id=str(vehicle_id),
        actor_id=admin.id, actor_email=admin.email, request=request,
    )
    await db.commit()
    return {"message": "Vehicle removed."}


# ---------------------------------------------------------------------------
# 5. Driver Management
# ---------------------------------------------------------------------------
@router.get("/drivers", response_model=list[DriverOut])
async def admin_list_drivers(admin: User = Depends(require_admin), db: AsyncSession = Depends(get_db)) -> list[DriverOut]:
    rows = (await db.scalars(select(Driver).order_by(Driver.full_name))).all()
    return [DriverOut.model_validate(d) for d in rows]


@router.post("/drivers", response_model=DriverOut, status_code=status.HTTP_201_CREATED)
async def admin_create_driver(
    payload: DriverUpsertRequest,
    request: Request,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> DriverOut:
    exists = await db.scalar(select(Driver).where(Driver.license_number == payload.license_number))
    if exists:
        raise HTTPException(status_code=409, detail="License number already registered.")
    d = Driver(**payload.model_dump())
    db.add(d)
    await db.flush()
    await log_audit(
        db, action="DRIVER_CREATED", resource_type="driver", resource_id=str(d.id),
        actor_id=admin.id, actor_email=admin.email, request=request,
    )
    await db.commit()
    await db.refresh(d)
    return DriverOut.model_validate(d)


@router.put("/drivers/{driver_id}", response_model=DriverOut)
async def admin_update_driver(
    driver_id: UUID,
    payload: DriverUpsertRequest,
    request: Request,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> DriverOut:
    d = await db.scalar(select(Driver).where(Driver.id == driver_id))
    if not d:
        raise HTTPException(status_code=404, detail="Chauffeur not found.")
    dup = await db.scalar(
        select(Driver).where(Driver.license_number == payload.license_number, Driver.id != driver_id)
    )
    if dup:
        raise HTTPException(status_code=409, detail="License number already registered.")
    for k, val in payload.model_dump().items():
        setattr(d, k, val)
    await log_audit(
        db, action="DRIVER_UPDATED", resource_type="driver", resource_id=str(d.id),
        actor_id=admin.id, actor_email=admin.email, request=request,
    )
    await db.commit()
    await db.refresh(d)
    return DriverOut.model_validate(d)


@router.delete("/drivers/{driver_id}")
async def admin_delete_driver(
    driver_id: UUID,
    request: Request,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    d = await db.scalar(select(Driver).where(Driver.id == driver_id))
    if not d:
        raise HTTPException(status_code=404, detail="Chauffeur not found.")
    active = await db.scalar(
        select(func.count(Booking.id)).where(Booking.driver_id == driver_id, Booking.status.in_(ACTIVE_TRIP_STATUSES))
    )
    if active:
        # Deleting would silently leave an assigned booking with no driver (driver_id is SET NULL).
        raise HTTPException(
            status_code=409,
            detail=f"{d.full_name} is assigned to {active} active booking(s). Reassign or finish them first.",
        )
    await db.delete(d)
    await log_audit(
        db, action="DRIVER_DELETED", resource_type="driver", resource_id=str(driver_id),
        actor_id=admin.id, actor_email=admin.email, request=request,
    )
    await db.commit()
    return {"message": "Chauffeur removed."}


# ---------------------------------------------------------------------------
# 6. Destination Management
# ---------------------------------------------------------------------------
@router.get("/destinations", response_model=list[DestinationOut])
async def admin_list_destinations(admin: User = Depends(require_admin), db: AsyncSession = Depends(get_db)) -> list[DestinationOut]:
    rows = (await db.scalars(select(Destination).order_by(Destination.sort_order))).all()
    return [DestinationOut.model_validate(d) for d in rows]


@router.post("/destinations", response_model=DestinationOut, status_code=status.HTTP_201_CREATED)
async def admin_create_destination(
    payload: DestinationUpsertRequest,
    request: Request,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> DestinationOut:
    exists = await db.scalar(select(Destination).where(Destination.slug == payload.slug))
    if exists:
        raise HTTPException(status_code=409, detail="A route with this name already exists. Use a different name or edit the existing route.")
    dest = Destination(**payload.model_dump())
    db.add(dest)
    await db.flush()
    await log_audit(
        db, action="DESTINATION_CREATED", resource_type="destination", resource_id=str(dest.id),
        actor_id=admin.id, actor_email=admin.email, request=request,
    )
    await db.commit()
    await db.refresh(dest)
    return DestinationOut.model_validate(dest)


@router.put("/destinations/{destination_id}", response_model=DestinationOut)
async def admin_update_destination(
    destination_id: UUID,
    payload: DestinationUpsertRequest,
    request: Request,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> DestinationOut:
    dest = await db.scalar(select(Destination).where(Destination.id == destination_id))
    if not dest:
        raise HTTPException(status_code=404, detail="Destination not found.")
    dup = await db.scalar(select(Destination).where(Destination.slug == payload.slug, Destination.id != destination_id))
    if dup:
        raise HTTPException(status_code=409, detail="A route with this name already exists. Use a different name or edit the existing route.")
    for k, val in payload.model_dump().items():
        setattr(dest, k, val)
    await log_audit(
        db, action="DESTINATION_UPDATED", resource_type="destination", resource_id=str(dest.id),
        actor_id=admin.id, actor_email=admin.email, request=request,
    )
    await db.commit()
    await db.refresh(dest)
    return DestinationOut.model_validate(dest)


@router.delete("/destinations/{destination_id}")
async def admin_delete_destination(
    destination_id: UUID,
    request: Request,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    dest = await db.scalar(select(Destination).where(Destination.id == destination_id))
    if not dest:
        raise HTTPException(status_code=404, detail="Destination not found.")
    await db.delete(dest)
    await log_audit(
        db, action="DESTINATION_DELETED", resource_type="destination", resource_id=str(destination_id),
        actor_id=admin.id, actor_email=admin.email, request=request,
    )
    await db.commit()
    return {"message": "Destination removed."}


# ---------------------------------------------------------------------------
# 7. Pricing Management (Requires Admin Re-authentication)
# ---------------------------------------------------------------------------
@router.get("/pricing", response_model=list[PricingRuleOut])
async def admin_list_pricing(admin: User = Depends(require_admin), db: AsyncSession = Depends(get_db)) -> list[PricingRuleOut]:
    rows = (await db.scalars(select(PricingRule).order_by(PricingRule.trip_type))).all()
    return [PricingRuleOut.model_validate(r) for r in rows]


@router.put("/pricing/{rule_id}", response_model=PricingRuleOut)
async def admin_update_pricing(
    rule_id: UUID,
    payload: PricingRuleUpdateRequest,
    request: Request,
    admin: User = Depends(require_admin_reauth),
    db: AsyncSession = Depends(get_db),
) -> PricingRuleOut:
    rule = await db.scalar(select(PricingRule).where(PricingRule.id == rule_id))
    if not rule:
        raise HTTPException(status_code=404, detail="Pricing rule not found.")
    for k, val in payload.model_dump().items():
        setattr(rule, k, val)
    await log_audit(
        db, action="PRICING_UPDATED", resource_type="pricing_rule", resource_id=str(rule.id),
        actor_id=admin.id, actor_email=admin.email, request=request, details={"multiplier": str(payload.multiplier)},
    )
    await db.commit()
    await db.refresh(rule)
    return PricingRuleOut.model_validate(rule)


# ---------------------------------------------------------------------------
# 8. Reviews Management
# ---------------------------------------------------------------------------
@router.get("/reviews", response_model=list[ReviewOut])
async def admin_list_reviews(admin: User = Depends(require_admin), db: AsyncSession = Depends(get_db)) -> list[ReviewOut]:
    rows = (await db.scalars(select(Review).order_by(Review.created_at.desc()))).all()
    return [ReviewOut.model_validate(r) for r in rows]


@router.patch("/reviews/{review_id}", response_model=ReviewOut)
async def admin_moderate_review(
    review_id: UUID,
    payload: ReviewModerateRequest,
    request: Request,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> ReviewOut:
    rev = await db.scalar(select(Review).where(Review.id == review_id))
    if not rev:
        raise HTTPException(status_code=404, detail="Review not found.")
    rev.is_published = payload.is_published
    await log_audit(
        db, action="REVIEW_MODERATED", resource_type="review", resource_id=str(rev.id),
        actor_id=admin.id, actor_email=admin.email, request=request, details={"is_published": payload.is_published},
    )
    await db.commit()
    await db.refresh(rev)
    return ReviewOut.model_validate(rev)


@router.delete("/reviews/{review_id}")
async def admin_delete_review(
    review_id: UUID,
    request: Request,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    rev = await db.scalar(select(Review).where(Review.id == review_id))
    if not rev:
        raise HTTPException(status_code=404, detail="Review not found.")
    await db.delete(rev)
    await log_audit(
        db, action="REVIEW_DELETED", resource_type="review", resource_id=str(review_id),
        actor_id=admin.id, actor_email=admin.email, request=request,
    )
    await db.commit()
    return {"message": "Review removed."}


# ---------------------------------------------------------------------------
# 9. Contact Information Management
# ---------------------------------------------------------------------------
@router.get("/contact")
async def admin_get_contact(admin: User = Depends(require_admin), db: AsyncSession = Depends(get_db)) -> dict[str, Any]:
    s = await db.scalar(select(SiteSetting).where(SiteSetting.key == "contact_info"))
    return s.value if s else {}


@router.put("/contact")
async def admin_update_contact(
    payload: ContactSettingsUpdateRequest,
    request: Request,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    s = await db.scalar(select(SiteSetting).where(SiteSetting.key == "contact_info"))
    if not s:
        s = SiteSetting(key="contact_info", category="contact", value=payload.model_dump(), updated_by=admin.id)
        db.add(s)
    else:
        s.value = payload.model_dump()
        s.updated_by = admin.id
    await log_audit(
        db, action="CONTACT_SETTINGS_UPDATED", resource_type="site_setting", resource_id="contact_info",
        actor_id=admin.id, actor_email=admin.email, request=request,
    )
    await db.commit()
    return s.value


# ---------------------------------------------------------------------------
# 10. Website Content Management
# ---------------------------------------------------------------------------
@router.get("/content")
async def admin_get_content(admin: User = Depends(require_admin), db: AsyncSession = Depends(get_db)) -> dict[str, Any]:
    s = await db.scalar(select(SiteSetting).where(SiteSetting.key == "homepage_content"))
    return s.value if s else {}


@router.put("/content")
async def admin_update_content(
    payload: ContentSettingsUpdateRequest,
    request: Request,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    s = await db.scalar(select(SiteSetting).where(SiteSetting.key == "homepage_content"))
    if not s:
        s = SiteSetting(key="homepage_content", category="content", value=payload.model_dump(), updated_by=admin.id)
        db.add(s)
    else:
        s.value = payload.model_dump()
        s.updated_by = admin.id
    await log_audit(
        db, action="CONTENT_SETTINGS_UPDATED", resource_type="site_setting", resource_id="homepage_content",
        actor_id=admin.id, actor_email=admin.email, request=request,
    )
    await db.commit()
    return s.value


# ---------------------------------------------------------------------------
# 11. Notification Management
# ---------------------------------------------------------------------------
@router.get("/notifications", response_model=list[NotificationOut])
async def admin_list_notifications(
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> list[NotificationOut]:
    rows = (
        await db.scalars(
            select(Notification).where(Notification.recipient_role == "admin").order_by(Notification.created_at.desc()).limit(60)
        )
    ).all()
    return [NotificationOut.model_validate(n) for n in rows]


@router.post("/notifications/{notification_id}/read")
async def admin_mark_notification_read(
    notification_id: UUID,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    n = await db.scalar(
        select(Notification).where(Notification.id == notification_id, Notification.recipient_role == "admin")
    )
    if not n:
        raise HTTPException(status_code=404, detail="Notification not found.")
    n.is_read = True
    await db.commit()
    return {"message": "Marked as read."}


# ---------------------------------------------------------------------------
# 12. Audit Log Management
# ---------------------------------------------------------------------------
@router.get("/audit-logs")
async def admin_list_audit_logs(
    page: int = Query(default=1, ge=1, le=500),
    page_size: int = Query(default=40, ge=1, le=100),
    action: Optional[str] = Query(default=None),
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    stmt = select(AuditLog)
    count_stmt = select(func.count(AuditLog.id))
    if action:
        stmt = stmt.where(AuditLog.action == action)
        count_stmt = count_stmt.where(AuditLog.action == action)
    total = await db.scalar(count_stmt) or 0
    rows = (
        await db.scalars(stmt.order_by(AuditLog.created_at.desc()).offset((page - 1) * page_size).limit(page_size))
    ).all()
    return {"items": [AuditLogOut.model_validate(r) for r in rows], "total": total, "page": page, "page_size": page_size}


# ---------------------------------------------------------------------------
# 13. Admin Account Management (Super Admin + Re-authentication Required)
# ---------------------------------------------------------------------------
@router.get("/admins", response_model=list[UserPublic])
async def admin_list_admins(
    admin: User = Depends(require_super_admin),
    db: AsyncSession = Depends(get_db),
) -> list[UserPublic]:
    rows = (
        await db.scalars(select(User).where(User.role.in_(["admin", "super_admin"])).order_by(User.created_at))
    ).all()
    return [UserPublic.model_validate(u) for u in rows]


@router.post("/admins", status_code=status.HTTP_201_CREATED)
async def admin_create_admin(
    payload: AdminCreateRequest,
    request: Request,
    admin: User = Depends(require_super_admin),
    _reauth: User = Depends(require_admin_reauth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    email = payload.email.lower()
    if await db.scalar(select(User).where(User.email == email)):
        raise HTTPException(status_code=409, detail="Email already exists.")

    totp_secret = generate_totp_secret()
    plain_codes, recovery_json = generate_mfa_recovery_codes()
    new_admin = User(
        email=email,
        full_name=payload.full_name,
        phone=payload.phone,
        password_hash=hash_password(payload.password),
        role=payload.role,
        is_active=True,
        email_verified=True,
        mfa_enabled=True,
        mfa_secret_encrypted=encrypt_mfa_secret(totp_secret),
        mfa_recovery_hashes=recovery_json,
    )
    db.add(new_admin)
    await db.flush()
    await log_audit(
        db,
        action="ADMIN_ACCOUNT_CREATED",
        resource_type="user",
        resource_id=str(new_admin.id),
        actor_id=admin.id,
        actor_email=admin.email,
        request=request,
        details={"new_admin_email": email, "role": payload.role},
    )
    await db.commit()
    await db.refresh(new_admin)
    totp_uri = pyotp.TOTP(totp_secret).provisioning_uri(name=email, issuer_name="KGR Travels")
    return {
        "admin": UserPublic.model_validate(new_admin),
        "totp_provisioning_uri": totp_uri,
        "recovery_codes": plain_codes,
    }


@router.patch("/admins/{target_id}", response_model=UserPublic)
async def admin_update_admin(
    target_id: UUID,
    payload: AdminUpdateRequest,
    request: Request,
    admin: User = Depends(require_super_admin),
    _reauth: User = Depends(require_admin_reauth),
    db: AsyncSession = Depends(get_db),
) -> UserPublic:
    if target_id == admin.id and payload.is_active is False:
        raise HTTPException(status_code=400, detail="You cannot deactivate your own super-admin account.")
    if target_id == admin.id and payload.role is not None and payload.role != "super_admin":
        raise HTTPException(status_code=400, detail="You cannot demote your own super-admin role.")
    target = await db.scalar(select(User).where(User.id == target_id, User.role.in_(["admin", "super_admin"])))
    if not target:
        raise HTTPException(status_code=404, detail="Admin account not found.")
    role_changed = payload.role is not None and payload.role != target.role
    demoting = role_changed and payload.role != "super_admin"
    if target.role == "super_admin" and (payload.is_active is False or demoting):
        active_super_admins = await db.scalar(
            select(func.count(User.id)).where(User.role == "super_admin", User.is_active.is_(True))
        ) or 0
        if active_super_admins <= 1:
            raise HTTPException(
                status_code=400,
                detail="Cannot deactivate or demote the last active super administrator.",
            )
    if payload.role is not None:
        target.role = payload.role
    if payload.is_active is not None:
        target.is_active = payload.is_active
    if payload.is_active is False or role_changed:
        now = datetime.now(timezone.utc)
        await db.execute(
            update(UserSession)
            .where(UserSession.user_id == target.id, UserSession.revoked_at.is_(None))
            .values(revoked_at=now)
        )
    await log_audit(
        db,
        action="ADMIN_ACCOUNT_UPDATED",
        resource_type="user",
        resource_id=str(target.id),
        actor_id=admin.id,
        actor_email=admin.email,
        request=request,
        details=payload.model_dump(exclude_none=True),
    )
    await db.commit()
    await db.refresh(target)
    return UserPublic.model_validate(target)


@router.post("/admins/{target_id}/reset-mfa")
async def admin_reset_target_mfa(
    target_id: UUID,
    request: Request,
    admin: User = Depends(require_super_admin),
    _reauth: User = Depends(require_admin_reauth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    target = await db.scalar(select(User).where(User.id == target_id, User.role.in_(["admin", "super_admin"])))
    if not target:
        raise HTTPException(status_code=404, detail="Admin account not found.")
    new_secret = generate_totp_secret()
    plain_codes, recovery_json = generate_mfa_recovery_codes()
    now = datetime.now(timezone.utc)
    target.mfa_enabled = True
    target.mfa_secret_encrypted = encrypt_mfa_secret(new_secret)
    target.mfa_last_timestep = None
    target.mfa_recovery_hashes = recovery_json
    await db.execute(
        update(UserSession)
        .where(UserSession.user_id == target.id, UserSession.revoked_at.is_(None))
        .values(revoked_at=now)
    )
    log_security_event(
        "ADMIN_MFA_RESET",
        severity="WARNING",
        user_id=str(target.id),
        email=target.email,
        path=request.url.path,
        details={"reset_by": str(admin.id)},
    )
    await log_audit(
        db,
        action="ADMIN_MFA_RESET",
        resource_type="user",
        resource_id=str(target.id),
        actor_id=admin.id,
        actor_email=admin.email,
        request=request,
        details={"target_email": target.email},
    )
    await db.commit()
    return {
        "totp_provisioning_uri": pyotp.TOTP(new_secret).provisioning_uri(name=target.email, issuer_name="KGR Travels"),
        "recovery_codes": plain_codes,
    }


# ---------------------------------------------------------------------------
# 14. System Settings (Re-authentication Required)
# ---------------------------------------------------------------------------
@router.get("/settings")
async def admin_get_system_settings(admin: User = Depends(require_admin), db: AsyncSession = Depends(get_db)) -> dict[str, Any]:
    s = await db.scalar(select(SiteSetting).where(SiteSetting.key == "system_settings"))
    return s.value if s else {}


@router.put("/settings")
async def admin_update_system_settings(
    payload: SystemSettingsUpdateRequest,
    request: Request,
    admin: User = Depends(require_admin_reauth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    s = await db.scalar(select(SiteSetting).where(SiteSetting.key == "system_settings"))
    if not s:
        s = SiteSetting(key="system_settings", category="system", value=payload.model_dump(), updated_by=admin.id)
        db.add(s)
    else:
        s.value = payload.model_dump()
        s.updated_by = admin.id
    await log_audit(
        db, action="SYSTEM_SETTINGS_UPDATED", resource_type="site_setting", resource_id="system_settings",
        actor_id=admin.id, actor_email=admin.email, request=request, details=payload.model_dump(),
    )
    await db.commit()
    return s.value


# ---------------------------------------------------------------------------
# Secure Image Upload
# ---------------------------------------------------------------------------
@router.post("/uploads/image")
async def admin_upload_image(
    request: Request,
    file: UploadFile = File(...),
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    url = await save_validated_image(file)
    await log_audit(
        db, action="MEDIA_UPLOADED", resource_type="upload", resource_id=url,
        actor_id=admin.id, actor_email=admin.email, request=request,
    )
    await db.commit()
    return {"url": url}
