from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import delete, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import get_current_household, get_current_user
from app.api.v1.recipes import _load_recipe_or_404
from app.db.ingredients_seed import (
    CATEGORY_LABELS,
    CATEGORY_ORDER,
    VALID_INGREDIENT_CATEGORIES,
)
from app.db.session import get_db
from app.models.catalog import Ingredient
from app.models.household import Household
from app.models.shopping_list import ShoppingListItem
from app.models.user import User
from app.schemas.shopping_list import (
    ShoppingListFromRecipeRequest,
    ShoppingListFromRecipeResponse,
    ShoppingListItemCreate,
    ShoppingListItemResponse,
    ShoppingListItemUpdate,
    ShoppingListResponse,
)

router = APIRouter(prefix="/shopping-list", tags=["shopping-list"])

_WEIGHT_FACTORS = {"g": 1.0, "kg": 1000.0}
_VOLUME_FACTORS = {"ml": 1.0, "l": 1000.0}


def _try_merge_amounts(
    amt1: float | None, unit1: str | None, amt2: float | None, unit2: str | None
) -> tuple[float | None, str | None] | None:
    if amt1 is None and amt2 is None:
        return None, unit1 or unit2
    if amt1 is None or amt2 is None:
        return None
    u1 = (unit1 or "").strip()
    u2 = (unit2 or "").strip()
    u1_l = u1.lower()
    u2_l = u2.lower()
    if u1_l in _WEIGHT_FACTORS and u2_l in _WEIGHT_FACTORS:
        total_g = amt1 * _WEIGHT_FACTORS[u1_l] + amt2 * _WEIGHT_FACTORS[u2_l]
        if total_g >= 1000.0:
            return round(total_g / 1000.0, 2), "kg"
        return round(total_g, 2), "g"

    if u1_l in _VOLUME_FACTORS and u2_l in _VOLUME_FACTORS:
        total_ml = amt1 * _VOLUME_FACTORS[u1_l] + amt2 * _VOLUME_FACTORS[u2_l]
        if total_ml >= 1000.0:
            return round(total_ml / 1000.0, 2), "l"
        return round(total_ml, 2), "ml"

    if u1_l == u2_l:
        return round(amt1 + amt2, 2), u1 or u2

    return None


def _to_item_response(item: ShoppingListItem) -> ShoppingListItemResponse:
    ing = item.ingredient
    cat = ing.category if ing is not None else item.category
    if cat not in VALID_INGREDIENT_CATEGORIES:
        cat = "other"
    display_name = ing.name if ing is not None else (item.custom_name or "Artikel")
    return ShoppingListItemResponse(
        id=item.id,
        ingredient_id=item.ingredient_id,
        display_name=display_name,
        category=cat,
        category_label=CATEGORY_LABELS.get(cat, "Sonstiges"),
        is_pantry_staple=ing.is_pantry_staple if ing is not None else False,
        amount=item.amount,
        unit=item.unit,
        note=item.note,
        is_checked=item.is_checked,
        source_recipe_id=item.source_recipe_id,
        source_recipe_title=item.source_recipe_title,
        created_at=item.created_at,
        updated_at=item.updated_at,
    )


async def _load_sorted_items(db: AsyncSession, household_id: str) -> list[ShoppingListItem]:
    rows = (
        await db.execute(
            select(ShoppingListItem)
            .options(selectinload(ShoppingListItem.ingredient))
            .where(ShoppingListItem.household_id == household_id)
        )
    ).scalars().all()

    def _sort_key(item: ShoppingListItem):
        cat = item.ingredient.category if item.ingredient else item.category
        name = (item.ingredient.name if item.ingredient else item.custom_name or "").lower()
        return (
            1 if item.is_checked else 0,
            CATEGORY_ORDER.get(cat, 999),
            name,
        )

    return sorted(rows, key=_sort_key)


def _merge_note(existing_note: str | None, new_note: str | None) -> str | None:
    if not new_note:
        return existing_note
    if not existing_note:
        return new_note
    if new_note.lower() in existing_note.lower():
        return existing_note
    combined = f"{existing_note}, {new_note}"
    return combined[:200]


