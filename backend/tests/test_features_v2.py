from datetime import datetime, timedelta, timezone
from io import BytesIO
import json
import zipfile

import pytest
from httpx import AsyncClient
from PIL import Image
from sqlalchemy import update

from app.models.household import Household
from tests.test_api import _make_png_bytes, _register_user


@pytest.mark.asyncio
async def test_massive_ingredient_catalog_and_wizard_scope(client: AsyncClient) -> None:
    u1 = await _register_user(client, "cat1@example.com", "Cat1")
    h1 = {"Authorization": f"Bearer {u1['access_token']}"}
    u2 = await _register_user(
        client, "cat2@example.com", "Cat2", inviter_token=u1["access_token"]
    )
    h2 = {"Authorization": f"Bearer {u2['access_token']}"}

    cats_resp = await client.get("/api/v1/catalog/ingredient-categories", headers=h1)
    assert cats_resp.status_code == 200
    cats = cats_resp.json()
    cat_keys = {c["key"] for c in cats}
    assert {"produce", "meat_fish", "flour_baking", "other"}.issubset(cat_keys)

    ings_resp = await client.get("/api/v1/catalog/ingredients", headers=h1)
    assert ings_resp.status_code == 200
    ings = ings_resp.json()
    assert len(ings) >= 350
    names = {i["name"] for i in ings}
    for expected in (
        "Dinkelmehl Type 630",
        "Weizenmehl Type 405",
        "Orangen",
        "Hähnchengeschnetzeltes",
        "Hähnchenminutensteaks",
    ):
        assert expected in names

    # Create private household ingredient -> invisible to u2
    priv = await client.post(
        "/api/v1/catalog/ingredients",
        json={
            "name": "Geheime Hausgewürzmischung",
            "category": "spices_herbs",
            "is_pantry_staple": True,
            "scope": "household",
        },
        headers=h1,
    )
    assert priv.status_code == 201
    assert priv.json()["is_global"] is False
    assert priv.json()["category"] == "spices_herbs"

    u2_ings = (await client.get("/api/v1/catalog/ingredients", headers=h2)).json()
    assert all(i["name"] != "Geheime Hausgewürzmischung" for i in u2_ings)

    # Create global ingredient -> visible to u2
    glob = await client.post(
        "/api/v1/catalog/ingredients",
        json={
            "name": "Yuzu-Saft",
            "category": "beverages",
            "is_pantry_staple": False,
            "scope": "global",
        },
        headers=h1,
    )
    assert glob.status_code == 201
    assert glob.json()["is_global"] is True
    assert glob.json()["category"] == "beverages"

    u2_ings_after = (await client.get("/api/v1/catalog/ingredients", headers=h2)).json()
    assert any(i["name"] == "Yuzu-Saft" and i["is_global"] for i in u2_ings_after)


