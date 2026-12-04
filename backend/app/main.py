from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1 import auth, catalog, export_import, households, images, recipes
from app.core.config import settings
from app.core.s3 import get_storage
from app.db.seed import seed_defaults
from app.db.session import AsyncSessionLocal


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await get_storage().ensure_bucket()
    async with AsyncSessionLocal() as db:
        await seed_defaults(db)
    yield


app = FastAPI(
    title="RezepteWebsite API",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/v1/health", tags=["health"])
async def health() -> dict[str, str]:
    return {"status": "ok"}


app.include_router(auth.router, prefix="/api/v1")
app.include_router(households.router, prefix="/api/v1")
app.include_router(catalog.router, prefix="/api/v1")
app.include_router(recipes.router, prefix="/api/v1")
app.include_router(images.router, prefix="/api/v1")
app.include_router(export_import.router, prefix="/api/v1")
