from datetime import datetime

from pydantic import BaseModel, Field


class ShoppingListItemCreate(BaseModel):
    ingredient_id: str | None = None
    custom_name: str | None = Field(default=None, max_length=160)
    category: str | None = Field(default=None, max_length=40)
    amount: float | None = Field(default=None, gt=0)
    unit: str | None = Field(default=None, max_length=40)
    note: str | None = Field(default=None, max_length=200)
    merge_existing: bool = True


class ShoppingListItemUpdate(BaseModel):
    custom_name: str | None = Field(default=None, max_length=160)
    category: str | None = Field(default=None, max_length=40)
    amount: float | None = Field(default=None, gt=0)
    unit: str | None = Field(default=None, max_length=40)
    note: str | None = Field(default=None, max_length=200)
    is_checked: bool | None = None


class ShoppingListFromRecipeRequest(BaseModel):
    scale_factor: float = Field(default=1.0, gt=0, le=100)
    exclude_pantry_staples: bool = True
    recipe_ingredient_ids: list[str] | None = None


class ShoppingListItemResponse(BaseModel):
    id: str
    ingredient_id: str | None
    display_name: str
    category: str
    category_label: str
    is_pantry_staple: bool
    amount: float | None
    unit: str | None
    note: str | None
    is_checked: bool
    source_recipe_id: str | None
    source_recipe_title: str | None
    created_at: datetime
    updated_at: datetime


class ShoppingListResponse(BaseModel):
    items: list[ShoppingListItemResponse]
    unchecked_count: int
    checked_count: int


class ShoppingListFromRecipeResponse(BaseModel):
    added_count: int
    merged_count: int
    skipped_pantry_count: int
    items: list[ShoppingListItemResponse]
