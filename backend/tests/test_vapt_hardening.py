from datetime import date, datetime, time, timedelta, timezone
import logging
from pathlib import Path
import sys
import uuid
from cryptography.exceptions import InvalidTag
import pyotp
import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import delete, select
from starlette.requests import Request

from app.core.config import Settings, get_settings
from app.core.logging import _mask_email, _redact_value, track_security_anomaly
from app.core.rate_limit import get_client_ip, rate_limiter
from app.core.security import decrypt_mfa_secret, encrypt_mfa_secret, generate_totp_secret, hash_password
from app.db.session import AsyncSessionLocal, engine
from app.main import app
from app.models import (
    AuditLog,
    Booking,
    BookingLookupOtp,
    BookingStatusHistory,
    EmailLog,
    Notification,
    User,
    UserSession,
    Vehicle,
    VerificationToken,
)
from app.schemas.admin import DestinationUpsertRequest, VehicleUpsertRequest
from app.schemas.auth import validate_password_strength
from app.services.email import send_email
from app.services.messaging import send_booking_lookup_otp

settings = get_settings()


@pytest.fixture(autouse=True)
async def _dispose_db_pool():
    await engine.dispose()
    yield
    await engine.dispose()


async def _csrf(client: AsyncClient) -> dict[str, str]:
    res = await client.get("/api/v1/auth/csrf")
    assert res.status_code == 200
    return {"X-CSRF-Token": res.json()["csrf_token"]}


@pytest.fixture
async def ephemeral_super_admin():
    email = f"vapt-super-{uuid.uuid4().hex[:8]}@example.com"
    password = "VaptSuper!Admin2026#"
    secret = generate_totp_secret()
    uid: uuid.UUID | None = None
    async with AsyncSessionLocal() as db:
        u = User(
            email=email,
            full_name="VAPT Super Admin",
            phone="9876599999",
            password_hash=hash_password(password),
            role="super_admin",
            is_active=True,
            email_verified=True,
            mfa_enabled=True,
            mfa_secret_encrypted=encrypt_mfa_secret(secret),
        )
        db.add(u)
        await db.commit()
        await db.refresh(u)
        uid = u.id
    try:
        yield {"id": uid, "email": email, "password": password, "secret": secret}
    finally:
        async with AsyncSessionLocal() as db:
            if uid:
                await db.execute(delete(UserSession).where(UserSession.user_id == uid))
                await db.execute(delete(AuditLog).where(AuditLog.actor_id == uid))
                await db.execute(delete(AuditLog).where(AuditLog.resource_id == str(uid)))
                await db.execute(delete(User).where(User.id == uid))
                await db.commit()


async def _admin_mfa_login(
    client: AsyncClient,
    *,
    email: str,
    password: str,
) -> tuple[dict[str, str], str]:
    async with AsyncSessionLocal() as db:
        adm = await db.scalar(select(User).where(User.email == email.lower()))
        assert adm is not None and adm.mfa_secret_encrypted
        adm.failed_login_attempts = 0
        adm.locked_until = None
        adm.mfa_last_timestep = None
        secret = decrypt_mfa_secret(adm.mfa_secret_encrypted)
        await db.commit()

    csrf = await _csrf(client)
    login_res = await client.post("/api/v1/auth/login", json={"email": email.lower(), "password": password}, headers=csrf)
    assert login_res.status_code == 200, login_res.text
    assert login_res.json()["mfa_required"] is True
    assert login_res.json()["user"] is None

    # Pre-MFA pending state cannot access protected admin endpoints
    assert (await client.get("/api/v1/admin/analytics")).status_code == 401

    totp = pyotp.TOTP(secret).now()
    mfa_res = await client.post("/api/v1/auth/mfa-verify", json={"code": totp}, headers=csrf)
    assert mfa_res.status_code == 200, mfa_res.text
    assert mfa_res.json()["mfa_required"] is False
    return {"X-CSRF-Token": mfa_res.json()["csrf_token"]}, secret


def _make_request(peer_ip: str, headers: dict[str, str]) -> Request:
    raw_headers = [(k.lower().encode("latin-1"), v.encode("latin-1")) for k, v in headers.items()]
    scope = {
        "type": "http",
        "method": "GET",
        "path": "/",
        "headers": raw_headers,
        "client": (peer_ip, 12345),
    }
    return Request(scope)


def test_trusted_proxy_ip_extraction_prevents_xff_spoofing():
    # Direct untrusted peer cannot spoof X-Forwarded-For
    direct_req = _make_request("198.51.100.44", {"X-Forwarded-For": "1.2.3.4", "CF-Connecting-IP": "9.9.9.9"})
    assert get_client_ip(direct_req) == "198.51.100.44"

    # Forged CF-Connecting-IP is ignored unless TRUST_CF_CONNECTING_IP is explicitly enabled;
    # proxy resolves rightmost non-loopback valid hop in X-Forwarded-For
    proxy_cf = _make_request("127.0.0.1", {"CF-Connecting-IP": "9.9.9.9", "X-Forwarded-For": "1.2.3.4, 203.0.113.10"})
    assert get_client_ip(proxy_cf) == "203.0.113.10"

    proxy_xff = _make_request("127.0.0.1", {"X-Forwarded-For": "spoofed-bucket-key, 203.0.113.22"})
    assert get_client_ip(proxy_xff) == "203.0.113.22"

    # Invalid header garbage is ignored safely
    garbage_req = _make_request("127.0.0.1", {"X-Forwarded-For": "not-an-ip-!!"})
    assert get_client_ip(garbage_req) == "127.0.0.1"


