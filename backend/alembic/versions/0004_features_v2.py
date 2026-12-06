"""Add ingredient categories, recipe groups, recipe notes, share links, household trash, and shopping list

Revision ID: 0004_features_v2
Revises: 0003_registration_keys
Create Date: 2026-12-06 20:00:00
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0004_features_v2"
down_revision: Union[str, None] = "0003_registration_keys"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


_LEGACY_CATEGORY_BACKFILL: list[tuple[str, str]] = [
    ("mehl", "flour_baking"),
    ("zucker", "flour_baking"),
    ("backpulver", "flour_baking"),
    ("vanillezucker", "flour_baking"),
    ("hefe", "flour_baking"),
    ("eier", "dairy_eggs"),
    ("milch", "dairy_eggs"),
    ("butter", "dairy_eggs"),
    ("sahne", "dairy_eggs"),
    ("käse", "dairy_eggs"),
    ("salz", "spices_herbs"),
    ("pfeffer", "spices_herbs"),
    ("wasser", "beverages"),
    ("olivenöl", "oils_sauces"),
    ("sonnenblumenöl", "oils_sauces"),
    ("zwiebeln", "produce"),
    ("knoblauch", "produce"),
    ("tomaten", "produce"),
    ("nudeln", "pasta_rice_legumes"),
    ("reis", "pasta_rice_legumes"),
]


def upgrade() -> None:
    bind = op.get_bind()
    is_sqlite = bind.dialect.name == "sqlite"

    # 1. Households soft-delete (trash)
    op.add_column("households", sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True))
    if is_sqlite:
        op.add_column("households", sa.Column("deleted_by", sa.String(36), nullable=True))
    else:
        op.add_column(
            "households",
            sa.Column(
                "deleted_by",
                sa.String(36),
                sa.ForeignKey("users.id", ondelete="SET NULL"),
                nullable=True,
            ),
        )
    op.create_index("ix_households_deleted_at", "households", ["deleted_at"])

    # 2. Ingredients category & partial unique index for global defaults
    op.add_column(
        "ingredients",
        sa.Column("category", sa.String(40), nullable=False, server_default="other"),
    )
    op.create_index("ix_ingredients_category", "ingredients", ["category"])
    op.create_index(
        "uq_ingredient_global_name",
        "ingredients",
        ["normalized_name"],
        unique=True,
        postgresql_where=sa.text("household_id IS NULL"),
        sqlite_where=sa.text("household_id IS NULL"),
    )

    # Backfill categories for existing 20 global default ingredients
    ingredients_table = sa.table(
        "ingredients",
        sa.column("household_id", sa.String(36)),
        sa.column("normalized_name", sa.String(120)),
        sa.column("category", sa.String(40)),
    )
    for norm_name, cat in _LEGACY_CATEGORY_BACKFILL:
        op.execute(
            ingredients_table.update()
            .where(
                sa.and_(
                    ingredients_table.c.household_id.is_(None),
                    ingredients_table.c.normalized_name == norm_name,
                )
            )
            .values(category=cat)
        )

    # 3. Ingredient & step group_name
    op.add_column("recipe_ingredients", sa.Column("group_name", sa.String(120), nullable=True))
    op.add_column("recipe_steps", sa.Column("group_name", sa.String(120), nullable=True))

    # 4. Recipe notes & cooking log
    op.create_table(
        "recipe_notes",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "recipe_id",
            sa.String(36),
            sa.ForeignKey("recipes.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "household_id",
            sa.String(36),
            sa.ForeignKey("households.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "author_id",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("note_type", sa.String(20), nullable=False, server_default="note"),
        sa.Column("content", sa.Text(), nullable=False, server_default=""),
        sa.Column("cooked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_recipe_notes_recipe_id", "recipe_notes", ["recipe_id"])
    op.create_index("ix_recipe_notes_household_id", "recipe_notes", ["household_id"])

    # 5. Public read-only share links
    op.create_table(
        "recipe_share_links",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "recipe_id",
            sa.String(36),
            sa.ForeignKey("recipes.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "household_id",
            sa.String(36),
            sa.ForeignKey("households.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "created_by",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("token", sa.String(128), nullable=False, unique=True),
        sa.Column("label", sa.String(120), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("access_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_accessed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_recipe_share_links_recipe_id", "recipe_share_links", ["recipe_id"])
    op.create_index("ix_recipe_share_links_household_id", "recipe_share_links", ["household_id"])
    op.create_index("ix_recipe_share_links_token", "recipe_share_links", ["token"], unique=True)

    # 6. Shopping list items
    op.create_table(
        "shopping_list_items",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "household_id",
            sa.String(36),
            sa.ForeignKey("households.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "ingredient_id",
            sa.String(36),
            sa.ForeignKey("ingredients.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("custom_name", sa.String(160), nullable=True),
        sa.Column("category", sa.String(40), nullable=False, server_default="other"),
        sa.Column("amount", sa.Float(), nullable=True),
        sa.Column("unit", sa.String(40), nullable=True),
        sa.Column("note", sa.String(200), nullable=True),
        sa.Column("is_checked", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column(
            "source_recipe_id",
            sa.String(36),
            sa.ForeignKey("recipes.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("source_recipe_title", sa.String(200), nullable=True),
        sa.Column(
            "added_by",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_shopping_list_items_household_id", "shopping_list_items", ["household_id"])
    op.create_index("ix_shopping_list_items_ingredient_id", "shopping_list_items", ["ingredient_id"])


def downgrade() -> None:
    op.drop_index("ix_shopping_list_items_ingredient_id", table_name="shopping_list_items")
    op.drop_index("ix_shopping_list_items_household_id", table_name="shopping_list_items")
    op.drop_table("shopping_list_items")

    op.drop_index("ix_recipe_share_links_token", table_name="recipe_share_links")
    op.drop_index("ix_recipe_share_links_household_id", table_name="recipe_share_links")
    op.drop_index("ix_recipe_share_links_recipe_id", table_name="recipe_share_links")
    op.drop_table("recipe_share_links")

    op.drop_index("ix_recipe_notes_household_id", table_name="recipe_notes")
    op.drop_index("ix_recipe_notes_recipe_id", table_name="recipe_notes")
    op.drop_table("recipe_notes")

    op.drop_column("recipe_steps", "group_name")
    op.drop_column("recipe_ingredients", "group_name")

    op.drop_index("uq_ingredient_global_name", table_name="ingredients")
    op.drop_index("ix_ingredients_category", table_name="ingredients")
    op.drop_column("ingredients", "category")

    op.drop_index("ix_households_deleted_at", table_name="households")
    op.drop_column("households", "deleted_by")
    op.drop_column("households", "deleted_at")
