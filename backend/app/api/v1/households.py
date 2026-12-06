from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.core.s3 import StorageBackend, get_storage
from app.core.security import generate_invite_code
from app.db.session import get_db
from app.models.household import Household, HouseholdInvite, HouseholdMember
from app.models.recipe import Recipe
from app.models.user import User
from app.schemas.household import (
    HouseholdCreate,
    HouseholdMemberResponse,
    HouseholdResponse,
    InviteCreateResponse,
    InviteJoinRequest,
    TrashedHouseholdResponse,
)
from app.services.household_trash import (
    as_utc,
    compute_days_remaining,
    compute_purge_at,
    permanently_delete_household,
    purge_expired_households,
)

router = APIRouter(prefix="/households", tags=["households"])


async def _require_membership(
    db: AsyncSession,
    household_id: str,
    user_id: str,
    *,
    allow_trashed: bool = False,
) -> tuple[Household, HouseholdMember]:
    stmt = (
        select(Household, HouseholdMember)
        .join(HouseholdMember, HouseholdMember.household_id == Household.id)
        .where(
            Household.id == household_id,
            HouseholdMember.user_id == user_id,
        )
    )
    if not allow_trashed:
        stmt = stmt.where(Household.deleted_at.is_(None))
    row = (await db.execute(stmt)).first()
    if not row:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Kein Zugriff auf diesen Haushalt",
        )
    return row[0], row[1]


async def _build_trashed_response(
    db: AsyncSession, household: Household, role: str
) -> TrashedHouseholdResponse:
    member_count = (
        await db.execute(
            select(func.count(HouseholdMember.id)).where(
                HouseholdMember.household_id == household.id
            )
        )
    ).scalar_one()
    recipe_count = (
        await db.execute(
            select(func.count(Recipe.id)).where(Recipe.household_id == household.id)
        )
    ).scalar_one()
    assert household.deleted_at is not None
    deleted_at = as_utc(household.deleted_at)
    return TrashedHouseholdResponse(
        id=household.id,
        name=household.name,
        role=role,
        member_count=member_count,
        recipe_count=recipe_count,
        created_at=household.created_at,
        deleted_at=deleted_at,
        purge_at=compute_purge_at(deleted_at),
        days_remaining=compute_days_remaining(deleted_at),
    )


@router.get("", response_model=list[HouseholdResponse])
async def list_households(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[HouseholdResponse]:
    stmt = (
        select(Household, HouseholdMember.role)
        .join(HouseholdMember, HouseholdMember.household_id == Household.id)
        .where(
            Household.deleted_at.is_(None),
            HouseholdMember.user_id == user.id,
        )
        .order_by(Household.created_at.asc())
    )
    rows = (await db.execute(stmt)).all()
    result: list[HouseholdResponse] = []
    for household, role in rows:
        count = (
            await db.execute(
                select(func.count(HouseholdMember.id)).where(
                    HouseholdMember.household_id == household.id
                )
            )
        ).scalar_one()
        result.append(
            HouseholdResponse(
                id=household.id,
                name=household.name,
                role=role,
                member_count=count,
                created_at=household.created_at,
            )
        )
    return result


@router.get("/trash", response_model=list[TrashedHouseholdResponse])
async def list_trashed_households(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    storage: StorageBackend = Depends(get_storage),
) -> list[TrashedHouseholdResponse]:
    await purge_expired_households(db, storage)
    stmt = (
        select(Household, HouseholdMember.role)
        .join(HouseholdMember, HouseholdMember.household_id == Household.id)
        .where(
            Household.deleted_at.is_not(None),
            HouseholdMember.user_id == user.id,
        )
        .order_by(Household.deleted_at.desc())
    )
    rows = (await db.execute(stmt)).all()
    return [await _build_trashed_response(db, hh, role) for hh, role in rows]


@router.post("", response_model=HouseholdResponse, status_code=status.HTTP_201_CREATED)
async def create_household(
    body: HouseholdCreate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> HouseholdResponse:
    household = Household(name=body.name.strip(), created_by=user.id)
    db.add(household)
    await db.flush()
    db.add(HouseholdMember(household_id=household.id, user_id=user.id, role="owner"))
    await db.commit()
    await db.refresh(household)
    return HouseholdResponse(
        id=household.id,
        name=household.name,
        role="owner",
        member_count=1,
        created_at=household.created_at,
    )


@router.delete("/{household_id}", response_model=TrashedHouseholdResponse)
async def soft_delete_household(
    household_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> TrashedHouseholdResponse:
    household, member = await _require_membership(db, household_id, user.id)
    if member.role != "owner":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Nur der Eigentümer kann ein Kochbuch in den Papierkorb verschieben",
        )
    household.deleted_at = datetime.now(timezone.utc)
    household.deleted_by = user.id
    await db.commit()
    await db.refresh(household)
    return await _build_trashed_response(db, household, member.role)


@router.post("/{household_id}/restore", response_model=HouseholdResponse)
async def restore_household(
    household_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    storage: StorageBackend = Depends(get_storage),
) -> HouseholdResponse:
    household, member = await _require_membership(db, household_id, user.id, allow_trashed=True)
    if member.role != "owner":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Nur der Eigentümer kann ein Kochbuch wiederherstellen",
        )
    if household.deleted_at is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Dieses Kochbuch befindet sich nicht im Papierkorb",
        )
    now = datetime.now(timezone.utc)
    if compute_purge_at(household.deleted_at) <= now:
        await permanently_delete_household(db, storage, household.id)
        raise HTTPException(
            status_code=status.HTTP_410_GONE,
            detail="Aufbewahrungsfrist abgelaufen – Kochbuch wurde endgültig gelöscht",
        )

    household.deleted_at = None
    household.deleted_by = None
    await db.commit()
    await db.refresh(household)
    count = (
        await db.execute(
            select(func.count(HouseholdMember.id)).where(
                HouseholdMember.household_id == household.id
            )
        )
    ).scalar_one()
    return HouseholdResponse(
        id=household.id,
        name=household.name,
        role=member.role,
        member_count=count,
        created_at=household.created_at,
    )


