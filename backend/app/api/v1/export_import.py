import asyncio
import hashlib
import json
import posixpath
import re
import uuid
import zipfile
from datetime import datetime, timezone
from io import BytesIO
from typing import Any, Literal

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile, status
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_household, get_current_user
from app.api.v1.recipes import _compute_total_time, _recipe_load_options
from app.core.images import process_image_variants
from app.core.s3 import StorageBackend, get_storage
from app.db.ingredients_seed import INGREDIENT_CATEGORIES, VALID_INGREDIENT_CATEGORIES
from app.db.seed import DEFAULT_EQUIPMENT, DEFAULT_LABELS, normalize_name
from app.db.session import get_db
from app.models.catalog import Equipment, Ingredient, Label
from app.models.household import Household
from app.models.image import StoredImage
from app.models.recipe import (
    Recipe,
    RecipeEquipment,
    RecipeIngredient,
    RecipeLabel,
    RecipeStep,
    RecipeStepImage,
    RecipeStepIngredient,
)
from app.models.user import User
from app.services.pdf_export import build_cookbook_pdf

router = APIRouter(prefix="/cookbook", tags=["cookbook-export-import"])

# Hardened ZIP security limits (Zip-Bomb & Zip-Slip defense)
MAX_ZIP_UPLOAD_BYTES = 50 * 1024 * 1024          # 50 MB compressed upload limit
MAX_ZIP_ENTRIES = 500                            # max files inside archive
MAX_MANIFEST_BYTES = 5 * 1024 * 1024             # 5 MB max for manifest.json
MAX_SINGLE_ENTRY_BYTES = 10 * 1024 * 1024        # 10 MB max uncompressed per entry
MAX_TOTAL_UNCOMPRESSED_BYTES = 100 * 1024 * 1024 # 100 MB total uncompressed across archive
MAX_COMPRESSION_RATIO = 100.0                    # reject >100:1 compression ratio (classic zip bomb)
READ_CHUNK_SIZE = 64 * 1024
ALLOWED_IMAGE_RE = re.compile(r"^images/[A-Za-z0-9._-]+\.(webp|png|jpg|jpeg)$", re.IGNORECASE)


# ---------------- MANIFEST SCHEMAS ---------------- #


