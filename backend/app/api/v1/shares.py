import secrets
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_household, get_current_user
from app.api.v1.recipes import _compute_total_time, _load_recipe_or_404, _recipe_load_options, _to_detail
from app.core.rate_limit import rate_limit
from app.core.s3 import StorageBackend, get_storage
from app.db.session import get_db
from app.models.household import Household
from app.models.image import StoredImage
from app.models.recipe import Recipe, RecipeShareLink
from app.models.user import User
from app.schemas.share import (
    PublicSharedRecipeResponse,
    ShareLinkCreate,
    ShareLinkResponse,
)
from app.services.household_trash import as_utc

router = APIRouter(tags=["shares"])


def _is_share_active(link: RecipeShareLink, now: datetime | None = None) -> bool:
    ref = now or datetime.now(timezone.utc)
    if link.revoked_at is not None:
        return False
    if link.expires_at is not None and as_utc(link.expires_at) <= ref:
        return False
    return True


def _to_share_response(link: RecipeShareLink) -> ShareLinkResponse:
    return ShareLinkResponse(
        id=link.id,
        recipe_id=link.recipe_id,
        token=link.token,
        share_path=f"/share/{link.token}",
        label=link.label,
        expires_at=link.expires_at,
        revoked_at=link.revoked_at,
        is_active=_is_share_active(link),
        access_count=link.access_count,
        last_accessed_at=link.last_accessed_at,
        created_at=link.created_at,
    )


def _compute_expires_at(body: ShareLinkCreate) -> datetime | None:
    now = datetime.now(timezone.utc)
    if body.duration_preset == "24h":
        return now + timedelta(hours=24)
    if body.duration_preset == "7d":
        return now + timedelta(days=7)
    if body.duration_preset == "30d":
        return now + timedelta(days=30)
    if body.duration_preset == "never":
        return None
    # custom
    if body.expires_at is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Bitte ein Ablaufdatum für die benutzerdefinierte Dauer angeben",
        )
    target = as_utc(body.expires_at)
    if target <= now:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Das Ablaufdatum muss in der Zukunft liegen",
        )
    return target


async def _resolve_active_share(
    db: AsyncSession, token: str
) -> tuple[RecipeShareLink, Recipe]:
    link = (
        await db.execute(select(RecipeShareLink).where(RecipeShareLink.token == token))
    ).scalar_one_or_none()
    if not link or not _is_share_active(link):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Freigabe-Link ungültig, abgelaufen oder deaktiviert",
        )

    household = await db.get(Household, link.household_id)
    if not household or household.deleted_at is not None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Freigegebenes Rezept ist nicht mehr verfügbar",
        )

    recipe = (
        await db.execute(
            select(Recipe).options(*_recipe_load_options()).where(Recipe.id == link.recipe_id)
        )
    ).scalar_one_or_none()
    if not recipe:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Freigegebenes Rezept wurde nicht gefunden",
        )
    return link, recipe


@router.get("/recipes/{recipe_id}/shares", response_model=list[ShareLinkResponse])
async def list_share_links(
    recipe_id: str,
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
) -> list[ShareLinkResponse]:
    await _load_recipe_or_404(db, recipe_id, household.id)
    rows = (
        await db.execute(
            select(RecipeShareLink)
            .where(
                RecipeShareLink.recipe_id == recipe_id,
                RecipeShareLink.household_id == household.id,
            )
            .order_by(RecipeShareLink.created_at.desc())
        )
    ).scalars().all()
    return [_to_share_response(link) for link in rows]


