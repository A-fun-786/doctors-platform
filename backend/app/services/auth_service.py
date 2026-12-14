import copy
import re
import threading
import time
import uuid
from datetime import datetime, timezone, timedelta
from types import SimpleNamespace
from typing import Any, List, Optional, Union
from urllib.parse import quote
from fastapi import BackgroundTasks, HTTPException, Request, status
import jwt
from limits import parse as parse_rate_limit
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload, sessionmaker

import app.core.database as db_module
from app.core.config import get_settings
from app.core.host_context import HostContext, resolve_tenant_for_hostname
from app.core.logging import get_logger
from app.core.rate_limit import limiter
from app.core.security import (
    verify_google_token,
    create_access_token,
    decode_access_token,
    hash_password,
    verify_password,
    needs_rehash,
    verify_staff_reset_code,
    DUMMY_BCRYPT_HASH,
    generate_verification_token,
    generate_refresh_token,
    hash_refresh_token,
    hash_token,
)
from app.core.slugs import generate_provisional_pending_slug
from app.models.doctor import Doctor
from app.models.staff import StaffMember
from app.models.tenant import Tenant
from app.models.tenant_domain import TenantDomain
from app.models.verification_token import EmailVerificationToken
from app.models.refresh_token import RefreshToken
from app.schemas.auth import (
    AuthResponse,
    DoctorResponse,
    StaffCodeResetResponse,
    TenantResponse,
    USERNAME_REGEX,
    validate_email_id,
    validate_strong_password,
    validate_password_strength,
    sanitize_full_name,
    sanitize_phone,
)
from app.schemas.schedule import DEFAULT_DOCTOR_WORKING_HOURS
from app.services.audit_service import record_audit_event
from app.services.email_service import email_service
from app.services.handoff_service import apex_base_url, issue_handoff_code

settings = get_settings()
logger = get_logger("auth_service")
_SIX_DIGIT_CODE_RE = re.compile(r"[0-9]{6}")
_DUMMY_STAFF = SimpleNamespace(id=uuid.UUID(int=0), token_version=0)

DEFAULT_TOKEN_PURGE_BATCH_SIZE = 500
DEFAULT_TOKEN_PURGE_INTERVAL_SECONDS = 300.0
_token_purge_lock = threading.Lock()
_last_token_purge_monotonic: Optional[float] = None


def _utc_now(now: Optional[datetime] = None) -> datetime:
    if now is None:
        return datetime.now(timezone.utc)
    if now.tzinfo is None:
        return now.replace(tzinfo=timezone.utc)
    return now


def _ensure_utc(dt: datetime) -> datetime:
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def revoke_user_refresh_tokens(
    db: Session,
    user_type: str,
    user_id: uuid.UUID,
    now: Optional[datetime] = None,
) -> int:
    """Revoke all active refresh tokens belonging to a doctor or staff user."""
    ts = _utc_now(now)
    return (
        db.query(RefreshToken)
        .filter(
            RefreshToken.user_type == user_type,
            RefreshToken.user_id == user_id,
            RefreshToken.revoked_at.is_(None),
        )
        .update({RefreshToken.revoked_at: ts}, synchronize_session=False)
    )


def _assert_apex_host(host_ctx: Optional[HostContext]) -> None:
    """Reject owner signup / email verification / owner password reset when proxied from a clinic subdomain."""
    if host_ctx is not None and host_ctx.is_proxied and not host_ctx.is_apex:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This endpoint is only available on the main GoSmartClinic domain.",
        )


def _ensure_doctor_tenant(
    db: Session,
    doctor: Doctor,
    default_status: str = "pending",
) -> Tenant:
    """Return doctor's Tenant, creating a provisional pending workspace only if absent."""
    tenant = doctor.tenant
    if tenant is None and doctor.id:
        tenant = db.query(Tenant).filter(Tenant.doctor_id == doctor.id).first()
    if tenant is None:
        slug = generate_provisional_pending_slug(doctor.email or doctor.full_name)
        tenant = Tenant(
            doctor_id=doctor.id,
            slug=slug,
            status=default_status,
        )
        db.add(tenant)
        db.flush()
    return tenant


def _issue_refresh_token(
    db: Session,
    user_id: uuid.UUID,
    user_type: str,
    token_version: int,
    tenant_id: uuid.UUID,
    scope: str = "tenant",
    family_id: Optional[uuid.UUID] = None,
    commit: bool = True,
    now: Optional[datetime] = None,
) -> tuple[RefreshToken, str]:
    """Create and persist a hashed, scope- and tenant-bound opaque refresh token in DB."""
    ts = _utc_now(now)
    cfg = get_settings()
    raw_token = generate_refresh_token()
    row = RefreshToken(
        id=uuid.uuid4(),
        user_id=user_id,
        tenant_id=tenant_id,
        scope=scope,
        user_type=user_type,
        token_hash=hash_refresh_token(raw_token),
        family_id=family_id or uuid.uuid4(),
        token_version=int(token_version or 1),
        expires_at=ts + timedelta(days=int(cfg.REFRESH_TOKEN_EXPIRE_DAYS)),
    )
    db.add(row)
    if commit:
        db.commit()
    return row, raw_token


def _create_cookie_access_token(
    subject: str,
    token_version: int,
    tenant_id: uuid.UUID,
    scope: str,
    claims: dict[str, Any],
) -> str:
    """Create a short-lived JWT access token specifically for HttpOnly cookie transport."""
    cfg = get_settings()
    return create_access_token(
        subject=subject,
        expires_delta=timedelta(minutes=int(cfg.COOKIE_ACCESS_TOKEN_EXPIRE_MINUTES)),
        token_version=token_version,
        tenant_id=str(tenant_id),
        scope=scope,
        claims=claims,
    )


def _build_doctor_auth_response(
    db: Session,
    doctor: Doctor,
    tenant: Tenant,
    scope: str = "owner_portal",
    raw_refresh_token: Optional[str] = None,
    issue_refresh: bool = True,
    now: Optional[datetime] = None,
) -> AuthResponse:
    """Build AuthResponse with scoped Bearer JWT, short-lived cookie JWT, and persisted refresh token."""
    doctor_tv = int(doctor.token_version or 1)
    claims = {
        "doctor_id": str(doctor.id),
        "role": "Clinic Admin",
        "user_type": "doctor",
    }
    access_token = create_access_token(
        subject=str(doctor.id),
        token_version=doctor_tv,
        tenant_id=str(tenant.id),
        scope=scope,
        claims=claims,
    )
    cookie_access_token = _create_cookie_access_token(
        subject=str(doctor.id),
        token_version=doctor_tv,
        tenant_id=tenant.id,
        scope=scope,
        claims=claims,
    )
    doctor_payload = DoctorResponse.model_validate(doctor)
    tenant_payload = TenantResponse.model_validate(tenant)
    if issue_refresh and raw_refresh_token is None:
        _, raw_refresh_token = _issue_refresh_token(
            db=db,
            user_id=doctor.id,
            user_type="doctor",
            token_version=doctor_tv,
            tenant_id=tenant.id,
            scope=scope,
            commit=True,
            now=now,
        )
    auth_res = AuthResponse(
        access_token=access_token,
        token_type="bearer",
        doctor=doctor_payload,
        tenant=tenant_payload,
    )
    auth_res._refresh_token = raw_refresh_token
    auth_res._cookie_access_token = cookie_access_token
    return auth_res


def _build_staff_auth_response(
    db: Session,
    staff: StaffMember,
    clinic_doctor: Doctor,
    tenant: Tenant,
    raw_refresh_token: Optional[str] = None,
    issue_refresh: bool = True,
    now: Optional[datetime] = None,
) -> AuthResponse:
    """Build AuthResponse for staff with tenant-scoped Bearer JWT, short-lived cookie JWT, and refresh token."""
    # Re-bind transaction-local RLS context in case the caller committed right before calling this
    # helper (which expires `staff` and triggers a post-commit reload on `staff_members`).
    db_module.set_db_tenant_context(db, tenant.id)
    staff_tv = int(staff.token_version or 1)
    claims = {
        "doctor_id": str(clinic_doctor.id),
        "role": staff.role,
        "user_type": "staff",
        "staff_id": str(staff.id),
        "username": staff.username,
        "token_version": staff_tv,
    }
    access_token = create_access_token(
        subject=str(staff.id),
        token_version=staff_tv,
        tenant_id=str(tenant.id),
        scope="tenant",
        claims=claims,
    )
    cookie_access_token = _create_cookie_access_token(
        subject=str(staff.id),
        token_version=staff_tv,
        tenant_id=tenant.id,
        scope="tenant",
        claims=claims,
    )
    staff_payload = DoctorResponse(
        id=staff.id,
        full_name=staff.full_name,
        email=staff.email,
        username=staff.username,
        avatar_url=staff.avatar_url,
        auth_provider="staff_credentials",
        onboarding_completed=True,
        role=staff.role,
        user_type="staff",
        staff_id=staff.id,
        must_change_password=staff.must_change_password,
    )
    tenant_payload = TenantResponse.model_validate(tenant)
    if issue_refresh and raw_refresh_token is None:
        _, raw_refresh_token = _issue_refresh_token(
            db=db,
            user_id=staff.id,
            user_type="staff",
            token_version=staff_tv,
            tenant_id=tenant.id,
            scope="tenant",
            commit=True,
            now=now,
        )
    auth_res = AuthResponse(
        access_token=access_token,
        token_type="bearer",
        doctor=staff_payload,
        tenant=tenant_payload,
    )
    auth_res._refresh_token = raw_refresh_token
    auth_res._cookie_access_token = cookie_access_token
    return auth_res


def purge_expired_verification_tokens(
    db: Session,
    now: Optional[datetime] = None,
    batch_size: int = DEFAULT_TOKEN_PURGE_BATCH_SIZE,
    grace_period: Union[timedelta, int, float] = timedelta(0),
) -> int:
    """Delete up to ``batch_size`` expired verification/reset tokens strictly older than ``now - grace_period``."""
    if batch_size <= 0:
        return 0
    grace = grace_period if isinstance(grace_period, timedelta) else timedelta(seconds=grace_period)
    if grace < timedelta(0):
        raise ValueError("grace_period must be non-negative")

    cutoff = _utc_now(now) - grace
    expired_ids = [
        row[0]
        for row in (
            db.query(EmailVerificationToken.id)
            .filter(EmailVerificationToken.expires_at < cutoff)
            .order_by(EmailVerificationToken.expires_at.asc())
            .limit(batch_size)
            .all()
        )
    ]
    if not expired_ids:
        return 0

    deleted = (
        db.query(EmailVerificationToken)
        .filter(EmailVerificationToken.id.in_(expired_ids))
        .delete(synchronize_session=False)
    )
    db.flush()
    return int(deleted)


