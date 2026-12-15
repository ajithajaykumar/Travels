import asyncio
import logging
from urllib.parse import urlsplit

import httpx
from fastapi import HTTPException

from app.core.config import get_settings
from app.schemas.booking import GeocodedPlace, RouteCoordinates

logger = logging.getLogger(__name__)


def configured_nominatim_url() -> str | None:
    base_url = get_settings().NOMINATIM_BASE_URL.strip().rstrip("/")
    try:
        endpoint = urlsplit(base_url)
    except ValueError:
        return None
    # Booking addresses and device locations use a provider configured for customer data.
    if endpoint.scheme not in {"http", "https"} or not endpoint.hostname:
        return None
    if endpoint.hostname.rstrip(".") == "nominatim.openstreetmap.org":
        return None
    return base_url


async def _lookup(path: str, params: dict[str, str | float | int]) -> object:
    base_url = configured_nominatim_url()
    if not base_url:
        raise HTTPException(status_code=503, detail="Address lookup is unavailable. You can enter the address manually.")
    try:
        async with asyncio.timeout(4), httpx.AsyncClient(
            timeout=3,
            headers={"User-Agent": "KGR-Travels/1.0 (booking address lookup)"},
        ) as client:
            response = await client.get(f"{base_url}/{path}", params={"format": "jsonv2", **params})
            if response.status_code == 404 and path == "reverse":
                return None
            response.raise_for_status()
            return response.json()
    except (httpx.HTTPError, httpx.InvalidURL, TimeoutError, ValueError) as exc:
        logger.info("Nominatim lookup unavailable (%s)", type(exc).__name__)
        raise HTTPException(status_code=503, detail="Address lookup is unavailable. You can enter the address manually.") from None


def _parse_place(result: object) -> GeocodedPlace | None:
    if not isinstance(result, dict) or not isinstance(result.get("display_name"), str):
        return None
    try:
        return GeocodedPlace(
            label=result["display_name"][:255],
            latitude=result.get("lat"),
            longitude=result.get("lon"),
        )
    except ValueError:
        return None


async def find_places(query: str) -> list[GeocodedPlace]:
    data = await _lookup("search", {"q": query, "countrycodes": "in", "limit": 5})
    if not isinstance(data, list):
        raise HTTPException(status_code=503, detail="Address lookup is unavailable. You can enter the address manually.")
    return [place for result in data[:5] if (place := _parse_place(result)) is not None]


async def reverse_place(coordinates: RouteCoordinates) -> GeocodedPlace | None:
    data = await _lookup("reverse", {"lat": coordinates.latitude, "lon": coordinates.longitude, "zoom": 18})
    return _parse_place(data)
