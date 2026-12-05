from datetime import datetime, timezone

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.security import generate_registration_key
from app.models.user import RegistrationKey, User


async def create_unique_registration_key(
    db: AsyncSession,
    owner_user_id: str | None,
) -> RegistrationKey:
    """Create and flush a unique one-time registration key."""
    for _ in range(10):
        code = generate_registration_key()
        existing = (
            await db.execute(
                select(RegistrationKey.id).where(
                    func.lower(RegistrationKey.key_code) == code.lower()
                )
            )
        ).scalar_one_or_none()
        if existing is None:
            key = RegistrationKey(key_code=code, owner_user_id=owner_user_id)
            db.add(key)
            await db.flush()
            return key
    raise RuntimeError("Konnte keinen eindeutigen Einmal-Key generieren")


async def ensure_initial_and_user_keys(db: AsyncSession) -> None:
    """Seed the initial registration key on an empty DB or backfill active keys for users."""
    user_ids = list((await db.execute(select(User.id))).scalars().all())
    if not user_ids:
        initial_keys = list(
            (
                await db.execute(
                    select(RegistrationKey).where(RegistrationKey.owner_user_id.is_(None))
                )
            )
            .scalars()
            .all()
        )
        initial_code = settings.initial_registration_key.strip() or "admin"
        if not initial_keys:
            db.add(RegistrationKey(key_code=initial_code, owner_user_id=None))
            await db.flush()
        else:
            for key in initial_keys:
                if key.used_at is None and key.revoked_at is None and key.key_code != initial_code:
                    key.key_code = initial_code
            await db.flush()
        return

    owners_with_active_key = set(
        (
            await db.execute(
                select(RegistrationKey.owner_user_id).where(
                    RegistrationKey.owner_user_id.is_not(None),
                    RegistrationKey.used_at.is_(None),
                    RegistrationKey.revoked_at.is_(None),
                )
            )
        )
        .scalars()
        .all()
    )
    for uid in user_ids:
        if uid not in owners_with_active_key:
            await create_unique_registration_key(db, owner_user_id=uid)


async def get_or_create_active_key(
    db: AsyncSession,
    user_id: str,
) -> tuple[RegistrationKey, bool]:
    """Return the user's current active one-time key, creating one if missing."""
    existing = (
        await db.execute(
            select(RegistrationKey)
            .where(
                RegistrationKey.owner_user_id == user_id,
                RegistrationKey.used_at.is_(None),
                RegistrationKey.revoked_at.is_(None),
            )
            .order_by(RegistrationKey.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    if existing is not None:
        return existing, False
    created = await create_unique_registration_key(db, owner_user_id=user_id)
    return created, True


async def rotate_user_registration_key(
    db: AsyncSession,
    user_id: str,
) -> RegistrationKey:
    """Revoke any currently active keys of the user and issue a fresh one."""
    now = datetime.now(timezone.utc)
    await db.execute(
        update(RegistrationKey)
        .where(
            RegistrationKey.owner_user_id == user_id,
            RegistrationKey.used_at.is_(None),
            RegistrationKey.revoked_at.is_(None),
        )
        .values(revoked_at=now)
    )
    return await create_unique_registration_key(db, owner_user_id=user_id)


async def count_used_keys_for_user(db: AsyncSession, user_id: str) -> int:
    """Return how many registrations were completed with keys owned by this user."""
    count = (
        await db.execute(
            select(func.count(RegistrationKey.id)).where(
                RegistrationKey.owner_user_id == user_id,
                RegistrationKey.used_at.is_not(None),
            )
        )
    ).scalar_one()
    return int(count)
