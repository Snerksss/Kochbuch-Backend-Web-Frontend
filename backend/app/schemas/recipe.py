from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.catalog import EquipmentResponse, LabelResponse


class RecipeIngredientInput(BaseModel):
    client_id: str | None = None  # temporary ID used during wizard creation to link step ingredients
    ingredient_id: str
    amount: float = Field(gt=0)
    unit: str = Field(min_length=1, max_length=40)
    note: str | None = Field(default=None, max_length=200)
    group_name: str | None = Field(default=None, max_length=120)
    sort_order: int = 0


class RecipeStepIngredientInput(BaseModel):
    # References either an existing recipe_ingredient.id or RecipeIngredientInput.client_id
    recipe_ingredient_ref: str
    allocation_mode: Literal["percent", "amount"] = "percent"
    allocation_value: float = Field(gt=0)
    placeholder_key: str = Field(min_length=1, max_length=64)


class RecipeStepInput(BaseModel):
    step_number: int = Field(ge=1)
    group_name: str | None = Field(default=None, max_length=120)
    title: str | None = Field(default=None, max_length=160)
    instruction: str = ""
    duration_minutes: int | None = Field(default=None, ge=0)
    duration_type: Literal["active", "passive"] = "active"
    step_ingredients: list[RecipeStepIngredientInput] = Field(default_factory=list)
    image_ids: list[str] = Field(default_factory=list)


class RecipeCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str | None = None
    status: Literal["draft", "published"] = "draft"
    cover_image_id: str | None = None

    yield_type: Literal["servings", "count"] = "servings"
    yield_value: float = Field(default=4.0, gt=0)
    yield_unit: str = Field(default="Personen", min_length=1, max_length=60)

    difficulty: Literal["easy", "medium", "hard"] = "medium"

    time_mode: Literal["manual", "auto"] = "manual"
    prep_time_minutes: int | None = Field(default=None, ge=0)
    cook_time_minutes: int | None = Field(default=None, ge=0)
    total_time_minutes: int | None = Field(default=None, ge=0)

    label_ids: list[str] = Field(default_factory=list)
    equipment_ids: list[str] = Field(default_factory=list)
    ingredients: list[RecipeIngredientInput] = Field(default_factory=list)
    steps: list[RecipeStepInput] = Field(default_factory=list)


class RecipeUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = None
    status: Literal["draft", "published"] | None = None
    cover_image_id: str | None = None

    yield_type: Literal["servings", "count"] | None = None
    yield_value: float | None = Field(default=None, gt=0)
    yield_unit: str | None = Field(default=None, min_length=1, max_length=60)

    difficulty: Literal["easy", "medium", "hard"] | None = None

    time_mode: Literal["manual", "auto"] | None = None
    prep_time_minutes: int | None = Field(default=None, ge=0)
    cook_time_minutes: int | None = Field(default=None, ge=0)
    total_time_minutes: int | None = Field(default=None, ge=0)

    label_ids: list[str] | None = None
    equipment_ids: list[str] | None = None
    ingredients: list[RecipeIngredientInput] | None = None
    steps: list[RecipeStepInput] | None = None


class RecipeIngredientResponse(BaseModel):
    id: str
    ingredient_id: str
    ingredient_name: str
    category: str = "other"
    is_pantry_staple: bool
    amount: float
    unit: str
    note: str | None
    group_name: str | None = None
    sort_order: int


class RecipeStepIngredientResponse(BaseModel):
    id: str
    recipe_ingredient_id: str
    ingredient_id: str
    ingredient_name: str
    unit: str
    base_ingredient_amount: float
    allocation_mode: Literal["percent", "amount"]
    allocation_value: float
    resolved_amount: float
    placeholder_key: str


class RecipeStepResponse(BaseModel):
    id: str
    step_number: int
    group_name: str | None = None
    title: str | None
    instruction: str
    duration_minutes: int | None
    duration_type: Literal["active", "passive"]
    step_ingredients: list[RecipeStepIngredientResponse]
    image_ids: list[str]


class RecipeSummaryResponse(BaseModel):
    id: str
    household_id: str
    status: str
    title: str
    description: str | None
    cover_image_id: str | None
    yield_type: str
    yield_value: float
    yield_unit: str
    difficulty: str
    time_mode: str
    total_time_minutes: int | None
    average_rating: float | None
    rating_count: int
    my_rating: int | None
    labels: list[LabelResponse]
    equipment: list[EquipmentResponse]
    ingredient_count: int
    step_count: int
    last_cooked_at: datetime | None = None
    cook_count: int = 0
    created_at: datetime
    updated_at: datetime


class RecipeDetailResponse(RecipeSummaryResponse):
    prep_time_minutes: int | None
    cook_time_minutes: int | None
    ingredients: list[RecipeIngredientResponse]
    steps: list[RecipeStepResponse]


class RatingRequest(BaseModel):
    rating: int = Field(ge=1, le=5)


class RatingResponse(BaseModel):
    recipe_id: str
    my_rating: int
    average_rating: float
    rating_count: int


class RecipeNoteCreate(BaseModel):
    content: str = Field(default="", max_length=2000)
    note_type: Literal["note", "cooked"] = "note"
    cooked_at: datetime | None = None


class RecipeNoteUpdate(BaseModel):
    content: str | None = Field(default=None, max_length=2000)
    note_type: Literal["note", "cooked"] | None = None
    cooked_at: datetime | None = None


class RecipeNoteResponse(BaseModel):
    id: str
    recipe_id: str
    author_id: str | None
    author_name: str | None
    author_avatar_image_id: str | None
    note_type: Literal["note", "cooked"]
    content: str
    cooked_at: datetime | None
    created_at: datetime
    updated_at: datetime
