import asyncio
import json
import logging
from collections import OrderedDict
from decimal import Decimal
from math import ceil, isfinite
from time import monotonic
from urllib.parse import urlsplit

import httpx
from fastapi import HTTPException

from app.core.config import get_settings
from app.core.rate_limit import rate_limiter
from app.core.security import create_jwt_token, decode_jwt_token, hash_token
from app.schemas.booking import BookingCreateRequest, CabRequestCreate, QuotePreviewRequest, RouteEstimate

logger = logging.getLogger(__name__)

# Positions use the GeoJSON and OSRM order (longitude, latitude).
PICKUP_POINTS = {
    "chathiram bus stand, trichy": (78.69304, 10.83119),
    "central bus stand, trichy": (78.68028, 10.79844),
    "trichy junction": (78.68540, 10.79420),
    "srirangam, trichy": (78.69108, 10.85742),
    "thillai nagar, trichy": (78.67639, 10.81306),
    "woraiyur, trichy": (78.67311, 10.82805),
    "cantonment, trichy": (78.67873, 10.80048),
}
DESTINATION_POINTS = {
    "madurai": (78.11940, 9.91970),          # Meenakshi Temple
    "rameswaram": (79.31728, 9.28811),       # Ramanathaswamy Temple
    "kodaikanal": (77.48000, 10.23000),
    "palani": (77.51610, 10.45000),
    "chennai": (80.27500, 13.08250),
    "pondicherry": (79.82903, 11.93401),
    "coimbatore": (76.96333, 11.00083),
    "tirunelveli": (77.68872, 8.72844),       # Nellaiappar Temple
}
ROUTE_STOPS = {
    "trichy-madurai-rameswaram": ("madurai", "rameswaram"),
    "trichy-kodaikanal-palani": ("kodaikanal", "palani"),
    "trichy-chennai-pondicherry": ("chennai", "pondicherry"),
    "trichy-tirunelveli": ("tirunelveli",),
}
PUBLIC_OSRM_HOSTS = {"router.project-osrm.org", "routing.openstreetmap.de"}
CACHE_MAX_SIZE = 256
CACHE_HIT_SECONDS = 900
CACHE_MISS_SECONDS = 20
ROUTE_TOKEN_TYPE = "booking_route_estimate"
ROUTE_TOKEN_FIELDS = {"pickup_location", "destination", "destination_id", "pickup_coordinates", "destination_coordinates"}


class OsrmClient:
    def __init__(self) -> None:
        self._cache: OrderedDict[str, tuple[float, RouteEstimate | None]] = OrderedDict()
        self._lock = asyncio.Lock()

    async def get_route(self, url: str, *, public: bool) -> RouteEstimate | None:
        try:
            async with asyncio.timeout(4), self._lock:
                cached = self._cache.get(url)
                if cached is not None and cached[0] > monotonic():
                    self._cache.move_to_end(url)
                    return cached[1]

                if public:
                    await rate_limiter.check("routing:public-osrm", limit=1, window_seconds=1)

                estimate = await self._fetch_route(url)
                ttl = CACHE_HIT_SECONDS if estimate else CACHE_MISS_SECONDS
                self._cache[url] = (monotonic() + ttl, estimate)
                self._cache.move_to_end(url)
                if len(self._cache) > CACHE_MAX_SIZE:
                    self._cache.popitem(last=False)
                return estimate
        except (TimeoutError, HTTPException):
            return None

    async def _fetch_route(self, url: str) -> RouteEstimate | None:
        try:
            async with httpx.AsyncClient(
                timeout=2.5,
                headers={"User-Agent": "KGR-Travels/1.0 (cab fare estimates)"},
            ) as client:
                response = await client.get(url, params={
                    "overview": "simplified",
                    "geometries": "geojson",
                    "steps": "false",
                    "generate_hints": "false",
                    "skip_waypoints": "true",
                })
                response.raise_for_status()
                data = response.json()

            if data["code"] != "Ok" or not data["routes"]:
                return None
            route = data["routes"][0]
            distance = float(route["distance"])
            duration = float(route["duration"])
            geometry = route["geometry"]
            if (
                not isfinite(distance) or not isfinite(duration)
                or distance <= 0 or duration <= 0 or geometry["type"] != "LineString"
            ):
                return None
            estimate = RouteEstimate(
                distance_km=round(distance / 1000, 3),
                duration_minutes=ceil(duration / 60),
                coordinates=geometry["coordinates"],
            )
            if not all(-180 <= lon <= 180 and -90 <= lat <= 90 for lon, lat in estimate.coordinates):
                return None
            return estimate
        except (httpx.HTTPError, httpx.InvalidURL, ValueError, KeyError, TypeError) as exc:
            logger.info("OSRM route unavailable (%s)", type(exc).__name__)
            return None


osrm = OsrmClient()


def _route_fingerprint(payload: BookingCreateRequest | QuotePreviewRequest) -> str:
    places = payload.model_dump(mode="json", include=ROUTE_TOKEN_FIELDS)
    return hash_token(json.dumps(places, sort_keys=True))


def issue_route_estimate_token(payload: QuotePreviewRequest, route: RouteEstimate) -> str:
    return create_jwt_token(
        _route_fingerprint(payload),
        ROUTE_TOKEN_TYPE,
        CACHE_HIT_SECONDS,
        {"distance_km": route.distance_km},
    )


def quoted_route_distance(payload: CabRequestCreate) -> Decimal | None:
    if payload.trip_type != "outstation" or payload.return_date is not None or not payload.route_estimate_token:
        return None
    claims = decode_jwt_token(payload.route_estimate_token, ROUTE_TOKEN_TYPE)
    if claims is None or claims["sub"] != _route_fingerprint(payload):
        return None
    return Decimal(str(claims["distance_km"]))


async def estimate_outstation_route(
    payload: QuotePreviewRequest | BookingCreateRequest,
    destination_slug: str | None,
) -> RouteEstimate | None:
    if payload.trip_type != "outstation" or payload.return_date is not None:
        return None

    settings = get_settings()
    base_url = settings.OSRM_BASE_URL.strip().rstrip("/")
    if not base_url:
        return None
    try:
        endpoint = urlsplit(base_url)
    except ValueError:
        return None
    if endpoint.scheme not in {"https", "http"} or not endpoint.hostname:
        return None
    public = endpoint.hostname.rstrip(".") in PUBLIC_OSRM_HOSTS
    allow_gps = settings.OSRM_ALLOW_GPS and not public

    pickup = PICKUP_POINTS.get((payload.pickup_location or "").casefold())
    if allow_gps and payload.pickup_coordinates is not None:
        point = payload.pickup_coordinates
        pickup = (point.longitude, point.latitude)

    stops = ROUTE_STOPS.get(destination_slug or "")
    if stops:
        destination_points = [DESTINATION_POINTS[stop] for stop in stops]
    elif allow_gps and payload.destination_coordinates is not None:
        point = payload.destination_coordinates
        destination_points = [(point.longitude, point.latitude)]
    else:
        destination = DESTINATION_POINTS.get((payload.destination or "").casefold())
        destination_points = [destination] if destination is not None else []

    if pickup is None or not destination_points:
        return None
    coordinates = ";".join(f"{lon:.5f},{lat:.5f}" for lon, lat in [pickup, *destination_points])
    url = f"{base_url}/route/v1/{settings.OSRM_PROFILE}/{coordinates}"
    return await osrm.get_route(url, public=public)
