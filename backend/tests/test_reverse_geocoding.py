from functools import partial

from httpx import ASGITransport, AsyncClient, MockTransport, Response
from pydantic import SecretStr

from app.core.config import get_settings
from app.main import app
from app.services import geocoding


async def test_reverse_geocoding_validates_coordinates_and_handles_provider_outages(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "GEOAPIFY_API_KEY", SecretStr("test-key"))
    provider_calls = 0

    def geoapify(request):
        nonlocal provider_calls
        provider_calls += 1
        assert request.url.host == "api.geoapify.com"
        assert request.url.path == "/v1/geocode/reverse"
        assert request.url.params["lat"] == "10.7905"
        assert request.url.params["lon"] == "78.7047"
        assert request.url.params["apiKey"] == "test-key"
        if provider_calls == 2:
            return Response(200, json={"features": [{"properties": {"formatted": "Srirangam, Tiruchirappalli"}}]})
        if provider_calls == 3:
            return Response(200, json={"features": []})
        return Response(503)

    monkeypatch.setattr(geocoding.httpx, "AsyncClient", partial(AsyncClient, transport=MockTransport(geoapify)))
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        csrf = (await client.get("/api/v1/auth/csrf")).json()["csrf_token"]
        client.headers["X-CSRF-Token"] = csrf
        endpoint = "/api/v1/public/reverse-geocode"
        coordinates = {"latitude": 10.7905, "longitude": 78.7047}
        invalid = await client.post(endpoint, json={**coordinates, "latitude": 91})
        assert invalid.status_code == 422
        assert provider_calls == 0

        found = await client.post(endpoint, json=coordinates)
        assert found.status_code == 200
        assert found.json() == {"address": "Srirangam, Tiruchirappalli"}
        assert "no-store" in found.headers["Cache-Control"]
        assert (await client.post(endpoint, json=coordinates)).status_code == 404
        assert (await client.post(endpoint, json=coordinates)).status_code == 503

        monkeypatch.setattr(settings, "GEOAPIFY_API_KEY", SecretStr(""))
        assert (await client.post(endpoint, json=coordinates)).status_code == 503
        assert provider_calls == 5
