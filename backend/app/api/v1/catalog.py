from difflib import SequenceMatcher

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_household
from app.db.ingredients_seed import INGREDIENT_CATEGORIES, VALID_INGREDIENT_CATEGORIES
from app.db.seed import normalize_name
from app.db.session import get_db
from app.models.catalog import Equipment, Ingredient, Label
from app.models.household import Household
from app.schemas.catalog import (
    EquipmentCreate,
    EquipmentResponse,
    IngredientCategoryResponse,
    IngredientCreate,
    IngredientResponse,
    IngredientUpdate,
    LabelCreate,
    LabelResponse,
)

router = APIRouter(prefix="/catalog", tags=["catalog"])


# ---------------- INGREDIENTS ---------------- #


@router.get("/ingredient-categories", response_model=list[IngredientCategoryResponse])
async def list_ingredient_categories() -> list[IngredientCategoryResponse]:
    return [
        IngredientCategoryResponse(key=key, label=label, sort_order=order)
        for key, label, order in INGREDIENT_CATEGORIES
    ]


@router.get("/ingredients", response_model=list[IngredientResponse])
async def list_ingredients(
    q: str | None = Query(default=None, max_length=120),
    category: str | None = Query(default=None, max_length=40),
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
) -> list[IngredientResponse]:
    stmt = (
        select(Ingredient)
        .where(or_(Ingredient.household_id.is_(None), Ingredient.household_id == household.id))
        .order_by(Ingredient.name.asc())
    )
    if category and category.strip():
        stmt = stmt.where(Ingredient.category == category.strip())
    items = list((await db.execute(stmt)).scalars().all())

    if q and q.strip():
        qn = normalize_name(q)
        scored: list[tuple[float, Ingredient]] = []
        for item in items:
            if qn in item.normalized_name:
                score = 1.0 if item.normalized_name.startswith(qn) else 0.9
            else:
                score = SequenceMatcher(None, qn, item.normalized_name).ratio()
            if score >= 0.45:
                scored.append((score, item))
        scored.sort(key=lambda pair: (-pair[0], pair[1].name.lower()))
        items = [item for _, item in scored]

    return [
        IngredientResponse(
            id=i.id,
            name=i.name,
            category=i.category,
            is_pantry_staple=i.is_pantry_staple,
            is_global=i.household_id is None,
        )
        for i in items
    ]


@router.post("/ingredients", response_model=IngredientResponse, status_code=status.HTTP_201_CREATED)
async def create_ingredient(
    body: IngredientCreate,
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
) -> IngredientResponse:
    category = body.category.strip()
    if category not in VALID_INGREDIENT_CATEGORIES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Ungültige Zutaten-Kategorie: {category}",
        )

    norm = normalize_name(body.name)
    existing_rows = (
        await db.execute(
            select(Ingredient).where(
                Ingredient.normalized_name == norm,
                or_(Ingredient.household_id.is_(None), Ingredient.household_id == household.id),
            )
        )
    ).scalars().all()

    global_existing = next((r for r in existing_rows if r.household_id is None), None)
    private_existing = next((r for r in existing_rows if r.household_id == household.id), None)

    if body.scope == "global":
        if global_existing:
            return IngredientResponse(
                id=global_existing.id,
                name=global_existing.name,
                category=global_existing.category,
                is_pantry_staple=global_existing.is_pantry_staple,
                is_global=True,
            )
        if private_existing:
            private_existing.household_id = None
            private_existing.category = category
            private_existing.is_pantry_staple = body.is_pantry_staple
            await db.commit()
            await db.refresh(private_existing)
            return IngredientResponse(
                id=private_existing.id,
                name=private_existing.name,
                category=private_existing.category,
                is_pantry_staple=private_existing.is_pantry_staple,
                is_global=True,
            )
        target_household_id = None
    else:
        existing = private_existing or global_existing
        if existing:
            return IngredientResponse(
                id=existing.id,
                name=existing.name,
                category=existing.category,
                is_pantry_staple=existing.is_pantry_staple,
                is_global=existing.household_id is None,
            )
        target_household_id = household.id

    item = Ingredient(
        household_id=target_household_id,
        name=body.name.strip(),
        normalized_name=norm,
        category=category,
        is_pantry_staple=body.is_pantry_staple,
    )
    db.add(item)
    await db.commit()
    await db.refresh(item)
    return IngredientResponse(
        id=item.id,
        name=item.name,
        category=item.category,
        is_pantry_staple=item.is_pantry_staple,
        is_global=item.household_id is None,
    )


