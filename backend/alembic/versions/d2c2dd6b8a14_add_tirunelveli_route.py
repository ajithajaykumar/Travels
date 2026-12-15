"""Add Trichy to Tirunelveli to the default popular routes."""

import uuid
from datetime import datetime, timezone
from decimal import Decimal

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import insert


revision = "d2c2dd6b8a14"
down_revision = "c5627a64c1e2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    destinations = sa.table(
        "destinations",
        sa.column("id", sa.Uuid()),
        sa.column("slug", sa.String()),
        sa.column("name", sa.String()),
        sa.column("region", sa.String()),
        sa.column("distance_km", sa.Integer()),
        sa.column("estimated_duration", sa.String()),
        sa.column("starting_price", sa.Numeric(10, 2)),
        sa.column("summary", sa.Text()),
        sa.column("image_url", sa.String()),
        sa.column("is_active", sa.Boolean()),
        sa.column("sort_order", sa.Integer()),
        sa.column("created_at", sa.DateTime(timezone=True)),
        sa.column("updated_at", sa.DateTime(timezone=True)),
    )
    now = datetime.now(timezone.utc)
    route = insert(destinations).values(
        id=uuid.uuid4(),
        slug="trichy-tirunelveli",
        name="Trichy to Tirunelveli",
        region="Southern Tamil Nadu",
        distance_km=288,
        estimated_duration="4h 15m",
        starting_price=Decimal("3456.00"),
        summary="Book an outstation cab from Trichy to Tirunelveli, home of Nellaiappar Temple.",
        # Public-domain photograph by Vashikaran Rajendrasingh (Wikimedia Commons, File:Nellaiappar2.jpg).
        image_url="/images/route-tirunelveli.jpg",
        is_active=True,
        sort_order=4,
        created_at=now,
        updated_at=now,
    )
    op.execute(route.on_conflict_do_nothing(index_elements=[destinations.c.slug]))


def downgrade() -> None:
    # Keep the admin-managed route and any bookings that reference it.
    pass
