from datetime import datetime, timedelta, timezone
import io

from httpx import AsyncClient
from PIL import Image
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.rate_limit import reset_rate_limits
from app.db.base import Base
from app.models.household import Household
from app.models.image import StoredImage
from app.models.recipe import Recipe, RecipeStep, RecipeStepImage
from app.models.user import User
from app.services.image_cleanup import purge_orphaned_images
from tests.conftest import InMemoryStorage


def _make_png_bytes() -> bytes:
    img = Image.new("RGB", (64, 64), color=(200, 100, 50))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


async def _register_user(client: AsyncClient, email: str, key: str = "admin") -> dict:
    val = await client.post("/api/v1/auth/register/validate-key", json={"registration_key": key})
    assert val.status_code == 200, val.text
    reg_token = val.json()["registration_token"]
    res = await client.post(
        "/api/v1/auth/register",
        json={
            "registration_token": reg_token,
            "email": email,
            "password": "Password123!",
            "display_name": "Tester",
        },
    )
    assert res.status_code == 201, res.text
    return res.json()


async def test_healthcheck_returns_ok(client: AsyncClient) -> None:
    res = await client.get("/api/v1/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok"}


async def test_rate_limiting_on_auth_login_and_validate_key(client: AsyncClient) -> None:
    # Login rate limit is 15/min per IP
    for i in range(15):
        res = await client.post(
            "/api/v1/auth/login",
            json={"email": "nobody@example.com", "password": "wrong"},
        )
        assert res.status_code == 401, f"Request {i} unexpectedly returned {res.status_code}"

    blocked = await client.post(
        "/api/v1/auth/login",
        json={"email": "nobody@example.com", "password": "wrong"},
    )
    assert blocked.status_code == 429
    assert "Retry-After" in blocked.headers

    # Validate-key has its own independent bucket (10/min)
    for i in range(10):
        res = await client.post(
            "/api/v1/auth/register/validate-key",
            json={"registration_key": "INVALID-KEY"},
        )
        assert res.status_code == 400, f"Validate request {i} unexpectedly returned {res.status_code}"

    blocked_key = await client.post(
        "/api/v1/auth/register/validate-key",
        json={"registration_key": "INVALID-KEY"},
    )
    assert blocked_key.status_code == 429

    # Different X-Forwarded-For IP is not blocked
    other_ip = await client.post(
        "/api/v1/auth/login",
        json={"email": "nobody@example.com", "password": "wrong"},
        headers={"X-Forwarded-For": "203.0.113.42"},
    )
    assert other_ip.status_code == 401

    reset_rate_limits()