def test_unsafe_image_urls_rejected_by_schemas():
    for bad_url in ["javascript:alert(1)", "data:text/html,<script>", "//evil.example/a.png", "ftp://evil.example/x.jpg"]:
        with pytest.raises(ValueError):
            DestinationUpsertRequest(
                slug="safe-route-slug",
                name="Test Route",
                region="Tamil Nadu",
                distance_km=100,
                estimated_duration="2h",
                starting_price="1000",
                image_url=bad_url,
            )
        with pytest.raises(ValueError):
            VehicleUpsertRequest(
                slug="safe-car-slug",
                name="Test Car",
                category="4-Seater",
                passenger_capacity=4,
                luggage_capacity=2,
                hourly_rate="300",
                daily_rate="2000",
                airport_flat_rate="500",
                per_km_rate="12",
                image_url=bad_url,
            )


@pytest.mark.asyncio
async def test_security_headers_docs_disabled_and_no_store_on_bookings():
    await rate_limiter.reset()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        docs_res = await client.get("/api/docs")
        openapi_res = await client.get("/api/openapi.json")
        if not settings.DEBUG:
            assert docs_res.status_code == 404
            assert openapi_res.status_code == 404

        csrf = await _csrf(client)
        lookup_res = await client.post(
            "/api/v1/bookings/lookup",
            json={"booking_reference": "KGR-NOTFOUND0001", "customer_phone": "9876543210"},
            headers=csrf,
        )
        assert lookup_res.status_code == 404
        assert "no-store" in lookup_res.headers.get("Cache-Control", "")
        assert lookup_res.headers.get("X-Frame-Options") == "DENY"
        assert lookup_res.headers.get("X-Content-Type-Options") == "nosniff"
        assert "frame-ancestors 'none'" in lookup_res.headers.get("Content-Security-Policy", "")


@pytest.mark.asyncio
async def test_booking_upload_and_put_state_transition_hardening(ephemeral_super_admin):
    await rate_limiter.reset()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # Unauthenticated admin route denied
        assert (await client.get("/api/v1/admin/analytics")).status_code == 401

        csrf, _ = await _admin_mfa_login(
            client,
            email=ephemeral_super_admin["email"],
            password=ephemeral_super_admin["password"],
        )

        # Spoofed SVG upload labeled image/png and unsupported WebP/PDF/double-ext formats must be rejected
        svg_payload = b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"
        bad_upload = await client.post(
            "/api/v1/admin/uploads/image",
            files={"file": ("evil.svg.png", svg_payload, "image/png")},
            headers=csrf,
        )
        assert bad_upload.status_code == 400

        # Invalid path traversal fetch returns 404
        assert (await client.get("/uploads/../../.env")).status_code in {400, 404}

        # Valid 1x1 PNG & JPG sanitize cleanly into .png / .jpg (stripping metadata), while WebP/PDF rejected
        from io import BytesIO
        from PIL import Image, PngImagePlugin

        webp_buf = BytesIO()
        Image.new("RGB", (8, 8), (20, 80, 180)).save(webp_buf, format="WEBP")
        bad_webp = await client.post(
            "/api/v1/admin/uploads/image",
            files={"file": ("route.webp", webp_buf.getvalue(), "image/webp")},
            headers=csrf,
        )
        assert bad_webp.status_code == 400

        bad_doc = await client.post(
            "/api/v1/admin/uploads/image",
            files={"file": ("doc.pdf", b"%PDF-1.4\n1 0 obj\n<<>>\nendobj", "application/pdf")},
            headers=csrf,
        )
        assert bad_doc.status_code == 400

        buf = BytesIO()
        meta = PngImagePlugin.PngInfo()
        meta.add_text("Comment", "<script>alert(1)</script>")
        Image.new("RGB", (8, 8), (20, 80, 180)).save(buf, format="PNG", pnginfo=meta)
        good_upload = await client.post(
            "/api/v1/admin/uploads/image",
            files={"file": ("route.png", buf.getvalue(), "image/png")},
            headers=csrf,
        )
        assert good_upload.status_code == 200
        img_url = good_upload.json()["url"]
        assert img_url.startswith("/uploads/") and img_url.endswith(".png")

        # Verify uploaded file served cleanly with nosniff + sandbox CSP and stripped metadata
        fetched = await client.get(img_url)
        assert fetched.status_code == 200
        assert fetched.headers.get("X-Content-Type-Options") == "nosniff"
        assert fetched.headers.get("content-type") == "image/png"
        assert b"<script>" not in fetched.content

        # Verify route creation + cleanup
        created_dest = await client.post(
            "/api/v1/admin/destinations",
            json={
                "slug": "vapt-test-route",
                "name": "Trichy → VAPT Route",
                "region": "Tamil Nadu",
                "distance_km": 95,
                "estimated_duration": "2h",
                "starting_price": "1900",
                "summary": "VAPT verification route",
                "image_url": img_url,
            },
            headers=csrf,
        )
        assert created_dest.status_code == 201
        dest_id = created_dest.json()["id"]
        try:
            # Verify PUT /admin/bookings enforces state machine when booking exists
            bookings_res = await client.get("/api/v1/admin/bookings?page_size=1")
            items = bookings_res.json().get("items", [])
            if items and items[0]["status"] == "pending":
                bid = items[0]["id"]
                bad_jump = await client.put(
                    f"/api/v1/admin/bookings/{bid}",
                    json={"status": "in_progress"},
                    headers=csrf,
                )
                assert bad_jump.status_code == 400
        finally:
            await client.delete(f"/api/v1/admin/destinations/{dest_id}", headers=csrf)
            saved_access = client.cookies.get("aurelia_access")
            await client.post("/api/v1/auth/logout", headers=csrf)
            # Replaying pre-logout access JWT must fail immediately server-side
            if saved_access:
                replay_res = await client.get(
                    "/api/v1/admin/analytics",
                    cookies={"aurelia_access": saved_access},
                )
                assert replay_res.status_code == 401
            uploaded_file = Path(settings.UPLOAD_DIR) / Path(img_url).name
            uploaded_file.unlink(missing_ok=True)
            async with AsyncSessionLocal() as db:
                await db.execute(delete(AuditLog).where(AuditLog.resource_id == dest_id))
                await db.execute(delete(AuditLog).where(AuditLog.resource_id == img_url))
                await db.commit()