def maybe_purge_expired_verification_tokens(
    db: Session,
    now: Optional[datetime] = None,
    min_interval_seconds: float = DEFAULT_TOKEN_PURGE_INTERVAL_SECONDS,
    batch_size: int = DEFAULT_TOKEN_PURGE_BATCH_SIZE,
    grace_period: Union[timedelta, int, float] = timedelta(0),
) -> int:
    """Run a throttled batched purge of expired verification tokens at most once per interval."""
    global _last_token_purge_monotonic
    with _token_purge_lock:
        monotonic_now = time.monotonic()
        if (
            _last_token_purge_monotonic is not None
            and (monotonic_now - _last_token_purge_monotonic) < min_interval_seconds
        ):
            return 0
        deleted = purge_expired_verification_tokens(
            db=db,
            now=now,
            batch_size=batch_size,
            grace_period=grace_period,
        )
        _last_token_purge_monotonic = time.monotonic()
        return deleted


def _best_effort_purge_verification_tokens(db: Session, now: datetime) -> None:
    """Run throttled token purge inside a SAVEPOINT so SQL failures never abort the outer transaction."""
    try:
        with db.begin_nested():
            maybe_purge_expired_verification_tokens(db=db, now=now)
    except Exception:
        logger.warning("Best-effort verification token purge failed", exc_info=True)


def _open_background_session(db_bind: Any = None) -> Session:
    """Open a short-lived DB session for post-dispatch token updates."""
    if db_bind is None or db_bind is db_module.engine:
        return db_module.SessionLocal()
    factory = sessionmaker(autocommit=False, autoflush=False, bind=db_bind)
    return factory()


def _record_post_dispatch_token_state(
    *,
    doctor_id: uuid.UUID,
    purpose: str,
    new_token_ids: List[uuid.UUID],
    token_created_at: Optional[datetime],
    supersede_prior: bool,
    reset_failed_attempts: bool,
    db_bind: Any,
) -> None:
    """Persist sent_at and safely supersede older unused tokens in a short-lived session."""
    send_time = datetime.now(timezone.utc)
    bg_db = _open_background_session(db_bind)
    try:
        # Serialize per-doctor post-dispatch transitions so out-of-order tasks cannot race
        bg_db.query(Doctor.id).filter(Doctor.id == doctor_id).with_for_update().first()

        newer_delivered_exists = False
        if supersede_prior:
            newer_query = bg_db.query(EmailVerificationToken.id).filter(
                EmailVerificationToken.doctor_id == doctor_id,
                EmailVerificationToken.purpose == purpose,
                EmailVerificationToken.sent_at.isnot(None),
                EmailVerificationToken.used_at.is_(None),
            )
            if new_token_ids:
                newer_query = newer_query.filter(
                    EmailVerificationToken.id.notin_(new_token_ids)
                )
            if token_created_at is not None:
                newer_query = newer_query.filter(
                    EmailVerificationToken.created_at >= token_created_at
                )
            newer_delivered_exists = newer_query.first() is not None

        if newer_delivered_exists:
            # A newer (or concurrent) send already succeeded; keep it active and mark these superseded
            if new_token_ids:
                bg_db.query(EmailVerificationToken).filter(
                    EmailVerificationToken.id.in_(new_token_ids)
                ).update(
                    {
                        "sent_at": send_time,
                        "used_at": func.coalesce(EmailVerificationToken.used_at, send_time),
                    },
                    synchronize_session=False,
                )
        else:
            if new_token_ids:
                bg_db.query(EmailVerificationToken).filter(
                    EmailVerificationToken.id.in_(new_token_ids)
                ).update({"sent_at": send_time}, synchronize_session=False)

            if supersede_prior:
                prior_query = bg_db.query(EmailVerificationToken).filter(
                    EmailVerificationToken.doctor_id == doctor_id,
                    EmailVerificationToken.purpose == purpose,
                    EmailVerificationToken.used_at.is_(None),
                )
                if new_token_ids:
                    prior_query = prior_query.filter(
                        EmailVerificationToken.id.notin_(new_token_ids)
                    )
                if token_created_at is not None:
                    prior_query = prior_query.filter(
                        EmailVerificationToken.created_at < token_created_at
                    )
                prior_query.update({"used_at": send_time}, synchronize_session=False)

        if reset_failed_attempts:
            bg_db.query(Doctor).filter(Doctor.id == doctor_id).update(
                {"failed_login_attempts": 0},
                synchronize_session=False,
            )

        _best_effort_purge_verification_tokens(bg_db, send_time)

        bg_db.commit()
    except Exception as exc:
        bg_db.rollback()
        logger.error(
            "Failed to record email dispatch state",
            doctor_id=str(doctor_id),
            purpose=purpose,
            error=str(exc),
        )
    finally:
        bg_db.close()


def _dispatch_verification_email_task(
    *,
    doctor_id: uuid.UUID,
    to_email: str,
    doctor_name: str,
    otp: str,
    token: str,
    tenant_slug: Optional[str],
    new_token_ids: List[uuid.UUID],
    token_created_at: Optional[datetime] = None,
    supersede_prior: bool = False,
    reset_failed_attempts: bool = False,
    db_bind: Any = None,
) -> bool:
    """Send verification email outside any DB session, then stamp sent_at in a brief session."""
    sent = False
    try:
        sent = bool(
            email_service.send_verification_email(
                to_email=to_email,
                doctor_name=doctor_name,
                otp=otp,
                token=token,
                tenant_slug=tenant_slug,
            )
        )
    except Exception as exc:
        logger.error(
            "Failed to dispatch verification email",
            email=to_email,
            error=str(exc),
        )
        return False

    if not sent:
        logger.error(
            "Verification email delivery returned False",
            email=to_email,
        )
        return False

    _record_post_dispatch_token_state(
        doctor_id=doctor_id,
        purpose="email_verification",
        new_token_ids=new_token_ids,
        token_created_at=token_created_at,
        supersede_prior=supersede_prior,
        reset_failed_attempts=reset_failed_attempts,
        db_bind=db_bind,
    )
    return True


def _dispatch_password_reset_email_task(
    *,
    doctor_id: uuid.UUID,
    to_email: str,
    doctor_name: str,
    otp: str,
    token: str,
    tenant_slug: Optional[str],
    expire_minutes: int,
    new_token_ids: List[uuid.UUID],
    token_created_at: Optional[datetime] = None,
    db_bind: Any = None,
) -> bool:
    """Send password reset email outside any DB session, then stamp sent_at in a brief session."""
    delivered = False
    try:
        if hasattr(email_service, "send_password_reset_email"):
            delivered = bool(
                email_service.send_password_reset_email(
                    to_email=to_email,
                    doctor_name=doctor_name,
                    otp=otp,
                    token=token,
                    tenant_slug=tenant_slug,
                )
            )
        else:
            clean_name = doctor_name or "Doctor"
            frontend_url = settings.FRONTEND_URL.rstrip("/")
            encoded_email = quote(to_email)
            reset_url = f"{frontend_url}/auth/reset-password?token={token}&email={encoded_email}"
            subject = f"Reset your {settings.BRAND_NAME} password"
            text_content = (
                f"Hello {clean_name},\n\n"
                f"We received a request to reset your password for {settings.BRAND_NAME}.\n\n"
                f"Your 6-digit password reset code is: {otp}\n\n"
                f"Or reset directly using the following link:\n{reset_url}\n\n"
                f"This code and reset link will expire in {expire_minutes} minutes.\n"
                f"If you did not request a password reset, you can safely ignore this email.\n"
            )
            delivered = bool(
                email_service.backend.send(
                    to_email=to_email,
                    subject=subject,
                    text_content=text_content,
                )
            )
    except Exception as exc:
        logger.error(
            "Failed to dispatch password reset email",
            email=to_email,
            error=str(exc),
        )
        return False

    if not delivered:
        logger.error(
            "Password reset email delivery failed or was rejected by provider",
            email=to_email,
        )
        return False

    _record_post_dispatch_token_state(
        doctor_id=doctor_id,
        purpose="password_reset",
        new_token_ids=new_token_ids,
        token_created_at=token_created_at,
        supersede_prior=True,
        reset_failed_attempts=False,
        db_bind=db_bind,
    )
    return True


def _increment_doctor_failed_attempts(db: Session, doctor: Doctor) -> int:
    """Atomically increment Doctor.failed_login_attempts in SQL and return the updated count."""
    db.query(Doctor).filter(Doctor.id == doctor.id).update(
        {Doctor.failed_login_attempts: func.coalesce(Doctor.failed_login_attempts, 0) + 1},
        synchronize_session="fetch",
    )
    db.flush()
    db.refresh(doctor, attribute_names=["failed_login_attempts"])
    return int(doctor.failed_login_attempts or 0)


def slugify(text: str) -> str:
    """Generate a URL-friendly slug from text."""
    # Convert to lowercase and replace accents/special characters
    text = text.lower().strip()
    # Replace non-alphanumeric characters with hyphens
    text = re.sub(r"[^\w\s-]", "", text)
    # Replace whitespace and repeated hyphens with a single hyphen
    text = re.sub(r"[-\s]+", "-", text)
    # Strip leading and trailing hyphens
    slug = text.strip("-")
    return slug or "doctor"


def generate_unique_tenant_slug(db: Session, full_name: str) -> str:
    """
    Generate a unique tenant slug deterministically based on doctor's name.
    Example: 'Dr. Ahmed Khan' -> 'dr-ahmed-khan'
    Collision handling: 'dr-ahmed-khan' -> 'dr-ahmed-khan-2' -> 'dr-ahmed-khan-3'
    """
    base_slug = slugify(full_name)
    slug = base_slug
    counter = 2

    while db.query(Tenant).filter(Tenant.slug == slug).first() is not None:
        slug = f"{base_slug}-{counter}"
        counter += 1

    return slug


