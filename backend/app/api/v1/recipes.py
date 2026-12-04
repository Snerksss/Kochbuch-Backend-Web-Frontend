import fnmatch
import re
from difflib import SequenceMatcher
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import get_current_household, get_current_user
from app.db.session import get_db
from app.models.household import Household
from app.models.recipe import (
    Recipe,
    RecipeEquipment,
    RecipeIngredient,
    RecipeLabel,
    RecipeRating,
    RecipeStep,
    RecipeStepImage,
    RecipeStepIngredient,
)
from app.models.user import User
from app.schemas.catalog import EquipmentResponse, LabelResponse
from app.schemas.recipe import (
    RatingRequest,
    RatingResponse,
    RecipeCreate,
    RecipeDetailResponse,
    RecipeIngredientResponse,
    RecipeStepIngredientResponse,
    RecipeStepResponse,
    RecipeSummaryResponse,
    RecipeUpdate,
)

router = APIRouter(prefix="/recipes", tags=["recipes"])


def _recipe_load_options():
    return [
        selectinload(Recipe.label_links).selectinload(RecipeLabel.label),
        selectinload(Recipe.equipment_links).selectinload(RecipeEquipment.equipment),
        selectinload(Recipe.ingredients).selectinload(RecipeIngredient.ingredient),
        selectinload(Recipe.steps)
        .selectinload(RecipeStep.step_ingredients)
        .selectinload(RecipeStepIngredient.recipe_ingredient)
        .selectinload(RecipeIngredient.ingredient),
        selectinload(Recipe.steps).selectinload(RecipeStep.images),
        selectinload(Recipe.ratings),
    ]


def _compute_rating_stats(recipe: Recipe, user_id: str) -> tuple[float | None, int, int | None]:
    ratings = recipe.ratings
    if not ratings:
        return None, 0, None
    total = sum(r.rating for r in ratings)
    avg = round(total / len(ratings), 2)
    mine = next((r.rating for r in ratings if r.user_id == user_id), None)
    return avg, len(ratings), mine


def _compute_total_time(recipe: Recipe) -> int | None:
    if recipe.time_mode == "auto":
        step_times = [s.duration_minutes for s in recipe.steps if s.duration_minutes is not None]
        return sum(step_times) if step_times else 0
    if recipe.total_time_minutes is not None:
        return recipe.total_time_minutes
    parts = [t for t in (recipe.prep_time_minutes, recipe.cook_time_minutes) if t is not None]
    return sum(parts) if parts else None


def _to_summary(recipe: Recipe, user_id: str) -> RecipeSummaryResponse:
    avg, count, mine = _compute_rating_stats(recipe, user_id)
    return RecipeSummaryResponse(
        id=recipe.id,
        household_id=recipe.household_id,
        status=recipe.status,
        title=recipe.title,
        description=recipe.description,
        cover_image_id=recipe.cover_image_id,
        yield_type=recipe.yield_type,
        yield_value=recipe.yield_value,
        yield_unit=recipe.yield_unit,
        difficulty=recipe.difficulty,
        time_mode=recipe.time_mode,
        total_time_minutes=_compute_total_time(recipe),
        average_rating=avg,
        rating_count=count,
        my_rating=mine,
        labels=[LabelResponse.model_validate(link.label) for link in recipe.label_links],
        equipment=[EquipmentResponse.model_validate(link.equipment) for link in recipe.equipment_links],
        ingredient_count=len(recipe.ingredients),
        step_count=len(recipe.steps),
        created_at=recipe.created_at,
        updated_at=recipe.updated_at,
    )


