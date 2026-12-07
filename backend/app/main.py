import asyncio
from contextlib import asynccontextmanager
import logging

from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1 import auth, catalog, export_import, households, images, recipes, shares, shopping_list
from app.core.config import settings
from app.core.s3 import get_storage
from app.db.seed import seed_defaults
from app.db.session import AsyncSessionLocal, get_db
from app.services.household_trash import purge_expired_households
from app.services.image_cleanup import purge_orphaned_images

logger = logging.getLogger(__name__)


async def _periodic_cleanup() -> None:
    while True:
        await asyncio.sleep(6 * 3600)
        try:
            storage = get_storage()
            async with AsyncSessionLocal() as db:
                await purge_expired_households(db, storage)
                await purge_orphaned_images(db, storage)
        except Exception:
            logger.exception("Periodic background cleanup failed")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    storage = get_storage()
    await storage.ensure_bucket()
    async with AsyncSessionLocal() as db:
        await seed_defaults(db)
        await purge_expired_households(db, storage)
        await purge_orphaned_images(db, storage)
    cleanup_task = asyncio.create_task(_periodic_cleanup())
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
async def health(db: AsyncSession = Depends(get_db)) -> dict[str, str]:
    try:
        await db.execute(text("SELECT 1"))
    except Exception as exc:
        logger.exception("Healthcheck database query failed")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable",
        ) from exc
    return {"status": "ok"}


app.include_router(auth.router, prefix="/api/v1")
app.include_router(households.router, prefix="/api/v1")
app.include_router(catalog.router, prefix="/api/v1")
app.include_router(recipes.router, prefix="/api/v1")
app.include_router(shares.router, prefix="/api/v1")
app.include_router(shopping_list.router, prefix="/api/v1")
app.include_router(images.router, prefix="/api/v1")
app.include_router(export_import.router, prefix="/api/v1")