async def _upsert_shopping_item(
    db: AsyncSession,
    *,
    household_id: str,
    user_id: str,
    ingredient: Ingredient | None,
    custom_name: str | None,
    category: str,
    amount: float | None,
    unit: str | None,
    note: str | None,
    source_recipe_id: str | None,
    source_recipe_title: str | None,
    merge_existing: bool,
    existing_unchecked: list[ShoppingListItem],
) -> tuple[ShoppingListItem, bool]:
    if merge_existing:
        for candidate in existing_unchecked:
            same_item = False
            if ingredient is not None and candidate.ingredient_id == ingredient.id:
                same_item = True
            elif (
                ingredient is None
                and candidate.ingredient_id is None
                and custom_name
                and candidate.custom_name
                and candidate.custom_name.strip().lower() == custom_name.strip().lower()
            ):
                same_item = True

            if not same_item:
                continue

            merged = _try_merge_amounts(candidate.amount, candidate.unit, amount, unit)
            if merged is not None:
                candidate.amount, candidate.unit = merged
                candidate.note = _merge_note(candidate.note, note)
                if source_recipe_title and candidate.source_recipe_title != source_recipe_title:
                    candidate.source_recipe_title = (
                        f"{candidate.source_recipe_title}, {source_recipe_title}"[:200]
                        if candidate.source_recipe_title
                        else source_recipe_title
                    )
                return candidate, True

    new_item = ShoppingListItem(
        household_id=household_id,
        ingredient_id=ingredient.id if ingredient else None,
        custom_name=None if ingredient else (custom_name.strip() if custom_name else None),
        category=ingredient.category if ingredient else category,
        amount=round(amount, 2) if amount is not None else None,
        unit=unit.strip() if unit and unit.strip() else None,
        note=note.strip() if note and note.strip() else None,
        is_checked=False,
        source_recipe_id=source_recipe_id,
        source_recipe_title=source_recipe_title,
        added_by=user_id,
    )
    db.add(new_item)
    if ingredient is not None:
        new_item.ingredient = ingredient
    existing_unchecked.append(new_item)
    return new_item, False


@router.get("", response_model=ShoppingListResponse)
async def get_shopping_list(
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
) -> ShoppingListResponse:
    items = await _load_sorted_items(db, household.id)
    responses = [_to_item_response(i) for i in items]
    checked = sum(1 for i in responses if i.is_checked)
    return ShoppingListResponse(
        items=responses,
        unchecked_count=len(responses) - checked,
        checked_count=checked,
    )


@router.post("/items", response_model=ShoppingListItemResponse, status_code=status.HTTP_201_CREATED)
async def add_shopping_item(
    body: ShoppingListItemCreate,
    user: User = Depends(get_current_user),
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
) -> ShoppingListItemResponse:
    ingredient: Ingredient | None = None
    if body.ingredient_id:
        ingredient = (
            await db.execute(
                select(Ingredient).where(
                    Ingredient.id == body.ingredient_id,
                    or_(Ingredient.household_id.is_(None), Ingredient.household_id == household.id),
                )
            )
        ).scalar_one_or_none()
        if not ingredient:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Zutat nicht gefunden"
            )
    elif not body.custom_name or not body.custom_name.strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Bitte eine Zutat auswählen oder einen Artikelnamen eingeben",
        )

    category = (body.category or (ingredient.category if ingredient else "other")).strip()
    if category not in VALID_INGREDIENT_CATEGORIES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Ungültige Kategorie: {category}",
        )

    existing_unchecked = list(
        (
            await db.execute(
                select(ShoppingListItem)
                .options(selectinload(ShoppingListItem.ingredient))
                .where(
                    ShoppingListItem.household_id == household.id,
                    ShoppingListItem.is_checked.is_(False),
                )
            )
        )
        .scalars()
        .all()
    )

    item, _ = await _upsert_shopping_item(
        db,
        household_id=household.id,
        user_id=user.id,
        ingredient=ingredient,
        custom_name=body.custom_name,
        category=category,
        amount=body.amount,
        unit=body.unit,
        note=body.note,
        source_recipe_id=None,
        source_recipe_title=None,
        merge_existing=body.merge_existing,
        existing_unchecked=existing_unchecked,
    )
    await db.commit()
    await db.refresh(item)
    if item.ingredient_id and item.ingredient is None:
        item.ingredient = ingredient
    return _to_item_response(item)


