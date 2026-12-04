from datetime import datetime
from pydantic import BaseModel


class ImageUploadResponse(BaseModel):
    id: str
    width: int
    height: int
    mime_type: str
    created_at: datetime

    model_config = {"from_attributes": True}
