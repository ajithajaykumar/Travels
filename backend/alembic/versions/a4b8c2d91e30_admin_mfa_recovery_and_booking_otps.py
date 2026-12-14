"""Add admin MFA recovery code hashes and booking phone OTP lookup challenges."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


revision = "a4b8c2d91e30"
down_revision = "92f3a8b41c20"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("mfa_recovery_hashes", sa.Text(), nullable=True))
    op.create_table(
        "booking_lookup_otps",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("challenge_id", sa.String(length=64), nullable=False, unique=True),
        sa.Column("phone_hash", sa.String(length=64), nullable=False),
        sa.Column("otp_hash", sa.String(length=64), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
    )
    op.create_index("ix_booking_lookup_otps_challenge_id", "booking_lookup_otps", ["challenge_id"], unique=True)
    op.create_index("ix_booking_lookup_otps_phone_hash", "booking_lookup_otps", ["phone_hash"])
    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aurelia_app') THEN
                GRANT SELECT, INSERT, UPDATE, DELETE ON booking_lookup_otps TO aurelia_app;
            END IF;
        END
        $$;
        """
    )


def downgrade() -> None:
    op.drop_index("ix_booking_lookup_otps_phone_hash", table_name="booking_lookup_otps")
    op.drop_index("ix_booking_lookup_otps_challenge_id", table_name="booking_lookup_otps")
    op.drop_table("booking_lookup_otps")
    op.drop_column("users", "mfa_recovery_hashes")
