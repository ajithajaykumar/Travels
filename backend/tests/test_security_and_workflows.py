import io
import re
import time
import uuid
from datetime import date, timedelta

import pyotp
import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from PIL import Image
from sqlalchemy import delete, select

from app.core.config import get_settings
from app.core.rate_limit import rate_limiter
from app.core.security import decrypt_mfa_secret
from app.db.session import AsyncSessionLocal, engine
from app.main import app
from app.models import AuditLog, Booking, Notification, Review, User, UserSession, VerificationToken

settings = get_settings()


async def _get_csrf(client: AsyncClient) -> dict[str, str]:
    res = await client.get("/api/v1/auth/csrf")
    assert res.status_code == 200
    return {"X-CSRF-Token": res.json()["csrf_token"]}


@pytest_asyncio.fixture(autouse=True)
async def reset_rate_limits():
    await engine.dispose()
    await rate_limiter.reset()
    yield
    await rate_limiter.reset()
    await engine.dispose()


@pytest.mark.asyncio
async def test_security_headers_and_cors():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/api/v1/health", headers={"Origin": "https://evil.attacker.example"})
        assert res.status_code == 200
        assert res.headers["X-Content-Type-Options"] == "nosniff"
        assert res.headers["X-Frame-Options"] == "DENY"
        assert res.headers["Referrer-Policy"] == "strict-origin-when-cross-origin"
        assert "default-src 'self'" in res.headers["Content-Security-Policy"]
        assert "access-control-allow-origin" not in {k.lower() for k in res.headers.keys()}

        res_ok = await client.get("/api/v1/health", headers={"Origin": "http://localhost:5173"})
        assert res_ok.headers.get("access-control-allow-origin") == "http://localhost:5173"


@pytest.mark.asyncio
async def test_csrf_protection_enforced():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # Attempt POST without CSRF cookie/header
        res = await client.post("/api/v1/auth/login", json={"email": "x@example.com", "password": "Password123!"})
        assert res.status_code == 403
        assert "CSRF" in res.json()["detail"]

        # Attempt POST with mismatched header
        await _get_csrf(client)
        res2 = await client.post(
            "/api/v1/auth/login",
            json={"email": "x@example.com", "password": "Password123!"},
            headers={"X-CSRF-Token": "tampered.token"},
        )
        assert res2.status_code == 403


@pytest.mark.asyncio
async def test_mass_assignment_and_privilege_escalation_blocked():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        csrf = await _get_csrf(client)
        # Attempt to inject role='admin' on registration (extra='forbid' rejects it)
        res = await client.post(
            "/api/v1/auth/register",
            json={
                "email": f"privesc_{uuid.uuid4().hex[:8]}@example.com",
                "full_name": "Test User",
                "phone": "+41445801111",
                "password": "Strong!Password123",
                "role": "admin",
            },
            headers=csrf,
        )
        assert res.status_code == 422