def test_password_policy_requires_mixed_case_digit_and_symbol():
    for weak in ["Short1!", "ALLUPPER1!", "alllower1!", "NoDigits!!", "NoSpecial123"]:
        with pytest.raises(ValueError):
            validate_password_strength(weak)
    assert validate_password_strength("Strong!Pass2026") == "Strong!Pass2026"


@pytest.mark.asyncio
async def test_host_header_https_secure_cookies_and_reauth_rate_limit(ephemeral_super_admin):
    await rate_limiter.reset()
    admin_email = ephemeral_super_admin["email"]
    admin_password = ephemeral_super_admin["password"]
    secret = ephemeral_super_admin["secret"]

    async with AsyncClient(transport=ASGITransport(app=app), base_url="https://test") as client:
        # Host header injection blocked
        spoof_res = await client.get("/api/v1/health", headers={"Host": "evil.attacker.example"})
        assert spoof_res.status_code == 400

        # Public bootstrap sets no-store cache protection
        boot_res = await client.get("/api/v1/public/bootstrap")
        assert boot_res.status_code == 200
        assert "no-store" in boot_res.headers.get("Cache-Control", "")

        # HTTPS requests set Secure on aurelia_csrf cookie
        csrf_res = await client.get("/api/v1/auth/csrf")
        assert csrf_res.status_code == 200
        set_cookies = csrf_res.headers.get_list("set-cookie")
        assert any("aurelia_csrf=" in c and "; Secure" in c for c in set_cookies)
        csrf = {"X-CSRF-Token": csrf_res.json()["csrf_token"]}

        # Untrusted Origin is rejected by CORS; trusted Origin does not return wildcard
        evil_cors = await client.get("/api/v1/public/bootstrap", headers={"Origin": "https://evil.attacker.example"})
        assert evil_cors.headers.get("access-control-allow-origin") is None

        trusted_origin = settings.cors_origin_list[0]
        # Login over HTTPS -> sets Secure + HttpOnly + SameSite=strict MFA challenge cookie, no session cookies yet
        login_res = await client.post(
            "/api/v1/auth/login",
            json={"email": admin_email, "password": admin_password},
            headers={**csrf, "Origin": trusted_origin},
        )
        assert login_res.status_code == 200
        assert login_res.json()["mfa_required"] is True
        assert login_res.headers.get("access-control-allow-origin") == trusted_origin
        assert login_res.headers.get("access-control-allow-origin") != "*"
        pending_cookies = login_res.headers.get_list("set-cookie")
        assert any("aurelia_mfa_pending=" in c and "; HttpOnly" in c and "; Secure" in c for c in pending_cookies)

        # Complete MFA over HTTPS -> auth cookies must carry Secure + HttpOnly flags, unique refresh token
        mfa_res = await client.post(
            "/api/v1/auth/mfa-verify",
            json={"code": pyotp.TOTP(secret).now()},
            headers=csrf,
        )
        assert mfa_res.status_code == 200, mfa_res.text
        refresh_1 = client.cookies.get("aurelia_refresh")
        assert refresh_1 and not refresh_1.startswith("password-only.")
        mfa_cookies = mfa_res.headers.get_list("set-cookie")
        assert any("aurelia_access=" in c and "; HttpOnly" in c and "; Secure" in c for c in mfa_cookies)
        assert any("aurelia_refresh=" in c and "; HttpOnly" in c and "; Secure" in c for c in mfa_cookies)

        # Refresh produces strictly unique refresh token, and replaying refresh_1 triggers family revocation
        csrf = {"X-CSRF-Token": mfa_res.json()["csrf_token"]}
        ref_res = await client.post("/api/v1/auth/refresh", headers=csrf)
        assert ref_res.status_code == 200
        refresh_2 = client.cookies.get("aurelia_refresh")
        assert refresh_2 and refresh_2 != refresh_1
        csrf = {"X-CSRF-Token": ref_res.json()["csrf_token"]}

        reuse_res = await client.post(
            "/api/v1/auth/refresh",
            cookies={"aurelia_refresh": refresh_1, "aurelia_csrf": client.cookies.get("aurelia_csrf", "")},
            headers=csrf,
        )
        assert reuse_res.status_code == 401
        assert "compromised" in reuse_res.json()["detail"].lower()

        # Re-authenticate cleanly after family revocation
        csrf, _ = await _admin_mfa_login(client, email=admin_email, password=admin_password)

        # Unauthenticated direct browser navigation to /api/v1/admin/* redirects to /admin/login
        async with AsyncClient(transport=ASGITransport(app=app), base_url="https://test") as anon:
            nav_res = await anon.get(
                "/api/v1/admin/analytics",
                headers={"Accept": "text/html", "Sec-Fetch-Mode": "navigate"},
            )
            assert nav_res.status_code == 302
            assert nav_res.headers.get("location") == "/admin/login"

        # Reauth brute-force hits 429 rate limit
        try:
            statuses = []
            for _ in range(7):
                r = await client.post(
                    "/api/v1/auth/admin-reauth",
                    json={"password": "WrongPassword123!", "totp_code": "000000"},
                    headers=csrf,
                )
                statuses.append(r.status_code)
            assert 401 in statuses and 429 in statuses
        finally:
            await client.post("/api/v1/auth/logout", headers=csrf)
            async with AsyncSessionLocal() as db:
                adm = await db.scalar(select(User).where(User.email == admin_email))
                if adm:
                    adm.failed_login_attempts = 0
                    adm.locked_until = None
                    adm.mfa_last_timestep = None
                    await db.commit()


