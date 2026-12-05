from io import BytesIO

import pytest
from httpx import AsyncClient
from PIL import Image


def _make_png_bytes(width: int = 800, height: int = 600) -> bytes:
    img = Image.new("RGB", (width, height), color=(220, 120, 60))
    buf = BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


async def _register_user(
    client: AsyncClient,
    email: str,
    name: str = "Max",
    registration_key: str | None = None,
    inviter_token: str | None = None,
) -> dict:
    key = registration_key
    if key is None:
        if inviter_token is not None:
            key_resp = await client.get(
                "/api/v1/auth/registration-key",
                headers={"Authorization": f"Bearer {inviter_token}"},
            )
            assert key_resp.status_code == 200, key_resp.text
            key = key_resp.json()["registration_key"]
        else:
            key = "admin"

    val_resp = await client.post(
        "/api/v1/auth/register/validate-key",
        json={"registration_key": key},
    )
    assert val_resp.status_code == 200, val_resp.text
    reg_token = val_resp.json()["registration_token"]

    resp = await client.post(
        "/api/v1/auth/register",
        json={
            "registration_token": reg_token,
            "email": email,
            "password": "secretpassword123",
            "display_name": name,
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


@pytest.mark.asyncio
async def test_auth_and_token_revocation(client: AsyncClient) -> None:
    reg = await _register_user(client, "max@example.com", "Max")
    token = reg["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    me = await client.get("/api/v1/auth/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["display_name"] == "Max"

    # Logout must immediately invalidate the access token
    logout = await client.post("/api/v1/auth/logout", headers=headers)
    assert logout.status_code == 204

    me_after = await client.get("/api/v1/auth/me", headers=headers)
    assert me_after.status_code == 401


@pytest.mark.asyncio
async def test_household_invite_and_shared_access(client: AsyncClient) -> None:
    u1 = await _register_user(client, "alice@example.com", "Alice")
    h1 = {"Authorization": f"Bearer {u1['access_token']}"}
    households = (await client.get("/api/v1/households", headers=h1)).json()
    assert len(households) == 1
    hh_id = households[0]["id"]

    inv = await client.post(f"/api/v1/households/{hh_id}/invites", headers=h1)
    assert inv.status_code == 201
    code = inv.json()["invite_code"]

    u2 = await _register_user(client, "bob@example.com", "Bob", inviter_token=u1["access_token"])
    h2 = {"Authorization": f"Bearer {u2['access_token']}"}
    join = await client.post("/api/v1/households/join", json={"invite_code": code}, headers=h2)
    assert join.status_code == 200
    assert join.json()["id"] == hh_id
    assert join.json()["member_count"] == 2


@pytest.mark.asyncio
async def test_recipes_wizard_draft_search_filters_and_ratings(client: AsyncClient) -> None:
    u = await _register_user(client, "chef@example.com", "Chef")
    headers = {"Authorization": f"Bearer {u['access_token']}"}

    # Fetch default catalog
    ings = (await client.get("/api/v1/catalog/ingredients", headers=headers)).json()
    labels = (await client.get("/api/v1/catalog/labels", headers=headers)).json()
    equip = (await client.get("/api/v1/catalog/equipment", headers=headers)).json()
    assert len(ings) >= 10
    assert len(labels) >= 10
    assert len(equip) >= 10

    by_name = {i["name"]: i["id"] for i in ings}
    mehl_id = by_name["Mehl"]
    eier_id = by_name["Eier"]
    milch_id = by_name["Milch"]
    salz_id = by_name["Salz"]
    dinner_id = next(l["id"] for l in labels if l["name"] == "Dinner")
    waffeleisen_id = next(e["id"] for e in equip if e["name"] == "Waffeleisen")

    # Create draft first
    draft_resp = await client.post(
        "/api/v1/recipes",
        headers=headers,
        json={
            "title": "Vanille Waffeln",
            "status": "draft",
            "yield_type": "count",
            "yield_value": 10,
            "yield_unit": "Waffeln",
            "difficulty": "easy",
            "time_mode": "auto",
            "label_ids": [dinner_id],
            "equipment_ids": [waffeleisen_id],
            "ingredients": [
                {"client_id": "i1", "ingredient_id": mehl_id, "amount": 200, "unit": "g"},
                {"client_id": "i2", "ingredient_id": eier_id, "amount": 3, "unit": "Stück"},
                {"client_id": "i3", "ingredient_id": salz_id, "amount": 1, "unit": "Prise"},
            ],
            "steps": [
                {
                    "step_number": 1,
                    "title": "Teig rühren",
                    "instruction": "Rühre {{ZUTAT1}} mit {{ZUTAT2}} zusammen.",
                    "duration_minutes": 10,
                    "step_ingredients": [
                        {
                            "recipe_ingredient_ref": "i1",
                            "allocation_mode": "percent",
                            "allocation_value": 50,
                            "placeholder_key": "ZUTAT1",
                        },
                        {
                            "recipe_ingredient_ref": "i2",
                            "allocation_mode": "amount",
                            "allocation_value": 2,
                            "placeholder_key": "ZUTAT2",
                        },
                    ],
                },
                {
                    "step_number": 2,
                    "title": "Backen",
                    "instruction": "Restliches {{ZUTAT3}} unterheben und backen.",
                    "duration_minutes": 15,
                    "step_ingredients": [
                        {
                            "recipe_ingredient_ref": "i1",
                            "allocation_mode": "percent",
                            "allocation_value": 50,
                            "placeholder_key": "ZUTAT3",
                        }
                    ],
                },
            ],
        },
    )
    assert draft_resp.status_code == 201, draft_resp.text
    recipe = draft_resp.json()
    assert recipe["status"] == "draft"
    assert recipe["total_time_minutes"] == 25  # auto calculated from 10 + 15
    assert recipe["steps"][0]["step_ingredients"][0]["resolved_amount"] == 100.0  # 50% of 200g
    assert recipe["steps"][0]["step_ingredients"][1]["resolved_amount"] == 2.0

    # Drafts don't appear in default published list
    pub_list = (await client.get("/api/v1/recipes", headers=headers)).json()
    assert len(pub_list) == 0

    # Publish the draft
    upd = await client.put(
        f"/api/v1/recipes/{recipe['id']}",
        headers=headers,
        json={"status": "published"},
    )
    assert upd.status_code == 200
    assert upd.json()["status"] == "published"

    # Fuzzy search: "Woffeln" finds "Vanille Waffeln"
    fuzzy = (await client.get("/api/v1/recipes", params={"q": "Woffeln"}, headers=headers)).json()
    assert len(fuzzy) == 1
    assert fuzzy[0]["title"] == "Vanille Waffeln"

    # Substring search: "Waffeln"
    sub = (await client.get("/api/v1/recipes", params={"q": "Waffeln"}, headers=headers)).json()
    assert len(sub) == 1

    # Ingredient filter: Whitelist with Mehl + Eier + ignore_pantry_staples=True (Salz ignored!)
    wl_ok = (
        await client.get(
            "/api/v1/recipes",
            params={
                "ingredient_ids": [mehl_id, eier_id],
                "ingredient_mode": "whitelist",
                "ignore_pantry_staples": "true",
            },
            headers=headers,
        )
    ).json()
    assert len(wl_ok) == 1

    # Whitelist with only Mehl should exclude Vanille Waffeln (needs Eier too)
    wl_fail = (
        await client.get(
            "/api/v1/recipes",
            params={"ingredient_ids": [mehl_id], "ingredient_mode": "whitelist"},
            headers=headers,
        )
    ).json()
    assert len(wl_fail) == 0

    # Blacklist Eier excludes Vanille Waffeln; Blacklist Milch keeps it
    bl_eier = (
        await client.get(
            "/api/v1/recipes",
            params={"ingredient_ids": [eier_id], "ingredient_mode": "blacklist"},
            headers=headers,
        )
    ).json()
    assert len(bl_eier) == 0

    bl_milch = (
        await client.get(
            "/api/v1/recipes",
            params={"ingredient_ids": [milch_id], "ingredient_mode": "blacklist"},
            headers=headers,
        )
    ).json()
    assert len(bl_milch) == 1

    # Mix: contains Mehl -> matches
    mix_mehl = (
        await client.get(
            "/api/v1/recipes",
            params={"ingredient_ids": [mehl_id], "ingredient_mode": "mix"},
            headers=headers,
        )
    ).json()
    assert len(mix_mehl) == 1

    # Rating
    rate = await client.put(
        f"/api/v1/recipes/{recipe['id']}/rating",
        headers=headers,
        json={"rating": 5},
    )
    assert rate.status_code == 200
    assert rate.json()["average_rating"] == 5.0


@pytest.mark.asyncio
async def test_image_upload_variants_and_auth_protection(client: AsyncClient) -> None:
    u1 = await _register_user(client, "img1@example.com", "Img1")
    h1 = {"Authorization": f"Bearer {u1['access_token']}"}

    upload = await client.post(
        "/api/v1/images",
        headers=h1,
        files={"file": ("cake.png", _make_png_bytes(1200, 900), "image/png")},
    )
    assert upload.status_code == 201, upload.text
    img_id = upload.json()["id"]

    # Fetch all 3 variants authenticated
    for size in ("thumb", "medium", "large"):
        resp = await client.get(f"/api/v1/images/{img_id}?size={size}", headers=h1)
        assert resp.status_code == 200
        assert resp.headers["content-type"] == "image/webp"
        assert len(resp.content) > 50

    # Unauthenticated access must be rejected
    client.cookies.clear()
    unauth = await client.get(f"/api/v1/images/{img_id}?size=thumb")
    assert unauth.status_code == 401

    # Another user in a different household must be rejected (403)
    u2 = await _register_user(client, "img2@example.com", "Img2", inviter_token=u1["access_token"])
    h2 = {"Authorization": f"Bearer {u2['access_token']}"}
    forbidden = await client.get(f"/api/v1/images/{img_id}?size=thumb", headers=h2)
    assert forbidden.status_code == 403


@pytest.mark.asyncio
async def test_profile_update_password_change_and_one_time_24h_invite(client: AsyncClient) -> None:
    from datetime import datetime, timezone

    u1 = await _register_user(client, "profil@example.com", "AltName")
    h1 = {"Authorization": f"Bearer {u1['access_token']}"}

    # Upload avatar
    up = await client.post(
        "/api/v1/images",
        headers=h1,
        files={"file": ("avatar.png", _make_png_bytes(400, 400), "image/png")},
    )
    assert up.status_code == 201
    avatar_id = up.json()["id"]

    # Update display_name + avatar_image_id
    upd = await client.patch(
        "/api/v1/auth/me",
        headers=h1,
        json={"display_name": "NeuName", "avatar_image_id": avatar_id},
    )
    assert upd.status_code == 200
    assert upd.json()["display_name"] == "NeuName"
    assert upd.json()["avatar_image_id"] == avatar_id

    # Email change without password fails
    bad_email = await client.patch(
        "/api/v1/auth/me",
        headers=h1,
        json={"email": "neu@example.com"},
    )
    assert bad_email.status_code == 400

    # Email change with correct password succeeds
    ok_email = await client.patch(
        "/api/v1/auth/me",
        headers=h1,
        json={"email": "neu@example.com", "current_password": "secretpassword123"},
    )
    assert ok_email.status_code == 200
    assert ok_email.json()["email"] == "neu@example.com"

    # Password change
    pw = await client.put(
        "/api/v1/auth/me/password",
        headers=h1,
        json={
            "current_password": "secretpassword123",
            "new_password": "newsecretpassword456",
            "logout_other_sessions": True,
        },
    )
    assert pw.status_code == 204

    # Old password fails, new password works
    old_login = await client.post(
        "/api/v1/auth/login",
        json={"email": "neu@example.com", "password": "secretpassword123"},
    )
    assert old_login.status_code == 401
    new_login = await client.post(
        "/api/v1/auth/login",
        json={"email": "neu@example.com", "password": "newsecretpassword456"},
    )
    assert new_login.status_code == 200

    # Invite code must expire in ~24h and be single-use
    hh_id = (await client.get("/api/v1/households", headers=h1)).json()[0]["id"]
    inv = await client.post(f"/api/v1/households/{hh_id}/invites", headers=h1)
    assert inv.status_code == 201
    expires_at = datetime.fromisoformat(inv.json()["expires_at"].replace("Z", "+00:00"))
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    delta_hours = (expires_at - datetime.now(timezone.utc)).total_seconds() / 3600
    assert 23.5 <= delta_hours <= 24.5

    code = inv.json()["invite_code"]
    u2 = await _register_user(client, "u2@example.com", "U2", inviter_token=u1["access_token"])
    h2 = {"Authorization": f"Bearer {u2['access_token']}"}
    first_join = await client.post("/api/v1/households/join", json={"invite_code": code}, headers=h2)
    assert first_join.status_code == 200

    # Second user trying the same one-time code must be rejected
    u3 = await _register_user(client, "u3@example.com", "U3", inviter_token=u1["access_token"])
    h3 = {"Authorization": f"Bearer {u3['access_token']}"}
    second_join = await client.post("/api/v1/households/join", json={"invite_code": code}, headers=h3)
    assert second_join.status_code == 404


@pytest.mark.asyncio
async def test_cookbook_pdf_zip_export_import_and_zip_bomb_defense(client: AsyncClient) -> None:
    import zipfile

    u1 = await _register_user(client, "export1@example.com", "Exporter")
    h1 = {"Authorization": f"Bearer {u1['access_token']}"}

    # Upload an image and create a published recipe with step + ingredient
    up = await client.post(
        "/api/v1/images",
        headers=h1,
        files={"file": ("waffle.png", _make_png_bytes(600, 400), "image/png")},
    )
    assert up.status_code == 201
    img_id = up.json()["id"]

    ings = (await client.get("/api/v1/catalog/ingredients", headers=h1)).json()
    mehl_id = next(i["id"] for i in ings if i["name"] == "Mehl")

    created = await client.post(
        "/api/v1/recipes",
        headers=h1,
        json={
            "title": "Export Waffeln",
            "description": "Super knusprig",
            "status": "published",
            "cover_image_id": img_id,
            "yield_type": "count",
            "yield_value": 8,
            "yield_unit": "Waffeln",
            "difficulty": "easy",
            "time_mode": "auto",
            "ingredients": [
                {"client_id": "i1", "ingredient_id": mehl_id, "amount": 250, "unit": "g"},
            ],
            "steps": [
                {
                    "step_number": 1,
                    "title": "Rühren",
                    "instruction": "Verrühre {{ZUTAT1}} glatt.",
                    "duration_minutes": 10,
                    "step_ingredients": [
                        {
                            "recipe_ingredient_ref": "i1",
                            "allocation_mode": "percent",
                            "allocation_value": 100,
                            "placeholder_key": "ZUTAT1",
                        }
                    ],
                    "image_ids": [img_id],
                }
            ],
        },
    )
    assert created.status_code == 201

    # 1. PDF Export
    pdf_resp = await client.get("/api/v1/cookbook/export/pdf", headers=h1)
    assert pdf_resp.status_code == 200
    assert pdf_resp.headers["content-type"] == "application/pdf"
    assert pdf_resp.content.startswith(b"%PDF-")
    assert len(pdf_resp.content) > 2000

    # 2. Technical ZIP Export
    zip_resp = await client.get("/api/v1/cookbook/export/zip", headers=h1)
    assert zip_resp.status_code == 200
    assert zip_resp.headers["content-type"] == "application/zip"
    backup_zip = zip_resp.content

    # 3. Bulk Import into a fresh user's cookbook
    u2 = await _register_user(client, "import2@example.com", "Importer", inviter_token=u1["access_token"])
    h2 = {"Authorization": f"Bearer {u2['access_token']}"}
    imp = await client.post(
        "/api/v1/cookbook/import/zip",
        headers=h2,
        files={"file": ("backup.zip", backup_zip, "application/zip")},
    )
    assert imp.status_code == 201, imp.text
    assert imp.json()["imported_recipes"] == 1
    assert imp.json()["imported_images"] == 1

    u2_recipes = (await client.get("/api/v1/recipes", headers=h2)).json()
    assert len(u2_recipes) == 1
    assert u2_recipes[0]["title"] == "Export Waffeln"

    # 4. Security: Zip-Slip (path traversal) must be rejected
    slip_buf = BytesIO()
    with zipfile.ZipFile(slip_buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("../evil.txt", "pwned")
    slip_resp = await client.post(
        "/api/v1/cookbook/import/zip",
        headers=h2,
        files={"file": ("slip.zip", slip_buf.getvalue(), "application/zip")},
    )
    assert slip_resp.status_code == 400

    # 5. Security: Zip-Bomb (extreme compression ratio) must be rejected
    bomb_buf = BytesIO()
    with zipfile.ZipFile(bomb_buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("manifest.json", "A" * (2 * 1024 * 1024))  # 2MB of 'A' compresses >500:1
    bomb_resp = await client.post(
        "/api/v1/cookbook/import/zip",
        headers=h2,
        files={"file": ("bomb.zip", bomb_buf.getvalue(), "application/zip")},
    )
    assert bomb_resp.status_code == 400


@pytest.mark.asyncio
async def test_registration_one_time_key_lifecycle(client: AsyncClient) -> None:
    # Unauthenticated access to registration-key endpoint must fail
    assert (await client.get("/api/v1/auth/registration-key")).status_code == 401

    # Register without registration_token fails validation (422)
    no_tok = await client.post(
        "/api/v1/auth/register",
        json={"email": "nobody@example.com", "password": "secretpassword123", "display_name": "Nobody"},
    )
    assert no_tok.status_code == 422

    # Register with invalid/fake registration_token fails (400)
    bad_tok = await client.post(
        "/api/v1/auth/register",
        json={
            "registration_token": "not-a-valid-jwt",
            "email": "nobody@example.com",
            "password": "secretpassword123",
            "display_name": "Nobody",
        },
    )
    assert bad_tok.status_code == 400

    # Validate unknown key fails (400)
    bad_key = await client.post(
        "/api/v1/auth/register/validate-key",
        json={"registration_key": "DOES-NOT-EXIST"},
    )
    assert bad_key.status_code == 400

    # Step 1: Validate initial key (trimmed + case-insensitive)
    val_init = await client.post(
        "/api/v1/auth/register/validate-key",
        json={"registration_key": " Admin "},
    )
    assert val_init.status_code == 200
    init_data = val_init.json()
    assert init_data["registration_token"]
    assert init_data["expires_at"]

    # Step 2: Register User 1 with initial registration token
    reg1 = await client.post(
        "/api/v1/auth/register",
        json={
            "registration_token": init_data["registration_token"],
            "email": "user1@example.com",
            "password": "secretpassword123",
            "display_name": "User1",
        },
    )
    assert reg1.status_code == 201, reg1.text
    u1_headers = {"Authorization": f"Bearer {reg1.json()['access_token']}"}

    # Initial key "admin" is now consumed and cannot be validated or reused
    assert (
        await client.post("/api/v1/auth/register/validate-key", json={"registration_key": "admin"})
    ).status_code == 400
    assert (
        await client.post(
            "/api/v1/auth/register",
            json={
                "registration_token": init_data["registration_token"],
                "email": "reuse@example.com",
                "password": "secretpassword123",
                "display_name": "Reuse",
            },
        )
    ).status_code == 400

    # User 1 sees their own personal one-time key
    u1_key_resp = await client.get("/api/v1/auth/registration-key", headers=u1_headers)
    assert u1_key_resp.status_code == 200
    u1_key_info = u1_key_resp.json()
    u1_key_1 = u1_key_info["registration_key"]
    assert u1_key_1 != "admin"
    assert u1_key_info["used_count"] == 0

    # Validate User 1's key twice (simulating two people starting Step 1 concurrently)
    val_a = (
        await client.post("/api/v1/auth/register/validate-key", json={"registration_key": u1_key_1})
    ).json()["registration_token"]
    val_b = (
        await client.post("/api/v1/auth/register/validate-key", json={"registration_key": u1_key_1})
    ).json()["registration_token"]

    # Duplicate email (409) must NOT consume the one-time key
    dup_resp = await client.post(
        "/api/v1/auth/register",
        json={
            "registration_token": val_a,
            "email": "user1@example.com",
            "password": "secretpassword123",
            "display_name": "Dup",
        },
    )
    assert dup_resp.status_code == 409

    # Register User 2 with val_a succeeds
    reg2 = await client.post(
        "/api/v1/auth/register",
        json={
            "registration_token": val_a,
            "email": "user2@example.com",
            "password": "secretpassword123",
            "display_name": "User2",
        },
    )
    assert reg2.status_code == 201, reg2.text
    u2_headers = {"Authorization": f"Bearer {reg2.json()['access_token']}"}

    # Concurrent val_b using the already-consumed key must fail (400)
    race_resp = await client.post(
        "/api/v1/auth/register",
        json={
            "registration_token": val_b,
            "email": "user3@example.com",
            "password": "secretpassword123",
            "display_name": "User3",
        },
    )
    assert race_resp.status_code == 400

    # User 1 automatically received a new key and used_count == 1
    u1_key_after = (await client.get("/api/v1/auth/registration-key", headers=u1_headers)).json()
    u1_key_2 = u1_key_after["registration_key"]
    assert u1_key_2 != u1_key_1
    assert u1_key_after["used_count"] == 1

    # User 2 has their own distinct active key (used_count == 0)
    u2_key_info = (await client.get("/api/v1/auth/registration-key", headers=u2_headers)).json()
    u2_key_1 = u2_key_info["registration_key"]
    assert u2_key_1 != u1_key_2
    assert u2_key_info["used_count"] == 0

    # Both User 1's key and User 2's key work simultaneously (N users -> N active keys)
    u3 = await _register_user(client, "user3@example.com", "User3", registration_key=u1_key_2)
    u4 = await _register_user(client, "user4@example.com", "User4", registration_key=u2_key_1)
    assert u3["user"]["email"] == "user3@example.com"
    assert u4["user"]["email"] == "user4@example.com"

    # Manual regeneration revokes old key (even if already validated in Step 1)
    u1_key_3 = (await client.get("/api/v1/auth/registration-key", headers=u1_headers)).json()[
        "registration_key"
    ]
    pre_regen_tok = (
        await client.post("/api/v1/auth/register/validate-key", json={"registration_key": u1_key_3})
    ).json()["registration_token"]

    regen = await client.post("/api/v1/auth/registration-key/regenerate", headers=u1_headers)
    assert regen.status_code == 200
    u1_key_4 = regen.json()["registration_key"]
    assert u1_key_4 != u1_key_3
    assert regen.json()["used_count"] == 2

    # Old key & pre-regen token must fail
    assert (
        await client.post("/api/v1/auth/register/validate-key", json={"registration_key": u1_key_3})
    ).status_code == 400
    assert (
        await client.post(
            "/api/v1/auth/register",
            json={
                "registration_token": pre_regen_tok,
                "email": "user5@example.com",
                "password": "secretpassword123",
                "display_name": "User5",
            },
        )
    ).status_code == 400

    # New regenerated key works for Step 1 + Step 2
    u5 = await _register_user(client, "user5@example.com", "User5", registration_key=u1_key_4)
    assert u5["user"]["email"] == "user5@example.com"
