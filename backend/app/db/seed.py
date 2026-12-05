import re

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.catalog import Equipment, Ingredient, Label
from app.services.registration_keys import ensure_initial_and_user_keys


def normalize_name(name: str) -> str:
    return re.sub(r"\s+", " ", name.strip().lower())


DEFAULT_LABELS: list[tuple[str, str]] = [
    ("Frühstück", "#f59e0b"),
    ("Kaffee & Kuchen", "#b45309"),
    ("Mittagessen", "#10b981"),
    ("Dinner", "#6366f1"),
    ("Snack", "#ec4899"),
    ("Dessert", "#f43f5e"),
    ("Herzhaft", "#ea580c"),
    ("Süß", "#d946ef"),
    ("Backen", "#d97706"),
    ("Kochen", "#059669"),
    ("Vegetarisch", "#22c55e"),
    ("Vegan", "#16a34a"),
    ("Schnell", "#0ea5e9"),
    ("Meal Prep", "#8b5cf6"),
    ("Getränke", "#06b6d4"),
]

DEFAULT_EQUIPMENT: list[str] = [
    "Backofen",
    "Pfanne",
    "Topf",
    "Handrührgerät",
    "Waffeleisen",
    "Mixer",
    "Küchenmaschine",
    "Auflaufform",
    "Backblech",
    "Schneebesen",
    "Pürierstab",
    "Heißluftfritteuse",
    "Springform",
    "Kastenform",
]

DEFAULT_INGREDIENTS: list[tuple[str, bool]] = [
    ("Mehl", False),
    ("Zucker", False),
    ("Eier", False),
    ("Milch", False),
    ("Butter", False),
    ("Salz", True),
    ("Pfeffer", True),
    ("Wasser", True),
    ("Olivenöl", True),
    ("Sonnenblumenöl", True),
    ("Backpulver", False),
    ("Vanillezucker", False),
    ("Hefe", False),
    ("Sahne", False),
    ("Zwiebeln", False),
    ("Knoblauch", False),
    ("Tomaten", False),
    ("Käse", False),
    ("Nudeln", False),
    ("Reis", False),
]


async def seed_defaults(db: AsyncSession) -> None:
    existing_labels = set(
        (
            await db.execute(
                select(Label.normalized_name).where(Label.household_id.is_(None))
            )
        ).scalars().all()
    )
    for name, color in DEFAULT_LABELS:
        norm = normalize_name(name)
        if norm not in existing_labels:
            db.add(Label(household_id=None, name=name, normalized_name=norm, color=color, is_default=True))

    existing_equipment = set(
        (
            await db.execute(
                select(Equipment.normalized_name).where(Equipment.household_id.is_(None))
            )
        ).scalars().all()
    )
    for name in DEFAULT_EQUIPMENT:
        norm = normalize_name(name)
        if norm not in existing_equipment:
            db.add(Equipment(household_id=None, name=name, normalized_name=norm, is_default=True))

    existing_ingredients = set(
        (
            await db.execute(
                select(Ingredient.normalized_name).where(Ingredient.household_id.is_(None))
            )
        ).scalars().all()
    )
    for name, is_staple in DEFAULT_INGREDIENTS:
        norm = normalize_name(name)
        if norm not in existing_ingredients:
            db.add(
                Ingredient(
                    household_id=None,
                    name=name,
                    normalized_name=norm,
                    is_pantry_staple=is_staple,
                )
            )

    await ensure_initial_and_user_keys(db)
    await db.commit()