@pytest.mark.asyncio
async def test_recipe_groups_notes_cooking_log_and_zip_roundtrip(client: AsyncClient) -> None:
    owner = await _register_user(client, "notes_owner@example.com", "Owner")
    h_owner = {"Authorization": f"Bearer {owner['access_token']}"}
    hh_id = (await client.get("/api/v1/households", headers=h_owner)).json()[0]["id"]

    # Invite second member
    inv = (await client.post(f"/api/v1/households/{hh_id}/invites", headers=h_owner)).json()
    member = await _register_user(
        client, "notes_mem@example.com", "Member", inviter_token=owner["access_token"]
    )
    h_member = {"Authorization": f"Bearer {member['access_token']}", "X-Household-Id": hh_id}
    await client.post(
        "/api/v1/households/join",
        json={"invite_code": inv["invite_code"]},
        headers={"Authorization": f"Bearer {member['access_token']}"},
    )

    ings = (await client.get("/api/v1/catalog/ingredients", headers=h_owner)).json()
    mehl = next(i for i in ings if i["name"] == "Dinkelmehl Type 630")
    orangen = next(i for i in ings if i["name"] == "Orangen")

    create_resp = await client.post(
        "/api/v1/recipes",
        json={
            "title": "Orangen-Tarte",
            "status": "published",
            "yield_type": "count",
            "yield_value": 8,
            "yield_unit": "Stücke",
            "difficulty": "medium",
            "time_mode": "auto",
            "ingredients": [
                {
                    "client_id": "c1",
                    "ingredient_id": mehl["id"],
                    "amount": 250,
                    "unit": "g",
                    "group_name": "Für den Boden",
                    "sort_order": 0,
                },
                {
                    "client_id": "c2",
                    "ingredient_id": orangen["id"],
                    "amount": 3,
                    "unit": "Stück",
                    "group_name": "Für die Füllung",
                    "sort_order": 1,
                },
            ],
            "steps": [
                {
                    "step_number": 1,
                    "group_name": "Boden",
                    "title": "Boden kneten",
                    "instruction": "{{ZUTAT1}} verarbeiten.",
                    "duration_minutes": 10,
                    "duration_type": "active",
                    "step_ingredients": [
                        {
                            "recipe_ingredient_ref": "c1",
                            "allocation_mode": "percent",
                            "allocation_value": 100,
                            "placeholder_key": "ZUTAT1",
                        }
                    ],
                    "image_ids": [],
                }
            ],
        },
        headers=h_owner,
    )
    assert create_resp.status_code == 201, create_resp.text
    recipe = create_resp.json()
    assert recipe["ingredients"][0]["group_name"] == "Für den Boden"
    assert recipe["ingredients"][1]["group_name"] == "Für die Füllung"
    assert recipe["steps"][0]["group_name"] == "Boden"

    # Notes & cooking log
    note1 = await client.post(
        f"/api/v1/recipes/{recipe['id']}/notes",
        json={"content": "175°C reicht völlig", "note_type": "note"},
        headers=h_owner,
    )
    assert note1.status_code == 201
    n1_id = note1.json()["id"]

    cooked = await client.post(
        f"/api/v1/recipes/{recipe['id']}/notes",
        json={"content": "Sonntags gebacken", "note_type": "cooked"},
        headers=h_member,
    )
    assert cooked.status_code == 201
    assert cooked.json()["cooked_at"] is not None

    # Member cannot delete owner's note, but owner can delete member's note
    forbidden = await client.delete(
        f"/api/v1/recipes/{recipe['id']}/notes/{n1_id}", headers=h_member
    )
    assert forbidden.status_code == 403

    edit_ok = await client.patch(
        f"/api/v1/recipes/{recipe['id']}/notes/{n1_id}",
        json={"content": "170°C Umluft reicht völlig"},
        headers=h_owner,
    )
    assert edit_ok.status_code == 200
    assert edit_ok.json()["content"] == "170°C Umluft reicht völlig"

    detail = (await client.get(f"/api/v1/recipes/{recipe['id']}", headers=h_owner)).json()
    assert detail["cook_count"] == 1
    assert detail["last_cooked_at"] is not None

    # ZIP export preserves group_name & category, and re-import restores groups
    z_resp = await client.get("/api/v1/cookbook/export/zip", headers=h_owner)
    assert z_resp.status_code == 200
    with zipfile.ZipFile(BytesIO(z_resp.content), "r") as zf:
        manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
        assert manifest["recipes"][0]["ingredients"][0]["group_name"] == "Für den Boden"
        assert manifest["recipes"][0]["steps"][0]["group_name"] == "Boden"

    imp = await client.post(
        "/api/v1/cookbook/import/zip",
        files={"file": ("backup.zip", z_resp.content, "application/zip")},
        headers=h_owner,
    )
    assert imp.status_code == 201
    assert imp.json()["imported_recipes"] == 1


