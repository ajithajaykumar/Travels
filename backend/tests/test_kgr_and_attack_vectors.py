import time
import uuid
from datetime import date, timedelta
from decimal import Decimal

import pyotp
import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import delete, select

from app.core.config import get_settings
from app.core.rate_limit import rate_limiter
from app.core.security import decrypt_mfa_secret
from app.db.session import AsyncSessionLocal, engine
from app.main import app
from app.models import Booking, Destination, User, Vehicle

settings = get_settings()


async def _get_csrf(client: AsyncClient) -> dict[str, str]:
    res = await client.get("/api/v1/auth/csrf")
    assert res.status_code == 200
    return {"X-CSRF-Token": res.json()["csrf_token"]}


async def _login_admin(admin_client: AsyncClient) -> dict[str, str]:
    # Admin login is password-only by default (ADMIN_MFA_REQUIRED=false). The TOTP MFA
    # path still exists and is exercised by the MFA-specific tests when it is enabled.
    csrf = await _get_csrf(admin_client)
    async with AsyncSessionLocal() as db:
        adm = await db.scalar(select(User).where(User.email == settings.BOOTSTRAP_ADMIN_EMAIL.lower()))
        adm.failed_login_attempts = 0
        adm.locked_until = None
        await db.commit()
    res1 = await admin_client.post(
        "/api/v1/auth/login",
        json={"email": settings.BOOTSTRAP_ADMIN_EMAIL, "password": settings.BOOTSTRAP_ADMIN_PASSWORD},
        headers=csrf,
    )
    assert res1.status_code == 200, res1.text
    body = res1.json()
    assert body["mfa_required"] is False
    return {"X-CSRF-Token": body["csrf_token"]}


async def _create_and_login_customer(client: AsyncClient, email: str, password: str) -> dict[str, str]:
    csrf = await _get_csrf(client)
    r = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "full_name": "KGR Test Customer", "phone": "+919790180498", "password": password},
        headers=csrf,
    )
    assert r.status_code == 201, r.text
    async with AsyncSessionLocal() as db:
        u = await db.scalar(select(User).where(User.email == email.lower()))
        u.email_verified = True
        await db.commit()
    lres = await client.post("/api/v1/auth/login", json={"email": email, "password": password}, headers=csrf)
    assert lres.status_code == 200, lres.text
    return {"X-CSRF-Token": lres.json()["csrf_token"]}


@pytest_asyncio.fixture(autouse=True)
async def reset_state():
    await engine.dispose()
    await rate_limiter.reset()
    yield
    async with AsyncSessionLocal() as db:
        adm = await db.scalar(select(User).where(User.email == settings.BOOTSTRAP_ADMIN_EMAIL.lower()))
        if adm:
            adm.mfa_last_timestep = None
            adm.failed_login_attempts = 0
            adm.locked_until = None
            await db.commit()
    await rate_limiter.reset()
    await engine.dispose()


@pytest.mark.asyncio
async def test_strict_security_headers_and_no_store_on_sensitive_routes():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/api/v1/health", headers={"X-Forwarded-Proto": "https"})
        assert res.status_code == 200
        assert res.headers["X-Content-Type-Options"] == "nosniff"
        assert res.headers["X-Frame-Options"] == "DENY"
        assert res.headers["Referrer-Policy"] == "strict-origin-when-cross-origin"
        assert res.headers["Cross-Origin-Opener-Policy"] == "same-origin"
        assert res.headers["Cross-Origin-Resource-Policy"] == "same-origin"
        assert res.headers["X-Permitted-Cross-Domain-Policies"] == "none"
        assert res.headers["X-DNS-Prefetch-Control"] == "off"
        assert res.headers["Origin-Agent-Cluster"] == "?1"
        assert "geolocation=(self)" in res.headers["Permissions-Policy"]
        assert "camera=()" in res.headers["Permissions-Policy"]
        assert "object-src 'none'" in res.headers["Content-Security-Policy"]
        assert "max-age=63072000" in res.headers["Strict-Transport-Security"]

        csrf_res = await client.get("/api/v1/auth/csrf")
        assert "no-store" in csrf_res.headers.get("Cache-Control", "")
        assert csrf_res.headers.get("Pragma") == "no-cache"


