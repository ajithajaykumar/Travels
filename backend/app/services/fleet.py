from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Booking, Driver

# A driver is busy while any booking that names them is in one of these states.
ACTIVE_TRIP_STATUSES = ("assigned", "in_progress")


async def refresh_driver_status(db: AsyncSession, *driver_ids: UUID | None) -> None:
    """Set each driver to on_trip if they still have an active booking, else back to available.

    Call it after changing a booking's driver or status, with the old and the new driver.
    Counting the driver's active bookings, instead of flipping the status on each change,
    keeps it right when a driver is unassigned, replaced, or has more than one booking.
    Other statuses (for example off_duty) set by an admin are left alone.
    """
    await db.flush()
    for driver_id in {d for d in driver_ids if d}:
        driver = await db.scalar(select(Driver).where(Driver.id == driver_id))
        if not driver:
            continue
        busy = await db.scalar(
            select(func.count(Booking.id)).where(
                Booking.driver_id == driver_id, Booking.status.in_(ACTIVE_TRIP_STATUSES)
            )
        )
        if busy:
            driver.status = "on_trip"
        elif driver.status == "on_trip":
            driver.status = "available"
