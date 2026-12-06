from typing import Literal

from pydantic import BaseModel, Field


class IngredientCategoryResponse(BaseModel):
    key: str
    label: str
    sort_order: int


class IngredientCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    category: str = Field(default="other", min_length=1, max_length=40)
    is_pantry_staple: bool = False
    scope: Literal["household", "global"] = "household"


class IngredientUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    category: str | None = Field(default=None, min_length=1, max_length=40)
    is_pantry_staple: bool | None = None


class IngredientResponse(BaseModel):
    id: str
    name: str
    category: str = "other"
    is_pantry_staple: bool
    is_global: bool = False

    model_config = {"from_attributes": True}


class LabelCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    color: str = Field(default="#d97706", max_length=32)


class LabelResponse(BaseModel):
    id: str
    name: str
    color: str
    is_default: bool

    model_config = {"from_attributes": True}


class EquipmentCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)


class EquipmentResponse(BaseModel):
    id: str
    name: str
    is_default: bool

    model_config = {"from_attributes": True}
