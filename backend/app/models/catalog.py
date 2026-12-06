from sqlalchemy import Boolean, ForeignKey, Index, String, UniqueConstraint, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin, UUIDPrimaryKeyMixin


class Ingredient(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "ingredients"
    __table_args__ = (
        UniqueConstraint("household_id", "normalized_name", name="uq_ingredient_household_name"),
        Index(
            "uq_ingredient_global_name",
            "normalized_name",
            unique=True,
            postgresql_where=text("household_id IS NULL"),
            sqlite_where=text("household_id IS NULL"),
        ),
    )

    household_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("households.id", ondelete="CASCADE"), index=True, nullable=True
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    normalized_name: Mapped[str] = mapped_column(String(120), index=True, nullable=False)
    is_pantry_staple: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    category: Mapped[str] = mapped_column(
        String(40), default="other", server_default="other", index=True, nullable=False
    )


class Label(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "labels"
    __table_args__ = (
        UniqueConstraint("household_id", "normalized_name", name="uq_label_household_name"),
    )

    household_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("households.id", ondelete="CASCADE"), index=True, nullable=True
    )
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    normalized_name: Mapped[str] = mapped_column(String(80), index=True, nullable=False)
    color: Mapped[str] = mapped_column(String(32), default="#d97706", nullable=False)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


class Equipment(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "equipment"
    __table_args__ = (
        UniqueConstraint("household_id", "normalized_name", name="uq_equipment_household_name"),
    )

    household_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("households.id", ondelete="CASCADE"), index=True, nullable=True
    )
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    normalized_name: Mapped[str] = mapped_column(String(100), index=True, nullable=False)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
