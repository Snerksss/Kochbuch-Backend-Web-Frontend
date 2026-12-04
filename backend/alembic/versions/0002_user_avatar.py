"""Add avatar_image_id to users

Revision ID: 0002_user_avatar
Revises: 0001_initial
Create Date: 2026-12-04 12:00:00
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0002_user_avatar"
down_revision: Union[str, None] = "0001_initial"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column(
            "avatar_image_id",
            sa.String(36),
            sa.ForeignKey("images.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )


def downgrade() -> None:
    op.drop_column("users", "avatar_image_id")