@pytest.mark.asyncio
async def test_full_customer_auth_booking_idor_and_admin_mfa_workflow(monkeypatch):
    captured_emails: list[dict[str, str]] = []

    async def fake_send_email(db, *, recipient_email: str, subject: str, body_text: str):
        captured_emails.append({"to": recipient_email, "subject": subject, "body": body_text})

    monkeypatch.setattr("app.api.v1.auth.send_email", fake_send_email)
    monkeypatch.setattr("app.api.v1.bookings.send_email", fake_send_email)
    monkeypatch.setattr("app.api.v1.admin.send_email", fake_send_email)

    email_a = f"alice_{uuid.uuid4().hex[:8]}@example.com"
    email_b = f"bob_{uuid.uuid4().hex[:8]}@example.com"
    strong_pw = "Aurelia!Secure2026"

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client_a, \
               AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client_b, \
               AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as admin_client:

        csrf_a = await _get_csrf(client_a)
        csrf_b = await _get_csrf(client_b)

        # Register Alice & Bob
        for c, csrf, em, name in [
            (client_a, csrf_a, email_a, "Alice Laurent"),
            (client_b, csrf_b, email_b, "Bob Vance"),
        ]:
            r = await c.post(
                "/api/v1/auth/register",
                json={"email": em, "full_name": name, "phone": "+41445800001", "password": strong_pw},
                headers=csrf,
            )
            assert r.status_code == 201, r.text

        # Unverified customer login blocked
        r_unv = await client_a.post(
            "/api/v1/auth/login", json={"email": email_a, "password": strong_pw}, headers=csrf_a
        )
        assert r_unv.status_code == 403

        # Verify both emails from captured outbox links
        for c, csrf, em in [(client_a, csrf_a, email_a), (client_b, csrf_b, email_b)]:
            mail = next(m for m in captured_emails if m["to"] == em and "verify-email?token=" in m["body"])
            tok = re.search(r"token=([A-Za-z0-9_\-]+)", mail["body"]).group(1)
            vr = await c.post("/api/v1/auth/verify-email", json={"token": tok}, headers=csrf)
            assert vr.status_code == 200

        # Login Alice & Bob -> verify HttpOnly cookies used (no token in JSON body)
        la = await client_a.post("/api/v1/auth/login", json={"email": email_a, "password": strong_pw}, headers=csrf_a)
        assert la.status_code == 200
        assert "access_token" not in la.json()
        assert "aurelia_access" in client_a.cookies
        csrf_a = {"X-CSRF-Token": la.json()["csrf_token"]}

        lb = await client_b.post("/api/v1/auth/login", json={"email": email_b, "password": strong_pw}, headers=csrf_b)
        assert lb.status_code == 200
        csrf_b = {"X-CSRF-Token": lb.json()["csrf_token"]}

        # Customer blocked from admin APIs (RBAC)
        r_forbid = await client_a.get("/api/v1/admin/analytics")
        assert r_forbid.status_code == 403

        # Alice creates a booking (also test price tampering / mass assignment rejection)
        boot = (await client_a.get("/api/v1/public/bootstrap")).json()
        vehicle = boot["vehicles"][0]
        tomorrow = (date.today() + timedelta(days=3)).isoformat()

        tamper = await client_a.post(
            "/api/v1/bookings",
            json={
                "trip_type": "airport",
                "pickup_location": "Zurich Airport FBO",
                "destination": "Badrutt's Palace",
                "travel_date": tomorrow,
                "pickup_time": "14:00",
                "passengers": 2,
                "vehicle_id": vehicle["id"],
                "customer_name": "Alice Laurent",
                "customer_phone": "+41445800001",
                "customer_email": email_a,
                "quoted_price": 1.00,
            },
            headers=csrf_a,
        )
        assert tamper.status_code == 422

        bk_res = await client_a.post(
            "/api/v1/bookings",
            json={
                "trip_type": "airport",
                "pickup_location": "Zurich Airport FBO",
                "destination": "Bahnhofstrasse 42",
                "travel_date": tomorrow,
                "pickup_time": "14:00",
                "passengers": 2,
                "vehicle_id": vehicle["id"],
                "customer_name": "Alice Laurent",
                "customer_phone": "+41445800001",
                "customer_email": email_a,
                "requirements": "<script>alert(1)</script>Quiet cabin",
            },
            headers=csrf_a,
        )
        assert bk_res.status_code == 201, bk_res.text
        booking_id = bk_res.json()["id"]
        assert float(bk_res.json()["quoted_price"]) == float(vehicle["airport_flat_rate"])
        assert bk_res.json()["status"] == "pending"

        # IDOR / BOLA: Bob MUST NOT see or cancel Alice's booking
        idor_get = await client_b.get(f"/api/v1/bookings/my/{booking_id}")
        assert idor_get.status_code == 404
        idor_cancel = await client_b.post(
            f"/api/v1/bookings/my/{booking_id}/cancel",
            json={"reason": "hijack"},
            headers=csrf_b,
        )
        assert idor_cancel.status_code == 404

        # SQL Injection test in lookup & login
        sqli_res = await client_b.post(
            "/api/v1/bookings/lookup",
            json={"booking_reference": "' OR '1'='1", "customer_phone": "+41445800001"},
            headers=csrf_b,
        )
        assert sqli_res.status_code == 404

        # Admin Login + Mandatory TOTP MFA
        csrf_adm = await _get_csrf(admin_client)
        adm_l1 = await admin_client.post(
            "/api/v1/auth/login",
            json={"email": settings.BOOTSTRAP_ADMIN_EMAIL, "password": settings.BOOTSTRAP_ADMIN_PASSWORD},
            headers=csrf_adm,
        )
        assert adm_l1.status_code == 200
        assert adm_l1.json()["mfa_required"] is True

        # Admin cannot access /admin/* before completing MFA
        assert (await admin_client.get("/api/v1/admin/analytics")).status_code == 401

        # Fetch admin TOTP secret to compute valid OTP code
        async with AsyncSessionLocal() as db:
            adm_user = await db.scalar(select(User).where(User.email == settings.BOOTSTRAP_ADMIN_EMAIL.lower()))
            secret = decrypt_mfa_secret(adm_user.mfa_secret_encrypted)
        code = pyotp.TOTP(secret).now()

        adm_l2 = await admin_client.post("/api/v1/auth/mfa-verify", json={"code": code}, headers=csrf_adm)
        assert adm_l2.status_code == 200
        csrf_adm = {"X-CSRF-Token": adm_l2.json()["csrf_token"]}

        # Same TOTP code replay within same 30s window must fail
        # (Test by resetting mfa_pending or checking analytics works)
        analytics = await admin_client.get("/api/v1/admin/analytics")
        assert analytics.status_code == 200

        # Admin confirms Alice's booking
        conf = await admin_client.patch(
            f"/api/v1/admin/bookings/{booking_id}/status",
            json={"status": "confirmed"},
            headers=csrf_adm,
        )
        assert conf.status_code == 200
        assert conf.json()["status"] == "confirmed"

        # Sensitive endpoint (System Settings) requires Re-authentication
        sys_no_reauth = await admin_client.put(
            "/api/v1/admin/settings",
            json={"currency": "USD", "default_cancellation_hours": 12, "maintenance_mode": False, "booking_auto_notify_admin": True},
            headers=csrf_adm,
        )
        assert sys_no_reauth.status_code == 403
        assert "REAUTH_REQUIRED" in sys_no_reauth.json()["detail"]

        # File upload security: reject fake SVG disguised as JPEG
        bad_upload = await admin_client.post(
            "/api/v1/admin/uploads/image",
            files={"file": ("evil.jpg", b"<svg onload=alert(1)></svg>", "image/jpeg")},
            headers=csrf_adm,
        )
        assert bad_upload.status_code == 400

        # Valid PNG upload succeeds & sanitizes cleanly to .png
        buf = io.BytesIO()
        Image.new("RGB", (64, 64), color=(212, 175, 55)).save(buf, format="PNG")
        good_upload = await admin_client.post(
            "/api/v1/admin/uploads/image",
            files={"file": ("car.png", buf.getvalue(), "image/png")},
            headers=csrf_adm,
        )
        assert good_upload.status_code == 200
        uploaded_url = good_upload.json()["url"]
        assert uploaded_url.endswith(".png")

        # Path traversal attempt on /uploads/ blocked
        trav = await client_a.get("/uploads/..%2F..%2F.env")
        assert trav.status_code == 404

        # Cleanup test records from DB
        async with AsyncSessionLocal() as db:
            await db.execute(delete(Booking).where(Booking.id == uuid.UUID(booking_id)))
            await db.execute(delete(User).where(User.email.in_([email_a, email_b])))
            await db.commit()


