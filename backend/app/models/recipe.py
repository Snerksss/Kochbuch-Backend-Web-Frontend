from datetime import datetime

from sqlalchemy import (
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TimestampMixin, UUIDPrimaryKeyMixin, utcnow


class Recipe(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "recipes"

    household_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("households.id", ondelete="CASCADE"), index=True, nullable=False
    )
    created_by: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    status: Mapped[str] = mapped_column(String(20), default="draft", index=True, nullable=False)

    title: Mapped[str] = mapped_column(String(200), index=True, nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    cover_image_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("images.id", ondelete="SET NULL", use_alter=True), nullable=True
    )

    yield_type: Mapped[str] = mapped_column(String(20), default="servings", nullable=False)  # servings | count
    yield_value: Mapped[float] = mapped_column(Float, default=4.0, nullable=False)
    yield_unit: Mapped[str] = mapped_column(String(60), default="Personen", nullable=False)

    difficulty: Mapped[str] = mapped_column(String(20), default="medium", nullable=False)  # easy | medium | hard

    time_mode: Mapped[str] = mapped_column(String(20), default="manual", nullable=False)  # manual | auto
    prep_time_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    cook_time_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    total_time_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)

    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    ingredients: Mapped[list["RecipeIngredient"]] = relationship(
        back_populates="recipe",
        cascade="all, delete-orphan",
        order_by="RecipeIngredient.sort_order",
    )
    steps: Mapped[list["RecipeStep"]] = relationship(
        back_populates="recipe",
        cascade="all, delete-orphan",
        order_by="RecipeStep.step_number",
    )
    label_links: Mapped[list["RecipeLabel"]] = relationship(
        back_populates="recipe", cascade="all, delete-orphan"
    )
    equipment_links: Mapped[list["RecipeEquipment"]] = relationship(
        back_populates="recipe", cascade="all, delete-orphan"
    )
    ratings: Mapped[list["RecipeRating"]] = relationship(
        back_populates="recipe", cascade="all, delete-orphan"
    )
    notes: Mapped[list["RecipeNote"]] = relationship(
        back_populates="recipe",
        cascade="all, delete-orphan",
        order_by="RecipeNote.created_at.desc()",
    )
    share_links: Mapped[list["RecipeShareLink"]] = relationship(
        back_populates="recipe",
        cascade="all, delete-orphan",
        order_by="RecipeShareLink.created_at.desc()",
    )


class RecipeIngredient(Base, UUIDPrimaryKeyMixin):
    __tablename__ = "recipe_ingredients"

    recipe_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("recipes.id", ondelete="CASCADE"), index=True, nullable=False
    )
    ingredient_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("ingredients.id", ondelete="RESTRICT"), index=True, nullable=False
    )
    amount: Mapped[float] = mapped_column(Float, nullable=False)
    unit: Mapped[str] = mapped_column(String(40), default="g", nullable=False)
    note: Mapped[str | None] = mapped_column(String(200), nullable=True)
    group_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    recipe: Mapped["Recipe"] = relationship(back_populates="ingredients")
    ingredient: Mapped["Ingredient"] = relationship()


class RecipeStep(Base, UUIDPrimaryKeyMixin):
    __tablename__ = "recipe_steps"

    recipe_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("recipes.id", ondelete="CASCADE"), index=True, nullable=False
    )
    step_number: Mapped[int] = mapped_column(Integer, nullable=False)
    group_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    title: Mapped[str | None] = mapped_column(String(160), nullable=True)
    instruction: Mapped[str] = mapped_column(Text, default="", nullable=False)
    duration_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    duration_type: Mapped[str] = mapped_column(String(20), default="active", nullable=False)  # active | passive

    recipe: Mapped["Recipe"] = relationship(back_populates="steps")
    step_ingredients: Mapped[list["RecipeStepIngredient"]] = relationship(
        back_populates="step", cascade="all, delete-orphan"
    )
    images: Mapped[list["RecipeStepImage"]] = relationship(
        back_populates="step", cascade="all, delete-orphan", order_by="RecipeStepImage.sort_order"
    )


class RecipeStepIngredient(Base, UUIDPrimaryKeyMixin):
    __tablename__ = "recipe_step_ingredients"

    step_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("recipe_steps.id", ondelete="CASCADE"), index=True, nullable=False
    )
    recipe_ingredient_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("recipe_ingredients.id", ondelete="CASCADE"), index=True, nullable=False
    )
    # allocation_mode: "percent" (0..100) or "amount" (in the ingredient's unit)
    allocation_mode: Mapped[str] = mapped_column(String(16), default="percent", nullable=False)
    allocation_value: Mapped[float] = mapped_column(Float, default=100.0, nullable=False)
    placeholder_key: Mapped[str] = mapped_column(String(64), nullable=False)

    step: Mapped["RecipeStep"] = relationship(back_populates="step_ingredients")
    recipe_ingredient: Mapped["RecipeIngredient"] = relationship()


class RecipeStepImage(Base, UUIDPrimaryKeyMixin):
    __tablename__ = "recipe_step_images"

    step_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("recipe_steps.id", ondelete="CASCADE"), index=True, nullable=False
    )
    image_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("images.id", ondelete="CASCADE"), nullable=False
    )
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    step: Mapped["RecipeStep"] = relationship(back_populates="images")


class RecipeLabel(Base):
    __tablename__ = "recipe_labels"

    recipe_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("recipes.id", ondelete="CASCADE"), primary_key=True
    )
    label_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("labels.id", ondelete="CASCADE"), primary_key=True
    )

    recipe: Mapped["Recipe"] = relationship(back_populates="label_links")
    label: Mapped["Label"] = relationship()


class RecipeEquipment(Base):
    __tablename__ = "recipe_equipment"

    recipe_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("recipes.id", ondelete="CASCADE"), primary_key=True
    )
    equipment_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("equipment.id", ondelete="CASCADE"), primary_key=True
    )

    recipe: Mapped["Recipe"] = relationship(back_populates="equipment_links")
    equipment: Mapped["Equipment"] = relationship()


class RecipeRating(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "recipe_ratings"
    __table_args__ = (
        UniqueConstraint("recipe_id", "user_id", name="uq_recipe_rating_user"),
    )

    recipe_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("recipes.id", ondelete="CASCADE"), index=True, nullable=False
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    rating: Mapped[int] = mapped_column(Integer, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    recipe: Mapped["Recipe"] = relationship(back_populates="ratings")


class RecipeNote(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "recipe_notes"

    recipe_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("recipes.id", ondelete="CASCADE"), index=True, nullable=False
    )
    household_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("households.id", ondelete="CASCADE"), index=True, nullable=False
    )
    author_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    note_type: Mapped[str] = mapped_column(
        String(20), default="note", server_default="note", nullable=False
    )
    content: Mapped[str] = mapped_column(Text, default="", nullable=False)
    cooked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    recipe: Mapped["Recipe"] = relationship(back_populates="notes")
    author: Mapped["User | None"] = relationship()


class RecipeShareLink(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "recipe_share_links"

    recipe_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("recipes.id", ondelete="CASCADE"), index=True, nullable=False
    )
    household_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("households.id", ondelete="CASCADE"), index=True, nullable=False
    )
    created_by: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    token: Mapped[str] = mapped_column(String(128), unique=True, index=True, nullable=False)
    label: Mapped[str | None] = mapped_column(String(120), nullable=True)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    access_count: Mapped[int] = mapped_column(
        Integer, default=0, server_default="0", nullable=False
    )
    last_accessed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    recipe: Mapped["Recipe"] = relationship(back_populates="share_links")
