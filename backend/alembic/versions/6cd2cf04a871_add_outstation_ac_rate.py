"""Add an optional AC surcharge per kilometre to vehicle pricing."""

import sqlalchemy as sa
from alembic import op


revision = "6cd2cf04a871"
down_revision = "d2c2dd6b8a14"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("vehicles", sa.Column("ac_surcharge_per_km", sa.Numeric(10, 2), nullable=True))
    op.create_check_constraint("ck_vehicle_ac_surcharge_per_km", "vehicles", "ac_surcharge_per_km >= 0")


def downgrade() -> None:
    op.drop_constraint("ck_vehicle_ac_surcharge_per_km", "vehicles", type_="check")
    op.drop_column("vehicles", "ac_surcharge_per_km")
