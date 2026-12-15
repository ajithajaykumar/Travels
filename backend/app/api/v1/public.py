from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.rate_limit import get_client_ip, rate_limiter
from app.db.session import get_db
from app.models import Destination, PricingRule, Review, SiteSetting, Vehicle
from app.schemas.admin import PricingRuleOut
from app.schemas.booking import DestinationOut, GeocodedPlace, PlaceSearchRequest, ReviewOut, RouteCoordinates, VehicleOut
from app.services.geocoding import configured_nominatim_url, find_places, reverse_place

router = APIRouter(prefix="/public", tags=["Public"])


@router.get("/bootstrap")
async def get_public_bootstrap(db: AsyncSession = Depends(get_db)) -> dict[str, Any]:
    vehicles = (
        await db.scalars(select(Vehicle).where(Vehicle.is_available.is_(True)).order_by(Vehicle.sort_order, Vehicle.name))
    ).all()
    destinations = (
        await db.scalars(
            select(Destination).where(Destination.is_active.is_(True)).order_by(Destination.sort_order, Destination.name)
        )
    ).all()
    reviews = (
        await db.scalars(select(Review).where(Review.is_published.is_(True)).order_by(Review.created_at.desc()).limit(12))
    ).all()
    pricing_rules = (await db.scalars(select(PricingRule).where(PricingRule.is_active.is_(True)))).all()

    settings_rows = (
        await db.scalars(select(SiteSetting).where(SiteSetting.key.in_(["contact_info", "homepage_content", "system_settings"])))
    ).all()
    settings_map = {s.key: s.value for s in settings_rows}
    sys_vals = settings_map.get("system_settings", {})

    return {
        "vehicles": [VehicleOut.model_validate(v) for v in vehicles],
        "destinations": [DestinationOut.model_validate(d) for d in destinations],
        "reviews": [ReviewOut.model_validate(r) for r in reviews],
        "pricing_rules": [PricingRuleOut.model_validate(p) for p in pricing_rules],
        "contact": settings_map.get("contact_info", {}),
        "content": settings_map.get("homepage_content", {}),
        "currency": sys_vals.get("currency", "INR"),
        "cancellation_window_hours": sys_vals.get("default_cancellation_hours", 12),
        "booking_reference_email_available": bool(get_settings().SMTP_HOST.strip()),
        "location_search_available": configured_nominatim_url() is not None,
    }


@router.post("/locations/search")
async def search_booking_locations(payload: PlaceSearchRequest, request: Request) -> list[GeocodedPlace]:
    await rate_limiter.check(f"geocoding:ip:{get_client_ip(request)}", limit=15, window_seconds=60)
    return await find_places(payload.query)


@router.post("/locations/reverse")
async def reverse_booking_location(payload: RouteCoordinates, request: Request) -> GeocodedPlace | None:
    await rate_limiter.check(f"geocoding:ip:{get_client_ip(request)}", limit=15, window_seconds=60)
    return await reverse_place(payload)


@router.get("/vehicles", response_model=list[VehicleOut])
async def list_public_vehicles(db: AsyncSession = Depends(get_db)) -> list[VehicleOut]:
    vehicles = (await db.scalars(select(Vehicle).order_by(Vehicle.sort_order, Vehicle.name))).all()
    return [VehicleOut.model_validate(v) for v in vehicles]


@router.get("/vehicles/{slug}", response_model=VehicleOut)
async def get_public_vehicle(slug: str, db: AsyncSession = Depends(get_db)) -> VehicleOut:
    vehicle = await db.scalar(select(Vehicle).where(Vehicle.slug == slug))
    if not vehicle:
        raise HTTPException(status_code=404, detail="Vehicle not found.")
    return VehicleOut.model_validate(vehicle)


@router.get("/destinations", response_model=list[DestinationOut])
async def list_public_destinations(db: AsyncSession = Depends(get_db)) -> list[DestinationOut]:
    dests = (
        await db.scalars(select(Destination).where(Destination.is_active.is_(True)).order_by(Destination.sort_order))
    ).all()
    return [DestinationOut.model_validate(d) for d in dests]
