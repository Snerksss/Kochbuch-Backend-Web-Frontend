"""Add registration_keys table and backfill existing users

Revision ID: 0003_registration_keys
Revises: 0002_user_avatar
Create Date: 2026-12-05 12:00:00
"""
from datetime import datetime, timezone
import secrets
from typing import Sequence, Union
import uuid

from alembic import op
import sqlalchemy as sa

revision: str = "0003_registration_keys"
down_revision: Union[str, None] = "0002_user_avatar"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"


def _generate_key_code() -> str:
    raw = "".join(secrets.choice(_ALPHABET) for _ in range(12))
    return f"{raw[:4]}-{raw[4:8]}-{raw[8:12]}"


def upgrade() -> None:
    op.create_table(
        "registration_keys",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("key_code", sa.String(64), nullable=False, unique=True),
        sa.Column(
            "owner_user_id",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "used_by_user_id",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_registration_keys_key_code", "registration_keys", ["key_code"], unique=True)
    op.create_index("ix_registration_keys_owner_user_id", "registration_keys", ["owner_user_id"])

    bind = op.get_bind()
    users_table = sa.table("users", sa.column("id", sa.String(36)))
    keys_table = sa.table(
        "registration_keys",
        sa.column("id", sa.String(36)),
        sa.column("key_code", sa.String(64)),
        sa.column("owner_user_id", sa.String(36)),
        sa.column("used_at", sa.DateTime(timezone=True)),
        sa.column("used_by_user_id", sa.String(36)),
        sa.column("revoked_at", sa.DateTime(timezone=True)),
        sa.column("created_at", sa.DateTime(timezone=True)),
    )

    existing_user_ids = [row[0] for row in bind.execute(sa.select(users_table.c.id)).fetchall()]
    if existing_user_ids:
        now = datetime.now(timezone.utc)
        used_codes: set[str] = set()
        rows = []
        for user_id in existing_user_ids:
            code = _generate_key_code()
            while code in used_codes:
                code = _generate_key_code()
            used_codes.add(code)
            rows.append(
                {
                    "id": str(uuid.uuid4()),
                    "key_code": code,
                    "owner_user_id": user_id,
                    "used_at": None,
                    "used_by_user_id": None,
                    "revoked_at": None,
                    "created_at": now,
                }
            )
        op.bulk_insert(keys_table, rows)


def downgrade() -> None:
    op.drop_index("ix_registration_keys_owner_user_id", table_name="registration_keys")
    op.drop_index("ix_registration_keys_key_code", table_name="registration_keys")
    op.drop_table("registration_keys")