class ExportLabelItem(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    color: str = Field(default="#d97706", max_length=32)


class ExportIngredientItem(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    is_pantry_staple: bool = False


class ExportRecipeIngredient(BaseModel):
    ref: str = Field(min_length=1, max_length=64)
    ingredient_name: str = Field(min_length=1, max_length=120)
    category: str = Field(default="other", max_length=40)
    is_pantry_staple: bool = False
    amount: float = Field(gt=0)
    unit: str = Field(min_length=1, max_length=40)
    note: str | None = Field(default=None, max_length=200)
    group_name: str | None = Field(default=None, max_length=120)
    sort_order: int = 0


class ExportStepIngredient(BaseModel):
    recipe_ingredient_ref: str = Field(min_length=1, max_length=64)
    allocation_mode: Literal["percent", "amount"] = "percent"
    allocation_value: float = Field(gt=0)
    placeholder_key: str = Field(min_length=1, max_length=64)


class ExportStep(BaseModel):
    step_number: int = Field(ge=1)
    group_name: str | None = Field(default=None, max_length=120)
    title: str | None = Field(default=None, max_length=160)
    instruction: str = ""
    duration_minutes: int | None = Field(default=None, ge=0)
    duration_type: Literal["active", "passive"] = "active"
    step_ingredients: list[ExportStepIngredient] = Field(default_factory=list)
    image_files: list[str] = Field(default_factory=list)


class ExportRecipe(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str | None = None
    status: Literal["draft", "published"] = "published"
    cover_image_file: str | None = None
    yield_type: Literal["servings", "count"] = "servings"
    yield_value: float = Field(default=4.0, gt=0)
    yield_unit: str = Field(default="Personen", min_length=1, max_length=60)
    difficulty: Literal["easy", "medium", "hard"] = "medium"
    time_mode: Literal["manual", "auto"] = "auto"
    prep_time_minutes: int | None = Field(default=None, ge=0)
    cook_time_minutes: int | None = Field(default=None, ge=0)
    total_time_minutes: int | None = Field(default=None, ge=0)
    labels: list[ExportLabelItem] = Field(default_factory=list)
    equipment: list[str] = Field(default_factory=list)
    ingredients: list[ExportRecipeIngredient] = Field(default_factory=list)
    steps: list[ExportStep] = Field(default_factory=list)


class CookbookManifest(BaseModel):
    format_version: int = 1
    exported_at: str
    household_name: str
    recipes: list[ExportRecipe] = Field(default_factory=list)


class ImportedRecipeOutcome(BaseModel):
    index: int
    recipe_id: str
    title: str
    status: Literal["draft", "published"]


class SkippedDuplicateRecipeOutcome(BaseModel):
    index: int
    title: str
    status: Literal["draft", "published"]
    existing_recipe_id: str
    existing_recipe_title: str
    ingredient_count: int
    step_count: int


class ImportResultResponse(BaseModel):
    imported_recipes: int
    skipped_duplicates_count: int = 0
    imported_images: int
    created_ingredients: int
    created_labels: int
    created_equipment: int
    added_recipes: list[ImportedRecipeOutcome] = Field(default_factory=list)
    skipped_duplicates: list[SkippedDuplicateRecipeOutcome] = Field(default_factory=list)


def _canonical_recipe_fingerprint(
    *,
    title: str,
    description: str | None,
    status_val: str,
    yield_type: str,
    yield_value: float,
    yield_unit: str,
    difficulty: str,
    time_mode: str,
    prep_time_minutes: int | None,
    cook_time_minutes: int | None,
    total_time_minutes: int | None,
    label_names: list[str],
    equipment_names: list[str],
    ingredients: list[dict[str, Any]],
    steps: list[dict[str, Any]],
) -> str:
    """
    Build a deterministic SHA-256 fingerprint of a recipe's 1:1 content
    (explicitly ignoring cover/step images, DB IDs, timestamps, ratings, and notes).
    """
    if time_mode == "auto":
        step_times = [s["duration_minutes"] for s in steps if s["duration_minutes"] is not None]
        effective_total = sum(step_times) if step_times else 0
    elif total_time_minutes is not None:
        effective_total = total_time_minutes
    else:
        parts = [t for t in (prep_time_minutes, cook_time_minutes) if t is not None]
        effective_total = sum(parts) if parts else None

    payload = {
        "title": title.strip(),
        "description": (description or "").strip(),
        "status": status_val,
        "yield_type": yield_type,
        "yield_value": round(float(yield_value), 4),
        "yield_unit": yield_unit.strip(),
        "difficulty": difficulty,
        "time_mode": time_mode,
        "prep_time_minutes": prep_time_minutes,
        "cook_time_minutes": cook_time_minutes,
        "total_time_minutes": effective_total,
        "labels": sorted({normalize_name(n) for n in label_names if n and n.strip()}),
        "equipment": sorted({normalize_name(n) for n in equipment_names if n and n.strip()}),
        "ingredients": ingredients,
        "steps": sorted(steps, key=lambda s: s["step_number"]),
    }
    encoded = json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def _fingerprint_existing_recipe(recipe: Recipe) -> str:
    sorted_ings = sorted(enumerate(recipe.ingredients), key=lambda pair: (pair[1].sort_order, pair[0]))
    id_to_pos: dict[str, int] = {}
    ing_items: list[dict[str, Any]] = []
    for pos, (_, ri) in enumerate(sorted_ings):
        id_to_pos[ri.id] = pos
        ing_items.append(
            {
                "name": normalize_name(ri.ingredient.name),
                "amount": round(float(ri.amount), 4),
                "unit": ri.unit.strip(),
                "note": (ri.note or "").strip(),
                "group_name": (ri.group_name or "").strip(),
            }
        )

    step_items: list[dict[str, Any]] = []
    for st in sorted(recipe.steps, key=lambda s: s.step_number):
        si_items = sorted(
            [
                {
                    "ing_pos": id_to_pos[si.recipe_ingredient_id],
                    "allocation_mode": si.allocation_mode,
                    "allocation_value": round(float(si.allocation_value), 4),
                    "placeholder_key": si.placeholder_key,
                }
                for si in st.step_ingredients
                if si.recipe_ingredient_id in id_to_pos
            ],
            key=lambda x: (x["placeholder_key"], x["ing_pos"]),
        )
        step_items.append(
            {
                "step_number": st.step_number,
                "group_name": (st.group_name or "").strip(),
                "title": (st.title or "").strip(),
                "instruction": (st.instruction or "").replace("\r\n", "\n"),
                "duration_minutes": st.duration_minutes,
                "duration_type": st.duration_type,
                "step_ingredients": si_items,
            }
        )

    return _canonical_recipe_fingerprint(
        title=recipe.title,
        description=recipe.description,
        status_val=recipe.status,
        yield_type=recipe.yield_type,
        yield_value=recipe.yield_value,
        yield_unit=recipe.yield_unit,
        difficulty=recipe.difficulty,
        time_mode=recipe.time_mode,
        prep_time_minutes=recipe.prep_time_minutes,
        cook_time_minutes=recipe.cook_time_minutes,
        total_time_minutes=recipe.total_time_minutes,
        label_names=[link.label.name for link in recipe.label_links],
        equipment_names=[link.equipment.name for link in recipe.equipment_links],
        ingredients=ing_items,
        steps=step_items,
    )


def _fingerprint_export_recipe(r_in: ExportRecipe) -> str:
    sorted_ings = sorted(enumerate(r_in.ingredients), key=lambda pair: (pair[1].sort_order, pair[0]))
    ref_to_pos: dict[str, int] = {}
    ing_items: list[dict[str, Any]] = []
    for pos, (_, ri_in) in enumerate(sorted_ings):
        ref_to_pos[ri_in.ref] = pos
        ing_items.append(
            {
                "name": normalize_name(ri_in.ingredient_name),
                "amount": round(float(ri_in.amount), 4),
                "unit": ri_in.unit.strip(),
                "note": (ri_in.note or "").strip(),
                "group_name": (ri_in.group_name or "").strip(),
            }
        )

    step_items: list[dict[str, Any]] = []
    for st_in in sorted(r_in.steps, key=lambda s: s.step_number):
        si_items = sorted(
            [
                {
                    "ing_pos": ref_to_pos[si_in.recipe_ingredient_ref],
                    "allocation_mode": si_in.allocation_mode,
                    "allocation_value": round(float(si_in.allocation_value), 4),
                    "placeholder_key": si_in.placeholder_key,
                }
                for si_in in st_in.step_ingredients
                if si_in.recipe_ingredient_ref in ref_to_pos
            ],
            key=lambda x: (x["placeholder_key"], x["ing_pos"]),
        )
        step_items.append(
            {
                "step_number": st_in.step_number,
                "group_name": (st_in.group_name or "").strip(),
                "title": (st_in.title or "").strip(),
                "instruction": (st_in.instruction or "").replace("\r\n", "\n"),
                "duration_minutes": st_in.duration_minutes,
                "duration_type": st_in.duration_type,
                "step_ingredients": si_items,
            }
        )

    return _canonical_recipe_fingerprint(
        title=r_in.title,
        description=r_in.description,
        status_val=r_in.status,
        yield_type=r_in.yield_type,
        yield_value=r_in.yield_value,
        yield_unit=r_in.yield_unit,
        difficulty=r_in.difficulty,
        time_mode=r_in.time_mode,
        prep_time_minutes=r_in.prep_time_minutes,
        cook_time_minutes=r_in.cook_time_minutes,
        total_time_minutes=r_in.total_time_minutes,
        label_names=[l.name for l in r_in.labels],
        equipment_names=list(r_in.equipment),
        ingredients=ing_items,
        steps=step_items,
    )


def _safe_filename(name: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_-]+", "-", name.strip().lower()).strip("-")
    return cleaned or "kochbuch"


async def _load_household_recipes(db: AsyncSession, household_id: str) -> list[Recipe]:
    stmt = (
        select(Recipe)
        .options(*_recipe_load_options())
        .where(Recipe.household_id == household_id)
        .order_by(Recipe.title.asc())
    )
    return list((await db.execute(stmt)).scalars().all())


async def _fetch_images_map(
    db: AsyncSession,
    storage: StorageBackend,
    image_ids: set[str],
    variant: Literal["medium", "large"] = "medium",
) -> dict[str, bytes]:
    if not image_ids:
        return {}
    rows = (
        await db.execute(select(StoredImage).where(StoredImage.id.in_(image_ids)))
    ).scalars().all()
    result: dict[str, bytes] = {}
    for img in rows:
        key = img.s3_key_large if variant == "large" else img.s3_key_medium
        try:
            data, _ = await storage.get_object(key)
            result[img.id] = data
        except Exception:
            continue
    return result


# ---------------- PDF EXPORT ---------------- #


@router.get("/export/pdf")
async def export_cookbook_pdf(
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
    storage: StorageBackend = Depends(get_storage),
) -> Response:
    recipes = await _load_household_recipes(db, household.id)
    published_or_all = [r for r in recipes if r.status == "published"] or recipes

    image_ids: set[str] = set()
    for r in published_or_all:
        if r.cover_image_id:
            image_ids.add(r.cover_image_id)
        for st in r.steps:
            for st_img in st.images:
                image_ids.add(st_img.image_id)

    images_map = await _fetch_images_map(db, storage, image_ids, variant="medium")
    pdf_bytes = await asyncio.to_thread(
        build_cookbook_pdf,
        household.name,
        published_or_all,
        images_map,
    )

    filename = f"kochbuch-{_safe_filename(household.name)}.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# ---------------- TECHNICAL ZIP EXPORT ---------------- #


@router.get("/export/zip")
async def export_cookbook_zip(
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
    storage: StorageBackend = Depends(get_storage),
) -> Response:
    recipes = await _load_household_recipes(db, household.id)

    image_ids: set[str] = set()
    export_recipes: list[ExportRecipe] = []
    for r in recipes:
        cover_file = f"images/{r.cover_image_id}.webp" if r.cover_image_id else None
        if r.cover_image_id:
            image_ids.add(r.cover_image_id)

        ing_list: list[ExportRecipeIngredient] = []
        for ri in sorted(r.ingredients, key=lambda x: x.sort_order):
            ing_list.append(
                ExportRecipeIngredient(
                    ref=ri.id,
                    ingredient_name=ri.ingredient.name,
                    category=ri.ingredient.category,
                    is_pantry_staple=ri.ingredient.is_pantry_staple,
                    amount=ri.amount,
                    unit=ri.unit,
                    note=ri.note,
                    group_name=ri.group_name,
                    sort_order=ri.sort_order,
                )
            )

        step_list: list[ExportStep] = []
        for st in sorted(r.steps, key=lambda x: x.step_number):
            st_img_files: list[str] = []
            for st_img in sorted(st.images, key=lambda x: x.sort_order):
                image_ids.add(st_img.image_id)
                st_img_files.append(f"images/{st_img.image_id}.webp")

            step_list.append(
                ExportStep(
                    step_number=st.step_number,
                    group_name=st.group_name,
                    title=st.title,
                    instruction=st.instruction,
                    duration_minutes=st.duration_minutes,
                    duration_type=st.duration_type,  # type: ignore[arg-type]
                    step_ingredients=[
                        ExportStepIngredient(
                            recipe_ingredient_ref=si.recipe_ingredient_id,
                            allocation_mode=si.allocation_mode,  # type: ignore[arg-type]
                            allocation_value=si.allocation_value,
                            placeholder_key=si.placeholder_key,
                        )
                        for si in st.step_ingredients
                    ],
                    image_files=st_img_files,
                )
            )

        export_recipes.append(
            ExportRecipe(
                title=r.title,
                description=r.description,
                status=r.status,  # type: ignore[arg-type]
                cover_image_file=cover_file,
                yield_type=r.yield_type,  # type: ignore[arg-type]
                yield_value=r.yield_value,
                yield_unit=r.yield_unit,
                difficulty=r.difficulty,  # type: ignore[arg-type]
                time_mode=r.time_mode,  # type: ignore[arg-type]
                prep_time_minutes=r.prep_time_minutes,
                cook_time_minutes=r.cook_time_minutes,
                total_time_minutes=_compute_total_time(r),
                labels=[
                    ExportLabelItem(name=link.label.name, color=link.label.color)
                    for link in r.label_links
                ],
                equipment=[link.equipment.name for link in r.equipment_links],
                ingredients=ing_list,
                steps=step_list,
            )
        )

    manifest = CookbookManifest(
        format_version=1,
        exported_at=datetime.now(timezone.utc).isoformat(),
        household_name=household.name,
        recipes=export_recipes,
    )

    images_map = await _fetch_images_map(db, storage, image_ids, variant="large")

    zip_buf = BytesIO()
    with zipfile.ZipFile(zip_buf, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("manifest.json", manifest.model_dump_json(indent=2))
        for img_id, data in images_map.items():
            zf.writestr(f"images/{img_id}.webp", data)

    filename = f"kochbuch-{_safe_filename(household.name)}-backup.zip"
    return Response(
        content=zip_buf.getvalue(),
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# ---------------- HARDENED TECHNICAL BULK ZIP IMPORT ---------------- #


def _validate_and_extract_zip(raw_zip: bytes) -> tuple[CookbookManifest, dict[str, bytes]]:
    """
    Strictly validates a ZIP archive against:
    - Zip-Bombs (declared + streamed decompressed byte limits + compression ratio)
    - Zip-Slip / Path Traversal & Symlinks
    - Entry count flooding
    - Disallowed file types
    """
    try:
        zf = zipfile.ZipFile(BytesIO(raw_zip), mode="r")
    except zipfile.BadZipFile as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Ungültige oder beschädigte ZIP-Datei",
        ) from exc

    with zf:
        infos = zf.infolist()
        if len(infos) == 0:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="ZIP-Archiv ist leer")
        if len(infos) > MAX_ZIP_ENTRIES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Zu viele Einträge im ZIP-Archiv (max. {MAX_ZIP_ENTRIES})",
            )

        total_uncompressed = 0
        manifest_bytes: bytes | None = None
        image_files: dict[str, bytes] = {}

        for info in infos:
            name = info.filename
            # Reject directory traversal, backslashes, absolute paths, drive letters
            if (
                "\\" in name
                or name.startswith("/")
                or ".." in name.split("/")
                or ":" in name
            ):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Ungültiger Dateipfad im ZIP-Archiv (Path Traversal erkannt)",
                )

            # Reject symlinks (UNIX mode 0o120000)
            unix_mode = (info.external_attr >> 16) & 0o170000
            if unix_mode == 0o120000:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Symlinks im ZIP-Archiv sind nicht erlaubt",
                )

            if info.is_dir():
                continue

            normalized = posixpath.normpath(name)
            if normalized != "manifest.json" and not ALLOWED_IMAGE_RE.match(normalized):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Nicht erlaubte Datei im ZIP-Archiv: {normalized}",
                )

            max_for_entry = MAX_MANIFEST_BYTES if normalized == "manifest.json" else MAX_SINGLE_ENTRY_BYTES
            if info.file_size > max_for_entry:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Datei im ZIP-Archiv überschreitet das Größenlimit",
                )

            # Check declared compression ratio first
            if info.compress_size > 0 and (info.file_size / info.compress_size) > MAX_COMPRESSION_RATIO:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Verdächtige Kompressionsrate erkannt (mögliche ZIP-Bombe)",
                )

            # Stream-read in bounded chunks so spoofed headers cannot bypass limits
            out = BytesIO()
            entry_read = 0
            with zf.open(info, "r") as stream:
                while True:
                    chunk = stream.read(READ_CHUNK_SIZE)
                    if not chunk:
                        break
                    entry_read += len(chunk)
                    total_uncompressed += len(chunk)
                    if entry_read > max_for_entry or total_uncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES:
                        raise HTTPException(
                            status_code=status.HTTP_400_BAD_REQUEST,
                            detail="Entpacktes ZIP-Archiv überschreitet Sicherheitslimit (ZIP-Bomben-Schutz)",
                        )
                    if info.compress_size > 0 and (entry_read / info.compress_size) > MAX_COMPRESSION_RATIO:
                        raise HTTPException(
                            status_code=status.HTTP_400_BAD_REQUEST,
                            detail="Verdächtige Kompressionsrate beim Entpacken erkannt (ZIP-Bomben-Schutz)",
                        )
                    out.write(chunk)

            if normalized == "manifest.json":
                manifest_bytes = out.getvalue()
            else:
                image_files[normalized] = out.getvalue()

    if manifest_bytes is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="manifest.json fehlt im ZIP-Archiv",
        )

    try:
        parsed = json.loads(manifest_bytes.decode("utf-8"))
        manifest = CookbookManifest.model_validate(parsed)
    except ValidationError as exc:
        err_parts = [
            f"{'.'.join(str(p) for p in e['loc'])}: {e['msg']}"
            for e in exc.errors()[:5]
        ]
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"manifest.json hat ein ungültiges Format ({'; '.join(err_parts)})",
        ) from exc
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="manifest.json hat ein ungültiges Format (kein gültiges UTF-8 JSON)",
        ) from exc

    return manifest, image_files