def test_security_logging_redaction_anomaly_and_production_warnings(monkeypatch):
    redacted = _redact_value("details", {"password": "secret", "token": "abc", "note": "Bearer xyz123", "ip": "1.2.3.4"})
    assert redacted["password"] == "[REDACTED]"
    assert redacted["token"] == "[REDACTED]"
    assert "[REDACTED]" in redacted["note"]
    assert redacted["ip"] == "1.2.3.4"

    # Trigger threshold on isolated synthetic actor key
    triggered = False
    for _ in range(5):
        triggered = track_security_anomaly("test_cat", "synthetic-actor", threshold=5, window_seconds=60)
    assert triggered is True

    # Production guardrail flags insecure combinations
    prod_settings = Settings(
        ENVIRONMENT="production",
        DEBUG=True,
        COOKIE_SECURE=False,
        ADMIN_AUTH_REQUIRED=False,
        JWT_SECRET_KEY="x" * 32,
        MFA_ENCRYPTION_KEY="y" * 44,
        CSRF_SECRET_KEY="z" * 32,
        POSTGRES_SSLMODE="disable",
    )
    warnings = prod_settings.production_security_warnings()
    assert len(warnings) >= 4


@pytest.mark.asyncio
async def test_mandatory_admin_mfa_enrollment_recovery_and_reset(ephemeral_super_admin):
    await rate_limiter.reset()
    test_email = f"vapt-admin-{uuid.uuid4().hex[:8]}@example.com"
    test_pw = "VaptAdmin!2026#"
    secret_1 = generate_totp_secret()
    admin_id: uuid.UUID | None = None

    async with AsyncSessionLocal() as db:
        u = User(
            email=test_email,
            full_name="VAPT Admin",
            phone="9876543299",
            password_hash=hash_password(test_pw),
            role="admin",
            is_active=True,
            email_verified=True,
            mfa_enabled=False,
        )
        db.add(u)
        await db.commit()
        await db.refresh(u)
        admin_id = u.id

    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="https://test") as client:
            csrf = await _csrf(client)
            # Admin without MFA cannot obtain session when ADMIN_MFA_REQUIRED=True
            no_mfa = await client.post("/api/v1/auth/login", json={"email": test_email, "password": test_pw}, headers=csrf)
            assert no_mfa.status_code == 403

            # Enable MFA on admin and verify login -> TOTP -> timestep replay block
            async with AsyncSessionLocal() as db:
                row = await db.scalar(select(User).where(User.id == admin_id))
                assert row is not None
                row.mfa_enabled = True
                row.mfa_secret_encrypted = encrypt_mfa_secret(secret_1)
                await db.commit()

            login_res = await client.post("/api/v1/auth/login", json={"email": test_email, "password": test_pw}, headers=csrf)
            assert login_res.status_code == 200 and login_res.json()["mfa_required"] is True
            totp_code = pyotp.TOTP(secret_1).now()
            ver_res = await client.post("/api/v1/auth/mfa-verify", json={"code": totp_code}, headers=csrf)
            assert ver_res.status_code == 200
            csrf = {"X-CSRF-Token": ver_res.json()["csrf_token"]}

            # Replaying same TOTP timestep rejected
            client.cookies.clear()
            csrf_re = await _csrf(client)
            relogin = await client.post("/api/v1/auth/login", json={"email": test_email, "password": test_pw}, headers=csrf_re)
            assert relogin.status_code == 200
            replay_totp = await client.post("/api/v1/auth/mfa-verify", json={"code": totp_code}, headers=csrf_re)
            assert replay_totp.status_code == 401

            # Enroll new TOTP secret -> confirms with 6-digit code & returns single-use recovery codes
            async with AsyncSessionLocal() as db:
                row = await db.scalar(select(User).where(User.id == admin_id))
                assert row is not None
                row.mfa_last_timestep = None
                await db.commit()
            csrf, _ = await _admin_mfa_login(client, email=test_email, password=test_pw)
            old_access = client.cookies.get("aurelia_access")
            reauth_res = await client.post(
                "/api/v1/auth/admin-reauth",
                json={"password": test_pw, "totp_code": pyotp.TOTP(secret_1).now()},
                headers=csrf,
            )
            assert reauth_res.status_code == 200

            enroll_start = await client.post("/api/v1/auth/mfa/enroll", headers=csrf)
            assert enroll_start.status_code == 200
            uri = enroll_start.json()["provisioning_uri"]
            new_secret = uri.split("secret=")[1].split("&")[0]
            confirm = await client.post(
                "/api/v1/auth/mfa/confirm",
                json={"code": pyotp.TOTP(new_secret).now()},
                headers=csrf,
            )
            assert confirm.status_code == 200
            recovery_codes = confirm.json()["recovery_codes"]
            assert len(recovery_codes) == 8

            # Prior session invalidated by enrollment
            if old_access:
                assert (await client.get("/api/v1/auth/me", cookies={"aurelia_access": old_access})).status_code == 401

            # Single-use recovery code login + replay rejection
            client.cookies.clear()
            csrf_r = await _csrf(client)
            rlogin = await client.post("/api/v1/auth/login", json={"email": test_email, "password": test_pw}, headers=csrf_r)
            assert rlogin.status_code == 200
            rec_ok = await client.post("/api/v1/auth/mfa-recover", json={"recovery_code": recovery_codes[0]}, headers=csrf_r)
            assert rec_ok.status_code == 200
            target_access = client.cookies.get("aurelia_access")
            assert target_access

            client.cookies.clear()
            csrf_r2 = await _csrf(client)
            await client.post("/api/v1/auth/login", json={"email": test_email, "password": test_pw}, headers=csrf_r2)
            rec_replay = await client.post("/api/v1/auth/mfa-recover", json={"recovery_code": recovery_codes[0]}, headers=csrf_r2)
            assert rec_replay.status_code == 401

        # Super admin resets target admin MFA -> revokes target active sessions immediately
        async with AsyncClient(transport=ASGITransport(app=app), base_url="https://test") as super_client:
            s_csrf, s_secret = await _admin_mfa_login(
                super_client,
                email=ephemeral_super_admin["email"],
                password=ephemeral_super_admin["password"],
            )
            s_reauth = await super_client.post(
                "/api/v1/auth/admin-reauth",
                json={"password": ephemeral_super_admin["password"], "totp_code": pyotp.TOTP(s_secret).now()},
                headers=s_csrf,
            )
            assert s_reauth.status_code == 200
            reset_res = await super_client.post(f"/api/v1/admin/admins/{admin_id}/reset-mfa", headers=s_csrf)
            assert reset_res.status_code == 200
            assert "totp_provisioning_uri" in reset_res.json()
            assert (await super_client.get("/api/v1/auth/me", cookies={"aurelia_access": target_access})).status_code == 401
    finally:
        async with AsyncSessionLocal() as db:
            if admin_id:
                await db.execute(delete(UserSession).where(UserSession.user_id == admin_id))
                await db.execute(delete(AuditLog).where(AuditLog.resource_id == str(admin_id)))
                await db.execute(delete(AuditLog).where(AuditLog.actor_id == admin_id))
                await db.execute(delete(User).where(User.id == admin_id))
            await db.commit()