@router.post(
    "/recipes/{recipe_id}/shares",
    response_model=ShareLinkResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_share_link(
    recipe_id: str,
    body: ShareLinkCreate,
    user: User = Depends(get_current_user),
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
) -> ShareLinkResponse:
    recipe = await _load_recipe_or_404(db, recipe_id, household.id)
    expires_at = _compute_expires_at(body)
    # 48 random bytes -> 64 URL-safe characters
    token = secrets.token_urlsafe(48)

    link = RecipeShareLink(
        recipe_id=recipe.id,
        household_id=household.id,
        created_by=user.id,
        token=token,
        label=body.label.strip() if body.label and body.label.strip() else None,
        expires_at=expires_at,
    )
    db.add(link)
    await db.commit()
    await db.refresh(link)
    return _to_share_response(link)


@router.post("/recipes/{recipe_id}/shares/{share_id}/revoke", response_model=ShareLinkResponse)
async def revoke_share_link(
    recipe_id: str,
    share_id: str,
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
) -> ShareLinkResponse:
    link = (
        await db.execute(
            select(RecipeShareLink).where(
                RecipeShareLink.id == share_id,
                RecipeShareLink.recipe_id == recipe_id,
                RecipeShareLink.household_id == household.id,
            )
        )
    ).scalar_one_or_none()
    if not link:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Freigabe-Link nicht gefunden"
        )
    if link.revoked_at is None:
        link.revoked_at = datetime.now(timezone.utc)
        await db.commit()
        await db.refresh(link)
    return _to_share_response(link)


@router.delete("/recipes/{recipe_id}/shares/{share_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_share_link(
    recipe_id: str,
    share_id: str,
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
) -> None:
    link = (
        await db.execute(
            select(RecipeShareLink).where(
                RecipeShareLink.id == share_id,
                RecipeShareLink.recipe_id == recipe_id,
                RecipeShareLink.household_id == household.id,
            )
        )
    ).scalar_one_or_none()
    if not link:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Freigabe-Link nicht gefunden"
        )
    await db.delete(link)
    await db.commit()


# ---------------- PUBLIC READ-ONLY ENDPOINTS (NO AUTH) ---------------- #


@router.get(
    "/share/{token}",
    response_model=PublicSharedRecipeResponse,
    dependencies=[Depends(rate_limit("public_share", max_requests=60, window_seconds=60))],
)
async def get_public_shared_recipe(
    token: str,
    db: AsyncSession = Depends(get_db),
) -> PublicSharedRecipeResponse:
    link, recipe = await _resolve_active_share(db, token)
    link.access_count += 1
    link.last_accessed_at = datetime.now(timezone.utc)
    await db.commit()

    detail = _to_detail(recipe, user_id="")
    return PublicSharedRecipeResponse(
        title=detail.title,
        description=detail.description,
        cover_image_id=detail.cover_image_id,
        yield_type=detail.yield_type,
        yield_value=detail.yield_value,
        yield_unit=detail.yield_unit,
        difficulty=detail.difficulty,
        time_mode=detail.time_mode,
        prep_time_minutes=detail.prep_time_minutes,
        cook_time_minutes=detail.cook_time_minutes,
        total_time_minutes=_compute_total_time(recipe),
        labels=detail.labels,
        equipment=detail.equipment,
        ingredients=detail.ingredients,
        steps=detail.steps,
        expires_at=link.expires_at,
        shared_at=link.created_at,
    )


@router.get("/share/{token}/images/{image_id}")
async def get_public_shared_image(
    token: str,
    image_id: str,
    size: Literal["thumb", "medium", "large"] = Query(default="medium"),
    db: AsyncSession = Depends(get_db),
    storage: StorageBackend = Depends(get_storage),
) -> Response:
    _, recipe = await _resolve_active_share(db, token)

    allowed_ids: set[str] = set()
    if recipe.cover_image_id:
        allowed_ids.add(recipe.cover_image_id)
    for step in recipe.steps:
        for img in step.images:
            allowed_ids.add(img.image_id)

    if image_id not in allowed_ids:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Bild nicht gefunden")

    image = await db.get(StoredImage, image_id)
    if not image:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Bild nicht gefunden")

    key_map = {
        "thumb": image.s3_key_thumb,
        "medium": image.s3_key_medium,
        "large": image.s3_key_large,
    }
    try:
        data, content_type = await storage.get_object(key_map[size])
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Bilddatei im Speicher nicht gefunden",
        ) from exc

    return Response(
        content=data,
        media_type=content_type,
        headers={"Cache-Control": "public, max-age=300"},
    )
