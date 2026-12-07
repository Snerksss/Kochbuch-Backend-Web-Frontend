from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Response, status
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AuthContext, get_auth_context, get_current_user
from app.core.config import settings
from app.core.rate_limit import rate_limit
from app.core.security import (
    create_access_token,
    create_registration_token,
    decode_registration_token,
    generate_refresh_token,
    hash_password,
    hash_token,
    verify_password,
)
from app.db.session import get_db
from app.models.household import Household, HouseholdMember
from app.models.user import RegistrationKey, User, UserSession
from app.schemas.auth import (
    LoginRequest,
    PasswordChangeRequest,
    RefreshRequest,
    RegisterRequest,
    RegistrationKeyResponse,
    TokenResponse,
    UserProfileUpdateRequest,
    UserResponse,
    ValidateRegistrationKeyRequest,
    ValidateRegistrationKeyResponse,
)
from app.services.registration_keys import (
    count_used_keys_for_user,
    create_unique_registration_key,
    get_or_create_active_key,
    rotate_user_registration_key,
)

router = APIRouter(prefix="/auth", tags=["auth"])


def _set_auth_cookies(response: Response, access_token: str, refresh_token: str) -> None:
    response.set_cookie(
        key="access_token",
        value=access_token,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        max_age=settings.access_token_expire_minutes * 60,
        path="/",
    )
    response.set_cookie(
        key="refresh_token",
        value=refresh_token,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        max_age=settings.refresh_token_expire_days * 86400,
        path="/api/v1/auth",
    )


def _clear_auth_cookies(response: Response) -> None:
    response.delete_cookie(key="access_token", path="/")
    response.delete_cookie(key="refresh_token", path="/api/v1/auth")


async def _issue_session_tokens(
    db: AsyncSession,
    user: User,
    request: Request,
    response: Response,
) -> TokenResponse:
    raw_refresh = generate_refresh_token()
    expires_at = datetime.now(timezone.utc) + timedelta(days=settings.refresh_token_expire_days)
    session = UserSession(
        user_id=user.id,
        refresh_token_hash=hash_token(raw_refresh),
        device_info=(request.headers.get("user-agent") or "")[:255],
        expires_at=expires_at,
    )
    db.add(session)
    await db.commit()
    await db.refresh(session)

    access_token = create_access_token(user.id, session.id)
    _set_auth_cookies(response, access_token, raw_refresh)
    return TokenResponse(
        access_token=access_token,
        refresh_token=raw_refresh,
        user=UserResponse.model_validate(user),
    )


@router.post(
    "/register/validate-key",
    response_model=ValidateRegistrationKeyResponse,
    dependencies=[Depends(rate_limit("auth_validate_key", max_requests=10, window_seconds=60))],
)
async def validate_registration_key(
    body: ValidateRegistrationKeyRequest,
    db: AsyncSession = Depends(get_db),
) -> ValidateRegistrationKeyResponse:
    raw_key = body.registration_key.strip()
    if not raw_key:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Ungültiger oder bereits verwendeter Einmal-Key",
        )

    reg_key = (
        await db.execute(
            select(RegistrationKey).where(
                func.lower(RegistrationKey.key_code) == raw_key.lower(),
                RegistrationKey.used_at.is_(None),
                RegistrationKey.revoked_at.is_(None),
            )
        )
    ).scalar_one_or_none()
    if not reg_key:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Ungültiger oder bereits verwendeter Einmal-Key",
        )

    token, expires_at = create_registration_token(reg_key.id)
    return ValidateRegistrationKeyResponse(registration_token=token, expires_at=expires_at)


@router.post(
    "/register",
    response_model=TokenResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit("auth_register", max_requests=15, window_seconds=60))],
)
async def register(
    body: RegisterRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> TokenResponse:
    payload = decode_registration_token(body.registration_token)
    if not payload:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Registrierungs-Token ungültig oder abgelaufen. Bitte Einmal-Key erneut eingeben.",
        )

    reg_key = await db.get(RegistrationKey, payload["kid"])
    if not reg_key or reg_key.used_at is not None or reg_key.revoked_at is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Dieser Einmal-Key wurde bereits verwendet oder ist nicht mehr gültig.",
        )

    email_norm = body.email.strip().lower()
    existing = (await db.execute(select(User).where(User.email == email_norm))).scalar_one_or_none()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Ein Account mit dieser E-Mail existiert bereits",
        )

    user = User(
        email=email_norm,
        display_name=body.display_name.strip(),
        password_hash=hash_password(body.password),
    )
    db.add(user)
    await db.flush()

    now = datetime.now(timezone.utc)
    consumed = await db.execute(
        update(RegistrationKey)
        .where(
            RegistrationKey.id == reg_key.id,
            RegistrationKey.used_at.is_(None),
            RegistrationKey.revoked_at.is_(None),
        )
        .values(used_at=now, used_by_user_id=user.id)
    )
    if consumed.rowcount != 1:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Dieser Einmal-Key wurde bereits verwendet oder ist nicht mehr gültig.",
        )

    household_name = (body.household_name or f"{user.display_name}s Kochbuch").strip()
    household = Household(name=household_name, created_by=user.id)
    db.add(household)
    await db.flush()

    db.add(HouseholdMember(household_id=household.id, user_id=user.id, role="owner"))

    # Give the newly registered user their own personal one-time key
    await create_unique_registration_key(db, owner_user_id=user.id)

    # Rotate a fresh replacement key for the inviting user (if not the initial system key)
    if reg_key.owner_user_id is not None:
        await create_unique_registration_key(db, owner_user_id=reg_key.owner_user_id)

    await db.commit()
    await db.refresh(user)

    return await _issue_session_tokens(db, user, request, response)