@pytest.mark.asyncio
async def test_find_by_phone_otp_ownership_expiry_rate_limit_and_replay(monkeypatch):
    await rate_limiter.reset()
    sent_otps: list[tuple[str, str]] = []

    async def _fake_send_otp(*, customer_phone: str, otp_code: str) -> None:
        sent_otps.append((customer_phone, otp_code))

    monkeypatch.setattr("app.api.v1.bookings.send_booking_lookup_otp", _fake_send_otp)

    test_phone = "919876501234"
    unknown_phone = "919999988888"
    booking_id: uuid.UUID | None = None
    ref = f"KGR-VAPT-{uuid.uuid4().hex[:6].upper()}"

    async with AsyncSessionLocal() as db:
        vehicle = await db.scalar(select(Vehicle).limit(1))
        assert vehicle is not None
        b = Booking(
            booking_reference=ref,
            vehicle_id=vehicle.id,
            trip_type="outstation",
            pickup_location="Trichy",
            destination_text="Chennai",
            travel_date=date.today() + timedelta(days=2),
            pickup_time=time(10, 0),
            passengers=2,
            customer_name="OTP Test Guest",
            customer_phone=test_phone,
            customer_email="otpguest@example.com",
            status="pending",
            tracking_token_hash="vapt_dummy_hash",
        )
        db.add(b)
        await db.commit()
        await db.refresh(b)
        booking_id = b.id

    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="https://test") as client:
            csrf = await _csrf(client)

            # Unauthenticated /find-by-phone without valid OTP challenge cannot reveal references
            unverified = await client.post(
                "/api/v1/bookings/find-by-phone",
                json={"customer_phone": test_phone, "challenge_id": "forged-challenge-id", "otp_code": "123456"},
                headers=csrf,
            )
            assert unverified.status_code == 401

            # Unknown number yields identical generic response and dispatches zero OTPs
            unk = await client.post(
                "/api/v1/bookings/find-by-phone/request-otp",
                json={"customer_phone": unknown_phone},
                headers=csrf,
            )
            assert unk.status_code == 200
            assert len(sent_otps) == 0

            # Request 1st OTP, then request 2nd OTP (invalidating 1st)
            ch1_res = await client.post(
                "/api/v1/bookings/find-by-phone/request-otp",
                json={"customer_phone": test_phone},
                headers=csrf,
            )
            assert ch1_res.status_code == 200
            ch1 = ch1_res.json()["challenge_id"]
            otp1 = sent_otps[-1][1]

            ch2_res = await client.post(
                "/api/v1/bookings/find-by-phone/request-otp",
                json={"customer_phone": test_phone},
                headers=csrf,
            )
            assert ch2_res.status_code == 200
            ch2 = ch2_res.json()["challenge_id"]
            otp2 = sent_otps[-1][1]

            # Old OTP challenge invalidated by newer OTP request
            old_try = await client.post(
                "/api/v1/bookings/find-by-phone",
                json={"customer_phone": test_phone, "challenge_id": ch1, "otp_code": otp1},
                headers=csrf,
            )
            assert old_try.status_code == 401

            # Wrong OTP rejected; valid OTP succeeds once; immediate replay blocked
            bad_try = await client.post(
                "/api/v1/bookings/find-by-phone",
                json={"customer_phone": test_phone, "challenge_id": ch2, "otp_code": "000000" if otp2 != "000000" else "111111"},
                headers=csrf,
            )
            assert bad_try.status_code == 401

            good_try = await client.post(
                "/api/v1/bookings/find-by-phone",
                json={"customer_phone": test_phone, "challenge_id": ch2, "otp_code": otp2},
                headers=csrf,
            )
            assert good_try.status_code == 200
            assert any(item["booking_reference"] == ref for item in good_try.json())

            replay_try = await client.post(
                "/api/v1/bookings/find-by-phone",
                json={"customer_phone": test_phone, "challenge_id": ch2, "otp_code": otp2},
                headers=csrf,
            )
            assert replay_try.status_code == 401

            # Isolate verify rate limiter before testing expiry check (keep OTP request limiter active)
            await rate_limiter.reset("find_phone:")

            # Expired challenge rejected
            ch3_res = await client.post(
                "/api/v1/bookings/find-by-phone/request-otp",
                json={"customer_phone": test_phone},
                headers=csrf,
            )
            assert ch3_res.status_code == 200
            ch3 = ch3_res.json()["challenge_id"]
            otp3 = sent_otps[-1][1]
            async with AsyncSessionLocal() as db:
                row = await db.scalar(select(BookingLookupOtp).where(BookingLookupOtp.challenge_id == ch3))
                assert row is not None
                row.expires_at = datetime.now(timezone.utc) - timedelta(seconds=10)
                await db.commit()
            exp_try = await client.post(
                "/api/v1/bookings/find-by-phone",
                json={"customer_phone": test_phone, "challenge_id": ch3, "otp_code": otp3},
                headers=csrf,
            )
            assert exp_try.status_code == 401

            # Exceeding 3 OTP requests within 300s triggers rate limit (429)
            ch4_res = await client.post(
                "/api/v1/bookings/find-by-phone/request-otp",
                json={"customer_phone": test_phone},
                headers=csrf,
            )
            assert ch4_res.status_code == 429
    finally:
        async with AsyncSessionLocal() as db:
            if booking_id:
                await db.execute(delete(BookingStatusHistory).where(BookingStatusHistory.booking_id == booking_id))
                await db.execute(delete(Booking).where(Booking.id == booking_id))
            await db.execute(delete(BookingLookupOtp).where(BookingLookupOtp.expires_at < datetime.now(timezone.utc) + timedelta(minutes=10)))
            await db.commit()


