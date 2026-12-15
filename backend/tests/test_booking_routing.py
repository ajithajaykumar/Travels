from datetime import date, timedelta
from decimal import Decimal
from uuid import uuid4

import httpx
import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.core.config import get_settings
from app.db.session import AsyncSessionLocal
from app.main import app
from app.models import Booking
from app.services import routing


@pytest.fixture
def mapping_provider(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "OSRM_BASE_URL", "https://routing.example.test")
    monkeypatch.setattr(settings, "OSRM_ALLOW_GPS", True)
    monkeypatch.setattr(settings, "NOMINATIM_BASE_URL", "https://geocoding.example.test")
    monkeypatch.setattr(routing, "osrm", routing.OsrmClient())
    requests = []

    def respond(request):
        requests.append(request)
        if request.url.path.startswith("/route/v1/driving/"):
            if "77.70000,10.10000" in request.url.path:
                return httpx.Response(503)
            return httpx.Response(200, json={"code": "Ok", "routes": [{
                "distance": 305500,
                "duration": 17934,
                "geometry": {"type": "LineString", "coordinates": [[78.69304, 10.83119], [79.31728, 9.28811]]},
            }]})
        place = {"display_name": "Meenakshi Temple, Madurai, India", "lat": "9.91970", "lon": "78.11940"}
        if request.url.path == "/search":
            return httpx.Response(200, json=[place])
        if request.url.path == "/reverse":
            return httpx.Response(200, json=place)
        raise AssertionError(f"Unexpected provider endpoint {request.url.path}")

    monkeypatch.setattr(httpx, "AsyncClient", lambda **kwargs: AsyncClient(transport=httpx.MockTransport(respond), **kwargs))
    return requests


async def test_package_route_drives_quote_and_saved_request(mapping_provider, monkeypatch):
    async with AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        csrf = {"X-CSRF-Token": (await client.get("/api/v1/auth/csrf")).json()["csrf_token"]}
        data = (await client.get("/api/v1/public/bootstrap")).json()
        destination = next(item for item in data["destinations"] if item["slug"] == "trichy-madurai-rameswaram")
        trip = {
            "trip_type": "outstation",
            "pickup_location": "Chathiram Bus Stand, Trichy",
            "destination": destination["name"],
            "destination_id": destination["id"],
            "vehicle_id": data["vehicles"][0]["id"],
            "travel_date": (date.today() + timedelta(days=3)).isoformat(),
            "pickup_time": "10:00",
        }
        preview = await client.post("/api/v1/bookings/quote", json=trip, headers=csrf)
        assert preview.status_code == 200, preview.text
        quote = preview.json()
        assert quote["route"]["distance_km"] == 305.5
        assert quote["route"]["duration_minutes"] == 299
        assert quote["route"]["coordinates"][0] == [78.69304, 10.83119]
        assert not quote["standard_route"]

        different_car = await client.post("/api/v1/bookings/quote", json={**trip, "vehicle_id": data["vehicles"][1]["id"]}, headers=csrf)
        assert different_car.json()["route"] == quote["route"]
        # A different backend worker can save the quote without refetching OSRM.
        monkeypatch.setattr(routing, "osrm", routing.OsrmClient())
        receipt = await client.post("/api/v1/bookings/request", json={
            **trip,
            "route_estimate_token": quote["route_estimate_token"],
            "passengers": 2,
            "request_id": str(uuid4()),
            "customer_name": "Routing Test",
            "customer_email": "routing@example.com",
            "customer_phone": "+919876543210",
        }, headers=csrf)
        assert receipt.status_code == 201, receipt.text

        async with AsyncSessionLocal() as db:
            booking = await db.scalar(select(Booking).where(Booking.booking_reference == receipt.json()["booking_reference"]))
            assert booking.quoted_price == Decimal(quote["quoted_price"])
            await db.delete(booking)
            await db.commit()

        assert len(mapping_provider) == 1
        assert mapping_provider[0].url.path.endswith("78.69304,10.83119;78.11940,9.91970;79.31728,9.28811")
        assert mapping_provider[0].url.params["geometries"] == "geojson"

        failed_route = await client.post("/api/v1/bookings/quote", json={
            **trip, "pickup_coordinates": {"latitude": 10.1, "longitude": 77.7},
        }, headers=csrf)
        fallback = failed_route.json()
        assert fallback["route"] is None and fallback["standard_route"]
        assert Decimal(fallback["quoted_price"]) < Decimal(quote["quoted_price"])

        manual_trip = {**trip, "destination": "An unlisted landmark", "destination_id": None}
        manual_quote = await client.post("/api/v1/bookings/quote", json=manual_trip, headers=csrf)
        assert manual_quote.json()["quoted_price"] is None
        manual_receipt = await client.post("/api/v1/bookings/request", json={
            **manual_trip,
            "passengers": 2,
            "request_id": str(uuid4()),
            "customer_name": "Manual Fare Test",
            "customer_email": "manual-fare@example.com",
            "customer_phone": "+919876543210",
        }, headers=csrf)
        assert manual_receipt.status_code == 201, manual_receipt.text
        async with AsyncSessionLocal() as db:
            booking = await db.scalar(select(Booking).where(Booking.booking_reference == manual_receipt.json()["booking_reference"]))
            assert booking.quoted_price is None
            await db.delete(booking)
            await db.commit()


async def test_nominatim_search_and_reverse(mapping_provider, monkeypatch):
    async with AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        csrf = {"X-CSRF-Token": (await client.get("/api/v1/auth/csrf")).json()["csrf_token"]}
        search = await client.post("/api/v1/public/locations/search", json={"query": "Meenakshi Temple"}, headers=csrf)
        place = {"label": "Meenakshi Temple, Madurai, India", "latitude": 9.9197, "longitude": 78.1194}
        assert search.json() == [place]
        assert mapping_provider[0].url.params["countrycodes"] == "in"
        reverse = await client.post("/api/v1/public/locations/reverse", json={"latitude": 9.9197, "longitude": 78.1194}, headers=csrf)
        assert reverse.json() == place

        monkeypatch.setattr(get_settings(), "NOMINATIM_BASE_URL", "https://nominatim.openstreetmap.org")
        disabled = await client.post("/api/v1/public/locations/search", json={"query": "Meenakshi Temple"}, headers=csrf)
        assert disabled.status_code == 503
        assert len(mapping_provider) == 2