@router.delete("/{household_id}/permanent", status_code=status.HTTP_204_NO_CONTENT)
async def permanent_delete_household_endpoint(
    household_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    storage: StorageBackend = Depends(get_storage),
) -> None:
    household, member = await _require_membership(db, household_id, user.id, allow_trashed=True)
    if member.role != "owner":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Nur der Eigentümer kann ein Kochbuch endgültig löschen",
        )
    if household.deleted_at is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Kochbuch muss zuerst in den Papierkorb verschoben werden",
        )
    await permanently_delete_household(db, storage, household.id)


@router.get("/{household_id}/members", response_model=list[HouseholdMemberResponse])
async def list_members(
    household_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[HouseholdMemberResponse]:
    await _require_membership(db, household_id, user.id)
    stmt = (
        select(HouseholdMember, User)
        .join(User, User.id == HouseholdMember.user_id)
        .where(HouseholdMember.household_id == household_id)
        .order_by(HouseholdMember.created_at.asc())
    )
    rows = (await db.execute(stmt)).all()
    return [
        HouseholdMemberResponse(
            user_id=u.id,
            display_name=u.display_name,
            email=u.email,
            avatar_image_id=u.avatar_image_id,
            role=m.role,
            joined_at=m.created_at,
        )
        for m, u in rows
    ]


@router.post("/{household_id}/invites", response_model=InviteCreateResponse, status_code=status.HTTP_201_CREATED)
async def create_invite(
    household_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> InviteCreateResponse:
    await _require_membership(db, household_id, user.id)
    invite = HouseholdInvite(
        household_id=household_id,
        created_by=user.id,
        invite_code=generate_invite_code(),
        expires_at=datetime.now(timezone.utc) + timedelta(hours=24),
    )
    db.add(invite)
    await db.commit()
    await db.refresh(invite)
    return InviteCreateResponse(invite_code=invite.invite_code, expires_at=invite.expires_at)


@router.post("/join", response_model=HouseholdResponse)
async def join_household(
    body: InviteJoinRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> HouseholdResponse:
    invite = (
        await db.execute(
            select(HouseholdInvite).where(HouseholdInvite.invite_code == body.invite_code.strip())
        )
    ).scalar_one_or_none()

    now = datetime.now(timezone.utc)
    if not invite or invite.used_at is not None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Einladungscode ungültig oder bereits verwendet",
        )

    expires_at = invite.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at <= now:
        raise HTTPException(
            status_code=status.HTTP_410_GONE,
            detail="Einladungscode ist abgelaufen",
        )

    household = await db.get(Household, invite.household_id)
    if not household or household.deleted_at is not None:
        raise HTTPException(
            status_code=status.HTTP_410_GONE,
            detail="Dieses Kochbuch existiert nicht mehr oder befindet sich im Papierkorb",
        )

    existing = (
        await db.execute(
            select(HouseholdMember).where(
                HouseholdMember.household_id == invite.household_id,
                HouseholdMember.user_id == user.id,
            )
        )
    ).scalar_one_or_none()
    if not existing:
        db.add(
            HouseholdMember(
                household_id=invite.household_id,
                user_id=user.id,
                role="member",
            )
        )

    invite.used_at = now
    invite.used_by = user.id
    await db.commit()

    count = (
        await db.execute(
            select(func.count(HouseholdMember.id)).where(
                HouseholdMember.household_id == household.id
            )
        )
    ).scalar_one()
    return HouseholdResponse(
        id=household.id,
        name=household.name,
        role=existing.role if existing else "member",
        member_count=count,
        created_at=household.created_at,
    )


@router.delete("/{household_id}/members/{member_user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_member(
    household_id: str,
    member_user_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    _, requester = await _require_membership(db, household_id, user.id)
    if requester.role != "owner" and member_user_id != user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Nur der Eigentümer kann andere Mitglieder entfernen",
        )

    target = (
        await db.execute(
            select(HouseholdMember).where(
                HouseholdMember.household_id == household_id,
                HouseholdMember.user_id == member_user_id,
            )
        )
    ).scalar_one_or_none()
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Mitglied nicht gefunden")

    await db.delete(target)
    await db.commit()