def test_backup_aes_256_gcm_integrity_and_tamper_rejection(tmp_path: Path):
    scripts_dir = str(Path(__file__).resolve().parents[2] / "scripts")
    if scripts_dir not in sys.path:
        sys.path.insert(0, scripts_dir)
    from backup_crypto import HEADER, decrypt_stream, encrypt_stream

    src = tmp_path / "sample.dump.gz"
    enc = tmp_path / "sample.dump.gz.gcm"
    payload = b"PGDMP-synthetic-test-payload-" * 20
    src.write_bytes(payload)

    key = "vapt-test-backup-key-32bytes-minimum"
    encrypt_stream(key, str(src), str(enc))
    blob = bytearray(enc.read_bytes())
    assert bytes(blob[: len(HEADER)]) == HEADER
    assert decrypt_stream(key, str(enc)) == payload

    # Flip 1 byte near ciphertext tail -> GCM authentication tag must fail
    blob[-5] ^= 0xFF
    enc.write_bytes(bytes(blob))
    with pytest.raises(InvalidTag):
        decrypt_stream(key, str(enc))


def test_frontend_builds_exclude_sourcemaps_and_secrets():
    root = Path(__file__).resolve().parents[2]
    secret_markers = ["JWT_SECRET_KEY", "MFA_ENCRYPTION_KEY", "BACKUP_ENCRYPTION_KEY", "CSRF_SECRET_KEY", "postgres_app_password"]
    if settings.JWT_SECRET_KEY and len(settings.JWT_SECRET_KEY) >= 16:
        secret_markers.append(settings.JWT_SECRET_KEY)

    for app_dir in ("frontend", "admin-portal"):
        dist = root / app_dir / "dist"
        if not dist.exists():
            continue
        assert list(dist.rglob("*.map")) == [], f"Source maps found in {dist}"
        for bundle in dist.rglob("*.js"):
            text = bundle.read_text(encoding="utf-8", errors="ignore")
            for marker in secret_markers:
                assert marker not in text, f"Secret marker {marker} found in {bundle}"


