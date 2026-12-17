import asyncio
import logging

import httpx
from fastapi import HTTPException

from app.core.config import get_settings
from app.schemas.booking import ReverseGeocodeRequest

logger = logging.getLogger(__name__)


async def reverse_geocode(coordinates: ReverseGeocodeRequest) -> str | None:
    api_key = get_settings().GEOAPIFY_API_KEY.get_secret_value().strip()
    unavailable = "Address lookup is unavailable. Enter an address or landmark."
    if not api_key:
        raise HTTPException(status_code=503, detail=unavailable)

    try:
        async with asyncio.timeout(10), httpx.AsyncClient(timeout=4) as client:
            for attempt in range(2):
                try:
                    response = await client.get(
                        "https://api.geoapify.com/v1/geocode/reverse",
                        params={
                            "lat": round(coordinates.latitude, 5),
                            "lon": round(coordinates.longitude, 5),
                            "limit": 1,
                            "lang": "en",
                            "apiKey": api_key,
                        },
                    )
                    response.raise_for_status()
                except (httpx.TimeoutException, httpx.NetworkError, httpx.HTTPStatusError) as exc:
                    if attempt or (
                        isinstance(exc, httpx.HTTPStatusError)
                        and exc.response.status_code not in {502, 503, 504}
                    ):
                        raise
                else:
                    break
            features = response.json()["features"]
            if not features:
                return None
            address = features[0]["properties"].get("formatted")
    except httpx.HTTPStatusError as exc:
        logger.warning("Geoapify reverse lookup returned HTTP %s", exc.response.status_code)
        raise HTTPException(status_code=503, detail=unavailable) from None
    except (httpx.HTTPError, TimeoutError, ValueError, KeyError, TypeError, AttributeError, IndexError) as exc:
        logger.warning("Geoapify reverse lookup failed (%s)", type(exc).__name__)
        raise HTTPException(status_code=503, detail=unavailable) from None

    if isinstance(address, str):
        return " ".join(address.split())[:255].rstrip() or None
    return None