async def test_orphan_image_cleanup_respects_grace_period_and_references() -> None:
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", echo=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)
    storage = InMemoryStorage()
    now = datetime.now(timezone.utc)
    old_time = now - timedelta(hours=30)
    recent_time = now - timedelta(hours=2)

    async def _seed_image(db: AsyncSession, img_id: str, hh_id: str, created_at: datetime) -> None:
        img = StoredImage(
            id=img_id,
            household_id=hh_id,
            s3_key_thumb=f"{hh_id}/{img_id}/thumb.webp",
            s3_key_medium=f"{hh_id}/{img_id}/medium.webp",
            s3_key_large=f"{hh_id}/{img_id}/large.webp",
            mime_type="image/webp",
            width=64,
            height=64,
            created_at=created_at,
        )
        db.add(img)
        for key in (img.s3_key_thumb, img.s3_key_medium, img.s3_key_large):
            await storage.put_object(key, b"webp-data", "image/webp")

    async with session_factory() as db:
        user = User(
            id="u1",
            email="u@example.com",
            display_name="User",
            password_hash="hash",
            avatar_image_id="img-avatar",
        )
        hh = Household(id="hh1", name="Test HH", created_by="u1")
        db.add_all([user, hh])
        await db.flush()

        # 5 images:
        # 1. old avatar (referenced -> keep)
        # 2. old cover (referenced -> keep)
        # 3. old step image (referenced -> keep)
        # 4. recent unreferenced (within 24h grace period -> keep)
        # 5. old unreferenced (older than 24h -> DELETE)
        await _seed_image(db, "img-avatar", "hh1", old_time)
        await _seed_image(db, "img-cover", "hh1", old_time)
        await _seed_image(db, "img-step", "hh1", old_time)
        await _seed_image(db, "img-recent-orphan", "hh1", recent_time)
        await _seed_image(db, "img-old-orphan", "hh1", old_time)

        recipe = Recipe(
            id="r1",
            household_id="hh1",
            created_by="u1",
            title="Test",
            status="published",
            cover_image_id="img-cover",
        )
        step = RecipeStep(id="s1", recipe_id="r1", step_number=1, instruction="Cook")
        step_img = RecipeStepImage(id="si1", step_id="s1", image_id="img-step", sort_order=0)
        db.add_all([recipe, step, step_img])
        await db.commit()

        purged = await purge_orphaned_images(db, storage, min_age_hours=24, now=now)
        assert purged == 1

        remaining_ids = set((await db.execute(select(StoredImage.id))).scalars().all())
        assert remaining_ids == {"img-avatar", "img-cover", "img-step", "img-recent-orphan"}
        assert "hh1/img-old-orphan/thumb.webp" not in storage.objects
        assert "hh1/img-recent-orphan/thumb.webp" in storage.objects
        assert "hh1/img-cover/large.webp" in storage.objects

    await engine.dispose()


async def test_recipe_sorting_options_backwards_compatible(client: AsyncClient) -> None:
    auth = await _register_user(client, "sorter@example.com")
    headers = {"Authorization": f"Bearer {auth['access_token']}"}

    r_beta = (
        await client.post(
            "/api/v1/recipes",
            headers=headers,
            json={"title": "Brot", "status": "published", "time_mode": "manual", "total_time_minutes": 90},
        )
    ).json()
    r_alpha = (
        await client.post(
            "/api/v1/recipes",
            headers=headers,
            json={"title": "Apfelkuchen", "status": "published", "time_mode": "manual", "total_time_minutes": 45},
        )
    ).json()
    r_gamma = (
        await client.post(
            "/api/v1/recipes",
            headers=headers,
            json={"title": "Couscous", "status": "published", "time_mode": "manual", "total_time_minutes": 15},
        )
    ).json()

    # Rate Brot = 5, Apfelkuchen = 3
    await client.put(f"/api/v1/recipes/{r_beta['id']}/rating", headers=headers, json={"rating": 5})
    await client.put(f"/api/v1/recipes/{r_alpha['id']}/rating", headers=headers, json={"rating": 3})

    # Log cooked for Couscous
    await client.post(
        f"/api/v1/recipes/{r_gamma['id']}/notes",
        headers=headers,
        json={"note_type": "cooked", "content": "Lecker"},
    )

    # Default (no sort param): title_asc
    default_list = (await client.get("/api/v1/recipes", headers=headers)).json()
    assert [r["title"] for r in default_list] == ["Apfelkuchen", "Brot", "Couscous"]

    # title_desc
    desc_list = (await client.get("/api/v1/recipes?sort=title_desc", headers=headers)).json()
    assert [r["title"] for r in desc_list] == ["Couscous", "Brot", "Apfelkuchen"]

    # rating_desc (5 -> 3 -> unrated)
    rating_list = (await client.get("/api/v1/recipes?sort=rating_desc", headers=headers)).json()
    assert [r["title"] for r in rating_list] == ["Brot", "Apfelkuchen", "Couscous"]

    # time_asc (15 -> 45 -> 90)
    time_list = (await client.get("/api/v1/recipes?sort=time_asc", headers=headers)).json()
    assert [r["title"] for r in time_list] == ["Couscous", "Apfelkuchen", "Brot"]

    # last_cooked (Couscous first)
    cooked_list = (await client.get("/api/v1/recipes?sort=last_cooked", headers=headers)).json()
    assert cooked_list[0]["title"] == "Couscous"
