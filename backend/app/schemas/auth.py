from datetime import datetime
from pydantic import BaseModel, EmailStr, Field


class ValidateRegistrationKeyRequest(BaseModel):
    registration_key: str = Field(min_length=1, max_length=64)


class ValidateRegistrationKeyResponse(BaseModel):
    registration_token: str
    expires_at: datetime


class RegisterRequest(BaseModel):
    registration_token: str = Field(min_length=1)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    display_name: str = Field(min_length=1, max_length=120)
    household_name: str | None = Field(default=None, max_length=120)


class RegistrationKeyResponse(BaseModel):
    registration_key: str
    created_at: datetime
    used_count: int


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class RefreshRequest(BaseModel):
    refresh_token: str | None = None


class UserResponse(BaseModel):
    id: str
    email: str
    display_name: str
    avatar_image_id: str | None = None
    created_at: datetime

    model_config = {"from_attributes": True}


class UserProfileUpdateRequest(BaseModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=120)
    email: EmailStr | None = None
    avatar_image_id: str | None = None
    current_password: str | None = Field(default=None, min_length=1, max_length=128)


class PasswordChangeRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)
    logout_other_sessions: bool = False


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    user: UserResponse
