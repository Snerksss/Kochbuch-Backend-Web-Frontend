from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.core.security import generate_invite_code
from app.db.session import get_db
from app.models.household import Household, HouseholdInvite, HouseholdMember
from app.models.user import User
from app.schemas.household import (
    HouseholdCreate,
    HouseholdMemberResponse,
    HouseholdResponse,
    InviteCreateResponse,
    InviteJoinRequest,
)

router = APIRouter(prefix="/households", tags=["households"])


async def _require_membership(
    db: AsyncSession, household_id: str, user_id: str
) -> HouseholdMember:
    member = (
        await db.execute(
            select(HouseholdMember).where(
                HouseholdMember.household_id == household_id,
                HouseholdMember.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if not member:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Kein Zugriff auf diesen Haushalt",
        )
    return member


@router.get("", response_model=list[HouseholdResponse])
async def list_households(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[HouseholdResponse]:
    stmt = (
        select(Household, HouseholdMember.role)
        .join(HouseholdMember, HouseholdMember.household_id == Household.id)
        .where(HouseholdMember.user_id == user.id)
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

    household = await db.get(Household, invite.household_id)
    assert household is not None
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
    requester = await _require_membership(db, household_id, user.id)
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
