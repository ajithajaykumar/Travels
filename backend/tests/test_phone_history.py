from datetime import date, datetime, time, timedelta, timezone
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import delete, select

from app.core.config import get_settings
from app.db.session import AsyncSessionLocal, engine
from app.main import app
from app.models import Booking, Vehicle


@pytest.fixture
async def phone_bookings():
    await engine.dispose()
    number = f"8{uuid4().int % 10**9:09d}"
    now = datetime.now(timezone.utc)
    refs = [f"KGR-{uuid4().hex[:24].upper()}" for _ in range(2)]
    async with AsyncSessionLocal() as db:
        vehicle_id = await db.scalar(select(Vehicle.id).limit(1))
        for offset, ref in enumerate(refs):
            db.add(Booking(
                booking_reference=ref,
                vehicle_id=vehicle_id,
                trip_type="outstation",
                pickup_location="Trichy Junction",
                destination_text="Madurai",
                travel_date=date.today() + timedelta(days=offset + 3),
                pickup_time=time(9),
                passengers=2,
                customer_name="Phone History Test",
                customer_email="phone-history@example.com",
                customer_phone=f"+91 {number}" if offset == 0 else number,
                created_at=now + timedelta(seconds=offset),
            ))
        await db.commit()
    try:
        yield number, refs
    finally:
        async with AsyncSessionLocal() as db:
            await db.execute(delete(Booking).where(Booking.booking_reference.in_(refs)))
            await db.commit()
        await engine.dispose()


async def test_local_demo_finds_all_matches_without_otp(phone_bookings, monkeypatch):
    number, refs = phone_bookings
    settings = get_settings()
    monkeypatch.setattr(settings, "ENVIRONMENT", "development")
    monkeypatch.setattr(settings, "DEMO_BOOKING_PHONE_LOOKUP", True)
    transport = ASGITransport(app=app, client=("127.0.0.1", 49001))
    async with AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
        csrf = {"X-CSRF-Token": (await client.get("/api/v1/auth/csrf")).json()["csrf_token"]}
        result = await client.post("/api/v1/bookings/history-by-phone", json={"customer_phone": f"0{number}"}, headers=csrf)
        assert result.status_code == 200, result.text
        assert [item["booking_reference"] for item in result.json()] == refs[::-1]
        assert "customer_phone" not in result.json()[0]
        assert "pickup_location" not in result.json()[0]


@pytest.mark.parametrize(("environment", "client_ip"), [("production", "127.0.0.1"), ("development", "192.0.2.1")])
async def test_public_history_requires_a_matching_saved_reference(phone_bookings, monkeypatch, environment, client_ip):
    number, refs = phone_bookings
    settings = get_settings()
    monkeypatch.setattr(settings, "ENVIRONMENT", environment)
    monkeypatch.setattr(settings, "DEMO_BOOKING_PHONE_LOOKUP", True)
    transport = ASGITransport(app=app, client=(client_ip, 49002))
    async with AsyncClient(transport=transport, base_url="https://127.0.0.1") as client:
        csrf = {"X-CSRF-Token": (await client.get("/api/v1/auth/csrf")).json()["csrf_token"]}
        unknown = await client.post("/api/v1/bookings/history-by-phone", json={"customer_phone": number}, headers=csrf)
        assert unknown.status_code == 200, unknown.text
        assert unknown.json() == []

        saved = {"customer_phone": number, "saved_references": [refs[0]]}
        result = await client.post("/api/v1/bookings/history-by-phone", json=saved, headers=csrf)
        assert result.status_code == 200, result.text
        assert [item["booking_reference"] for item in result.json()] == [refs[0]]

        saved["customer_phone"] = f"1{number[1:]}"
        wrong_phone = await client.post("/api/v1/bookings/history-by-phone", json=saved, headers=csrf)
        assert wrong_phone.json() == []
