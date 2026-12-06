from datetime import datetime
from pydantic import BaseModel, Field


class HouseholdCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)


class HouseholdMemberResponse(BaseModel):
    user_id: str
    display_name: str
    email: str
    avatar_image_id: str | None = None
    role: str
    joined_at: datetime


class HouseholdResponse(BaseModel):
    id: str
    name: str
    role: str
    member_count: int
    created_at: datetime


class TrashedHouseholdResponse(BaseModel):
    id: str
    name: str
    role: str
    member_count: int
    recipe_count: int
    created_at: datetime
    deleted_at: datetime
    purge_at: datetime
    days_remaining: int


class InviteCreateResponse(BaseModel):
    invite_code: str
    expires_at: datetime


class InviteJoinRequest(BaseModel):
    invite_code: str = Field(min_length=4, max_length=64)