@pytest.mark.asyncio
async def test_kgr_public_bootstrap_fleet_locations_and_no_airport():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/api/v1/public/bootstrap")
        assert res.status_code == 200
        data = res.json()
        assert data["content"]["brand_name"] == "KGR Travels"
        assert data["currency"] == "INR"
        assert "Chathiram Bus Stand, Trichy, Tamil Nadu" in data["contact"]["locations"]
        trip_types = {r["trip_type"] for r in data["pricing_rules"]}
        assert trip_types == {"local", "outstation"}
        vehicle_names = [v["name"] for v in data["vehicles"]]
        assert "Tata Bolt" in vehicle_names
        assert "Maruti Suzuki" in vehicle_names
        assert "Suzuki Tour S" in vehicle_names
        assert any(v["passenger_capacity"] == 6 for v in data["vehicles"])
        assert len({v["image_url"] for v in data["vehicles"]}) == len(data["vehicles"])


@pytest.mark.asyncio
async def test_unauthenticated_booking_blocked_and_duplicate_register_rejected(monkeypatch):
    async def noop_email(*args, **kwargs):
        return None

    monkeypatch.setattr("app.api.v1.auth.send_email", noop_email)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        csrf = await _get_csrf(client)
        boot = (await client.get("/api/v1/public/bootstrap")).json()
        veh = boot["vehicles"][0]
        tomorrow = (date.today() + timedelta(days=2)).isoformat()

        guest_res = await client.post(
            "/api/v1/bookings",
            json={
                "trip_type": "outstation",
                "pickup_location": "Chathiram Bus Stand, Trichy",
                "destination": "Madurai",
                "travel_date": tomorrow,
                "pickup_time": "09:00",
                "passengers": 2,
                "vehicle_id": veh["id"],
                "customer_name": "Guest User",
                "customer_phone": "+919790180498",
                "customer_email": "guest@example.com",
            },
            headers=csrf,
        )
        assert guest_res.status_code == 401

        email = f"dup_{uuid.uuid4().hex[:8]}@example.com"
        r1 = await client.post(
            "/api/v1/auth/register",
            json={"email": email, "full_name": "Dup User", "phone": "+919790180498", "password": "Strong!Password2026"},
            headers=csrf,
        )
        assert r1.status_code == 201
        r2 = await client.post(
            "/api/v1/auth/register",
            json={"email": email, "full_name": "Dup User", "phone": "+919790180498", "password": "Strong!Password2026"},
            headers=csrf,
        )
        assert r2.status_code == 409

        async with AsyncSessionLocal() as db:
            await db.execute(delete(User).where(User.email == email))
            await db.commit()


@pytest.mark.skipif(
    not settings.ADMIN_MFA_REQUIRED,
    reason="Admin MFA disabled (password-only login); set ADMIN_MFA_REQUIRED=true to run.",
)
@pytest.mark.asyncio
async def test_admin_mfa_brute_force_lockout():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        csrf = await _get_csrf(client)
        async with AsyncSessionLocal() as db:
            adm = await db.scalar(select(User).where(User.email == settings.BOOTSTRAP_ADMIN_EMAIL.lower()))
            adm.failed_login_attempts = 0
            adm.locked_until = None
            await db.commit()

        r1 = await client.post(
            "/api/v1/auth/login",
            json={"email": settings.BOOTSTRAP_ADMIN_EMAIL, "password": settings.BOOTSTRAP_ADMIN_PASSWORD},
            headers=csrf,
        )
        assert r1.status_code == 200

        statuses = []
        for _ in range(6):
            r = await client.post("/api/v1/auth/mfa-verify", json={"code": "000000"}, headers=csrf)
            statuses.append(r.status_code)
        assert 401 in statuses
        assert 429 in statuses

        async with AsyncSessionLocal() as db:
            adm = await db.scalar(select(User).where(User.email == settings.BOOTSTRAP_ADMIN_EMAIL.lower()))
            adm.failed_login_attempts = 0
            adm.locked_until = None
            await db.commit()