@router.patch("/ingredients/{ingredient_id}", response_model=IngredientResponse)
async def update_ingredient(
    ingredient_id: str,
    body: IngredientUpdate,
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
) -> IngredientResponse:
    item = await db.get(Ingredient, ingredient_id)
    if not item or item.household_id != household.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Eigene Zutat nicht gefunden (globale Zutaten können hier nicht geändert werden)",
        )
    if body.name is not None:
        item.name = body.name.strip()
        item.normalized_name = normalize_name(item.name)
    if body.category is not None:
        cat = body.category.strip()
        if cat not in VALID_INGREDIENT_CATEGORIES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Ungültige Zutaten-Kategorie: {cat}",
            )
        item.category = cat
    if body.is_pantry_staple is not None:
        item.is_pantry_staple = body.is_pantry_staple

    await db.commit()
    await db.refresh(item)
    return IngredientResponse(
        id=item.id,
        name=item.name,
        category=item.category,
        is_pantry_staple=item.is_pantry_staple,
        is_global=False,
    )


# ---------------- LABELS ---------------- #


@router.get("/labels", response_model=list[LabelResponse])
async def list_labels(
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
) -> list[LabelResponse]:
    stmt = (
        select(Label)
        .where(or_(Label.household_id.is_(None), Label.household_id == household.id))
        .order_by(Label.is_default.desc(), Label.name.asc())
    )
    items = (await db.execute(stmt)).scalars().all()
    return [LabelResponse.model_validate(i) for i in items]


@router.post("/labels", response_model=LabelResponse, status_code=status.HTTP_201_CREATED)
async def create_label(
    body: LabelCreate,
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
) -> LabelResponse:
    norm = normalize_name(body.name)
    existing = (
        await db.execute(
            select(Label).where(
                Label.normalized_name == norm,
                or_(Label.household_id.is_(None), Label.household_id == household.id),
            )
        )
    ).scalar_one_or_none()
    if existing:
        return LabelResponse.model_validate(existing)

    label = Label(
        household_id=household.id,
        name=body.name.strip(),
        normalized_name=norm,
        color=body.color.strip(),
        is_default=False,
    )
    db.add(label)
    await db.commit()
    await db.refresh(label)
    return LabelResponse.model_validate(label)


@router.delete("/labels/{label_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_label(
    label_id: str,
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
) -> None:
    label = await db.get(Label, label_id)
    if not label or label.household_id != household.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Eigenes Label nicht gefunden",
        )
    await db.delete(label)
    await db.commit()


# ---------------- EQUIPMENT ---------------- #


@router.get("/equipment", response_model=list[EquipmentResponse])
async def list_equipment(
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
) -> list[EquipmentResponse]:
    stmt = (
        select(Equipment)
        .where(or_(Equipment.household_id.is_(None), Equipment.household_id == household.id))
        .order_by(Equipment.is_default.desc(), Equipment.name.asc())
    )
    items = (await db.execute(stmt)).scalars().all()
    return [EquipmentResponse.model_validate(i) for i in items]


@router.post("/equipment", response_model=EquipmentResponse, status_code=status.HTTP_201_CREATED)
async def create_equipment(
    body: EquipmentCreate,
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
) -> EquipmentResponse:
    norm = normalize_name(body.name)
    existing = (
        await db.execute(
            select(Equipment).where(
                Equipment.normalized_name == norm,
                or_(Equipment.household_id.is_(None), Equipment.household_id == household.id),
            )
        )
    ).scalar_one_or_none()
    if existing:
        return EquipmentResponse.model_validate(existing)

    eq = Equipment(
        household_id=household.id,
        name=body.name.strip(),
        normalized_name=norm,
        is_default=False,
    )
    db.add(eq)
    await db.commit()
    await db.refresh(eq)
    return EquipmentResponse.model_validate(eq)


@router.delete("/equipment/{equipment_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_equipment(
    equipment_id: str,
    household: Household = Depends(get_current_household),
    db: AsyncSession = Depends(get_db),
) -> None:
    eq = await db.get(Equipment, equipment_id)
    if not eq or eq.household_id != household.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Eigenes Gerät nicht gefunden",
        )
    await db.delete(eq)
    await db.commit()
