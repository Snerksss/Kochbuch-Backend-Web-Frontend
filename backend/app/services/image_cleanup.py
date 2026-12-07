from datetime import datetime, timedelta, timezone
import logging

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.s3 import StorageBackend
from app.models.image import StoredImage
from app.models.recipe import Recipe, RecipeStepImage
from app.models.user import User

logger = logging.getLogger(__name__)

DEFAULT_ORPHAN_MIN_AGE_HOURS = 24


async def purge_orphaned_images(
    db: AsyncSession,
    storage: StorageBackend,
    *,
    min_age_hours: int = DEFAULT_ORPHAN_MIN_AGE_HOURS,
    now: datetime | None = None,
) -> int:
    """Delete unreferenced StoredImage rows and their S3 variants if older than min_age_hours.

    Keeping a grace period (default 24h) guarantees that in-progress recipe wizard uploads
    from web or Android clients are never deleted before the recipe is saved.
    """
    ref_now = now or datetime.now(timezone.utc)
    cutoff = ref_now - timedelta(hours=min_age_hours)

    referenced_ids: set[str] = set()

    cover_rows = (
        await db.execute(select(Recipe.cover_image_id).where(Recipe.cover_image_id.is_not(None)))
    ).scalars().all()
    referenced_ids.update(cover_rows)

    step_rows = (await db.execute(select(RecipeStepImage.image_id))).scalars().all()
    referenced_ids.update(step_rows)

    avatar_rows = (
        await db.execute(select(User.avatar_image_id).where(User.avatar_image_id.is_not(None)))
    ).scalars().all()
    referenced_ids.update(avatar_rows)

    candidates = (
        await db.execute(select(StoredImage).where(StoredImage.created_at < cutoff))
    ).scalars().all()

    orphans = [img for img in candidates if img.id not in referenced_ids]
    if not orphans:
        return 0

    s3_keys: list[str] = []
    for img in orphans:
        s3_keys.extend([img.s3_key_thumb, img.s3_key_medium, img.s3_key_large])

    # Delete S3 objects in chunks (S3 delete_objects max is 1000 keys per request)
    for i in range(0, len(s3_keys), 900):
        chunk = s3_keys[i : i + 900]
        try:
            await storage.delete_objects(chunk)
        except Exception:
            logger.exception("Failed to delete orphaned S3 image chunk (size=%d)", len(chunk))

    for img in orphans:
        await db.delete(img)
    await db.commit()

    logger.info("Purged %d orphaned image(s) older than %dh", len(orphans), min_age_hours)
    return len(orphans)