@pytest.mark.asyncio
async def test_public_share_links_security_and_expiry(client: AsyncClient) -> None:
    u = await _register_user(client, "share@example.com", "Sharer")
    h = {"Authorization": f"Bearer {u['access_token']}"}

    cover_up = await client.post(
        "/api/v1/images",
        files={"file": ("cover.png", _make_png_bytes(600, 400), "image/png")},
        headers=h,
    )
    assert cover_up.status_code == 201
    cover_id = cover_up.json()["id"]

    other_up = await client.post(
        "/api/v1/images",
        files={"file": ("secret.png", _make_png_bytes(400, 400), "image/png")},
        headers=h,
    )
    assert other_up.status_code == 201
    other_id = other_up.json()["id"]

    rec = (
        await client.post(
            "/api/v1/recipes",
            json={
                "title": "Geheimes Oma-Rezept",
                "status": "published",
                "cover_image_id": cover_id,
                "ingredients": [],
                "steps": [
                    {
                        "step_number": 1,
                        "title": "Start",
                        "instruction": "Mischen",
                        "duration_type": "active",
                        "step_ingredients": [],
                        "image_ids": [],
                    }
                ],
            },
            headers=h,
        )
    ).json()

    await client.post(
        f"/api/v1/recipes/{rec['id']}/notes",
        json={"content": "PRIVATE HOUSEHOLD NOTE", "note_type": "note"},
        headers=h,
    )

    # Create 24h link
    share_resp = await client.post(
        f"/api/v1/recipes/{rec['id']}/shares",
        json={"duration_preset": "24h", "label": "Für Tante"},
        headers=h,
    )
    assert share_resp.status_code == 201
    share = share_resp.json()
    token = share["token"]
    assert len(token) >= 60
    assert share["is_active"] is True
    assert share["expires_at"] is not None

    # Public fetch WITHOUT auth
    pub = await client.get(f"/api/v1/share/{token}")
    assert pub.status_code == 200
    pub_json = pub.json()
    assert pub_json["title"] == "Geheimes Oma-Rezept"
    assert "PRIVATE HOUSEHOLD NOTE" not in json.dumps(pub_json)
    assert "household_id" not in pub_json

    # Public image access allowed ONLY for recipe's image
    img_ok = await client.get(f"/api/v1/share/{token}/images/{cover_id}?size=medium")
    assert img_ok.status_code == 200
    img_forbidden = await client.get(f"/api/v1/share/{token}/images/{other_id}?size=medium")
    assert img_forbidden.status_code == 404

    # Revoke immediately blocks access
    rev = await client.post(
        f"/api/v1/recipes/{rec['id']}/shares/{share['id']}/revoke", headers=h
    )
    assert rev.status_code == 200
    assert rev.json()["is_active"] is False

    pub_after_revoke = await client.get(f"/api/v1/share/{token}")
    assert pub_after_revoke.status_code == 404
    assert (await client.get(f"/api/v1/share/{token}/images/{cover_id}")).status_code == 404

    # Custom expiry in the past must be rejected
    bad_custom = await client.post(
        f"/api/v1/recipes/{rec['id']}/shares",
        json={
            "duration_preset": "custom",
            "expires_at": (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat(),
        },
        headers=h,
    )
    assert bad_custom.status_code == 400


@pytest.mark.asyncio
async def test_shopping_list_aggregation_and_from_recipe(client: AsyncClient) -> None:
    u = await _register_user(client, "shop@example.com", "Shopper")
    h = {"Authorization": f"Bearer {u['access_token']}"}

    ings = (await client.get("/api/v1/catalog/ingredients", headers=h)).json()
    mehl = next(i for i in ings if i["name"] == "Weizenmehl Type 405")
    milch = next(i for i in ings if i["name"] == "Milch")
    salz = next(i for i in ings if i["name"] == "Salz")

    rec = (
        await client.post(
            "/api/v1/recipes",
            json={
                "title": "Pfannkuchen",
                "status": "published",
                "ingredients": [
                    {"client_id": "a", "ingredient_id": mehl["id"], "amount": 200, "unit": "g"},
                    {"client_id": "b", "ingredient_id": milch["id"], "amount": 250, "unit": "ml"},
                    {"client_id": "c", "ingredient_id": salz["id"], "amount": 1, "unit": "Prise"},
                ],
                "steps": [],
            },
            headers=h,
        )
    ).json()

    # Add scaled x2 excluding pantry staples (Salz skipped)
    from_rec1 = await client.post(
        f"/api/v1/shopping-list/from-recipe/{rec['id']}",
        json={"scale_factor": 2.0, "exclude_pantry_staples": True},
        headers=h,
    )
    assert from_rec1.status_code == 201
    assert from_rec1.json()["added_count"] == 2
    assert from_rec1.json()["skipped_pantry_count"] == 1

    # Add manual 0.7 kg Mehl -> 400 g + 0.7 kg = 1.1 kg!
    add_mehl = await client.post(
        "/api/v1/shopping-list/items",
        json={"ingredient_id": mehl["id"], "amount": 0.7, "unit": "kg", "merge_existing": True},
        headers=h,
    )
    assert add_mehl.status_code == 201
    assert add_mehl.json()["amount"] == pytest.approx(1.1)
    assert add_mehl.json()["unit"] == "kg"

    # Add 750 ml Milch -> 500 ml + 750 ml = 1.25 l
    add_milch = await client.post(
        "/api/v1/shopping-list/items",
        json={"ingredient_id": milch["id"], "amount": 750, "unit": "ml", "merge_existing": True},
        headers=h,
    )
    assert add_milch.status_code == 201
    assert add_milch.json()["amount"] == pytest.approx(1.25)
    assert add_milch.json()["unit"] == "l"

    # Custom non-catalog item
    custom = await client.post(
        "/api/v1/shopping-list/items",
        json={"custom_name": "Küchenrolle", "category": "other", "amount": 2, "unit": "Packung"},
        headers=h,
    )
    assert custom.status_code == 201

    sl = (await client.get("/api/v1/shopping-list", headers=h)).json()
    assert sl["unchecked_count"] == 3

    # Check custom item and clear checked
    await client.patch(
        f"/api/v1/shopping-list/items/{custom.json()['id']}",
        json={"is_checked": True},
        headers=h,
    )
    cleared = await client.delete("/api/v1/shopping-list/checked", headers=h)
    assert cleared.status_code == 200
    assert cleared.json()["deleted_count"] == 1


@pytest.mark.asyncio
async def test_household_trash_restore_and_permanent_delete(client: AsyncClient) -> None:
    u = await _register_user(client, "trash@example.com", "TrashOwner")
    h = {"Authorization": f"Bearer {u['access_token']}"}
    hh1_id = (await client.get("/api/v1/households", headers=h)).json()[0]["id"]

    # Create a second cookbook with private ingredient + recipe + image + share link
    hh2 = (
        await client.post("/api/v1/households", json={"name": "Zweitbuch"}, headers=h)
    ).json()
    hh2_id = hh2["id"]
    h2 = {**h, "X-Household-Id": hh2_id}

    priv_ing = (
        await client.post(
            "/api/v1/catalog/ingredients",
            json={"name": "Seltene Trüffelpaste", "category": "oils_sauces", "scope": "household"},
            headers=h2,
        )
    ).json()

    img = (
        await client.post(
            "/api/v1/images",
            files={"file": ("dish.png", _make_png_bytes(400, 300), "image/png")},
            headers=h2,
        )
    ).json()

    rec = (
        await client.post(
            "/api/v1/recipes",
            json={
                "title": "Trüffelpasta",
                "status": "published",
                "cover_image_id": img["id"],
                "ingredients": [
                    {
                        "client_id": "t1",
                        "ingredient_id": priv_ing["id"],
                        "amount": 20,
                        "unit": "g",
                    }
                ],
                "steps": [],
            },
            headers=h2,
        )
    ).json()

    share = (
        await client.post(
            f"/api/v1/recipes/{rec['id']}/shares",
            json={"duration_preset": "never"},
            headers=h2,
        )
    ).json()

    # Soft delete hh2 -> moves to trash
    del_resp = await client.delete(f"/api/v1/households/{hh2_id}", headers=h)
    assert del_resp.status_code == 200
    assert del_resp.json()["days_remaining"] == 30
    assert del_resp.json()["recipe_count"] == 1

    # Active households exclude hh2; public share is blocked; trash includes hh2
    active = (await client.get("/api/v1/households", headers=h)).json()
    assert [x["id"] for x in active] == [hh1_id]
    assert (await client.get(f"/api/v1/share/{share['token']}")).status_code == 404

    trash = (await client.get("/api/v1/households/trash", headers=h)).json()
    assert [x["id"] for x in trash] == [hh2_id]

    # Restore hh2 -> recipes & share link active again!
    restored = await client.post(f"/api/v1/households/{hh2_id}/restore", headers=h)
    assert restored.status_code == 200
    assert (await client.get(f"/api/v1/share/{share['token']}")).status_code == 200

    # Soft delete again, then permanently delete immediately (must not fail on RESTRICT FK!)
    await client.delete(f"/api/v1/households/{hh2_id}", headers=h)
    perm = await client.delete(f"/api/v1/households/{hh2_id}/permanent", headers=h)
    assert perm.status_code == 204
    assert (await client.get("/api/v1/households/trash", headers=h)).json() == []


@pytest.mark.asyncio
async def test_agent_guide_endpoint_and_detailed_zip_validation_error(client: AsyncClient) -> None:
    u = await _register_user(client, "agent@example.com", "AgentUser")
    h = {"Authorization": f"Bearer {u['access_token']}"}

    guide = await client.get("/api/v1/cookbook/agent-guide.md", headers=h)
    assert guide.status_code == 200
    assert "text/markdown" in guide.headers["content-type"]
    assert "format_version" in guide.text
    assert "flour_baking" in guide.text

    # Invalid manifest should return actionable field error
    buf = BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr(
            "manifest.json",
            json.dumps(
                {
                    "format_version": 1,
                    "exported_at": "2026-12-06T12:00:00Z",
                    "household_name": "Test",
                    "recipes": [
                        {
                            "title": "Kaputt",
                            "ingredients": [
                                {
                                    "ref": "i1",
                                    "ingredient_name": "Salz",
                                    "amount": 0,
                                    "unit": "g",
                                }
                            ],
                        }
                    ],
                }
            ),
        )
    bad = await client.post(
        "/api/v1/cookbook/import/zip",
        files={"file": ("bad.zip", buf.getvalue(), "application/zip")},
        headers=h,
    )
    assert bad.status_code == 400
    assert "greater than 0" in bad.json()["detail"]
