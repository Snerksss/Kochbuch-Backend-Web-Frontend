from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.catalog import EquipmentResponse, LabelResponse
from app.schemas.recipe import RecipeIngredientResponse, RecipeStepResponse


class ShareLinkCreate(BaseModel):
    duration_preset: Literal["24h", "7d", "30d", "never", "custom"] = "7d"
    expires_at: datetime | None = None
    label: str | None = Field(default=None, max_length=120)


class ShareLinkResponse(BaseModel):
    id: str
    recipe_id: str
    token: str
    share_path: str
    label: str | None
    expires_at: datetime | None
    revoked_at: datetime | None
    is_active: bool
    access_count: int
    last_accessed_at: datetime | None
    created_at: datetime


class PublicSharedRecipeResponse(BaseModel):
    title: str
    description: str | None
    cover_image_id: str | None
    yield_type: str
    yield_value: float
    yield_unit: str
    difficulty: str
    time_mode: str
    prep_time_minutes: int | None
    cook_time_minutes: int | None
    total_time_minutes: int | None
    labels: list[LabelResponse]
    equipment: list[EquipmentResponse]
    ingredients: list[RecipeIngredientResponse]
    steps: list[RecipeStepResponse]
    expires_at: datetime | None
    shared_at: datetime
