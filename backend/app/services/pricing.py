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
        if destination is not None:
            distance_charge = Decimal(destination.distance_km) * vehicle.per_km_rate
            base = max(distance_charge, vehicle.daily_rate * Decimal(days))
        else:
            base = vehicle.daily_rate * Decimal(days)

    total = base * multiplier

    # Night protocol surcharge (22:00 - 05:59)
    if pickup_time.hour >= 22 or pickup_time.hour < 6:
        total = total * (Decimal("1") + night_pct / Decimal("100"))

    ac_surcharge = get_ac_surcharge(vehicle, cabin_preference, trip_type=trip_type, destination=destination)
    return (total + ac_surcharge).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def get_ac_surcharge(
    vehicle: Vehicle,
    cabin_preference: str | None,
    *,
    trip_type: str,
    destination: Destination | None,
) -> Decimal:
    if (
        cabin_preference == "AC"
        and trip_type == "outstation"
        and destination is not None
        and vehicle.ac_surcharge_per_km is not None
    ):
        return vehicle.ac_surcharge_per_km * destination.distance_km
    return Decimal("0")
