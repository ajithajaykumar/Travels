"""Allow admins to configure vehicle AC and OSRM quote rates.

Revision ID: c5627a64c1e2
Revises: a4b8c2d91e30
"""

import sqlalchemy as sa
from alembic import op


revision = "c5627a64c1e2"
down_revision = "a4b8c2d91e30"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("vehicles", sa.Column("ac_surcharge", sa.Numeric(10, 2), server_default=sa.text("0"), nullable=False))
    op.add_column("vehicles", sa.Column("osrm_per_km_rate", sa.Numeric(10, 2), nullable=True))
    op.create_check_constraint("ck_vehicle_optional_rates", "vehicles", "ac_surcharge >= 0 AND osrm_per_km_rate >= 0")


def downgrade() -> None:
    op.drop_constraint("ck_vehicle_optional_rates", "vehicles", type_="check")
    op.drop_column("vehicles", "osrm_per_km_rate")
    op.drop_column("vehicles", "ac_surcharge")
