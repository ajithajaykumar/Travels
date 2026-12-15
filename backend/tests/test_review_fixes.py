"""Regression tests for the bugs fixed after the December 2026 site review."""

import uuid
from datetime import datetime, time, timedelta, timezone
from decimal import Decimal

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import delete, select

from app.core.rate_limit import rate_limiter
from app.core.security import hash_password, verify_csrf_token
from app.db.session import AsyncSessionLocal, engine
from app.main import app
from app.models import (
    AuditLog,
    Booking,
    BookingStatusHistory,
    Destination,
    Driver,
    EmailLog,
    Notification,
    PricingRule,
    User,
    UserSession,
    Vehicle,
)
from app.schemas.admin import DestinationUpsertRequest, VehicleUpsertRequest
from app.services.pricing import compute_authoritative_quote

IST = timezone(timedelta(hours=5, minutes=30))


@pytest.fixture(autouse=True)
async def _fresh_pool_and_limits():
    await engine.dispose()
    await rate_limiter.reset()
    yield
    await engine.dispose()


def _client() -> AsyncClient:
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://test")


async def _csrf(client: AsyncClient) -> str:
    return (await client.get("/api/v1/auth/csrf")).json()["csrf_token"]


@pytest.fixture
async def admin():
    """A signed-in super admin; removes its bookings, drivers and itself afterwards."""
    email = f"fix-admin-{uuid.uuid4().hex[:8]}@example.com"
    password = "FixTest!Admin2026#"
    async with AsyncSessionLocal() as db:
        user = User(
            email=email, full_name="Fix Test Admin", phone="9876500001",
            password_hash=hash_password(password), role="super_admin",
            is_active=True, email_verified=True, mfa_enabled=False,
        )
        db.add(user)
        await db.commit()
        uid = user.id
    created = {"bookings": [], "drivers": []}
    async with _client() as client:
        res = await client.post(
            "/api/v1/auth/login", json={"email": email, "password": password},
            headers={"X-CSRF-Token": await _csrf(client)},
        )
        assert res.status_code == 200, res.text
        client.headers["X-CSRF-Token"] = res.json()["csrf_token"]
        yield {"client": client, "id": uid, "email": email, "password": password, "created": created}
    async with AsyncSessionLocal() as db:
        ids = created["bookings"]
        if ids:
            await db.execute(delete(BookingStatusHistory).where(BookingStatusHistory.booking_id.in_(ids)))
            await db.execute(delete(Notification).where(Notification.related_booking_id.in_(ids)))
            await db.execute(delete(Booking).where(Booking.id.in_(ids)))
        await db.execute(delete(EmailLog).where(EmailLog.recipient_email == "fix-guest@example.com"))
        if created["drivers"]:
            await db.execute(delete(Driver).where(Driver.id.in_(created["drivers"])))
        await db.execute(delete(UserSession).where(UserSession.user_id == uid))
        await db.execute(delete(AuditLog).where(AuditLog.actor_id == uid))
        await db.execute(delete(User).where(User.id == uid))
        await db.commit()


async def _guest_booking(admin: dict) -> dict:
    """Book as a guest (separate browser), then return the booking as the admin sees it."""
    async with AsyncSessionLocal() as db:
        vehicle = await db.scalar(select(Vehicle).where(Vehicle.is_available.is_(True)).order_by(Vehicle.sort_order))
    day = (datetime.now(IST) + timedelta(days=3)).date().isoformat()
    async with _client() as guest:
        res = await guest.post(
            "/api/v1/bookings/request",
            json={
                "trip_type": "outstation", "pickup_location": "Chathiram Bus Stand, Trichy",
                "destination": "Madurai", "destination_id": None, "travel_date": day, "pickup_time": "10:30",
                "return_date": None, "local_hours": None, "passengers": 2, "vehicle_id": str(vehicle.id),
                "customer_name": "Fix Test Guest", "customer_phone": "9876500002",
                "customer_email": "fix-guest@example.com", "requirements": "Cabin: AC",
                "request_id": str(uuid.uuid4()),
            },
            headers={"X-CSRF-Token": await _csrf(guest)},
        )
    assert res.status_code == 201, res.text
    ref = res.json()["booking_reference"]
    found = await admin["client"].get(f"/api/v1/admin/bookings?search={ref}")
    booking = found.json()["items"][0]
    admin["created"]["bookings"].append(uuid.UUID(booking["id"]))
    return booking


async def _new_driver(admin: dict, name: str) -> str:
    res = await admin["client"].post(
        "/api/v1/admin/drivers",
        json={"full_name": name, "phone": "9876500003", "license_number": f"TN-{uuid.uuid4().hex[:6]}",
              "languages": "Tamil", "experience_years": 5},
    )
    assert res.status_code in (200, 201), res.text
    admin["created"]["drivers"].append(uuid.UUID(res.json()["id"]))
    return res.json()["id"]


async def _driver_status(driver_id: str) -> str:
    async with AsyncSessionLocal() as db:
        return (await db.scalar(select(Driver).where(Driver.id == uuid.UUID(driver_id)))).status


async def test_seeded_car_with_amenity_list_can_be_edited(admin):
    client = admin["client"]
    cars = (await client.get("/api/v1/admin/vehicles")).json()
    car = next(c for c in cars if isinstance(c.get("specs", {}).get("amenities"), list))
    body = {k: car[k] for k in VehicleUpsertRequest.model_fields if k in car}
    original_rate = body["per_km_rate"]
    try:
        res = await client.put(f"/api/v1/admin/vehicles/{car['id']}", json={**body, "per_km_rate": "15"})
        assert res.status_code == 200, res.text
        assert res.json()["specs"]["amenities"] == car["specs"]["amenities"]
    finally:
        await client.put(f"/api/v1/admin/vehicles/{car['id']}", json={**body, "per_km_rate": original_rate})