class AuthService:
    """
    Authentication Service managing doctor registration and multi-provider sign-ins.
    Designed to easily support additional providers (email/pass, Apple, etc.) in future phases.
    """

    @staticmethod
    def authenticate_google(
        db: Session,
        credential: str,
        target_slug: Optional[str] = None,
        host_ctx: Optional[HostContext] = None,
        request: Optional[Request] = None,
    ) -> AuthResponse:
        """
        Authenticate or register a doctor via Google ID Token (apex host only).
        When `target_slug` is provided (subdomain Clinic Owner tab flow, §6.4 / D17):
        verifies the Google email belongs to `target_tenant.doctor`, never auto-registers,
        and issues a one-time handoff code back to `{target_slug}.{TENANT_BASE_DOMAIN}/auth/handoff`.
        """
        _assert_apex_host(host_ctx)

        try:
            id_info = verify_google_token(credential)
        except Exception as e:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=f"Invalid Google authentication token: {str(e)}",
            )

        email = id_info.get("email")
        if not email:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Google account does not have an associated email address",
            )
        if not id_info.get("email_verified"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Google account email address is not verified",
            )

        email = email.lower().strip()
        full_name = id_info.get("name") or email.split("@")[0].capitalize()
        provider_id = id_info.get("sub")
        avatar_url = id_info.get("picture")

        clean_target_slug = (target_slug or "").strip().lower() or None
        if clean_target_slug is not None:
            target_tenant = (
                db.query(Tenant)
                .options(joinedload(Tenant.doctor))
                .filter(
                    Tenant.slug == clean_target_slug,
                    Tenant.status.in_(("active", "suspended")),
                )
                .first()
            )
            if (
                target_tenant is None
                or target_tenant.doctor is None
                or target_tenant.doctor.email.lower() != email
            ):
                if target_tenant is not None:
                    record_audit_event(
                        db,
                        tenant_id=target_tenant.id,
                        actor_type="system",
                        actor_id=None,
                        action="login_failed",
                        request=request,
                        metadata={"provider": "google", "reason": "non_owner_google_email"},
                        commit=True,
                    )
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="This Google account does not belong to the owner of this clinic.",
                )

        # Find existing doctor by email (case-insensitive)
        doctor = db.query(Doctor).filter(func.lower(Doctor.email) == email.lower()).first()

        if doctor:
            # Check account active
            if not doctor.is_active:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Inactive user account",
                )

            # Update provider info if missing and mark verified via Google
            updated = False
            if not doctor.provider_id and provider_id:
                doctor.provider_id = provider_id
                updated = True
            if avatar_url and doctor.avatar_url != avatar_url:
                doctor.avatar_url = avatar_url
                updated = True
            if not doctor.email_verified:
                doctor.email_verified = True
                doctor.email_verified_at = datetime.now(timezone.utc)
                updated = True
            if updated:
                db.commit()
                db.refresh(doctor)

            tenant = _ensure_doctor_tenant(db, doctor, default_status="pending")
            db.commit()
            db.refresh(tenant)
        else:
            # Guard against shadowing existing login-enabled staff email (Issue #36)
            if db_module.staff_login_email_exists(db, email):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="This Google account is registered as a clinic staff member. Please sign in via the Staff portal using your clinic User ID and password.",
                )

            # Atomic creation of Doctor and pending Tenant (FR-1)
            try:
                doctor = Doctor(
                    email=email,
                    full_name=full_name,
                    avatar_url=avatar_url,
                    auth_provider="google",
                    provider_id=provider_id,
                    working_hours=copy.deepcopy(DEFAULT_DOCTOR_WORKING_HOURS),
                    is_active=True,
                    email_verified=True,
                    email_verified_at=datetime.now(timezone.utc),
                )
                db.add(doctor)
                db.flush()

                slug = generate_provisional_pending_slug(email)
                tenant = Tenant(
                    doctor_id=doctor.id,
                    slug=slug,
                    status="pending",
                )
                db.add(tenant)
                db.commit()
                db.refresh(doctor)
                db.refresh(tenant)
            except Exception:
                db.rollback()
                logger.error("Failed to provision doctor account via Google", exc_info=True)
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail="Failed to register doctor account. Please try again later.",
                )

        record_audit_event(
            db,
            tenant_id=tenant.id,
            actor_type="doctor",
            actor_id=doctor.id,
            action="login_succeeded",
            request=request,
            metadata={"provider": "google", "scope": "owner_portal"},
            commit=True,
        )

        auth_res = _build_doctor_auth_response(
            db=db,
            doctor=doctor,
            tenant=tenant,
            scope="owner_portal",
        )

        if clean_target_slug is not None:
            if tenant.status == "active":
                code, redirect_url = issue_handoff_code(
                    doctor=doctor,
                    tenant=tenant,
                    target_scope="tenant",
                    request=request,
                )
                record_audit_event(
                    db,
                    tenant_id=tenant.id,
                    actor_type="doctor",
                    actor_id=doctor.id,
                    action="handoff_issued",
                    request=request,
                    metadata={"target_scope": "tenant", "source": "google_oauth"},
                    commit=True,
                )
                auth_res.handoff_code = code
                auth_res.redirect_url = redirect_url
            else:
                auth_res.redirect_url = f"{apex_base_url()}/portal"

        return auth_res

    @staticmethod
    def register_email(
        db: Session,
        email: str,
        password: str,
        full_name: Optional[str] = None,
        phone: Optional[str] = None,
        background_tasks: Optional[BackgroundTasks] = None,
        host_ctx: Optional[HostContext] = None,
        request: Optional[Request] = None,
    ) -> AuthResponse:
        """
        Register a doctor using email and password (apex host only).
        Atomically creates Doctor and provisional `pending` Tenant records.
        """
        _assert_apex_host(host_ctx)
        if not email:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Email is required",
            )
        try:
            email = validate_email_id(email)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(exc),
            )
        if not password:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Password is required",
            )
        try:
            password = validate_password_strength(password, email=email)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(exc),
            )

        if full_name:
            try:
                full_name = sanitize_full_name(full_name)
            except ValueError as exc:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=str(exc),
                )

        if phone:
            try:
                phone = sanitize_phone(phone)
            except ValueError as exc:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=str(exc),
                )

        # Check for existing doctor (case-insensitive)
        existing_doctor = db.query(Doctor).filter(func.lower(Doctor.email) == email.lower()).first()
        if existing_doctor:
            if existing_doctor.auth_provider == "google" and not existing_doctor.hashed_password:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="This account is registered with Google. Please sign in with Google or reset password.",
                )
            if existing_doctor.email_verified:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="An account with this email already exists",
                )

        # Guard against shadowing existing login-enabled staff email (Issue #36)
        if db_module.staff_login_email_exists(db, email):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="An account with this email address already exists as a clinic staff member. Please sign in via the Staff portal or contact your clinic administrator.",
            )

        # Derive clean doctor name if not provided
        if not full_name or not full_name.strip():
            if existing_doctor and existing_doctor.full_name:
                full_name = existing_doctor.full_name
            else:
                user_part = email.split("@")[0].replace(".", " ").replace("-", " ").replace("_", " ")
                full_name = f"Dr. {user_part.title()}"
        else:
            full_name = full_name.strip()

        hashed_pw = hash_password(password)

        try:
            if existing_doctor:
                doctor = existing_doctor
                doctor.hashed_password = hashed_pw
                doctor.full_name = full_name
                if phone:
                    doctor.phone = phone
                doctor.is_active = True
                doctor.failed_login_attempts = 0
                doctor.locked_until = None
                db.flush()
            else:
                doctor = Doctor(
                    email=email,
                    full_name=full_name,
                    phone=phone,
                    auth_provider="email",
                    hashed_password=hashed_pw,
                    is_active=True,
                    working_hours=copy.deepcopy(DEFAULT_DOCTOR_WORKING_HOURS),
                    email_verified=False,
                )
                db.add(doctor)
                db.flush()

            # Ensure tenant workspace exists
            tenant = doctor.tenant
            if not tenant and doctor.id:
                tenant = db.query(Tenant).filter(Tenant.doctor_id == doctor.id).first()

            if not tenant:
                for _attempt in range(5):
                    slug = generate_provisional_pending_slug(email)
                    try:
                        with db.begin_nested():
                            tenant = Tenant(
                                doctor_id=doctor.id,
                                slug=slug,
                                status="pending",
                            )
                            db.add(tenant)
                            db.flush()
                        break
                    except IntegrityError as e:
                        err_text = str(e).lower()
                        if "slug" in err_text or "tenants" in err_text:
                            tenant = None
                            continue
                        raise

                if not tenant:
                    raise RuntimeError("Could not allocate a unique provisional clinic slug.")

            # Invalidate any pending verification tokens for this doctor
            now = datetime.now(timezone.utc)
            db.query(EmailVerificationToken).filter(
                EmailVerificationToken.doctor_id == doctor.id,
                EmailVerificationToken.purpose == "email_verification",
                EmailVerificationToken.used_at.is_(None),
            ).update({"used_at": now})

            # Create EmailVerificationTokens atomically with deterministic microsecond created_at
            otp, token = generate_verification_token()
            expires = now + timedelta(minutes=settings.EMAIL_VERIFICATION_EXPIRE_MINUTES)
            otp_token_id = uuid.uuid4()
            link_token_id = uuid.uuid4()

            token_otp = EmailVerificationToken(
                id=otp_token_id,
                doctor_id=doctor.id,
                tenant_id=tenant.id,
                token_hash=hash_token(otp),
                purpose="email_verification",
                expires_at=expires,
                created_at=now,
            )
            token_link = EmailVerificationToken(
                id=link_token_id,
                doctor_id=doctor.id,
                tenant_id=tenant.id,
                token_hash=hash_token(token),
                purpose="email_verification",
                expires_at=expires,
                created_at=now,
            )
            db.add(token_otp)
            db.add(token_link)

            db.commit()
            db.refresh(doctor)
            db.refresh(tenant)
        except IntegrityError as exc:
            db.rollback()
            err_msg = str(exc).lower()
            if "doctors" in err_msg or "email" in err_msg:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="An account with this email already exists",
                )
            logger.error("Database integrity error during registration", exc_info=True)
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to register doctor account. Please try again later.",
            )
        except HTTPException:
            db.rollback()
            raise
        except Exception:
            db.rollback()
            logger.error("Unexpected error during doctor registration", exc_info=True)
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to register doctor account. Please try again later.",
            )

        doctor_id = doctor.id
        tenant_id = tenant.id
        doctor_email = doctor.email
        doctor_name = doctor.full_name
        doctor_token_version = int(doctor.token_version or 1)
        tenant_slug = tenant.slug
        new_token_ids = [otp_token_id, link_token_id]
        db_bind = db.get_bind()

        doctor_payload = DoctorResponse.model_validate(doctor)
        tenant_payload = TenantResponse.model_validate(tenant)

        requires_email_verification = bool(get_settings().REQUIRE_EMAIL_VERIFICATION) and not bool(
            doctor.email_verified
        )
        if requires_email_verification:
            access_token = ""
            cookie_access_token = None
            raw_refresh = None
        else:
            doctor_claims = {
                "doctor_id": str(doctor_id),
                "role": "Clinic Admin",
                "user_type": "doctor",
            }
            access_token = create_access_token(
                subject=str(doctor_id),
                token_version=doctor_token_version,
                tenant_id=str(tenant_id),
                scope="owner_portal",
                claims=doctor_claims,
            )
            cookie_access_token = _create_cookie_access_token(
                subject=str(doctor_id),
                token_version=doctor_token_version,
                tenant_id=tenant_id,
                scope="owner_portal",
                claims=doctor_claims,
            )
            _, raw_refresh = _issue_refresh_token(
                db=db,
                user_id=doctor_id,
                user_type="doctor",
                token_version=doctor_token_version,
                tenant_id=tenant_id,
                scope="owner_portal",
                commit=True,
                now=now,
            )

        # Dispatch verification email outside request transaction
        if background_tasks is not None:
            # Release any read transaction opened by db.refresh before queuing background I/O
            if db.in_transaction():
                db.rollback()
            background_tasks.add_task(
                _dispatch_verification_email_task,
                doctor_id=doctor_id,
                to_email=doctor_email,
                doctor_name=doctor_name,
                otp=otp,
                token=token,
                tenant_slug=tenant_slug,
                new_token_ids=new_token_ids,
                token_created_at=now,
                supersede_prior=False,
                reset_failed_attempts=False,
                db_bind=db_bind,
            )
            verification_email_sent = True
            verification_email_queued = True
        else:
            verification_email_sent = _dispatch_verification_email_task(
                doctor_id=doctor_id,
                to_email=doctor_email,
                doctor_name=doctor_name,
                otp=otp,
                token=token,
                tenant_slug=tenant_slug,
                new_token_ids=new_token_ids,
                token_created_at=now,
                supersede_prior=False,
                reset_failed_attempts=False,
                db_bind=db_bind,
            )
            verification_email_queued = False

        auth_res = AuthResponse(
            access_token=access_token,
            token_type="bearer",
            doctor=doctor_payload,
            tenant=tenant_payload,
            verification_email_sent=verification_email_sent,
            verification_email_queued=verification_email_queued,
        )
        auth_res._refresh_token = raw_refresh
        auth_res._cookie_access_token = cookie_access_token
        return auth_res

    @staticmethod
    def _create_staff_auth_session(
        db: Session,
        staff: StaffMember,
        password: str,
        tenant: Optional[Tenant] = None,
        request: Optional[Request] = None,
    ) -> AuthResponse:
        """
        Verify staff password and issue a tenant-scoped AuthResponse and JWT access token.
        """
        resolved_tenant = tenant or (staff.doctor.tenant if staff.doctor else None)
        if resolved_tenant is None:
            clinic_doc_tmp = db.query(Doctor).filter(Doctor.id == staff.doctor_id).first()
            if clinic_doc_tmp is not None:
                resolved_tenant = _ensure_doctor_tenant(db, clinic_doc_tmp, default_status="active")

        if staff.status != "active":
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Staff account is inactive. Please contact your clinic administrator.",
            )

        login_fail_item = parse_rate_limit(settings.STAFF_LOGIN_MAX_FAILS)
        login_key_id = staff.username.lower() if staff.username else str(staff.id)
        login_fail_key = f"staff-login-fail:{login_key_id}"
        if not limiter._limiter.test(login_fail_item, login_fail_key):
            logger.warning("staff_login_locked", staff_id=str(staff.id), success=False)
            if resolved_tenant is not None:
                record_audit_event(
                    db,
                    tenant_id=resolved_tenant.id,
                    actor_type="staff",
                    actor_id=staff.id,
                    action="login_failed",
                    request=request,
                    metadata={"reason": "locked"},
                    commit=True,
                )
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Account is temporarily locked due to repeated failed login attempts. Please try again later.",
            )

        if not staff.hashed_password or not verify_password(password, staff.hashed_password):
            limiter._limiter.hit(login_fail_item, login_fail_key)
            if resolved_tenant is not None:
                record_audit_event(
                    db,
                    tenant_id=resolved_tenant.id,
                    actor_type="staff",
                    actor_id=staff.id,
                    action="login_failed",
                    request=request,
                    metadata={"reason": "bad_password"},
                    commit=True,
                )
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid credentials",
            )

        limiter._limiter.clear(login_fail_item, login_fail_key)

        clinic_doctor = staff.doctor or db.query(Doctor).filter(Doctor.id == staff.doctor_id).first()
        if not clinic_doctor or not clinic_doctor.is_active:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Clinic account is inactive",
            )

        if needs_rehash(staff.hashed_password):
            staff.hashed_password = hash_password(password)

        staff.last_login_at = datetime.now(timezone.utc)
        if resolved_tenant is None:
            resolved_tenant = _ensure_doctor_tenant(db, clinic_doctor, default_status="active")

        record_audit_event(
            db,
            tenant_id=resolved_tenant.id,
            actor_type="staff",
            actor_id=staff.id,
            action="login_succeeded",
            request=request,
            metadata={"scope": "tenant", "username": staff.username},
        )
        db.commit()

        return _build_staff_auth_response(
            db=db,
            staff=staff,
            clinic_doctor=clinic_doctor,
            tenant=resolved_tenant,
        )

    @staticmethod
    def login_email(
        db: Session,
        email: str,
        password: str,
        portal_type: Optional[str] = None,
        login_tab: Optional[str] = None,
        host_ctx: Optional[HostContext] = None,
        request: Optional[Request] = None,
    ) -> AuthResponse:
        """
        Host-aware unified authentication (Phase 1.2):
        - Apex host: owner-only email/password login (`scope='owner_portal'`); rejects staff credentials with generic 401.
        - Subdomain host (`tab='staff'`): strict User ID domain verification prior to DB lookup + tenant-scoped staff auth (`scope='tenant'`).
        - Subdomain host (`tab='owner'`): email/password scoped strictly to `host_tenant.doctor_id` (`scope='tenant'`).
        """
        if not email or not password:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Login identifier and password are required",
            )

        cfg = get_settings()
        identifier = email.strip()
        norm_identifier = identifier.lower()
        effective_tab = login_tab or ("staff" if portal_type == "staff" else None)

        if host_ctx is not None and host_ctx.kind == "unknown":
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Clinic workspace not found.",
            )

        # =============================================================
        # Subdomain Host (`{slug}.{TENANT_BASE_DOMAIN}`)
        # =============================================================
        if host_ctx is not None and host_ctx.is_subdomain:
            host_tenant = host_ctx.tenant
            if host_tenant is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Clinic workspace not found.",
                )

            sub_tab = effective_tab or "owner"
            if sub_tab == "staff":
                if norm_identifier.startswith("@"):
                    raise HTTPException(
                        status_code=status.HTTP_401_UNAUTHORIZED,
                        detail="Invalid credentials",
                    )
                if norm_identifier.count("@") != 1:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="This User ID doesn't belong to this clinic.",
                    )

                local_part, dom_part = norm_identifier.split("@", 1)
                expected_dom = cfg.tenant_hostname(host_tenant.slug)
                if not local_part or dom_part != expected_dom:
                    now = _utc_now()
                    redirect_dom = (
                        db.query(TenantDomain)
                        .filter(
                            TenantDomain.tenant_id == host_tenant.id,
                            TenantDomain.hostname == dom_part,
                            TenantDomain.type == "redirect",
                            TenantDomain.expires_at.isnot(None),
                            TenantDomain.expires_at > now,
                        )
                        .first()
                    )
                    if local_part and redirect_dom is not None:
                        new_uid = f"{local_part}@{expected_dom}"
                        raise HTTPException(
                            status_code=status.HTTP_400_BAD_REQUEST,
                            detail={
                                "code": "CLINIC_ADDRESS_CHANGED",
                                "message": f"This clinic's address changed. Please sign in using your updated User ID: {new_uid}",
                                "new_username": new_uid,
                            },
                        )
                    # Reject immediately WITHOUT any StaffMember DB credential lookup (D11/D12)
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="This User ID doesn't belong to this clinic.",
                    )

                if host_tenant.status == "suspended":
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail="Service not available. This clinic's account is currently inactive. Please contact your clinic.",
                    )

                db_module.set_db_tenant_context(db, host_tenant.id)
                staff = (
                    db.query(StaffMember)
                    .options(joinedload(StaffMember.doctor))
                    .filter(
                        StaffMember.tenant_id == host_tenant.id,
                        func.lower(StaffMember.username) == norm_identifier,
                        StaffMember.can_login.is_(True),
                    )
                    .first()
                )
                if not staff:
                    verify_password(password, DUMMY_BCRYPT_HASH)
                    record_audit_event(
                        db,
                        tenant_id=host_tenant.id,
                        actor_type="staff",
                        actor_id=None,
                        action="login_failed",
                        request=request,
                        metadata={"reason": "unknown_staff_username"},
                        commit=True,
                    )
                    raise HTTPException(
                        status_code=status.HTTP_401_UNAUTHORIZED,
                        detail="Invalid credentials",
                    )

                return AuthService._create_staff_auth_session(
                    db,
                    staff,
                    password,
                    tenant=host_tenant,
                    request=request,
                )

            # Subdomain Owner Tab (`sub_tab == 'owner'`)
            try:
                identifier = validate_email_id(identifier)
            except ValueError as exc:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=str(exc),
                )

            doctor = (
                db.query(Doctor)
                .filter(
                    Doctor.id == host_tenant.doctor_id,
                    func.lower(Doctor.email) == identifier.lower(),
                )
                .first()
            )
            if not doctor:
                verify_password(password, DUMMY_BCRYPT_HASH)
                record_audit_event(
                    db,
                    tenant_id=host_tenant.id,
                    actor_type="doctor",
                    actor_id=None,
                    action="login_failed",
                    request=request,
                    metadata={"reason": "non_owner_email", "tab": "owner"},
                    commit=True,
                )
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Invalid credentials",
                )

            if not doctor.is_active:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Inactive user account",
                )

            now = datetime.now(timezone.utc)
            if doctor.locked_until and _ensure_utc(doctor.locked_until) > now:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Account is temporarily locked due to repeated failed login attempts. Please try again later.",
                )

            if not doctor.hashed_password:
                verify_password(password, DUMMY_BCRYPT_HASH)
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="This account was registered using Google. Please sign in with Google or reset password.",
                )

            if not verify_password(password, doctor.hashed_password):
                attempts = _increment_doctor_failed_attempts(db, doctor)
                if attempts >= 5:
                    doctor.locked_until = now + timedelta(minutes=15)
                record_audit_event(
                    db,
                    tenant_id=host_tenant.id,
                    actor_type="doctor",
                    actor_id=doctor.id,
                    action="login_failed",
                    request=request,
                    metadata={"reason": "bad_password", "tab": "owner"},
                )
                db.commit()
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Invalid credentials",
                )

            if cfg.REQUIRE_EMAIL_VERIFICATION and not doctor.email_verified:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Email verification required. Please verify your email before logging in.",
                )

            if host_tenant.status == "suspended":
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail={
                        "code": "CLINIC_SUSPENDED_OWNER",
                        "message": "This clinic workspace is currently suspended. Manage your account in GoSmartClinic Owner Portal.",
                        "redirect_url": f"{apex_base_url(cfg)}/portal",
                    },
                )

            updated_login_state = False
            if doctor.failed_login_attempts or doctor.locked_until:
                doctor.failed_login_attempts = 0
                doctor.locked_until = None
                updated_login_state = True
            if needs_rehash(doctor.hashed_password):
                doctor.hashed_password = hash_password(password)
                updated_login_state = True
            record_audit_event(
                db,
                tenant_id=host_tenant.id,
                actor_type="doctor",
                actor_id=doctor.id,
                action="login_succeeded",
                request=request,
                metadata={"scope": "tenant", "tab": "owner"},
            )
            if updated_login_state or db.new:
                db.commit()

            return _build_doctor_auth_response(
                db=db,
                doctor=doctor,
                tenant=host_tenant,
                scope="tenant",
            )

        # =============================================================
        # Apex Host (`gosmartclinic.com` — Owner-Only Portal)
        # =============================================================
        if effective_tab == "staff":
            verify_password(password, DUMMY_BCRYPT_HASH)
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid credentials",
            )

        try:
            identifier = validate_email_id(identifier)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(exc),
            )

        doctor = db.query(Doctor).filter(func.lower(Doctor.email) == identifier.lower()).first()

        if not doctor:
            verify_password(password, DUMMY_BCRYPT_HASH)
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid credentials",
            )

        if not doctor.is_active:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Inactive user account",
            )

        now = datetime.now(timezone.utc)
        if doctor.locked_until:
            locked_until = _ensure_utc(doctor.locked_until)
            if locked_until > now:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Account is temporarily locked due to repeated failed login attempts. Please try again later.",
                )

        if not doctor.hashed_password:
            verify_password(password, DUMMY_BCRYPT_HASH)
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="This account was registered using Google. Please sign in with Google or reset password.",
            )

        tenant = _ensure_doctor_tenant(db, doctor, default_status="pending")

        if not verify_password(password, doctor.hashed_password):
            attempts = _increment_doctor_failed_attempts(db, doctor)
            if attempts >= 5:
                doctor.locked_until = now + timedelta(minutes=15)
            record_audit_event(
                db,
                tenant_id=tenant.id,
                actor_type="doctor",
                actor_id=doctor.id,
                action="login_failed",
                request=request,
                metadata={"reason": "bad_password", "scope": "owner_portal"},
            )
            db.commit()
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid credentials",
            )

        if cfg.REQUIRE_EMAIL_VERIFICATION and not doctor.email_verified:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Email verification required. Please verify your email before logging in.",
            )

        if doctor.failed_login_attempts or doctor.locked_until:
            doctor.failed_login_attempts = 0
            doctor.locked_until = None
        if needs_rehash(doctor.hashed_password):
            doctor.hashed_password = hash_password(password)

        record_audit_event(
            db,
            tenant_id=tenant.id,
            actor_type="doctor",
            actor_id=doctor.id,
            action="login_succeeded",
            request=request,
            metadata={"scope": "owner_portal"},
        )
        db.commit()
        db.refresh(tenant)

        return _build_doctor_auth_response(
            db=db,
            doctor=doctor,
            tenant=tenant,
            scope="owner_portal",
        )

    @staticmethod
    def verify_email(
        db: Session,
        raw_code_or_token: str,
        email: Optional[str] = None,
        host_ctx: Optional[HostContext] = None,
        request: Optional[Request] = None,
    ) -> AuthResponse:
        """
        Validate an email verification OTP or URL-safe token (apex host only).
        Transitions doctor.email_verified from False to True and returns AuthResponse with owner_portal JWT.
        """
        _assert_apex_host(host_ctx)
        if not raw_code_or_token or not raw_code_or_token.strip():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Verification code or token is required.",
            )
        raw_code = raw_code_or_token.strip()

        if email:
            try:
                email = validate_email_id(email)
            except ValueError as exc:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=str(exc),
                )

        target_hash = hash_token(raw_code)
        now = datetime.now(timezone.utc)

        doctor: Optional[Doctor] = None
        token_record: Optional[EmailVerificationToken] = None

        if email:
            doctor = db.query(Doctor).filter(func.lower(Doctor.email) == email.lower()).first()
            if not doctor:
                verify_password("dummy", DUMMY_BCRYPT_HASH)
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Invalid verification code or email.",
                )

            if doctor.locked_until:
                locked_until = doctor.locked_until
                if locked_until.tzinfo is None:
                    locked_until = locked_until.replace(tzinfo=timezone.utc)
                if locked_until > now:
                    raise HTTPException(
                        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                        detail="Account is temporarily locked due to repeated failed attempts. Please try again later.",
                    )

            token_record = (
                db.query(EmailVerificationToken)
                .filter(
                    EmailVerificationToken.doctor_id == doctor.id,
                    EmailVerificationToken.token_hash == target_hash,
                    EmailVerificationToken.purpose == "email_verification",
                )
                .first()
            )
        else:
            token_record = (
                db.query(EmailVerificationToken)
                .filter(
                    EmailVerificationToken.token_hash == target_hash,
                    EmailVerificationToken.purpose == "email_verification",
                )
                .first()
            )
            if token_record:
                doctor = db.query(Doctor).filter(Doctor.id == token_record.doctor_id).first()

        # Handle invalid token or mismatched doctor
        if not token_record or not doctor:
            if doctor:
                attempts = _increment_doctor_failed_attempts(db, doctor)
                if attempts >= 5:
                    db.query(EmailVerificationToken).filter(
                        EmailVerificationToken.doctor_id == doctor.id,
                        EmailVerificationToken.purpose == "email_verification",
                        EmailVerificationToken.used_at.is_(None),
                    ).update({"used_at": now})
                    db.commit()
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Too many failed verification attempts. Verification token has been invalidated. Please request a new code.",
                    )
                db.commit()
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid verification code or token.",
            )

        # Handle already used or superseded token
        if token_record.used_at is not None:
            if doctor.email_verified:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Verification token has already been used. Your email is already verified — please sign in.",
                )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Verification token has already been used or superseded. Please enter your latest code or request a new one.",
            )

        # Ensure expires_at is timezone-aware
        expires_at = token_record.expires_at
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)

        # Handle expired token
        if expires_at < now:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Verification token has expired. Please request a new code.",
            )

        # Mark all pending verification tokens for this doctor as used (prevent replay)
        db.query(EmailVerificationToken).filter(
            EmailVerificationToken.doctor_id == doctor.id,
            EmailVerificationToken.purpose == "email_verification",
            EmailVerificationToken.used_at.is_(None),
        ).update({"used_at": now})

        doctor.email_verified = True
        doctor.email_verified_at = now
        doctor.failed_login_attempts = 0
        doctor.locked_until = None
        _best_effort_purge_verification_tokens(db, now)
        tenant = _ensure_doctor_tenant(db, doctor, default_status="pending")
        db.commit()
        db.refresh(doctor)
        db.refresh(tenant)

        return _build_doctor_auth_response(
            db=db,
            doctor=doctor,
            tenant=tenant,
            scope="owner_portal",
            now=now,
        )

    @staticmethod
    def resend_verification(
        db: Session,
        email: str,
        background_tasks: Optional[BackgroundTasks] = None,
        host_ctx: Optional[HostContext] = None,
    ) -> dict:
        """
        Resend a fresh email verification code and URL token to the doctor (apex host only).
        Rate-limited with a 60-second cooldown per doctor. Invalidates previous unused tokens.
        """
        _assert_apex_host(host_ctx)
        if not email:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Email is required.",
            )
        try:
            email = validate_email_id(email)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(exc),
            )

        doctor = db.query(Doctor).filter(func.lower(Doctor.email) == email.lower()).first()
        if not doctor:
            # Timing side-channel mitigation
            verify_password("dummy", DUMMY_BCRYPT_HASH)
            if background_tasks is not None and db.in_transaction():
                db.rollback()
            return {"message": "If an account exists with this email, a verification code has been sent."}

        if doctor.email_verified:
            if background_tasks is not None and db.in_transaction():
                db.rollback()
            return {"message": "Email is already verified."}

        now = datetime.now(timezone.utc)

        # 60s cooldown per doctor based on the last successfully sent email
        latest_sent_token = (
            db.query(EmailVerificationToken)
            .filter(
                EmailVerificationToken.doctor_id == doctor.id,
                EmailVerificationToken.purpose == "email_verification",
                EmailVerificationToken.sent_at.isnot(None),
            )
            .order_by(EmailVerificationToken.sent_at.desc())
            .first()
        )
        if latest_sent_token and latest_sent_token.sent_at:
            sent_at = latest_sent_token.sent_at
            if sent_at.tzinfo is None:
                sent_at = sent_at.replace(tzinfo=timezone.utc)
            seconds_elapsed = (now - sent_at).total_seconds()
            if seconds_elapsed < 60:
                remaining = max(1, int(60 - seconds_elapsed))
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Please wait at least 60 seconds before requesting another verification code.",
                    headers={"Retry-After": str(remaining)},
                )

        # Generate fresh token pair
        otp, token = generate_verification_token()
        expires = now + timedelta(minutes=settings.EMAIL_VERIFICATION_EXPIRE_MINUTES)
        tenant = _ensure_doctor_tenant(db, doctor, default_status="pending")
        tenant_id = tenant.id
        tenant_slug = tenant.slug

        if background_tasks is not None:
            # Capture all scalar attributes BEFORE db.commit() so post-commit code never triggers lazy SELECTs
            doctor_id = doctor.id
            doctor_email = doctor.email
            doctor_name = doctor.full_name
            otp_token_id = uuid.uuid4()
            link_token_id = uuid.uuid4()
            db_bind = db.get_bind()

            # Commit new tokens with sent_at=None before dispatching; prior usable tokens remain valid until send succeeds
            token_otp = EmailVerificationToken(
                id=otp_token_id,
                doctor_id=doctor_id,
                tenant_id=tenant_id,
                token_hash=hash_token(otp),
                purpose="email_verification",
                expires_at=expires,
                created_at=now,
                sent_at=None,
            )
            token_link = EmailVerificationToken(
                id=link_token_id,
                doctor_id=doctor_id,
                tenant_id=tenant_id,
                token_hash=hash_token(token),
                purpose="email_verification",
                expires_at=expires,
                created_at=now,
                sent_at=None,
            )
            db.add(token_otp)
            db.add(token_link)
            db.commit()

            background_tasks.add_task(
                _dispatch_verification_email_task,
                doctor_id=doctor_id,
                to_email=doctor_email,
                doctor_name=doctor_name,
                otp=otp,
                token=token,
                tenant_slug=tenant_slug,
                new_token_ids=[otp_token_id, link_token_id],
                token_created_at=now,
                supersede_prior=True,
                reset_failed_attempts=True,
                db_bind=db_bind,
            )
            return {"message": "Verification email sent successfully."}

        # Synchronous inline mode for direct service invocations without BackgroundTasks
        delivered = False
        try:
            delivered = bool(
                email_service.send_verification_email(
                    to_email=doctor.email,
                    doctor_name=doctor.full_name,
                    otp=otp,
                    token=token,
                    tenant_slug=tenant_slug,
                )
            )
        except Exception as exc:
            logger.error(
                "Failed to dispatch resent verification email",
                email=doctor.email,
                error=str(exc),
            )
            delivered = False

        if not delivered:
            logger.error(
                "Verification email resend failed or was rejected by provider",
                email=doctor.email,
            )
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Verification email could not be sent. Please try again later.",
            )

        # Invalidate prior unused tokens ONLY after email is successfully accepted by provider
        send_time = datetime.now(timezone.utc)
        db.query(EmailVerificationToken).filter(
            EmailVerificationToken.doctor_id == doctor.id,
            EmailVerificationToken.purpose == "email_verification",
            EmailVerificationToken.used_at.is_(None),
        ).update({"used_at": send_time})

        # Add replacement tokens with sent_at timestamp
        db.add(EmailVerificationToken(
            doctor_id=doctor.id,
            tenant_id=tenant_id,
            token_hash=hash_token(otp),
            purpose="email_verification",
            expires_at=expires,
            sent_at=send_time,
        ))
        db.add(EmailVerificationToken(
            doctor_id=doctor.id,
            tenant_id=tenant_id,
            token_hash=hash_token(token),
            purpose="email_verification",
            expires_at=expires,
            sent_at=send_time,
        ))
        doctor.failed_login_attempts = 0
        db.commit()

        return {"message": "Verification email sent successfully."}

    @staticmethod
    def forgot_password(
        db: Session,
        email: str,
        background_tasks: Optional[BackgroundTasks] = None,
        host_ctx: Optional[HostContext] = None,
    ) -> dict:
        """
        Initiate password reset flow for a doctor by email (apex host only).
        Generates an OTP and secure URL-safe token, dispatches reset email, and enforces
        a 60-second domain-level cooldown without leaking email existence or account state.
        """
        _assert_apex_host(host_ctx)
        if not email or not email.strip():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Email is required.",
            )
        try:
            email = validate_email_id(email)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(exc),
            )

        generic_response = {
            "message": "If an account exists with this email, a password reset link has been sent."
        }

        doctor = db.query(Doctor).filter(func.lower(Doctor.email) == email.lower()).first()
        if not doctor:
            # Timing side-channel mitigation
            verify_password("dummy", DUMMY_BCRYPT_HASH)
            if background_tasks is not None and db.in_transaction():
                db.rollback()
            return generic_response

        if not doctor.is_active:
            # Don't reveal inactive account status
            verify_password("dummy", DUMMY_BCRYPT_HASH)
            if background_tasks is not None and db.in_transaction():
                db.rollback()
            return generic_response

        now = datetime.now(timezone.utc)

        # Domain-level 60s cooldown per doctor based on the last sent reset email
        latest_sent_token = (
            db.query(EmailVerificationToken)
            .filter(
                EmailVerificationToken.doctor_id == doctor.id,
                EmailVerificationToken.purpose == "password_reset",
                EmailVerificationToken.sent_at.isnot(None),
            )
            .order_by(EmailVerificationToken.sent_at.desc())
            .first()
        )
        if latest_sent_token and latest_sent_token.sent_at:
            sent_at = latest_sent_token.sent_at
            if sent_at.tzinfo is None:
                sent_at = sent_at.replace(tzinfo=timezone.utc)
            seconds_elapsed = (now - sent_at).total_seconds()
            if seconds_elapsed < 60:
                remaining = max(1, int(60 - seconds_elapsed))
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Please wait at least 60 seconds before requesting another password reset.",
                    headers={"Retry-After": str(remaining)},
                )

        # Generate token pair
        otp, token = generate_verification_token()
        expire_minutes = settings.PASSWORD_RESET_EXPIRE_MINUTES
        expires = now + timedelta(minutes=expire_minutes)
        tenant = _ensure_doctor_tenant(db, doctor, default_status="pending")
        tenant_id = tenant.id
        tenant_slug = tenant.slug

        if background_tasks is not None:
            # Capture all scalar attributes BEFORE db.commit() so post-commit code never triggers lazy SELECTs
            doctor_id = doctor.id
            doctor_email = doctor.email
            doctor_name = doctor.full_name
            otp_token_id = uuid.uuid4()
            link_token_id = uuid.uuid4()
            db_bind = db.get_bind()

            # Commit new tokens with sent_at=None before dispatching; prior usable tokens remain valid until send succeeds
            token_otp = EmailVerificationToken(
                id=otp_token_id,
                doctor_id=doctor_id,
                tenant_id=tenant_id,
                token_hash=hash_token(otp),
                purpose="password_reset",
                expires_at=expires,
                created_at=now,
                sent_at=None,
            )
            token_link = EmailVerificationToken(
                id=link_token_id,
                doctor_id=doctor_id,
                tenant_id=tenant_id,
                token_hash=hash_token(token),
                purpose="password_reset",
                expires_at=expires,
                created_at=now,
                sent_at=None,
            )
            db.add(token_otp)
            db.add(token_link)
            db.commit()

            background_tasks.add_task(
                _dispatch_password_reset_email_task,
                doctor_id=doctor_id,
                to_email=doctor_email,
                doctor_name=doctor_name,
                otp=otp,
                token=token,
                tenant_slug=tenant_slug,
                expire_minutes=expire_minutes,
                new_token_ids=[otp_token_id, link_token_id],
                token_created_at=now,
                db_bind=db_bind,
            )
            return generic_response

        delivered = False
        try:
            if hasattr(email_service, "send_password_reset_email"):
                delivered = bool(
                    email_service.send_password_reset_email(
                        to_email=doctor.email,
                        doctor_name=doctor.full_name,
                        otp=otp,
                        token=token,
                        tenant_slug=tenant_slug,
                    )
                )
            else:
                # Decoupled delivery fallback for Phase 1 prior to Phase 3 template implementation
                clean_name = doctor.full_name or "Doctor"
                frontend_url = settings.FRONTEND_URL.rstrip("/")
                encoded_email = quote(doctor.email)
                reset_url = f"{frontend_url}/auth/reset-password?token={token}&email={encoded_email}"
                subject = f"Reset your {settings.BRAND_NAME} password"
                text_content = (
                    f"Hello {clean_name},\n\n"
                    f"We received a request to reset your password for {settings.BRAND_NAME}.\n\n"
                    f"Your 6-digit password reset code is: {otp}\n\n"
                    f"Or reset directly using the following link:\n{reset_url}\n\n"
                    f"This code and reset link will expire in {expire_minutes} minutes.\n"
                    f"If you did not request a password reset, you can safely ignore this email.\n"
                )
                delivered = email_service.backend.send(
                    to_email=doctor.email,
                    subject=subject,
                    text_content=text_content,
                )
        except Exception as exc:
            logger.error(
                "Failed to dispatch password reset email",
                email=doctor.email,
                error=str(exc),
            )
            delivered = False

        if not delivered:
            logger.error(
                "Password reset email delivery failed or was rejected by provider",
                email=doctor.email,
            )
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Password reset email could not be sent. Please try again later.",
            )

        send_time = datetime.now(timezone.utc)
        # Invalidate prior unused password reset tokens
        db.query(EmailVerificationToken).filter(
            EmailVerificationToken.doctor_id == doctor.id,
            EmailVerificationToken.purpose == "password_reset",
            EmailVerificationToken.used_at.is_(None),
        ).update({"used_at": send_time})

        # Add new token pair
        db.add(
            EmailVerificationToken(
                doctor_id=doctor.id,
                tenant_id=tenant_id,
                token_hash=hash_token(otp),
                purpose="password_reset",
                expires_at=expires,
                sent_at=send_time,
            )
        )
        db.add(
            EmailVerificationToken(
                doctor_id=doctor.id,
                tenant_id=tenant_id,
                token_hash=hash_token(token),
                purpose="password_reset",
                expires_at=expires,
                sent_at=send_time,
            )
        )
        db.commit()

        return generic_response

    @staticmethod
    def reset_password(
        db: Session,
        raw_code_or_token: str,
        email: Optional[str] = None,
        new_password: Optional[str] = None,
        host_ctx: Optional[HostContext] = None,
        request: Optional[Request] = None,
    ) -> AuthResponse:
        """
        Reset doctor's password using an OTP or URL-safe token (apex host only).
        Enforces password strength, brute-force mitigation, single-use token replay defense,
        expiration, and distinctness from existing password. Auto-logs in on success with owner_portal scope.
        """
        _assert_apex_host(host_ctx)
        # Positional parameter convenience: if called as (db, token, new_password)
        if new_password is None and email is not None and "@" not in email:
            new_password = email
            email = None

        if not raw_code_or_token or not raw_code_or_token.strip():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Reset code or token is required.",
            )
        raw_code = raw_code_or_token.strip()

        if not new_password:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="New password is required.",
            )

        if email:
            try:
                email = validate_email_id(email)
            except ValueError as exc:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=str(exc),
                )

        try:
            new_password = validate_password_strength(new_password, email=email)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(exc),
            )

        target_hash = hash_token(raw_code)
        now = datetime.now(timezone.utc)

        doctor: Optional[Doctor] = None
        token_record: Optional[EmailVerificationToken] = None

        if email:
            doctor = db.query(Doctor).filter(func.lower(Doctor.email) == email.lower()).first()
            if not doctor:
                verify_password("dummy", DUMMY_BCRYPT_HASH)
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Invalid reset code or email.",
                )

            token_record = (
                db.query(EmailVerificationToken)
                .filter(
                    EmailVerificationToken.doctor_id == doctor.id,
                    EmailVerificationToken.token_hash == target_hash,
                    EmailVerificationToken.purpose == "password_reset",
                )
                .first()
            )
        else:
            token_record = (
                db.query(EmailVerificationToken)
                .filter(
                    EmailVerificationToken.token_hash == target_hash,
                    EmailVerificationToken.purpose == "password_reset",
                )
                .first()
            )
            if token_record:
                doctor = db.query(Doctor).filter(Doctor.id == token_record.doctor_id).first()

        # Handle invalid token or mismatched doctor (brute-force protection)
        if not token_record or not doctor:
            if doctor:
                attempts = _increment_doctor_failed_attempts(db, doctor)
                if attempts >= 5:
                    db.query(EmailVerificationToken).filter(
                        EmailVerificationToken.doctor_id == doctor.id,
                        EmailVerificationToken.purpose == "password_reset",
                        EmailVerificationToken.used_at.is_(None),
                    ).update({"used_at": now})
                    db.commit()
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Too many failed reset attempts. Reset token has been invalidated. Please request a new code.",
                    )
                db.commit()
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid reset code or token.",
            )

        if not doctor.is_active:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Account is inactive.",
            )

        # Handle already used token (replay protection)
        if token_record.used_at is not None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Reset token has already been used.",
            )

        # Ensure expires_at is timezone-aware
        expires_at = token_record.expires_at
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)

        # Handle expired token
        if expires_at < now:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Reset token has expired. Please request a new one.",
            )

        # Verify new password is not the same as current password
        if doctor.hashed_password and verify_password(new_password, doctor.hashed_password):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="New password must be different from the current password.",
            )

        # Apply reset and increment token_version to revoke all pre-existing JWT & refresh sessions
        doctor.hashed_password = hash_password(new_password)
        doctor.token_version = int(doctor.token_version or 1) + 1
        doctor.failed_login_attempts = 0
        doctor.locked_until = None
        if not doctor.email_verified:
            doctor.email_verified = True
            doctor.email_verified_at = now
        revoke_user_refresh_tokens(db, "doctor", doctor.id, now=now)

        # Invalidate all pending reset tokens for this doctor (prevent reuse / race condition)
        rows_updated = (
            db.query(EmailVerificationToken)
            .filter(
                EmailVerificationToken.doctor_id == doctor.id,
                EmailVerificationToken.purpose == "password_reset",
                EmailVerificationToken.used_at.is_(None),
            )
            .update({"used_at": now})
        )
        if rows_updated == 0:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Reset token has already been used.",
            )

        _best_effort_purge_verification_tokens(db, now)

        tenant = _ensure_doctor_tenant(db, doctor, default_status="pending")
        record_audit_event(
            db,
            tenant_id=tenant.id,
            actor_type="doctor",
            actor_id=doctor.id,
            action="password_changed",
            request=request,
            metadata={"method": "password_reset"},
        )
        db.commit()
        db.refresh(doctor)
        db.refresh(tenant)

        return _build_doctor_auth_response(
            db=db,
            doctor=doctor,
            tenant=tenant,
            scope="owner_portal",
            now=now,
        )

    @staticmethod
    def change_password(
        db: Session,
        current_doctor: Doctor,
        new_password: str,
        current_password: Optional[str] = None,
        request: Optional[Request] = None,
    ) -> AuthResponse:
        """
        Self-service password change for authenticated staff members or doctors.
        Verifies current password if provided, enforces password strength, resets must_change_password to False,
        increments token_version (invalidating pre-change sessions), and issues a fresh session token.
        """
        if not new_password or not new_password.strip():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="New password is required",
            )

        try:
            validate_strong_password(new_password)
        except ValueError as err:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(err),
            )

        # Ensure tenant exists to prevent AuthResponse validation error
        tenant = _ensure_doctor_tenant(db, current_doctor, default_status="pending")

        is_staff = getattr(current_doctor, "_is_staff", False)

        if is_staff:
            staff: StaffMember = current_doctor._current_staff
            if not staff.must_change_password and not current_password:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Current password is required",
                )
            if current_password:
                if not staff.hashed_password or not verify_password(current_password, staff.hashed_password):
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Current password is incorrect",
                    )
                if current_password == new_password:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="New password cannot be the same as the current password",
                    )
            elif staff.hashed_password and verify_password(new_password, staff.hashed_password):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="New password cannot be the same as your temporary password",
                )

            now = _utc_now()
            staff.hashed_password = hash_password(new_password)
            staff.must_change_password = False
            staff.token_version = (staff.token_version or 1) + 1
            revoke_user_refresh_tokens(db, "staff", staff.id, now=now)
            record_audit_event(
                db,
                tenant_id=tenant.id,
                actor_type="staff",
                actor_id=staff.id,
                action="password_changed",
                request=request,
                metadata={"method": "self_service"},
            )
            db.commit()
            db_module.set_db_tenant_context(db, tenant.id)
            db.refresh(staff)

            return _build_staff_auth_response(
                db=db,
                staff=staff,
                clinic_doctor=current_doctor,
                tenant=tenant,
                now=now,
            )
        else:
            if not current_password:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Current password is required",
                )
            if not current_doctor.hashed_password or not verify_password(current_password, current_doctor.hashed_password):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Current password is incorrect",
                )
            if current_password == new_password:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="New password cannot be the same as the current password",
                )

            now = _utc_now()
            current_scope = getattr(current_doctor, "_token_scope", None) or "owner_portal"
            current_doctor.hashed_password = hash_password(new_password)
            current_doctor.token_version = int(current_doctor.token_version or 1) + 1
            revoke_user_refresh_tokens(db, "doctor", current_doctor.id, now=now)
            record_audit_event(
                db,
                tenant_id=tenant.id,
                actor_type="doctor",
                actor_id=current_doctor.id,
                action="password_changed",
                request=request,
                metadata={"method": "self_service"},
            )
            db.commit()
            db.refresh(current_doctor)

            return _build_doctor_auth_response(
                db=db,
                doctor=current_doctor,
                tenant=tenant,
                scope=current_scope,
                now=now,
            )

    @staticmethod
    def reset_staff_password_with_code(
        db: Session,
        username: str,
        code: str,
        new_password: str,
        host_ctx: Optional[HostContext] = None,
        request: Optional[Request] = None,
    ) -> StaffCodeResetResponse:
        """
        Verify a 6-digit clinic-issued reset code and set or reset a staff member's password (FR-6).
        Subdomain-only (returns 404 on apex host), enforces host-tenant domain match and active clinic status.
        """
        cfg = get_settings()
        host_tenant: Optional[Tenant] = None
        if host_ctx is not None:
            if not host_ctx.is_subdomain or host_ctx.tenant is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Not found.",
                )
            host_tenant = host_ctx.tenant
            if host_tenant.status == "suspended":
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Service not available. This clinic's account is currently inactive. Please contact your clinic.",
                )

        cleaned_username = (username or "").strip()
        norm_username = cleaned_username.lower()
        raw_code = code if isinstance(code, str) else ""

        # Validate User ID format
        if not (3 <= len(norm_username) <= 150 and USERNAME_REGEX.match(norm_username)):
            verify_staff_reset_code(_DUMMY_STAFF, raw_code)
            logger.warning("staff_reset_password_failed", staff_id=None, success=False)
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid User ID or code",
            )

        if host_tenant is not None:
            db_module.set_db_tenant_context(db, host_tenant.id)
            expected_dom = cfg.tenant_hostname(host_tenant.slug)
            if norm_username.count("@") != 1 or norm_username.split("@", 1)[1] != expected_dom:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="This User ID doesn't belong to this clinic.",
                )
        elif norm_username.count("@") == 1:
            dom_part = norm_username.split("@", 1)[1]
            resolved_host = resolve_tenant_for_hostname(db, dom_part, settings_obj=cfg)
            if (
                resolved_host is not None
                and resolved_host.host_type == "primary"
                and resolved_host.tenant is not None
            ):
                if resolved_host.tenant.status == "suspended":
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail="Service not available. This clinic's account is currently inactive. Please contact your clinic.",
                    )
                if resolved_host.tenant.status == "active":
                    db_module.set_db_tenant_context(db, resolved_host.tenant.id)

        settings = get_settings()
        fail_limit_item = parse_rate_limit(settings.STAFF_RESET_MAX_FAILS)
        fail_key = f"staff-reset-fail:{norm_username}"
        if not limiter._limiter.test(fail_limit_item, fail_key):
            logger.warning("staff_reset_password_locked", success=False)
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many failed attempts. Ask your clinic administrator for a fresh code and try again later.",
            )

        if not new_password or not new_password.strip():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="New password is required",
            )

        try:
            validate_strong_password(new_password)
        except ValueError as err:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(err),
            )

        if len(new_password.encode("utf-8")) > 72:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Password must be at most 72 bytes",
            )

        if not _SIX_DIGIT_CODE_RE.fullmatch(raw_code):
            limiter._limiter.hit(fail_limit_item, fail_key)
            logger.warning("staff_reset_password_failed", staff_id=None, success=False)
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid User ID or code",
            )

        staff_query = (
            db.query(StaffMember)
            .options(joinedload(StaffMember.doctor))
            .filter(func.lower(StaffMember.username) == norm_username)
        )
        if host_tenant is not None:
            staff_query = staff_query.filter(StaffMember.tenant_id == host_tenant.id)
        staff = staff_query.first()
        is_eligible = (
            staff is not None
            and bool(staff.can_login)
            and staff.status == "active"
            and staff.doctor is not None
            and bool(staff.doctor.is_active)
        )
        # Always perform constant-time HMAC verification against a dummy stub when ineligible
        # to keep response timing uniform across unknown and active User IDs.
        code_matches = verify_staff_reset_code(staff if is_eligible else _DUMMY_STAFF, raw_code)

        if not is_eligible or not code_matches:
            limiter._limiter.hit(fail_limit_item, fail_key)
            logger.warning(
                "staff_reset_password_failed",
                staff_id=str(staff.id) if staff else None,
                success=False,
            )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid User ID or code",
            )

        if staff.hashed_password and verify_password(new_password, staff.hashed_password):
            logger.warning(
                "staff_reset_password_rejected_reuse",
                staff_id=str(staff.id),
                success=False,
            )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="New password cannot be the same as the current password",
            )

        expected_version = staff.token_version or 1
        staff_id = staff.id
        staff_id_str = str(staff_id)
        staff_tenant_id = staff.tenant_id
        now = datetime.now(timezone.utc)
        new_hash = hash_password(new_password)
        updated_rows = (
            db.query(StaffMember)
            .filter(
                StaffMember.id == staff_id,
                StaffMember.token_version == expected_version,
                StaffMember.can_login.is_(True),
                StaffMember.status == "active",
            )
            .update(
                {
                    StaffMember.hashed_password: new_hash,
                    StaffMember.must_change_password: False,
                    StaffMember.token_version: expected_version + 1,
                    StaffMember.updated_at: now,
                },
                synchronize_session=False,
            )
        )
        if updated_rows != 1:
            db.rollback()
            db_module.set_db_tenant_context(db, staff_tenant_id)
            limiter._limiter.hit(fail_limit_item, fail_key)
            logger.warning(
                "staff_reset_password_failed",
                staff_id=staff_id_str,
                success=False,
            )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid User ID or code",
            )
        revoke_user_refresh_tokens(db, "staff", staff_id, now=now)
        record_audit_event(
            db,
            tenant_id=staff_tenant_id,
            actor_type="staff",
            actor_id=staff_id,
            action="password_changed",
            request=request,
            metadata={"method": "staff_reset_code"},
        )
        db.commit()
        db_module.set_db_tenant_context(db, staff_tenant_id)
        db.expire(staff)

        limiter._limiter.clear(fail_limit_item, fail_key)
        login_fail_item = parse_rate_limit(settings.STAFF_LOGIN_MAX_FAILS)
        limiter._limiter.clear(login_fail_item, f"staff-login-fail:{norm_username}")
        logger.info(
            "staff_reset_password_succeeded",
            staff_id=staff_id_str,
            success=True,
        )
        return StaffCodeResetResponse(detail="Password set. Please log in.")

    @staticmethod
    def refresh_session(
        db: Session,
        raw_refresh_token: Optional[str],
        host_ctx: Optional[HostContext] = None,
        request: Optional[Request] = None,
    ) -> AuthResponse:
        """
        Validate an HttpOnly refresh cookie, enforce `(scope, tenant_id)` <-> host isolation (FR-10),
        rotate the refresh token within its family, detect replay attacks, verify token_version,
        and return fresh session credentials.
        """
        if not raw_refresh_token or not raw_refresh_token.strip():
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Missing refresh token",
            )

        token_hash = hash_refresh_token(raw_refresh_token)
        rt = db.query(RefreshToken).filter(RefreshToken.token_hash == token_hash).first()
        if rt is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid refresh token",
            )

        now = _utc_now()
        if rt.revoked_at is not None:
            # Theft / replay detection: revoke the entire token family immediately
            db.query(RefreshToken).filter(
                RefreshToken.family_id == rt.family_id,
                RefreshToken.revoked_at.is_(None),
            ).update({RefreshToken.revoked_at: now}, synchronize_session=False)
            db.commit()
            logger.warning(
                "refresh_token_replay_detected",
                family_id=str(rt.family_id),
                user_type=rt.user_type,
                user_id=str(rt.user_id),
            )
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Refresh token has been revoked. Please log in again.",
            )

        if _ensure_utc(rt.expires_at) <= now:
            rt.revoked_at = now
            db.commit()
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Refresh token expired. Please log in again.",
            )

        # Enforce (scope, tenant_id) <-> host isolation (FR-10 / AC #13)
        scope_mismatch = False
        if rt.scope == "owner_portal" and rt.user_type != "doctor":
            scope_mismatch = True
        elif host_ctx is not None and host_ctx.is_proxied:
            if host_ctx.is_apex:
                if rt.scope != "owner_portal" or rt.user_type != "doctor":
                    scope_mismatch = True
            elif host_ctx.is_subdomain:
                if (
                    rt.scope != "tenant"
                    or host_ctx.tenant is None
                    or rt.tenant_id != host_ctx.tenant.id
                    or host_ctx.tenant.status != "active"
                ):
                    scope_mismatch = True
            else:
                scope_mismatch = True

        if scope_mismatch:
            db.query(RefreshToken).filter(
                RefreshToken.family_id == rt.family_id,
                RefreshToken.revoked_at.is_(None),
            ).update({RefreshToken.revoked_at: now}, synchronize_session=False)
            record_audit_event(
                db,
                tenant_id=rt.tenant_id,
                actor_type=rt.user_type if rt.user_type in ("doctor", "staff") else "system",
                actor_id=rt.user_id,
                action="refresh_scope_mismatch_revoked",
                request=request,
                metadata={
                    "token_scope": rt.scope,
                    "host": host_ctx.hostname if host_ctx else None,
                },
            )
            db.commit()
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Session does not belong to this clinic.",
            )

        if rt.user_type == "doctor":
            doctor = (
                db.query(Doctor)
                .options(joinedload(Doctor.tenant))
                .filter(Doctor.id == rt.user_id)
                .first()
            )
            if doctor is None or not doctor.is_active:
                db.query(RefreshToken).filter(
                    RefreshToken.family_id == rt.family_id,
                    RefreshToken.revoked_at.is_(None),
                ).update({RefreshToken.revoked_at: now}, synchronize_session=False)
                db.commit()
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Inactive user account",
                )
            if get_settings().REQUIRE_EMAIL_VERIFICATION and not doctor.email_verified:
                db.query(RefreshToken).filter(
                    RefreshToken.family_id == rt.family_id,
                    RefreshToken.revoked_at.is_(None),
                ).update({RefreshToken.revoked_at: now}, synchronize_session=False)
                db.commit()
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Email verification required. Please verify your email before logging in.",
                )
            current_tv = int(doctor.token_version or 1)
            if int(rt.token_version) != current_tv:
                db.query(RefreshToken).filter(
                    RefreshToken.family_id == rt.family_id,
                    RefreshToken.revoked_at.is_(None),
                ).update({RefreshToken.revoked_at: now}, synchronize_session=False)
                db.commit()
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Credentials have changed. Please log in again.",
                )

            tenant = _ensure_doctor_tenant(db, doctor, default_status="pending")
            if rt.scope == "tenant" and tenant.status != "active":
                db.query(RefreshToken).filter(
                    RefreshToken.family_id == rt.family_id,
                    RefreshToken.revoked_at.is_(None),
                ).update({RefreshToken.revoked_at: now}, synchronize_session=False)
                db.commit()
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Clinic workspace is currently inactive.",
                )

            updated = (
                db.query(RefreshToken)
                .filter(RefreshToken.id == rt.id, RefreshToken.revoked_at.is_(None))
                .update({RefreshToken.revoked_at: now}, synchronize_session=False)
            )
            if updated != 1:
                db.query(RefreshToken).filter(
                    RefreshToken.family_id == rt.family_id,
                    RefreshToken.revoked_at.is_(None),
                ).update({RefreshToken.revoked_at: now}, synchronize_session=False)
                db.commit()
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Refresh token has been revoked. Please log in again.",
                )

            child_row, new_raw_refresh = _issue_refresh_token(
                db=db,
                user_id=doctor.id,
                user_type="doctor",
                token_version=current_tv,
                tenant_id=rt.tenant_id,
                scope=rt.scope,
                family_id=rt.family_id,
                commit=False,
                now=now,
            )
            db.flush()
            db.query(RefreshToken).filter(RefreshToken.id == rt.id).update(
                {RefreshToken.replaced_by_id: child_row.id},
                synchronize_session=False,
            )
            db.commit()
            return _build_doctor_auth_response(
                db=db,
                doctor=doctor,
                tenant=tenant,
                scope=rt.scope,
                raw_refresh_token=new_raw_refresh,
                issue_refresh=False,
                now=now,
            )

        if rt.user_type == "staff":
            db_module.set_db_tenant_context(db, rt.tenant_id)
            staff = (
                db.query(StaffMember)
                .options(joinedload(StaffMember.doctor).joinedload(Doctor.tenant))
                .filter(StaffMember.id == rt.user_id)
                .first()
            )
            if (
                staff is None
                or not staff.can_login
                or staff.status != "active"
                or staff.doctor is None
                or not staff.doctor.is_active
                or staff.tenant_id != rt.tenant_id
            ):
                db.query(RefreshToken).filter(
                    RefreshToken.family_id == rt.family_id,
                    RefreshToken.revoked_at.is_(None),
                ).update({RefreshToken.revoked_at: now}, synchronize_session=False)
                db.commit()
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Staff portal access is disabled or revoked",
                )
            current_tv = int(staff.token_version or 1)
            if int(rt.token_version) != current_tv:
                db.query(RefreshToken).filter(
                    RefreshToken.family_id == rt.family_id,
                    RefreshToken.revoked_at.is_(None),
                ).update({RefreshToken.revoked_at: now}, synchronize_session=False)
                db.commit()
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Credentials have changed. Please log in again.",
                )

            clinic_doctor = staff.doctor
            tenant = _ensure_doctor_tenant(db, clinic_doctor, default_status="active")
            if tenant.status != "active":
                db.query(RefreshToken).filter(
                    RefreshToken.family_id == rt.family_id,
                    RefreshToken.revoked_at.is_(None),
                ).update({RefreshToken.revoked_at: now}, synchronize_session=False)
                db.commit()
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Clinic workspace is currently inactive.",
                )

            updated = (
                db.query(RefreshToken)
                .filter(RefreshToken.id == rt.id, RefreshToken.revoked_at.is_(None))
                .update({RefreshToken.revoked_at: now}, synchronize_session=False)
            )
            if updated != 1:
                db.query(RefreshToken).filter(
                    RefreshToken.family_id == rt.family_id,
                    RefreshToken.revoked_at.is_(None),
                ).update({RefreshToken.revoked_at: now}, synchronize_session=False)
                db.commit()
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Refresh token has been revoked. Please log in again.",
                )

            child_row, new_raw_refresh = _issue_refresh_token(
                db=db,
                user_id=staff.id,
                user_type="staff",
                token_version=current_tv,
                tenant_id=rt.tenant_id,
                scope="tenant",
                family_id=rt.family_id,
                commit=False,
                now=now,
            )
            db.flush()
            db.query(RefreshToken).filter(RefreshToken.id == rt.id).update(
                {RefreshToken.replaced_by_id: child_row.id},
                synchronize_session=False,
            )
            db.commit()
            return _build_staff_auth_response(
                db=db,
                staff=staff,
                clinic_doctor=clinic_doctor,
                tenant=tenant,
                raw_refresh_token=new_raw_refresh,
                issue_refresh=False,
                now=now,
            )

        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid refresh token",
        )

    @staticmethod
    def logout_session(
        db: Session,
        raw_refresh_token: Optional[str],
        raw_access_token: Optional[str] = None,
        request: Optional[Request] = None,
    ) -> None:
        """
        Logout handler (FR-11):
        - Owner logout ('Log out everywhere'): revokes ALL refresh token rows across both
          `owner_portal` and `tenant` scopes AND atomically increments `doctor.token_version`.
        - Staff logout: revokes the staff member's tenant refresh family.
        """
        now = _utc_now()
        user_type: Optional[str] = None
        user_id: Optional[uuid.UUID] = None
        family_id: Optional[uuid.UUID] = None
        tenant_id: Optional[uuid.UUID] = None

        if raw_refresh_token and raw_refresh_token.strip():
            token_hash = hash_refresh_token(raw_refresh_token)
            rt = db.query(RefreshToken).filter(RefreshToken.token_hash == token_hash).first()
            if rt is not None:
                user_type = rt.user_type
                user_id = rt.user_id
                family_id = rt.family_id
                tenant_id = rt.tenant_id

        if user_id is None and raw_access_token and raw_access_token.strip():
            try:
                payload = decode_access_token(raw_access_token.strip())
                sub_str = payload.get("sub")
                ut = payload.get("user_type", "doctor")
                raw_tid = payload.get("tenant_id")
                if sub_str and ut in ("doctor", "staff"):
                    user_id = uuid.UUID(str(sub_str))
                    user_type = ut
                    if raw_tid:
                        tenant_id = uuid.UUID(str(raw_tid))
            except (jwt.PyJWTError, ValueError, TypeError):
                pass

        if user_id is None or user_type is None:
            return

        if user_type == "doctor":
            revoke_user_refresh_tokens(db, "doctor", user_id, now=now)
            db.query(Doctor).filter(Doctor.id == user_id).update(
                {Doctor.token_version: Doctor.token_version + 1},
                synchronize_session=False,
            )
            if tenant_id is None:
                tenant_id = db.query(Tenant.id).filter(Tenant.doctor_id == user_id).scalar()
            if tenant_id is not None:
                record_audit_event(
                    db,
                    tenant_id=tenant_id,
                    actor_type="doctor",
                    actor_id=user_id,
                    action="logout",
                    request=request,
                    metadata={"everywhere": True},
                )
            db.commit()
            return

        if user_type == "staff":
            if tenant_id is not None:
                db_module.set_db_tenant_context(db, tenant_id)
            if family_id is not None:
                db.query(RefreshToken).filter(
                    RefreshToken.family_id == family_id,
                    RefreshToken.revoked_at.is_(None),
                ).update({RefreshToken.revoked_at: now}, synchronize_session=False)
            else:
                revoke_user_refresh_tokens(db, "staff", user_id, now=now)
            if tenant_id is None:
                tenant_id = db.query(StaffMember.tenant_id).filter(StaffMember.id == user_id).scalar()
            if tenant_id is not None:
                record_audit_event(
                    db,
                    tenant_id=tenant_id,
                    actor_type="staff",
                    actor_id=user_id,
                    action="logout",
                    request=request,
                )
            db.commit()


auth_service = AuthService()
