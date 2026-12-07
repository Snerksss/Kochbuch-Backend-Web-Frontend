from collections.abc import AsyncGenerator

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.rate_limit import reset_rate_limits
from app.core.s3 import get_storage
from app.db.base import Base
from app.db.seed import seed_defaults
from app.db.session import get_db
from app.main import app


class InMemoryStorage:
    def __init__(self) -> None:
        self.objects: dict[str, tuple[bytes, str]] = {}

    async def ensure_bucket(self) -> None:
        return None

    async def put_object(self, key: str, data: bytes, content_type: str) -> None:
        self.objects[key] = (data, content_type)

    async def get_object(self, key: str) -> tuple[bytes, str]:
        if key not in self.objects:
            raise KeyError(key)
        return self.objects[key]

    async def delete_objects(self, keys: list[str]) -> None:
        for k in keys:
            self.objects.pop(k, None)


@pytest.fixture
async def client() -> AsyncGenerator[AsyncClient, None]:
    reset_rate_limits()
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", echo=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)
    async with session_factory() as db:
        await seed_defaults(db)

    mem_storage = InMemoryStorage()

    async def override_get_db() -> AsyncGenerator[AsyncSession, None]:
        async with session_factory() as session:
            yield session

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_storage] = lambda: mem_storage

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac

    app.dependency_overrides.clear()
    await engine.dispose()