def _to_detail(recipe: Recipe, user_id: str) -> RecipeDetailResponse:
    summary = _to_summary(recipe, user_id)
    ingredients = [
        RecipeIngredientResponse(
            id=ri.id,
            ingredient_id=ri.ingredient_id,
            ingredient_name=ri.ingredient.name,
            is_pantry_staple=ri.ingredient.is_pantry_staple,
            amount=ri.amount,
            unit=ri.unit,
            note=ri.note,
            sort_order=ri.sort_order,
        )
        for ri in sorted(recipe.ingredients, key=lambda x: x.sort_order)
    ]

    steps: list[RecipeStepResponse] = []
    for step in sorted(recipe.steps, key=lambda x: x.step_number):
        step_ings: list[RecipeStepIngredientResponse] = []
        for si in step.step_ingredients:
            ri = si.recipe_ingredient
            if si.allocation_mode == "percent":
                resolved = round(ri.amount * (si.allocation_value / 100.0), 4)
            else:
                resolved = round(si.allocation_value, 4)
            step_ings.append(
                RecipeStepIngredientResponse(
                    id=si.id,
                    recipe_ingredient_id=si.recipe_ingredient_id,
                    ingredient_id=ri.ingredient_id,
                    ingredient_name=ri.ingredient.name,
                    unit=ri.unit,
                    base_ingredient_amount=ri.amount,
                    allocation_mode=si.allocation_mode,  # type: ignore[arg-type]
                    allocation_value=si.allocation_value,
                    resolved_amount=resolved,
                    placeholder_key=si.placeholder_key,
                )
            )
        steps.append(
            RecipeStepResponse(
                id=step.id,
                step_number=step.step_number,
                title=step.title,
                instruction=step.instruction,
                duration_minutes=step.duration_minutes,
                duration_type=step.duration_type,  # type: ignore[arg-type]
                step_ingredients=step_ings,
                image_ids=[img.image_id for img in sorted(step.images, key=lambda x: x.sort_order)],
            )
        )

    return RecipeDetailResponse(
        **summary.model_dump(),
        prep_time_minutes=recipe.prep_time_minutes,
        cook_time_minutes=recipe.cook_time_minutes,
        ingredients=ingredients,
        steps=steps,
    )


def _fuzzy_score(query: str, recipe: Recipe) -> float:
    q = query.strip().lower()
    if not q:
        return 1.0

    title = recipe.title.lower()
    desc = (recipe.description or "").lower()
    ing_names = " ".join(ri.ingredient.name.lower() for ri in recipe.ingredients)

    # Wildcard support (* or ?)
    if "*" in q or "?" in q:
        pattern = q if q.startswith("*") else f"*{q}"
        pattern = pattern if pattern.endswith("*") else f"{pattern}*"
        if fnmatch.fnmatch(title, pattern):
            return 1.0
        if fnmatch.fnmatch(desc, pattern) or fnmatch.fnmatch(ing_names, pattern):
            return 0.75
        return 0.0

    # Exact substring match
    if q in title:
        return 1.0 if title.startswith(q) else 0.95
    if q in desc or q in ing_names:
        return 0.8

    # Token-wise fuzzy similarity ("Woffeln" -> "Vanille Waffeln")
    q_tokens = [t for t in re.split(r"\s+", q) if t]
    title_tokens = [t for t in re.split(r"[\s\-_/]+", title) if t]
    ing_tokens = [t for t in re.split(r"[\s\-_/]+", ing_names) if t]
    all_tokens = title_tokens + ing_tokens

    token_scores: list[float] = []
    for qt in q_tokens:
        best = SequenceMatcher(None, qt, title).ratio()
        for tt in all_tokens:
            if qt in tt:
                best = max(best, 0.92)
            else:
                best = max(best, SequenceMatcher(None, qt, tt).ratio())
        token_scores.append(best)

    avg_score = sum(token_scores) / len(token_scores)
    return avg_score if avg_score >= 0.58 else 0.0


async def _load_recipe_or_404(db: AsyncSession, recipe_id: str, household_id: str) -> Recipe:
    stmt = (
        select(Recipe)
        .options(*_recipe_load_options())
        .where(Recipe.id == recipe_id, Recipe.household_id == household_id)
    )
    recipe = (await db.execute(stmt)).scalar_one_or_none()
    if not recipe:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Rezept nicht gefunden")
    return recipe