@router.post("/import/zip", response_model=ImportResultResponse, status_code=status.HTTP_201_CREATED)
async def import_cookbook_zip(
    file: UploadFile = File(...),
    only_indices: list[int] | None = Query(default=None),
    allow_duplicates: bool = Query(default=False),
    user: User = Depends(get_current_user),
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
    storage: StorageBackend = Depends(get_storage),
) -> ImportResultResponse:
    raw = await file.read(MAX_ZIP_UPLOAD_BYTES + 1)
    if not raw:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Leere Datei")
    if len(raw) > MAX_ZIP_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="ZIP-Datei ist zu groß (max. 50 MB)",
        )

    manifest, raw_images = await asyncio.to_thread(_validate_and_extract_zip, raw)

    if only_indices is not None:
        selected_index_set: set[int] = set()
        for idx in only_indices:
            if idx < 0 or idx >= len(manifest.recipes):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Ungültiger Rezept-Index im Import: {idx}",
                )
            selected_index_set.add(idx)
        candidate_entries = [
            (idx, manifest.recipes[idx]) for idx in sorted(selected_index_set)
        ]
    else:
        candidate_entries = list(enumerate(manifest.recipes))

    # Build 1:1 content fingerprint index of existing recipes (excluding images)
    existing_recipes = await _load_household_recipes(db, household.id)
    existing_by_fp: dict[str, tuple[str, str]] = {}
    for existing_r in existing_recipes:
        fp = _fingerprint_existing_recipe(existing_r)
        if fp not in existing_by_fp:
            existing_by_fp[fp] = (existing_r.id, existing_r.title)

    to_import: list[tuple[int, ExportRecipe]] = []
    skipped_duplicates: list[SkippedDuplicateRecipeOutcome] = []
    for idx, r_in in candidate_entries:
        fp = _fingerprint_export_recipe(r_in)
        if not allow_duplicates and fp in existing_by_fp:
            existing_id, existing_title = existing_by_fp[fp]
            skipped_duplicates.append(
                SkippedDuplicateRecipeOutcome(
                    index=idx,
                    title=r_in.title.strip(),
                    status=r_in.status,
                    existing_recipe_id=existing_id,
                    existing_recipe_title=existing_title,
                    ingredient_count=len(r_in.ingredients),
                    step_count=len(r_in.steps),
                )
            )
            continue

        to_import.append((idx, r_in))
        if fp not in existing_by_fp:
            existing_by_fp[fp] = ("pending", r_in.title.strip())

    # Pre-load existing catalog maps for this household + global defaults
    ing_rows = (
        await db.execute(
            select(Ingredient).where(
                or_(Ingredient.household_id.is_(None), Ingredient.household_id == household.id)
            )
        )
    ).scalars().all()
    ing_by_norm: dict[str, Ingredient] = {i.normalized_name: i for i in ing_rows}

    lbl_rows = (
        await db.execute(
            select(Label).where(
                or_(Label.household_id.is_(None), Label.household_id == household.id)
            )
        )
    ).scalars().all()
    lbl_by_norm: dict[str, Label] = {l.normalized_name: l for l in lbl_rows}

    eq_rows = (
        await db.execute(
            select(Equipment).where(
                or_(Equipment.household_id.is_(None), Equipment.household_id == household.id)
            )
        )
    ).scalars().all()
    eq_by_norm: dict[str, Equipment] = {e.normalized_name: e for e in eq_rows}

    # Re-encode & store referenced images ONLY for recipes actually being imported
    referenced_images: set[str] = set()
    for _, r_in in to_import:
        if r_in.cover_image_file:
            referenced_images.add(r_in.cover_image_file)
        for st_in in r_in.steps:
            for f in st_in.image_files:
                referenced_images.add(f)

    file_to_image_id: dict[str, str] = {}
    imported_images = 0
    for img_path in referenced_images:
        img_raw = raw_images.get(img_path)
        if not img_raw:
            continue
        try:
            processed = await asyncio.to_thread(process_image_variants, img_raw)
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Ungültiges Bild im Archiv: {img_path}",
            ) from exc

        new_img_id = str(uuid.uuid4())
        prefix = f"{household.id}/{new_img_id}"
        k_thumb = f"{prefix}/thumb.webp"
        k_med = f"{prefix}/medium.webp"
        k_large = f"{prefix}/large.webp"
        await asyncio.gather(
            storage.put_object(k_thumb, processed.thumb, processed.mime_type),
            storage.put_object(k_med, processed.medium, processed.mime_type),
            storage.put_object(k_large, processed.large, processed.mime_type),
        )
        db.add(
            StoredImage(
                id=new_img_id,
                household_id=household.id,
                uploaded_by=user.id,
                s3_key_thumb=k_thumb,
                s3_key_medium=k_med,
                s3_key_large=k_large,
                mime_type=processed.mime_type,
                width=processed.width,
                height=processed.height,
            )
        )
        file_to_image_id[img_path] = new_img_id
        imported_images += 1

    created_ings = 0
    created_lbls = 0
    created_eqs = 0
    added_recipes: list[ImportedRecipeOutcome] = []

    for r_idx, r_in in to_import:
        recipe_id = str(uuid.uuid4())
        recipe = Recipe(
            id=recipe_id,
            household_id=household.id,
            created_by=user.id,
            status=r_in.status,
            title=r_in.title.strip(),
            description=r_in.description.strip() if r_in.description else None,
            cover_image_id=file_to_image_id.get(r_in.cover_image_file) if r_in.cover_image_file else None,
            yield_type=r_in.yield_type,
            yield_value=r_in.yield_value,
            yield_unit=r_in.yield_unit.strip(),
            difficulty=r_in.difficulty,
            time_mode=r_in.time_mode,
            prep_time_minutes=r_in.prep_time_minutes,
            cook_time_minutes=r_in.cook_time_minutes,
            total_time_minutes=r_in.total_time_minutes,
        )

        # Labels
        label_links: list[RecipeLabel] = []
        seen_lbl_ids: set[str] = set()
        for l_in in r_in.labels:
            norm = normalize_name(l_in.name)
            lbl = lbl_by_norm.get(norm)
            if not lbl:
                lbl = Label(
                    household_id=household.id,
                    name=l_in.name.strip(),
                    normalized_name=norm,
                    color=l_in.color.strip(),
                    is_default=False,
                )
                db.add(lbl)
                await db.flush()
                lbl_by_norm[norm] = lbl
                created_lbls += 1
            if lbl.id not in seen_lbl_ids:
                seen_lbl_ids.add(lbl.id)
                label_links.append(RecipeLabel(label_id=lbl.id))
        recipe.label_links = label_links

        # Equipment
        eq_links: list[RecipeEquipment] = []
        seen_eq_ids: set[str] = set()
        for eq_name in r_in.equipment:
            norm = normalize_name(eq_name)
            eq = eq_by_norm.get(norm)
            if not eq:
                eq = Equipment(
                    household_id=household.id,
                    name=eq_name.strip(),
                    normalized_name=norm,
                    is_default=False,
                )
                db.add(eq)
                await db.flush()
                eq_by_norm[norm] = eq
                created_eqs += 1
            if eq.id not in seen_eq_ids:
                seen_eq_ids.add(eq.id)
                eq_links.append(RecipeEquipment(equipment_id=eq.id))
        recipe.equipment_links = eq_links

        # Ingredients
        ref_map: dict[str, RecipeIngredient] = {}
        new_ings: list[RecipeIngredient] = []
        for idx, ri_in in enumerate(r_in.ingredients):
            norm = normalize_name(ri_in.ingredient_name)
            ing = ing_by_norm.get(norm)
            if not ing:
                cat = ri_in.category.strip() if ri_in.category else "other"
                if cat not in VALID_INGREDIENT_CATEGORIES:
                    cat = "other"
                ing = Ingredient(
                    household_id=household.id,
                    name=ri_in.ingredient_name.strip(),
                    normalized_name=norm,
                    category=cat,
                    is_pantry_staple=ri_in.is_pantry_staple,
                )
                db.add(ing)
                await db.flush()
                ing_by_norm[norm] = ing
                created_ings += 1
            ri = RecipeIngredient(
                ingredient_id=ing.id,
                amount=ri_in.amount,
                unit=ri_in.unit.strip(),
                note=ri_in.note.strip() if ri_in.note else None,
                group_name=ri_in.group_name.strip() if ri_in.group_name and ri_in.group_name.strip() else None,
                sort_order=ri_in.sort_order if ri_in.sort_order else idx,
            )
            new_ings.append(ri)
            ref_map[ri_in.ref] = ri
        recipe.ingredients = new_ings

        # Steps
        new_steps: list[RecipeStep] = []
        for st_in in r_in.steps:
            st = RecipeStep(
                step_number=st_in.step_number,
                group_name=st_in.group_name.strip() if st_in.group_name and st_in.group_name.strip() else None,
                title=st_in.title.strip() if st_in.title else None,
                instruction=st_in.instruction,
                duration_minutes=st_in.duration_minutes,
                duration_type=st_in.duration_type,
            )
            st.step_ingredients = [
                RecipeStepIngredient(
                    recipe_ingredient=ref_map[si_in.recipe_ingredient_ref],
                    allocation_mode=si_in.allocation_mode,
                    allocation_value=si_in.allocation_value,
                    placeholder_key=si_in.placeholder_key,
                )
                for si_in in st_in.step_ingredients
                if si_in.recipe_ingredient_ref in ref_map
            ]
            st.images = [
                RecipeStepImage(image_id=file_to_image_id[f], sort_order=img_idx)
                for img_idx, f in enumerate(st_in.image_files)
                if f in file_to_image_id
            ]
            new_steps.append(st)
        recipe.steps = new_steps

        if recipe.time_mode == "auto":
            recipe.total_time_minutes = _compute_total_time(recipe)

        db.add(recipe)
        added_recipes.append(
            ImportedRecipeOutcome(
                index=r_idx,
                recipe_id=recipe_id,
                title=recipe.title,
                status=r_in.status,
            )
        )

    await db.commit()

    return ImportResultResponse(
        imported_recipes=len(added_recipes),
        skipped_duplicates_count=len(skipped_duplicates),
        imported_images=imported_images,
        created_ingredients=created_ings,
        created_labels=created_lbls,
        created_equipment=created_eqs,
        added_recipes=added_recipes,
        skipped_duplicates=skipped_duplicates,
    )


