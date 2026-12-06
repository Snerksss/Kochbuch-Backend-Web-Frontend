from dataclasses import dataclass
from datetime import datetime, timezone

from fastapi import Cookie, Depends, Header, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import decode_access_token
from app.db.session import get_db
from app.models.household import Household, HouseholdMember
from app.models.user import User, UserSession


@dataclass
class AuthContext:
    user: User
    session: UserSession


def _extract_token(
    authorization: str | None = Header(default=None),
    access_token_cookie: str | None = Cookie(default=None, alias="access_token"),
) -> str:
    if authorization and authorization.lower().startswith("bearer "):
        return authorization[7:].strip()
    if access_token_cookie:
        return access_token_cookie
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Nicht authentifiziert",
        headers={"WWW-Authenticate": "Bearer"},
    )


async def get_auth_context(
    token: str = Depends(_extract_token),
    db: AsyncSession = Depends(get_db),
) -> AuthContext:
    payload = decode_access_token(token)
    if not payload:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Ungültiges oder abgelaufenes Token",
        )

    user_id = payload.get("sub")
    session_id = payload.get("sid")
    if not user_id or not session_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Ungültiges Token-Format",
        )

    session = await db.get(UserSession, session_id)
    now = datetime.now(timezone.utc)
    if not session or session.user_id != user_id or session.revoked_at is not None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sitzung wurde beendet oder ist ungültig",
        )
    expires_at = session.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at <= now:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sitzung ist abgelaufen",
        )

    user = await db.get(User, user_id)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Benutzer nicht gefunden",
        )

    return AuthContext(user=user, session=session)


async def get_current_user(auth: AuthContext = Depends(get_auth_context)) -> User:
    return auth.user


async def get_current_household(
    x_household_id: str | None = Header(default=None, alias="X-Household-Id"),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Household:
    if x_household_id:
        stmt = (
            select(Household)
            .join(HouseholdMember, HouseholdMember.household_id == Household.id)
            .where(
                Household.id == x_household_id,
                Household.deleted_at.is_(None),
                HouseholdMember.user_id == user.id,
            )
        )
        household = (await db.execute(stmt)).scalar_one_or_none()
        if not household:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Kein Zugriff auf diesen Haushalt",
            )
        return household

    # Fallback: first active household the user belongs to
    stmt = (
        select(Household)
        .join(HouseholdMember, HouseholdMember.household_id == Household.id)
        .where(
            Household.deleted_at.is_(None),
            HouseholdMember.user_id == user.id,
        )
        .order_by(HouseholdMember.created_at.asc())
        .limit(1)
    )
    household = (await db.execute(stmt)).scalar_one_or_none()
    if not household:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Kein Haushalt gefunden",
        )
    return household