@pytest.mark.asyncio
async def test_admin_full_booking_edit_vehicle_rates_distance_locations_and_remove_user(monkeypatch):
    async def noop_email(*args, **kwargs):
        return None

    monkeypatch.setattr("app.api.v1.auth.send_email", noop_email)
    monkeypatch.setattr("app.api.v1.bookings.send_email", noop_email)
    monkeypatch.setattr("app.api.v1.admin.send_email", noop_email)

    cust_email = f"kgr_cust_{uuid.uuid4().hex[:8]}@example.com"
    cust_pw = "Customer!Secure2026"

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as cust_client, \
               AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as adm_client:

        csrf_c = await _create_and_login_customer(cust_client, cust_email, cust_pw)
        csrf_a = await _login_admin(adm_client)

        boot = (await cust_client.get("/api/v1/public/bootstrap")).json()
        veh_4 = next(v for v in boot["vehicles"] if v["passenger_capacity"] == 4)
        veh_6 = next(v for v in boot["vehicles"] if v["passenger_capacity"] == 6)
        tomorrow = (date.today() + timedelta(days=4)).isoformat()
        day_after = (date.today() + timedelta(days=5)).isoformat()

        # Customer creates outstation Non-AC booking
        bk = await cust_client.post(
            "/api/v1/bookings",
            json={
                "trip_type": "outstation",
                "pickup_location": "Chathiram Bus Stand, Trichy",
                "destination": "Madurai",
                "travel_date": tomorrow,
                "pickup_time": "08:30",
                "passengers": 3,
                "vehicle_id": veh_4["id"],
                "customer_name": "KGR Test Customer",
                "customer_phone": "+919790180498",
                "customer_email": cust_email,
                "requirements": "Cabin: Non-AC",
            },
            headers=csrf_c,
        )
        assert bk.status_code == 201, bk.text
        booking_id = bk.json()["id"]

        # Admin edits ALL booking details
        edit_bad_dates = await adm_client.put(
            f"/api/v1/admin/bookings/{booking_id}",
            json={"travel_date": day_after, "return_date": tomorrow},
            headers=csrf_a,
        )
        assert edit_bad_dates.status_code == 422

        edit_bad_cap = await adm_client.put(
            f"/api/v1/admin/bookings/{booking_id}",
            json={"vehicle_id": veh_4["id"], "passengers": 6},
            headers=csrf_a,
        )
        assert edit_bad_cap.status_code == 400

        edit_ok = await adm_client.put(
            f"/api/v1/admin/bookings/{booking_id}",
            json={
                "trip_type": "local",
                "pickup_location": "Srirangam, Trichy",
                "destination_text": "Rockfort, Trichy",
                "travel_date": tomorrow,
                "return_date": day_after,
                "pickup_time": "10:15",
                "passengers": 5,
                "vehicle_id": veh_6["id"],
                "customer_name": "Updated Passenger",
                "customer_phone": "+919790180498",
                "customer_email": cust_email,
                "requirements": "Cabin: AC | Extra carrier",
                "quoted_price": "4200.00",
                "status": "confirmed",
                "note": "Upgraded to 6-seater AC",
            },
            headers=csrf_a,
        )
        assert edit_ok.status_code == 200, edit_ok.text
        eb = edit_ok.json()
        assert eb["pickup_location"] == "Srirangam, Trichy"
        assert eb["passengers"] == 5
        assert Decimal(eb["quoted_price"]) == Decimal("4200.00")
        assert eb["status"] == "confirmed"

        # Admin adds new car, edits per_km_rate, checks duplicate slug guard, deletes it
        new_slug = f"test-car-{uuid.uuid4().hex[:6]}"
        add_car = await adm_client.post(
            "/api/v1/admin/vehicles",
            json={
                "slug": new_slug,
                "name": "Honda City",
                "category": "4-Seater Sedan",
                "tagline": "AC & Non-AC",
                "passenger_capacity": 4,
                "luggage_capacity": 3,
                "hourly_rate": "400.00",
                "daily_rate": "2600.00",
                "airport_flat_rate": "0.00",
                "per_km_rate": "15.00",
                "is_available": True,
                "featured": False,
                "image_url": "/images/car-maruti-suzuki.webp",
                "gallery_urls": ["/images/car-maruti-suzuki.webp"],
            },
            headers=csrf_a,
        )
        assert add_car.status_code == 201, add_car.text
        car_id = add_car.json()["id"]

        upd_car = await adm_client.put(
            f"/api/v1/admin/vehicles/{car_id}",
            json={
                "slug": new_slug,
                "name": "Honda City",
                "category": "4-Seater Sedan",
                "tagline": "AC & Non-AC",
                "passenger_capacity": 4,
                "luggage_capacity": 3,
                "hourly_rate": "420.00",
                "daily_rate": "2800.00",
                "airport_flat_rate": "0.00",
                "per_km_rate": "17.50",
                "is_available": True,
                "featured": False,
                "image_url": "/images/car-maruti-suzuki.webp",
                "gallery_urls": ["/images/car-maruti-suzuki.webp"],
            },
            headers=csrf_a,
        )
        assert upd_car.status_code == 200
        assert Decimal(upd_car.json()["per_km_rate"]) == Decimal("17.50")

        # Duplicate slug guard on update
        dup_slug = await adm_client.put(
            f"/api/v1/admin/vehicles/{car_id}",
            json={
                "slug": veh_4["slug"],
                "name": "Honda City",
                "category": "4-Seater Sedan",
                "tagline": "AC & Non-AC",
                "passenger_capacity": 4,
                "luggage_capacity": 3,
                "hourly_rate": "420.00",
                "daily_rate": "2800.00",
                "airport_flat_rate": "0.00",
                "per_km_rate": "17.50",
                "is_available": True,
                "featured": False,
                "image_url": "/images/car-maruti-suzuki.webp",
                "gallery_urls": ["/images/car-maruti-suzuki.webp"],
            },
            headers=csrf_a,
        )
        assert dup_slug.status_code == 409

        del_car = await adm_client.delete(f"/api/v1/admin/vehicles/{car_id}", headers=csrf_a)
        assert del_car.status_code == 200

        # Cannot delete vehicle linked to existing booking
        del_linked = await adm_client.delete(f"/api/v1/admin/vehicles/{veh_6['id']}", headers=csrf_a)
        assert del_linked.status_code == 400

        # Admin adds destination & edits travel location distance
        dest_slug = f"trichy-thanjavur-{uuid.uuid4().hex[:6]}"
        add_dest = await adm_client.post(
            "/api/v1/admin/destinations",
            json={
                "slug": dest_slug,
                "name": "Trichy → Thanjavur",
                "region": "Tamil Nadu",
                "distance_km": 60,
                "estimated_duration": "1h 20m",
                "starting_price": "1500.00",
                "summary": "Brihadeeswarar Temple trip",
                "image_url": "/images/india-route-agra.webp",
            },
            headers=csrf_a,
        )
        assert add_dest.status_code == 201
        dest_id = add_dest.json()["id"]

        upd_dest = await adm_client.put(
            f"/api/v1/admin/destinations/{dest_id}",
            json={
                "slug": dest_slug,
                "name": "Trichy → Thanjavur",
                "region": "Tamil Nadu",
                "distance_km": 75,
                "estimated_duration": "1h 35m",
                "starting_price": "1750.00",
                "summary": "Brihadeeswarar Temple trip",
                "image_url": "/images/india-route-agra.webp",
            },
            headers=csrf_a,
        )
        assert upd_dest.status_code == 200
        assert upd_dest.json()["distance_km"] == 75
        await adm_client.delete(f"/api/v1/admin/destinations/{dest_id}", headers=csrf_a)

        # Admin adds & removes a company location
        orig_contact = (await adm_client.get("/api/v1/admin/contact")).json()
        added_loc = await adm_client.put(
            "/api/v1/admin/contact",
            json={
                **orig_contact,
                "locations": ["Chathiram Bus Stand, Trichy, Tamil Nadu", "Central Bus Stand, Trichy, Tamil Nadu"],
            },
            headers=csrf_a,
        )
        assert added_loc.status_code == 200
        assert len(added_loc.json()["locations"]) == 2
        # Restore contact
        await adm_client.put("/api/v1/admin/contact", json=orig_contact, headers=csrf_a)

        # Admin removes customer user
        cust_list = (await adm_client.get("/api/v1/admin/customers")).json()["items"]
        target_cust = next(c for c in cust_list if c["email"] == cust_email)
        del_cust = await adm_client.delete(f"/api/v1/admin/customers/{target_cust['id']}", headers=csrf_a)
        assert del_cust.status_code == 200

        # Removed customer can no longer access protected endpoints or login
        assert (await cust_client.get("/api/v1/bookings/my")).status_code == 401
        assert (
            await cust_client.post(
                "/api/v1/auth/login", json={"email": cust_email, "password": cust_pw}, headers=csrf_c
            )
        ).status_code == 401

        # Cleanup booking
        async with AsyncSessionLocal() as db:
            await db.execute(delete(Booking).where(Booking.id == uuid.UUID(booking_id)))
            await db.commit()