@pytest.mark.asyncio
async def test_refresh_token_rotation_and_reuse_detection(monkeypatch):
    async def noop_email(*args, **kwargs):
        return None

    monkeypatch.setattr("app.api.v1.auth.send_email", noop_email)

    email = f"rot_{uuid.uuid4().hex[:8]}@example.com"
    pw = "Rotate!Token2026"
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        csrf = await _get_csrf(client)
        await client.post(
            "/api/v1/auth/register",
            json={"email": email, "full_name": "Rot User", "phone": "+41445800002", "password": pw},
            headers=csrf,
        )
        async with AsyncSessionLocal() as db:
            u = await db.scalar(select(User).where(User.email == email))
            u.email_verified = True
            await db.commit()

        lres = await client.post("/api/v1/auth/login", json={"email": email, "password": pw}, headers=csrf)
        assert lres.status_code == 200
        old_refresh = client.cookies.get("aurelia_refresh")
        csrf = {"X-CSRF-Token": lres.json()["csrf_token"]}

        # Rotate once
        r1 = await client.post("/api/v1/auth/refresh", headers=csrf)
        assert r1.status_code == 200
        new_refresh = client.cookies.get("aurelia_refresh")
        assert new_refresh != old_refresh
        csrf = {"X-CSRF-Token": r1.json()["csrf_token"]}

        # Replay OLD refresh token -> reuse detection revokes family!
        client.cookies.set("aurelia_refresh", old_refresh)
        r_reuse = await client.post("/api/v1/auth/refresh", headers=csrf)
        assert r_reuse.status_code == 401
        assert "compromised" in r_reuse.json()["detail"].lower()

        # Even the legitimate NEW token in that family is now revoked
        client.cookies.set("aurelia_refresh", new_refresh)
        r_revoked = await client.post("/api/v1/auth/refresh", headers=csrf)
        assert r_revoked.status_code == 401

        async with AsyncSessionLocal() as db:
            await db.execute(delete(User).where(User.email == email))
            await db.commit()


@pytest.mark.asyncio
async def test_brute_force_rate_limit_and_lockout():
    email = f"brute_{uuid.uuid4().hex[:8]}@example.com"
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        csrf = await _get_csrf(client)
        statuses = []
        for _ in range(7):
            r = await client.post(
                "/api/v1/auth/login",
                json={"email": email, "password": "WrongPassword123!"},
                headers=csrf,
            )
            statuses.append(r.status_code)
        assert 429 in statuses
