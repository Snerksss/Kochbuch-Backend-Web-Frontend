import asyncio
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_household, get_current_user
from app.core.config import settings
from app.core.images import process_image_variants
from app.core.s3 import StorageBackend, get_storage
from app.db.session import get_db
from app.models.household import Household, HouseholdMember
from app.models.image import StoredImage
from app.models.user import User
from app.schemas.image import ImageUploadResponse

router = APIRouter(prefix="/images", tags=["images"])


@router.post("", response_model=ImageUploadResponse, status_code=status.HTTP_201_CREATED)
async def upload_image(
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
    storage: StorageBackend = Depends(get_storage),
) -> ImageUploadResponse:
    if file.content_type and not file.content_type.startswith("image/"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Nur Bilddateien sind erlaubt",
        )

    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Leere Datei")
    if len(raw) > settings.max_upload_size_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Bild ist zu groß (max. 15 MB)",
        )

    try:
        processed = await asyncio.to_thread(process_image_variants, raw)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Ungültiges Bildformat",
        ) from exc

    image_id = str(uuid.uuid4())
    prefix = f"{household.id}/{image_id}"
    key_thumb = f"{prefix}/thumb.webp"
    key_medium = f"{prefix}/medium.webp"
    key_large = f"{prefix}/large.webp"

    await asyncio.gather(
        storage.put_object(key_thumb, processed.thumb, processed.mime_type),
        storage.put_object(key_medium, processed.medium, processed.mime_type),
        storage.put_object(key_large, processed.large, processed.mime_type),
    )

    record = StoredImage(
        id=image_id,
        household_id=household.id,
        uploaded_by=user.id,
        s3_key_thumb=key_thumb,
        s3_key_medium=key_medium,
        s3_key_large=key_large,
        mime_type=processed.mime_type,
        width=processed.width,
        height=processed.height,
    )
    db.add(record)
    await db.commit()
    await db.refresh(record)
    return ImageUploadResponse.model_validate(record)


@router.get("/{image_id}")
async def get_image(
    image_id: str,
    size: Literal["thumb", "medium", "large"] = Query(default="medium"),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    storage: StorageBackend = Depends(get_storage),
) -> Response:
    image = await db.get(StoredImage, image_id)
    if not image:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Bild nicht gefunden")

    # Verify user belongs to the image's household, OR image is own/co-member's avatar
    member = (
        await db.execute(
            select(HouseholdMember).where(
                HouseholdMember.household_id == image.household_id,
                HouseholdMember.user_id == user.id,
            )
        )
    ).scalar_one_or_none()
    has_access = member is not None or user.avatar_image_id == image_id

    if not has_access:
        # Check if image is the avatar of someone sharing a household with the current user
        avatar_owner = (
            await db.execute(select(User).where(User.avatar_image_id == image_id))
        ).scalar_one_or_none()
        if avatar_owner:
            user_hh_ids = select(HouseholdMember.household_id).where(
                HouseholdMember.user_id == user.id
            )
            shared = (
                await db.execute(
                    select(HouseholdMember).where(
                        HouseholdMember.user_id == avatar_owner.id,
                        HouseholdMember.household_id.in_(user_hh_ids),
                    )
                )
            ).scalar_one_or_none()
            has_access = shared is not None

    if not has_access:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Kein Zugriff auf dieses Bild",
        )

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
        headers={
            "Cache-Control": "private, max-age=3600",
        },
    )


@router.delete("/{image_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_image(
    image_id: str,
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
    storage: StorageBackend = Depends(get_storage),
) -> None:
    image = await db.get(StoredImage, image_id)
    if not image or image.household_id != household.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Bild nicht gefunden")

    await storage.delete_objects([image.s3_key_thumb, image.s3_key_medium, image.s3_key_large])
    await db.delete(image)
    await db.commit()
