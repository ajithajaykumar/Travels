"""Support retries and unquoted fares for online cab requests."""

from alembic import op
import sqlalchemy as sa


revision = "81da2cf40e67"
down_revision = "34d00f17a7f6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("bookings", sa.Column("request_id", sa.UUID(), nullable=True))
    op.create_unique_constraint("uq_bookings_request_id", "bookings", ["request_id"])
    op.alter_column("bookings", "quoted_price", existing_type=sa.Numeric(12, 2), nullable=True)


def downgrade() -> None:
    op.execute("UPDATE bookings SET quoted_price = 0 WHERE quoted_price IS NULL")
    op.alter_column("bookings", "quoted_price", existing_type=sa.Numeric(12, 2), nullable=False)
    op.drop_constraint("uq_bookings_request_id", "bookings", type_="unique")
    op.drop_column("bookings", "request_id")
