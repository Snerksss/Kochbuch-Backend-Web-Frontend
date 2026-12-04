from pydantic import BaseModel, Field


class IngredientCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    is_pantry_staple: bool = False


class IngredientResponse(BaseModel):
    id: str
    name: str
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