@router.post(
    "/login",
    response_model=TokenResponse,
    dependencies=[Depends(rate_limit("auth_login", max_requests=15, window_seconds=60))],
)
async def login(
    body: LoginRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> TokenResponse:
    email_norm = body.email.strip().lower()
    user = (await db.execute(select(User).where(User.email == email_norm))).scalar_one_or_none()
    if not user or not verify_password(body.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="E-Mail oder Passwort ungültig",
        )

    return await _issue_session_tokens(db, user, request, response)


@router.post("/refresh", response_model=TokenResponse)
async def refresh_tokens(
    request: Request,
    response: Response,
    body: RefreshRequest | None = None,
    refresh_token_cookie: str | None = Cookie(default=None, alias="refresh_token"),
    db: AsyncSession = Depends(get_db),
) -> TokenResponse:
    raw_refresh = (body.refresh_token if body and body.refresh_token else None) or refresh_token_cookie
    if not raw_refresh:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh-Token fehlt",
        )

    token_hash = hash_token(raw_refresh)
    session = (
        await db.execute(select(UserSession).where(UserSession.refresh_token_hash == token_hash))
    ).scalar_one_or_none()

    now = datetime.now(timezone.utc)
    if not session or session.revoked_at is not None:
        _clear_auth_cookies(response)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh-Token ungültig oder widerrufen",
        )

    expires_at = session.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at <= now:
        _clear_auth_cookies(response)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh-Token abgelaufen",
        )

    user = await db.get(User, session.user_id)
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Benutzer nicht gefunden")

    # Rotate refresh token (invalidate old session, create new)
    session.revoked_at = now
    await db.commit()

    return await _issue_session_tokens(db, user, request, response)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(
    response: Response,
    auth: AuthContext = Depends(get_auth_context),
    db: AsyncSession = Depends(get_db),
) -> None:
    auth.session.revoked_at = datetime.now(timezone.utc)
    await db.commit()
    _clear_auth_cookies(response)


@router.post("/logout-all", status_code=status.HTTP_204_NO_CONTENT)
async def logout_all(
    response: Response,
    auth: AuthContext = Depends(get_auth_context),
    db: AsyncSession = Depends(get_db),
) -> None:
    now = datetime.now(timezone.utc)
    await db.execute(
        update(UserSession)
        .where(UserSession.user_id == auth.user.id, UserSession.revoked_at.is_(None))
        .values(revoked_at=now)
    )
    await db.commit()
    _clear_auth_cookies(response)


@router.get("/me", response_model=UserResponse)
async def get_me(user: User = Depends(get_current_user)) -> UserResponse:
    return UserResponse.model_validate(user)


@router.patch("/me", response_model=UserResponse)
async def update_profile(
    body: UserProfileUpdateRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> UserResponse:
    fields = body.model_fields_set

    if "display_name" in fields and body.display_name is not None:
        user.display_name = body.display_name.strip()

    if "email" in fields and body.email is not None:
        email_norm = body.email.strip().lower()
        if email_norm != user.email:
            if not body.current_password or not verify_password(
                body.current_password, user.password_hash
            ):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Aktuelles Passwort erforderlich, um die E-Mail-Adresse zu ändern",
                )
            existing = (
                await db.execute(select(User).where(User.email == email_norm, User.id != user.id))
            ).scalar_one_or_none()
            if existing:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Diese E-Mail-Adresse wird bereits verwendet",
                )
            user.email = email_norm

    if "avatar_image_id" in fields:
        user.avatar_image_id = body.avatar_image_id

    await db.commit()
    await db.refresh(user)
    return UserResponse.model_validate(user)


@router.put("/me/password", status_code=status.HTTP_204_NO_CONTENT)
async def change_password(
    body: PasswordChangeRequest,
    auth: AuthContext = Depends(get_auth_context),
    db: AsyncSession = Depends(get_db),
) -> None:
    if not verify_password(body.current_password, auth.user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Aktuelles Passwort ist nicht korrekt",
        )

    auth.user.password_hash = hash_password(body.new_password)

    if body.logout_other_sessions:
        now = datetime.now(timezone.utc)
        await db.execute(
            update(UserSession)
            .where(
                UserSession.user_id == auth.user.id,
                UserSession.id != auth.session.id,
                UserSession.revoked_at.is_(None),
            )
            .values(revoked_at=now)
        )

    await db.commit()


@router.get("/registration-key", response_model=RegistrationKeyResponse)
async def get_registration_key(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> RegistrationKeyResponse:
    reg_key, created = await get_or_create_active_key(db, user.id)
    if created:
        await db.commit()
        await db.refresh(reg_key)
    used_count = await count_used_keys_for_user(db, user.id)
    return RegistrationKeyResponse(
        registration_key=reg_key.key_code,
        created_at=reg_key.created_at,
        used_count=used_count,
    )


@router.post("/registration-key/regenerate", response_model=RegistrationKeyResponse)
async def regenerate_registration_key(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> RegistrationKeyResponse:
    reg_key = await rotate_user_registration_key(db, user.id)
    await db.commit()
    await db.refresh(reg_key)
    used_count = await count_used_keys_for_user(db, user.id)
    return RegistrationKeyResponse(
        registration_key=reg_key.key_code,
        created_at=reg_key.created_at,
        used_count=used_count,
    )
