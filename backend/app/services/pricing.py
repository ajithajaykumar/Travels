from datetime import date, time
from decimal import Decimal, ROUND_HALF_UP
from typing import Optional

from app.models import Destination, PricingRule, Vehicle

ALLOWED_STATUS_TRANSITIONS: dict[str, set[str]] = {
    "pending": {"confirmed", "rejected", "cancelled"},
    "confirmed": {"assigned", "in_progress", "cancelled"},
    "assigned": {"in_progress", "cancelled"},
    "in_progress": {"completed"},
    "completed": set(),
    "cancelled": set(),
    "rejected": set(),
}


def compute_authoritative_quote(
    *,
    vehicle: Vehicle,
    trip_type: str,
    travel_date: date,
    return_date: Optional[date],
    pickup_time: time,
    pricing_rule: Optional[PricingRule],
    destination: Optional[Destination],
    route_distance_km: Decimal | None = None,
    cabin_preference: str | None = None,
) -> Decimal:
    """Compute booking price exclusively from server-side database rates."""
    multiplier = pricing_rule.multiplier if pricing_rule else Decimal("1.000")
    min_hours = pricing_rule.min_hours if pricing_rule else 4
    night_pct = pricing_rule.night_surcharge_pct if pricing_rule else Decimal("15.00")

    days = 1
    if return_date and return_date > travel_date:
        days = (return_date - travel_date).days + 1

    if trip_type == "airport":
        base = vehicle.airport_flat_rate
        if return_date and return_date > travel_date:
            base = vehicle.airport_flat_rate * Decimal("2")
    elif trip_type == "local":
        if days > 1:
            base = vehicle.daily_rate * Decimal(days)
        else:
            base = vehicle.hourly_rate * Decimal(min_hours)
    else:  # outstation
        rate_per_km = vehicle.per_km_rate
        if route_distance_km is not None and vehicle.osrm_per_km_rate is not None:
            rate_per_km = vehicle.osrm_per_km_rate
        if route_distance_km is None and destination is not None:
            route_distance_km = Decimal(destination.distance_km)
        if route_distance_km is not None:
            distance_charge = route_distance_km * rate_per_km
            base = max(distance_charge, vehicle.daily_rate * Decimal(days))
        else:
            base = vehicle.daily_rate * Decimal(days)

    total = base * multiplier

    # Night protocol surcharge (22:00 - 05:59)
    if pickup_time.hour >= 22 or pickup_time.hour < 6:
        total = total * (Decimal("1") + night_pct / Decimal("100"))

    return (total + get_ac_surcharge(vehicle, cabin_preference)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def get_ac_surcharge(vehicle: Vehicle, cabin_preference: str | None) -> Decimal:
    return vehicle.ac_surcharge if cabin_preference == "AC" and vehicle.ac_surcharge is not None else Decimal("0")
