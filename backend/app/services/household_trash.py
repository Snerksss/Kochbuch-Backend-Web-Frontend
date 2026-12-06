from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.s3 import StorageBackend
from app.models.household import Household
from app.models.image import StoredImage
from app.models.recipe import Recipe
from app.models.shopping_list import ShoppingListItem

HOUSEHOLD_TRASH_RETENTION_DAYS = 30


def as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def compute_purge_at(deleted_at: datetime) -> datetime:
    return as_utc(deleted_at) + timedelta(days=HOUSEHOLD_TRASH_RETENTION_DAYS)


def compute_days_remaining(deleted_at: datetime, now: datetime | None = None) -> int:
    ref = now or datetime.now(timezone.utc)
    remaining = (compute_purge_at(deleted_at) - ref).total_seconds()
    if remaining <= 0:
        return 0
    return max(1, int((remaining + 86399) // 86400))


async def permanently_delete_household(
    db: AsyncSession, storage: StorageBackend, household_id: str
) -> None:
    """Permanently delete a household, its recipes, images (DB + S3), and private catalog."""
    image_rows = (
        await db.execute(select(StoredImage).where(StoredImage.household_id == household_id))
    ).scalars().all()
    s3_keys: list[str] = []
    for img in image_rows:
        s3_keys.extend([img.s3_key_thumb, img.s3_key_medium, img.s3_key_large])

    # Delete recipes via ORM first so recipe_ingredients (RESTRICT FK on ingredients)
    # are removed before household-private ingredients are cascade-deleted.
    recipes = (
        await db.execute(select(Recipe).where(Recipe.household_id == household_id))
    ).scalars().all()
    for recipe in recipes:
        await db.delete(recipe)

    await db.execute(delete(ShoppingListItem).where(ShoppingListItem.household_id == household_id))
    await db.flush()

    household = await db.get(Household, household_id)
    if household is not None:
        await db.delete(household)
    await db.commit()

    if s3_keys:
        try:
            await storage.delete_objects(s3_keys)
        except Exception:
            # Best-effort S3 cleanup; DB records are already gone.
            pass


async def purge_expired_households(db: AsyncSession, storage: StorageBackend) -> int:
    """Purge all trashed households whose 30-day retention period has elapsed."""
    now = datetime.now(timezone.utc)
    cutoff = now - timedelta(days=HOUSEHOLD_TRASH_RETENTION_DAYS)
    expired = (
        await db.execute(
            select(Household).where(
                Household.deleted_at.is_not(None),
                Household.deleted_at <= cutoff,
            )
        )
    ).scalars().all()

    purged = 0
    for hh in expired:
        if hh.deleted_at is not None and as_utc(hh.deleted_at) <= cutoff:
            await permanently_delete_household(db, storage, hh.id)
            purged += 1
    return purged