@pytest.mark.asyncio
async def test_rbac_idor_bola_and_password_reset_session_revocation(ephemeral_super_admin):
    await rate_limiter.reset()
    suffix = uuid.uuid4().hex[:8]
    cust_a_email = f"cust-a-{suffix}@example.com"
    cust_b_email = f"cust-b-{suffix}@example.com"
    reg_admin_email = f"reg-admin-{suffix}@example.com"
    pw = "VaptStrong!2026"
    reg_secret = generate_totp_secret()

    cust_a_id: uuid.UUID | None = None
    cust_b_id: uuid.UUID | None = None
    reg_admin_id: uuid.UUID | None = None
    cust_b_booking_id: uuid.UUID | None = None
    cust_b_notif_id: uuid.UUID | None = None
    reset_tok = f"reset-{uuid.uuid4().hex}"

    from app.core.security import hash_token

    async with AsyncSessionLocal() as db:
        vehicle = await db.scalar(select(Vehicle).limit(1))
        assert vehicle is not None

        ca = User(email=cust_a_email, full_name="Cust A", phone="9876500001", password_hash=hash_password(pw), role="customer", is_active=True, email_verified=True)
        cb = User(email=cust_b_email, full_name="Cust B", phone="9876500002", password_hash=hash_password(pw), role="customer", is_active=True, email_verified=True)
        ra = User(
            email=reg_admin_email,
            full_name="Regular Admin",
            phone="9876500003",
            password_hash=hash_password(pw),
            role="admin",
            is_active=True,
            email_verified=True,
            mfa_enabled=True,
            mfa_secret_encrypted=encrypt_mfa_secret(reg_secret),
        )
        db.add_all([ca, cb, ra])
        await db.flush()
        cust_a_id, cust_b_id, reg_admin_id = ca.id, cb.id, ra.id

        bk = Booking(
            booking_reference=f"KGR-BOLA-{suffix.upper()}",
            customer_id=cb.id,
            vehicle_id=vehicle.id,
            trip_type="outstation",
            pickup_location="Trichy",
            destination_text="Madurai",
            travel_date=date.today() + timedelta(days=3),
            pickup_time=time(10, 0),
            passengers=2,
            customer_name="Cust B",
            customer_phone="9876500002",
            customer_email=cust_b_email,
            status="pending",
            tracking_token_hash="bola_dummy_hash",
        )
        nt = Notification(recipient_user_id=cb.id, recipient_role="customer", title="Cust B Alert", message="Private alert", category="booking")
        vt = VerificationToken(
            user_id=ca.id,
            purpose="password_reset",
            token_hash=hash_token(reset_tok),
            expires_at=datetime.now(timezone.utc) + timedelta(minutes=15),
        )
        db.add_all([bk, nt, vt])
        await db.commit()
        cust_b_booking_id, cust_b_notif_id = bk.id, nt.id

    try:
        # 1. Customer A IDOR/BOLA + Admin privilege escalation blocks + Password reset session revocation
        async with AsyncClient(transport=ASGITransport(app=app), base_url="https://test") as ca_client:
            csrf = await _csrf(ca_client)
            lres = await ca_client.post("/api/v1/auth/login", json={"email": cust_a_email, "password": pw}, headers=csrf)
            assert lres.status_code == 200
            csrf = {"X-CSRF-Token": lres.json()["csrf_token"]}
            ca_access = ca_client.cookies.get("aurelia_access")

            assert (await ca_client.get("/api/v1/admin/analytics")).status_code == 403
            assert (await ca_client.get("/api/v1/admin/admins")).status_code == 403
            assert (await ca_client.get(f"/api/v1/bookings/my/{cust_b_booking_id}")).status_code == 404
            assert (
                await ca_client.post(
                    f"/api/v1/bookings/my/{cust_b_booking_id}/cancel",
                    json={"reason": "Unauthorized attempt"},
                    headers=csrf,
                )
            ).status_code == 404
            assert (await ca_client.post(f"/api/v1/customer/notifications/{cust_b_notif_id}/read", headers=csrf)).status_code == 404

            # Password reset revokes Cust A existing access cookie immediately
            rp = await ca_client.post(
                "/api/v1/auth/reset-password",
                json={"token": reset_tok, "new_password": "NewStrong!Pass2026"},
                headers=csrf,
            )
            assert rp.status_code == 200
            assert (await ca_client.get("/api/v1/auth/me", cookies={"aurelia_access": ca_access or ""})).status_code == 401

        # 2. Regular admin blocked from super-admin endpoints; super_admin self-demotion blocked; deactivation revokes session
        async with AsyncClient(transport=ASGITransport(app=app), base_url="https://test") as ra_client:
            ra_csrf, _ = await _admin_mfa_login(ra_client, email=reg_admin_email, password=pw)
            ra_access = ra_client.cookies.get("aurelia_access")
            assert (await ra_client.get("/api/v1/admin/admins")).status_code == 403
            assert (await ra_client.post(f"/api/v1/admin/admins/{reg_admin_id}/reset-mfa", headers=ra_csrf)).status_code == 403

            async with AsyncClient(transport=ASGITransport(app=app), base_url="https://test") as sa_client:
                sa_csrf, sa_secret = await _admin_mfa_login(
                    sa_client,
                    email=ephemeral_super_admin["email"],
                    password=ephemeral_super_admin["password"],
                )
                sa_reauth = await sa_client.post(
                    "/api/v1/auth/admin-reauth",
                    json={"password": ephemeral_super_admin["password"], "totp_code": pyotp.TOTP(sa_secret).now()},
                    headers=sa_csrf,
                )
                assert sa_reauth.status_code == 200

                sa_id = ephemeral_super_admin["id"]

                assert (await sa_client.patch(f"/api/v1/admin/admins/{sa_id}", json={"is_active": False}, headers=sa_csrf)).status_code == 400
                assert (await sa_client.patch(f"/api/v1/admin/admins/{sa_id}", json={"role": "admin"}, headers=sa_csrf)).status_code == 400

                deact = await sa_client.patch(f"/api/v1/admin/admins/{reg_admin_id}", json={"is_active": False}, headers=sa_csrf)
                assert deact.status_code == 200
                assert (await ra_client.get("/api/v1/auth/me", cookies={"aurelia_access": ra_access or ""})).status_code == 401
    finally:
        async with AsyncSessionLocal() as db:
            if cust_b_booking_id:
                await db.execute(delete(Booking).where(Booking.id == cust_b_booking_id))
            if cust_b_notif_id:
                await db.execute(delete(Notification).where(Notification.id == cust_b_notif_id))
            for uid in [cust_a_id, cust_b_id, reg_admin_id]:
                if uid:
                    await db.execute(delete(VerificationToken).where(VerificationToken.user_id == uid))
                    await db.execute(delete(UserSession).where(UserSession.user_id == uid))
                    await db.execute(delete(AuditLog).where(AuditLog.actor_id == uid))
                    await db.execute(delete(AuditLog).where(AuditLog.resource_id == str(uid)))
                    await db.execute(delete(User).where(User.id == uid))
            await db.commit()


@pytest.mark.asyncio
async def test_messaging_and_email_logs_redact_pii_tokens_and_otps(caplog):
    caplog.set_level(logging.INFO)
    secret_otp = "654321"
    raw_phone = "9876543210"
    raw_email = "pii.test.user@example.com"

    await send_booking_lookup_otp(customer_phone=raw_phone, otp_code=secret_otp)
    async with AsyncSessionLocal() as db:
        await send_email(
            db,
            recipient_email=raw_email,
            subject="Reset Token Test — SECRET-REF",
            body_text=f"Reset link https://example.com/?token=supersecret123 otp={secret_otp}",
        )
        await db.commit()
        row = await db.scalar(select(EmailLog).order_by(EmailLog.created_at.desc()).limit(1))
        assert row is not None
        assert row.body_preview == "[REDACTED_OUTBOX_BODY]"
        assert raw_email not in row.recipient_email
        await db.execute(delete(EmailLog).where(EmailLog.id == row.id))
        await db.commit()

    joined = caplog.text
    assert _mask_email("pii.test.user@example.com") == "p***@example.com"
    assert secret_otp not in joined
    assert raw_phone not in joined
    assert raw_email not in joined
    assert "supersecret123" not in joined