@router.post(
    "/from-recipe/{recipe_id}",
    response_model=ShoppingListFromRecipeResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_recipe_to_shopping_list(
    recipe_id: str,
    body: ShoppingListFromRecipeRequest,
    user: User = Depends(get_current_user),
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
) -> ShoppingListFromRecipeResponse:
    recipe = await _load_recipe_or_404(db, recipe_id, household.id)
    selected_ids = set(body.recipe_ingredient_ids) if body.recipe_ingredient_ids else None

    existing_unchecked = list(
        (
            await db.execute(
                select(ShoppingListItem)
                .options(selectinload(ShoppingListItem.ingredient))
                .where(
                    ShoppingListItem.household_id == household.id,
                    ShoppingListItem.is_checked.is_(False),
                )
            )
        )
        .scalars()
        .all()
    )

    added_count = 0
    merged_count = 0
    skipped_pantry = 0
    touched_items: list[ShoppingListItem] = []

    for ri in sorted(recipe.ingredients, key=lambda x: x.sort_order):
        if selected_ids is not None and ri.id not in selected_ids:
            continue
        if selected_ids is None and body.exclude_pantry_staples and ri.ingredient.is_pantry_staple:
            skipped_pantry += 1
            continue

        scaled_amount = round(ri.amount * body.scale_factor, 2)
        item, was_merged = await _upsert_shopping_item(
            db,
            household_id=household.id,
            user_id=user.id,
            ingredient=ri.ingredient,
            custom_name=None,
            category=ri.ingredient.category,
            amount=scaled_amount,
            unit=ri.unit,
            note=ri.note,
            source_recipe_id=recipe.id,
            source_recipe_title=recipe.title,
            merge_existing=True,
            existing_unchecked=existing_unchecked,
        )
        if was_merged:
            merged_count += 1
        else:
            added_count += 1
        if item not in touched_items:
            touched_items.append(item)

    await db.commit()
    for item in touched_items:
        await db.refresh(item)
    return ShoppingListFromRecipeResponse(
        added_count=added_count,
        merged_count=merged_count,
        skipped_pantry_count=skipped_pantry,
        items=[_to_item_response(i) for i in touched_items],
    )


@router.patch("/items/{item_id}", response_model=ShoppingListItemResponse)
async def update_shopping_item(
    item_id: str,
    body: ShoppingListItemUpdate,
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
) -> ShoppingListItemResponse:
    item = (
        await db.execute(
            select(ShoppingListItem)
            .options(selectinload(ShoppingListItem.ingredient))
            .where(
                ShoppingListItem.id == item_id,
                ShoppingListItem.household_id == household.id,
            )
        )
    ).scalar_one_or_none()
    if not item:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Eintrag nicht gefunden"
        )

    if body.custom_name is not None and item.ingredient_id is None:
        item.custom_name = body.custom_name.strip() or item.custom_name
    if body.category is not None:
        cat = body.category.strip()
        if cat not in VALID_INGREDIENT_CATEGORIES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail=f"Ungültige Kategorie: {cat}"
            )
        item.category = cat
    if body.amount is not None:
        item.amount = round(body.amount, 2)
    if body.unit is not None:
        item.unit = body.unit.strip() or None
    if body.note is not None:
        item.note = body.note.strip() or None
    if body.is_checked is not None:
        item.is_checked = body.is_checked

    await db.commit()
    await db.refresh(item)
    return _to_item_response(item)


@router.delete("/items/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_shopping_item(
    item_id: str,
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
) -> None:
    item = (
        await db.execute(
            select(ShoppingListItem).where(
                ShoppingListItem.id == item_id,
                ShoppingListItem.household_id == household.id,
            )
        )
    ).scalar_one_or_none()
    if not item:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Eintrag nicht gefunden"
        )
    await db.delete(item)
    await db.commit()


@router.delete("/checked")
async def clear_checked_shopping_items(
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
) -> dict[str, int]:
    res = await db.execute(
        delete(ShoppingListItem).where(
            ShoppingListItem.household_id == household.id,
            ShoppingListItem.is_checked.is_(True),
        )
    )
    await db.commit()
    return {"deleted_count": res.rowcount or 0}


@router.delete("")
async def clear_shopping_list(
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
) -> dict[str, int]:
    res = await db.execute(
        delete(ShoppingListItem).where(ShoppingListItem.household_id == household.id)
    )
    await db.commit()
    return {"deleted_count": res.rowcount or 0}