async def test_driver_status_follows_assign_swap_and_cancel(admin):
    client = admin["client"]
    booking = await _guest_booking(admin)
    a = await _new_driver(admin, "Driver Alpha")
    b = await _new_driver(admin, "Driver Beta")
    url = f"/api/v1/admin/bookings/{booking['id']}"

    assert (await client.patch(f"{url}/status", json={"status": "confirmed"})).status_code == 200
    res = await client.patch(f"{url}/status", json={"status": "assigned", "driver_id": a})
    assert res.status_code == 200, res.text
    # The response (and the WhatsApp message built from it) names the new driver, not a stale one.
    assert res.json()["driver"]["full_name"] == "Driver Alpha"
    assert await _driver_status(a) == "on_trip"

    full = {k: v for k, v in res.json().items() if k in {
        "trip_type", "pickup_location", "destination_text", "travel_date", "pickup_time", "passengers",
        "vehicle_id", "customer_name", "customer_phone", "customer_email", "status"}}
    res = await client.put(url, json={**full, "driver_id": b})
    assert res.status_code == 200, res.text
    assert res.json()["driver"]["full_name"] == "Driver Beta"
    assert await _driver_status(a) == "available"
    assert await _driver_status(b) == "on_trip"

    blocked = await client.delete(f"/api/v1/admin/drivers/{b}")
    assert blocked.status_code == 409, "a driver on an active booking must not be deleted"

    assert (await client.patch(f"{url}/status", json={"status": "cancelled"})).status_code == 200
    assert await _driver_status(b) == "available"


async def test_explicit_null_unassigns_driver_and_null_required_field_is_ignored(admin):
    client = admin["client"]
    booking = await _guest_booking(admin)
    a = await _new_driver(admin, "Driver Gamma")
    url = f"/api/v1/admin/bookings/{booking['id']}"
    assert (await client.put(url, json={"driver_id": a})).json()["driver"]["full_name"] == "Driver Gamma"

    res = await client.put(url, json={"driver_id": None})
    assert res.status_code == 200, res.text
    assert res.json()["driver"] is None

    res = await client.put(url, json={"passengers": None})
    assert res.status_code == 200, res.text
    assert res.json()["passengers"] == booking["passengers"]


async def test_disabled_pricing_rule_is_not_used_for_quotes():
    async with AsyncSessionLocal() as db:
        rule = await db.scalar(select(PricingRule).where(PricingRule.trip_type == "outstation"))
        vehicle = await db.scalar(select(Vehicle).where(Vehicle.is_available.is_(True)).order_by(Vehicle.sort_order))
        dest = await db.scalar(select(Destination).where(Destination.is_active.is_(True)))
        rule.is_active = False
        await db.commit()
    day = (datetime.now(IST) + timedelta(days=3)).date()
    try:
        async with _client() as guest:
            res = await guest.post(
                "/api/v1/bookings/quote",
                json={"trip_type": "outstation", "vehicle_id": str(vehicle.id), "destination_id": str(dest.id),
                      "travel_date": day.isoformat(), "pickup_time": "23:00"},
                headers={"X-CSRF-Token": await _csrf(guest)},
            )
        assert res.status_code == 200, res.text
        expected = compute_authoritative_quote(
            vehicle=vehicle, trip_type="outstation", travel_date=day, return_date=None,
            pickup_time=time(23, 0), pricing_rule=None, destination=dest,
        )
        assert Decimal(str(res.json()["quoted_price"])) == expected
    finally:
        async with AsyncSessionLocal() as db:
            rule = await db.scalar(select(PricingRule).where(PricingRule.trip_type == "outstation"))
            rule.is_active = True
            await db.commit()


async def test_lockout_counter_restarts_after_lock_expires(admin):
    async with AsyncSessionLocal() as db:
        user = await db.scalar(select(User).where(User.id == admin["id"]))
        user.failed_login_attempts = 5
        user.locked_until = datetime.now(timezone.utc) - timedelta(minutes=1)
        await db.commit()
    async with _client() as other:
        res = await other.post(
            "/api/v1/auth/login", json={"email": admin["email"], "password": "Wrong!Password2026"},
            headers={"X-CSRF-Token": await _csrf(other)},
        )
    assert res.status_code == 401, "one typo after the lock ran out must not lock the account again"
    async with AsyncSessionLocal() as db:
        user = await db.scalar(select(User).where(User.id == admin["id"]))
        assert user.failed_login_attempts == 1
        assert user.locked_until is None


async def test_csrf_endpoint_replaces_a_cookie_it_did_not_sign():
    async with _client() as client:
        client.cookies.set("aurelia_csrf", "forged.signature")
        token = (await client.get("/api/v1/auth/csrf")).json()["csrf_token"]
    assert token != "forged.signature"
    assert verify_csrf_token(token, token)


def test_image_urls_must_be_on_this_site():
    base = dict(slug="route-x", name="Route X", region="Tamil Nadu", distance_km=10,
                estimated_duration="1h", starting_price="100")
    with pytest.raises(ValueError):
        DestinationUpsertRequest(**base, image_url="https://example.com/a.jpg")
    assert DestinationUpsertRequest(**base, image_url="/images/a.webp").image_url == "/images/a.webp"