@pytest.mark.asyncio
async def test_attack_vectors_sqli_xss_oversize_weak_pw_and_invalid_urls():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        csrf = await _get_csrf(client)

        # Weak password rejected
        weak_res = await client.post(
            "/api/v1/auth/register",
            json={"email": "weak@example.com", "full_name": "Weak", "phone": "+919790180498", "password": "password123"},
            headers=csrf,
        )
        assert weak_res.status_code == 422

        # SQLi in admin status filter / booking lookup
        sqli_lookup = await client.post(
            "/api/v1/bookings/lookup",
            json={"booking_reference": "AUR-2026' OR 1=1--", "customer_phone": "+919790180498"},
            headers=csrf,
        )
        assert sqli_lookup.status_code == 404

        # Oversize Content-Length blocked with 413
        big_res = await client.post(
            "/api/v1/bookings/quote",
            content=b"x" * (1024 * 1024 + 100),
            headers={**csrf, "Content-Type": "application/json"},
        )
        assert big_res.status_code == 413

        # Admin XSS / javascript: URL rejection on contact
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as adm_client:
            csrf_a = await _login_admin(adm_client)
            orig = (await adm_client.get("/api/v1/admin/contact")).json()
            bad_ig = await adm_client.put(
                "/api/v1/admin/contact",
                json={**orig, "instagram": "javascript:alert(1)"},
                headers=csrf_a,
            )
            assert bad_ig.status_code == 422