def _sync_relations(
    recipe: Recipe,
    label_ids: list[str] | None,
    equipment_ids: list[str] | None,
    ingredients_input,
    steps_input,
) -> None:
    if label_ids is not None:
        recipe.label_links = [
            RecipeLabel(recipe_id=recipe.id, label_id=lid)
            for lid in dict.fromkeys(label_ids)
        ]

    if equipment_ids is not None:
        recipe.equipment_links = [
            RecipeEquipment(recipe_id=recipe.id, equipment_id=eid)
            for eid in dict.fromkeys(equipment_ids)
        ]

    ref_map: dict[str, RecipeIngredient] = {}
    if ingredients_input is not None:
        new_ings: list[RecipeIngredient] = []
        for idx, ing_in in enumerate(ingredients_input):
            ri = RecipeIngredient(
                recipe_id=recipe.id,
                ingredient_id=ing_in.ingredient_id,
                amount=ing_in.amount,
                unit=ing_in.unit.strip(),
                note=ing_in.note.strip() if ing_in.note else None,
                sort_order=ing_in.sort_order if ing_in.sort_order else idx,
            )
            new_ings.append(ri)
            if ing_in.client_id:
                ref_map[ing_in.client_id] = ri
            ref_map[ing_in.ingredient_id] = ri
        recipe.ingredients = new_ings
    else:
        for ri in recipe.ingredients:
            ref_map[ri.id] = ri
            ref_map[ri.ingredient_id] = ri

    if steps_input is not None:
        new_steps: list[RecipeStep] = []
        for step_in in steps_input:
            step = RecipeStep(
                recipe_id=recipe.id,
                step_number=step_in.step_number,
                title=step_in.title.strip() if step_in.title else None,
                instruction=step_in.instruction,
                duration_minutes=step_in.duration_minutes,
                duration_type=step_in.duration_type,
            )
            step_ings: list[RecipeStepIngredient] = []
            for si_in in step_in.step_ingredients:
                target_ri = ref_map.get(si_in.recipe_ingredient_ref)
                if not target_ri:
                    continue
                step_ings.append(
                    RecipeStepIngredient(
                        recipe_ingredient=target_ri,
                        allocation_mode=si_in.allocation_mode,
                        allocation_value=si_in.allocation_value,
                        placeholder_key=si_in.placeholder_key,
                    )
                )
            step.step_ingredients = step_ings
            step.images = [
                RecipeStepImage(image_id=img_id, sort_order=img_idx)
                for img_idx, img_id in enumerate(step_in.image_ids)
            ]
            new_steps.append(step)
        recipe.steps = new_steps


@router.get("", response_model=list[RecipeSummaryResponse])
async def list_recipes(
    q: str | None = Query(default=None, max_length=200),
    status_filter: Literal["published", "draft", "all"] = Query(default="published", alias="status"),
    label_ids: list[str] | None = Query(default=None),
    equipment_ids: list[str] | None = Query(default=None),
    ingredient_ids: list[str] | None = Query(default=None),
    ingredient_mode: Literal["whitelist", "blacklist", "mix"] = Query(default="mix"),
    ignore_pantry_staples: bool = Query(default=False),
    difficulty: Literal["easy", "medium", "hard"] | None = Query(default=None),
    max_time: int | None = Query(default=None, ge=1),
    min_rating: float | None = Query(default=None, ge=1, le=5),
    user: User = Depends(get_current_user),
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
) -> list[RecipeSummaryResponse]:
    stmt = (
        select(Recipe)
        .options(*_recipe_load_options())
        .where(Recipe.household_id == household.id)
        .order_by(Recipe.updated_at.desc())
    )
    if status_filter != "all":
        stmt = stmt.where(Recipe.status == status_filter)
    if difficulty:
        stmt = stmt.where(Recipe.difficulty == difficulty)

    recipes = list((await db.execute(stmt)).scalars().all())

    req_labels = set(label_ids or [])
    req_equipment = set(equipment_ids or [])
    req_ingredients = set(ingredient_ids or [])

    scored: list[tuple[float, Recipe]] = []
    for recipe in recipes:
        # Label filter (must match all selected labels)
        if req_labels:
            recipe_label_ids = {link.label_id for link in recipe.label_links}
            if not req_labels.issubset(recipe_label_ids):
                continue

        # Equipment filter
        if req_equipment:
            recipe_eq_ids = {link.equipment_id for link in recipe.equipment_links}
            if not req_equipment.issubset(recipe_eq_ids):
                continue

        # Ingredient filter (Whitelist / Blacklist / Mix)
        if req_ingredients:
            all_ing_ids = {ri.ingredient_id for ri in recipe.ingredients}
            if ingredient_mode == "whitelist":
                relevant_ing_ids = {
                    ri.ingredient_id
                    for ri in recipe.ingredients
                    if not (ignore_pantry_staples and ri.ingredient.is_pantry_staple)
                }
                if not relevant_ing_ids or not relevant_ing_ids.issubset(req_ingredients):
                    continue
            elif ingredient_mode == "blacklist":
                if all_ing_ids.intersection(req_ingredients):
                    continue
            elif ingredient_mode == "mix":
                if not req_ingredients.issubset(all_ing_ids):
                    continue

        # Max time filter
        if max_time is not None:
            total_t = _compute_total_time(recipe)
            if total_t is None or total_t > max_time:
                continue

        # Min rating filter
        if min_rating is not None:
            avg, _, _ = _compute_rating_stats(recipe, user.id)
            if avg is None or avg < min_rating:
                continue

        # Fuzzy / wildcard search
        score = _fuzzy_score(q, recipe) if q and q.strip() else 1.0
        if score <= 0:
            continue

        scored.append((score, recipe))

    if q and q.strip():
        scored.sort(key=lambda pair: (-pair[0], -pair[1].updated_at.timestamp()))

    return [_to_summary(recipe, user.id) for _, recipe in scored]