# ---------------- AGENT BULK-IMPORT GUIDE (.md) ---------------- #


@router.get("/agent-guide.md")
async def get_agent_bulk_import_guide(
    include_catalog: bool = Query(default=True),
    download: bool = Query(default=False),
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """Return a ready-to-use Markdown specification for AI agents building bulk-import ZIPs."""
    cat_lines = "\n".join(
        f"- `{key}` — {label}" for key, label, _ in INGREDIENT_CATEGORIES
    )
    default_label_lines = ", ".join(f"`{name}` (`{color}`)" for name, color in DEFAULT_LABELS)
    default_eq_lines = ", ".join(f"`{name}`" for name in DEFAULT_EQUIPMENT)

    sections: list[str] = [
        "# Küchenbuch – Agent-Anleitung für Bulk-Import-ZIPs",
        "",
        "Dieses Dokument beschreibt exakt, wie du als KI-Agent aus einer Liste von Rezept-URLs ein **valides Bulk-Import-ZIP** für das Küchenbuch (`POST /api/v1/cookbook/import/zip`) erstellst.",
        "",
        "## 1. ZIP-Struktur & Sicherheitsregeln",
        "- Root-Datei **`manifest.json`** (UTF-8 JSON, max. 5 MB)",
        "- Optionales Verzeichnis **`images/`** mit Bildern direkt darin: `images/<dateiname>.<ext>`",
        "  - Erlaubte Endungen: `.webp`, `.png`, `.jpg`, `.jpeg`",
        "  - Erlaubte Zeichen im Dateinamen: `[A-Za-z0-9._-]+` (keine Leerzeichen, keine Umlaute, keine Unterordner in `images/`!)",
        "- Keine sonstigen Dateien (kein `.DS_Store`, keine `.txt`, keine `.md` im ZIP!), keine Backslashes, keine Symlinks",
        "- Gesamt-Limits: max. 50 MB ZIP-Upload, max. 500 Einträge, max. 10 MB pro Bild, max. 100 MB entpackt",
        "",
        "## 2. `manifest.json` Schema (`format_version: 1`)",
        "```json",
        "{",
        '  "format_version": 1,',
        '  "exported_at": "2026-12-06T19:00:00Z",',
        f'  "household_name": "{household.name}",',
        '  "recipes": [',
        "    {",
        '      "title": "Rezepttitel (1..200 Zeichen)",',
        '      "description": "Kurze Beschreibung oder null",',
        '      "status": "draft",',
        '      "cover_image_file": "images/rezept-cover.jpg",',
        '      "yield_type": "servings",',
        '      "yield_value": 4.0,',
        '      "yield_unit": "Personen",',
        '      "difficulty": "medium",',
        '      "time_mode": "auto",',
        '      "prep_time_minutes": 15,',
        '      "cook_time_minutes": 30,',
        '      "total_time_minutes": 45,',
        '      "labels": [{ "name": "Dinner", "color": "#6366f1" }],',
        '      "equipment": ["Pfanne", "Topf"],',
        '      "ingredients": [',
        "        {",
        '          "ref": "ing_1",',
        '          "ingredient_name": "Zwiebeln",',
        '          "category": "produce",',
        '          "is_pantry_staple": false,',
        '          "amount": 2,',
        '          "unit": "Stück",',
        '          "note": "fein gewürfelt",',
        '          "group_name": "Für die Sauce",',
        '          "sort_order": 0',
        "        }",
        "      ],",
        '      "steps": [',
        "        {",
        '          "step_number": 1,',
        '          "group_name": "Sauce zubereiten",',
        '          "title": "Zwiebeln anschwitzen",',
        '          "instruction": "{{ZUTAT1}} im heißen Öl glasig dünsten.",',
        '          "duration_minutes": 5,',
        '          "duration_type": "active",',
        '          "step_ingredients": [',
        "            {",
        '              "recipe_ingredient_ref": "ing_1",',
        '              "allocation_mode": "percent",',
        '              "allocation_value": 100,',
        '              "placeholder_key": "ZUTAT1"',
        "            }",
        "          ],",
        '          "image_files": []',
        "        }",
        "      ]",
        "    }",
        "  ]",
        "}",
        "```",
        "",
        "## 3. Wichtige Regeln & Constraints",
        "- `status`: Für URL-Imports **`\"draft\"`** verwenden (oder `\"published\"`, wenn explizit gewünscht).",
        "- `yield_type`: `\"servings\"` (z. B. `yield_unit: \"Personen\"`) oder `\"count\"` (z. B. `yield_unit: \"Stück\"` / `\"Waffeln\"`). `yield_value > 0`.",
        "- `difficulty`: `\"easy\"` | `\"medium\"` | `\"hard\"`.",
        "- `time_mode`: `\"auto\"` (summiert `duration_minutes` der Schritte) oder `\"manual\"`.",
        "- `ingredients[*].amount` MUSS strikt `> 0` sein! Angaben wie \"nach Geschmack\" / \"etwas\" als `amount: 1, unit: \"Prise\", note: \"nach Geschmack\"` abbilden.",
        "- `step_ingredients`: `recipe_ingredient_ref` muss exakt auf `ingredients[*].ref` im selben Rezept zeigen, und `{{placeholder_key}}` exakt im `instruction`-Text stehen (`allocation_mode`: `\"percent\"` (0..100) oder `\"amount\"` in Einheit der Zutat).",
        "- `group_name`: Optional bei Zutaten UND Schritten (z. B. `\"Teig\"`, `\"Füllung\"`, `\"Sauce\"`).",
        "",
        "## 4. Kanonische Zutaten-Kategorien (`category`)",
        cat_lines,
        "",
        "## 5. URL-Extraktions-Playbook",
        "1. Zuerst im HTML nach `<script type=\"application/ld+json\">` mit `@type: \"Recipe\"` (Schema.org) suchen.",
        "2. Fallback: sichtbaren Rezepttext/HTML strukturieren.",
        "3. Auf Deutsch normalisieren (Brüche `½` -> `0.5`, Bereiche `2-3 EL` -> `2.5` + Hinweis in `note`, Einheiten: `g`, `kg`, `ml`, `l`, `Stück`, `EL`, `TL`, `Prise`, `Packung`, `Bund`, `Tasse`).",
        "4. Cover- und Schrittbilder herunterladen, auf `[A-Za-z0-9._-]+.(jpg|jpeg|png|webp)` umbenennen und in `images/` ablegen. Falls ein Bild-Download scheitert (403/Hotlink), Feld auf `null`/`[]` lassen statt kaputte Datei zu packen.",
        "",
        "## 6. Standard-Vokabular (global vorhanden)",
        f"- **Standard-Labels:** {default_label_lines}",
        f"- **Standard-Geräte:** {default_eq_lines}",
    ]

    if include_catalog:
        hh_labels = (
            await db.execute(
                select(Label).where(Label.household_id == household.id).order_by(Label.name.asc())
            )
        ).scalars().all()
        hh_eqs = (
            await db.execute(
                select(Equipment)
                .where(Equipment.household_id == household.id)
                .order_by(Equipment.name.asc())
            )
        ).scalars().all()
        hh_ings = (
            await db.execute(
                select(Ingredient)
                .where(Ingredient.household_id == household.id)
                .order_by(Ingredient.name.asc())
            )
        ).scalars().all()

        sections.extend(
            [
                "",
                f"## 7. Aktueller Katalog des Kochbuchs „{household.name}“",
                f"- **Eigene Labels:** {', '.join(f'`{l.name}` (`{l.color}`)' for l in hh_labels) or 'Keine'}",
                f"- **Eigene Geräte:** {', '.join(f'`{e.name}`' for e in hh_eqs) or 'Keine'}",
                f"- **Haushalts-Zutaten:** {', '.join(f'`{i.name}` (`{i.category}`)' for i in hh_ings) or 'Keine (560+ globale Standardzutaten sind aktiv)'}",
            ]
        )

    md_content = "\n".join(sections) + "\n"
    headers: dict[str, str] = {}
    if download:
        fname = f"agent-import-guide-{_safe_filename(household.name)}.md"
        headers["Content-Disposition"] = f'attachment; filename="{fname}"'
    return Response(content=md_content, media_type="text/markdown; charset=utf-8", headers=headers)