@pytest.mark.asyncio
async def test_pricing_authoritative_quotes_local_outstation_and_night_surcharge():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        csrf = await _get_csrf(client)
        boot = (await client.get("/api/v1/public/bootstrap")).json()
        veh = boot["vehicles"][0]
        dest = boot["destinations"][0]
        tomorrow = (date.today() + timedelta(days=3)).isoformat()

        q_day = await client.post(
            "/api/v1/bookings/quote",
            json={
                "trip_type": "outstation",
                "vehicle_id": veh["id"],
                "destination_id": dest["id"],
                "travel_date": tomorrow,
                "pickup_time": "10:00",
            },
            headers=csrf,
        )
        q_night = await client.post(
            "/api/v1/bookings/quote",
            json={
                "trip_type": "outstation",
                "vehicle_id": veh["id"],
                "destination_id": dest["id"],
                "travel_date": tomorrow,
                "pickup_time": "23:00",
            },
            headers=csrf,
        )
        assert q_day.status_code == 200 and q_night.status_code == 200
        assert Decimal(q_night.json()["quoted_price"]) > Decimal(q_day.json()["quoted_price"])

        q_local = await client.post(
            "/api/v1/bookings/quote",
            json={
                "trip_type": "local",
                "vehicle_id": veh["id"],
                "travel_date": tomorrow,
                "pickup_time": "10:00",
            },
            headers=csrf,
        )
        assert q_local.status_code == 200
        assert Decimal(q_local.json()["quoted_price"]) == Decimal(veh["hourly_rate"]) * Decimal("4")