@router.get("/{recipe_id}", response_model=RecipeDetailResponse)
async def get_recipe(
    recipe_id: str,
    user: User = Depends(get_current_user),
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
) -> RecipeDetailResponse:
    recipe = await _load_recipe_or_404(db, recipe_id, household.id)
    return _to_detail(recipe, user.id)


@router.post("", response_model=RecipeDetailResponse, status_code=status.HTTP_201_CREATED)
async def create_recipe(
    body: RecipeCreate,
    user: User = Depends(get_current_user),
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
) -> RecipeDetailResponse:
    recipe = Recipe(
        household_id=household.id,
        created_by=user.id,
        status=body.status,
        title=body.title.strip(),
        description=body.description.strip() if body.description else None,
        cover_image_id=body.cover_image_id,
        yield_type=body.yield_type,
        yield_value=body.yield_value,
        yield_unit=body.yield_unit.strip(),
        difficulty=body.difficulty,
        time_mode=body.time_mode,
        prep_time_minutes=body.prep_time_minutes,
        cook_time_minutes=body.cook_time_minutes,
        total_time_minutes=body.total_time_minutes,
    )
    _sync_relations(
        recipe,
        body.label_ids,
        body.equipment_ids,
        body.ingredients,
        body.steps,
    )
    if recipe.time_mode == "auto":
        recipe.total_time_minutes = _compute_total_time(recipe)

    db.add(recipe)
    await db.commit()
    reloaded = await _load_recipe_or_404(db, recipe.id, household.id)
    return _to_detail(reloaded, user.id)


@router.put("/{recipe_id}", response_model=RecipeDetailResponse)
async def update_recipe(
    recipe_id: str,
    body: RecipeUpdate,
    user: User = Depends(get_current_user),
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
) -> RecipeDetailResponse:
    recipe = await _load_recipe_or_404(db, recipe_id, household.id)

    update_fields = body.model_dump(
        exclude_unset=True,
        exclude={"label_ids", "equipment_ids", "ingredients", "steps"},
    )
    for field, value in update_fields.items():
        if isinstance(value, str) and field in {"title", "description", "yield_unit"}:
            value = value.strip()
        setattr(recipe, field, value)

    _sync_relations(
        recipe,
        body.label_ids,
        body.equipment_ids,
        body.ingredients,
        body.steps,
    )
    if recipe.time_mode == "auto":
        recipe.total_time_minutes = _compute_total_time(recipe)

    hh_id = household.id
    uid = user.id
    await db.commit()
    db.expire_all()
    reloaded = await _load_recipe_or_404(db, recipe_id, hh_id)
    return _to_detail(reloaded, uid)


@router.delete("/{recipe_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_recipe(
    recipe_id: str,
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
) -> None:
    recipe = await _load_recipe_or_404(db, recipe_id, household.id)
    await db.delete(recipe)
    await db.commit()


@router.put("/{recipe_id}/rating", response_model=RatingResponse)
async def rate_recipe(
    recipe_id: str,
    body: RatingRequest,
    user: User = Depends(get_current_user),
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
) -> RatingResponse:
    hh_id = household.id
    uid = user.id
    recipe = await _load_recipe_or_404(db, recipe_id, hh_id)
    existing = next((r for r in recipe.ratings if r.user_id == uid), None)
    if existing:
        existing.rating = body.rating
    else:
        db.add(RecipeRating(recipe_id=recipe.id, user_id=uid, rating=body.rating))
    await db.commit()

    db.expire_all()
    reloaded = await _load_recipe_or_404(db, recipe_id, hh_id)
    avg, count, mine = _compute_rating_stats(reloaded, uid)
    return RatingResponse(
        recipe_id=recipe_id,
        my_rating=mine or body.rating,
        average_rating=avg or float(body.rating),
        rating_count=count,
    )
