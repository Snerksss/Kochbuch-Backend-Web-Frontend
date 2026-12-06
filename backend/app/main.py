import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1 import auth, catalog, export_import, households, images, recipes, shares, shopping_list
from app.core.config import settings
from app.core.s3 import get_storage
from app.db.seed import seed_defaults
from app.db.session import AsyncSessionLocal
from app.services.household_trash import purge_expired_households


async def _periodic_trash_cleanup() -> None:
    while True:
        await asyncio.sleep(6 * 3600)
        try:
            async with AsyncSessionLocal() as db:
                await purge_expired_households(db, get_storage())
        except Exception:
            pass


@asynccontextmanager
async def lifespan(_app: FastAPI):
    storage = get_storage()
    await storage.ensure_bucket()
    async with AsyncSessionLocal() as db:
        await seed_defaults(db)
        await purge_expired_households(db, storage)
    cleanup_task = asyncio.create_task(_periodic_trash_cleanup())
    try:
        yield
    finally:
        cleanup_task.cancel()
        try:
            await cleanup_task
        except asyncio.CancelledError:
            pass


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
    expose_headers=["X-Total-Count", "X-Limit", "X-Offset", "X-Has-More", "Content-Disposition"],
)


@app.get("/api/v1/health", tags=["health"])
async def health() -> dict[str, str]:
    return {"status": "ok"}


app.include_router(auth.router, prefix="/api/v1")
app.include_router(households.router, prefix="/api/v1")
app.include_router(catalog.router, prefix="/api/v1")
app.include_router(recipes.router, prefix="/api/v1")
app.include_router(shares.router, prefix="/api/v1")
app.include_router(shopping_list.router, prefix="/api/v1")
app.include_router(images.router, prefix="/api/v1")
app.include_router(export_import.router, prefix="/api/v1")
