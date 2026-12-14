"""Track mfa_verified directly on UserSession without token prefixing."""

from alembic import op
import sqlalchemy as sa


revision = "92f3a8b41c20"
down_revision = "81da2cf40e67"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "user_sessions",
        sa.Column("mfa_verified", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )


def downgrade() -> None:
    op.drop_column("user_sessions", "mfa_verified")
