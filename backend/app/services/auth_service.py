import copy
import re
import uuid
from datetime import datetime, timezone
from types import SimpleNamespace
from typing import Optional
from fastapi import HTTPException, status
from limits import parse as parse_rate_limit
from sqlalchemy import func, or_
from sqlalchemy.orm import Session, joinedload

from app.core.config import get_settings
from app.core.logging import get_logger
from app.core.rate_limit import limiter
from app.core.security import (
    verify_google_token,
    create_access_token,
    hash_password,
    verify_password,
    needs_rehash,
    verify_staff_reset_code,
)
from app.models.doctor import Doctor
from app.models.staff import StaffMember
from app.models.tenant import Tenant
from app.schemas.auth import (
    AuthResponse,
    DoctorResponse,
    StaffCodeResetResponse,
    TenantResponse,
    USERNAME_REGEX,
    validate_email_id,
    validate_strong_password,
)
from app.schemas.schedule import DEFAULT_DOCTOR_WORKING_HOURS

logger = get_logger("auth")
_SIX_DIGIT_CODE_RE = re.compile(r"[0-9]{6}")
_DUMMY_STAFF = SimpleNamespace(id=uuid.UUID(int=0), token_version=0)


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
    def authenticate_google(db: Session, credential: str) -> AuthResponse:
        """
        Authenticate or register a doctor via Google ID Token.
        Atomically provisions Doctor and Tenant records on initial registration.
        """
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
            
        email = email.lower().strip()
        full_name = id_info.get("name") or email.split("@")[0].capitalize()
        provider_id = id_info.get("sub")
        avatar_url = id_info.get("picture")

        # Find existing doctor by email (case-insensitive)
        doctor = db.query(Doctor).filter(func.lower(Doctor.email) == email.lower()).first()

        if doctor:
            # Check account active
            if not doctor.is_active:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Inactive user account",
                )
            
            # Update provider info if missing
            updated = False
            if not doctor.provider_id and provider_id:
                doctor.provider_id = provider_id
                updated = True
            if avatar_url and doctor.avatar_url != avatar_url:
                doctor.avatar_url = avatar_url
                updated = True
            if updated:
                db.commit()
                db.refresh(doctor)

            tenant = doctor.tenant
            if not tenant:
                # In case a doctor somehow exists without a tenant, create one atomically
                slug = generate_unique_tenant_slug(db, doctor.full_name)
                tenant = Tenant(doctor_id=doctor.id, slug=slug, status="active")
                db.add(tenant)
                db.commit()
                db.refresh(tenant)
        else:
            # Guard against shadowing existing login-enabled staff email (Issue #36)
            conflicting_staff = db.query(StaffMember).filter(
                func.lower(StaffMember.email) == email.lower(),
                StaffMember.can_login.is_(True),
            ).first()
            if conflicting_staff:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="This Google account is registered as a clinic staff member. Please sign in via the Staff portal using your clinic User ID and password.",
                )

            # Atomic creation of Doctor and Tenant
            try:
                doctor = Doctor(
                    email=email,
                    full_name=full_name,
                    avatar_url=avatar_url,
                    auth_provider="google",
                    provider_id=provider_id,
                    working_hours=copy.deepcopy(DEFAULT_DOCTOR_WORKING_HOURS),
                    is_active=True,
                )
                db.add(doctor)
                db.flush()  # Populates doctor.id for the foreign key

                slug = generate_unique_tenant_slug(db, doctor.full_name)
                tenant = Tenant(
                    doctor_id=doctor.id,
                    slug=slug,
                    status="active",
                )
                db.add(tenant)
                db.commit()
                db.refresh(doctor)
                db.refresh(tenant)
            except Exception as exc:
                db.rollback()
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail=f"Failed to provision doctor account: {str(exc)}",
                )

        # Generate Platform JWT Access Token
        access_token = create_access_token(subject=str(doctor.id))

        return AuthResponse(
            access_token=access_token,
            token_type="bearer",
            doctor=DoctorResponse.model_validate(doctor),
            tenant=TenantResponse.model_validate(doctor.tenant or tenant),
        )

    @staticmethod
    def register_email(
        db: Session,
        email: str,
        password: str,
        full_name: Optional[str] = None,
        phone: Optional[str] = None,
    ) -> AuthResponse:
        """
        Register a doctor using email and password.
        Atomically creates Doctor and Tenant records.
        """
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
        if not password or len(password) < 6:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Password must be at least 6 characters long",
            )

        # Check for existing doctor (case-insensitive)
        existing_doctor = db.query(Doctor).filter(func.lower(Doctor.email) == email.lower()).first()
        if existing_doctor:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="An account with this email already exists",
            )

        # Guard against shadowing existing login-enabled staff email (Issue #36)
        conflicting_staff = db.query(StaffMember).filter(
            func.lower(StaffMember.email) == email.lower(),
            StaffMember.can_login.is_(True),
        ).first()
        if conflicting_staff:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="An account with this email address already exists as a clinic staff member. Please sign in via the Staff portal or contact your clinic administrator.",
            )

        # Derive clean doctor name if not provided
        if not full_name or not full_name.strip():
            user_part = email.split("@")[0].replace(".", " ").replace("-", " ").replace("_", " ")
            full_name = f"Dr. {user_part.title()}"
        else:
            full_name = full_name.strip()

        hashed_pw = hash_password(password)

        try:
            doctor = Doctor(
                email=email,
                full_name=full_name,
                phone=phone,
                auth_provider="email",
                hashed_password=hashed_pw,
                working_hours=copy.deepcopy(DEFAULT_DOCTOR_WORKING_HOURS),
                is_active=True,
            )
            db.add(doctor)
            db.flush()

            slug = generate_unique_tenant_slug(db, doctor.full_name)
            tenant = Tenant(
                doctor_id=doctor.id,
                slug=slug,
                status="active",
            )
            db.add(tenant)
            db.commit()
            db.refresh(doctor)
            db.refresh(tenant)
        except Exception as exc:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=f"Failed to register doctor account: {str(exc)}",
            )

        access_token = create_access_token(subject=str(doctor.id))

        return AuthResponse(
            access_token=access_token,
            token_type="bearer",
            doctor=DoctorResponse.model_validate(doctor),
            tenant=TenantResponse.model_validate(tenant),
        )

    @staticmethod
    def _create_staff_auth_session(
        db: Session,
        staff: StaffMember,
        password: str,
    ) -> AuthResponse:
        """
        Verify staff password and issue a scoped AuthResponse and JWT access token.
        Encapsulates staff authentication logic to adhere to DRY and SRP.
        """
        if staff.status != "active":
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Staff account is inactive. Please contact your clinic administrator.",
            )

        if not staff.hashed_password or not verify_password(password, staff.hashed_password):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid User ID or password",
            )

        clinic_doctor = staff.doctor or db.query(Doctor).filter(Doctor.id == staff.doctor_id).first()
        if not clinic_doctor or not clinic_doctor.is_active:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Clinic account is inactive",
            )

        if needs_rehash(staff.hashed_password):
            staff.hashed_password = hash_password(password)

        staff.last_login_at = datetime.now(timezone.utc)
        db.commit()

        tenant = clinic_doctor.tenant
        if not tenant:
            slug = generate_unique_tenant_slug(db, clinic_doctor.full_name)
            tenant = Tenant(doctor_id=clinic_doctor.id, slug=slug, status="active")
            db.add(tenant)
            db.commit()
            db.refresh(tenant)

        access_token = create_access_token(
            subject=str(staff.id),
            claims={
                "doctor_id": str(clinic_doctor.id),
                "role": staff.role,
                "user_type": "staff",
                "staff_id": str(staff.id),
                "username": staff.username,
                "token_version": staff.token_version or 1,
            },
        )

        return AuthResponse(
            access_token=access_token,
            token_type="bearer",
            doctor=DoctorResponse(
                id=staff.id,
                full_name=staff.full_name,
                email=staff.email or f"{staff.username}@staff.clinic",
                username=staff.username,
                avatar_url=None,
                auth_provider="staff_credentials",
                onboarding_completed=True,
                role=staff.role,
                user_type="staff",
                staff_id=staff.id,
                must_change_password=staff.must_change_password,
            ),
            tenant=TenantResponse.model_validate(tenant),
        )

    @staticmethod
    def login_email(
        db: Session,
        email: str,
        password: str,
        portal_type: Optional[str] = None,
    ) -> AuthResponse:
        """
        Authenticate a doctor or staff member using email or User ID and password,
        with strict portal_type enforcement ("admin" | "staff").
        """
        if not email or not password:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Login identifier and password are required",
            )

        identifier = email.strip()
        norm_identifier = identifier.lower()

        # -------------------------------------------------------------
        # Branch 1: Staff Portal Sign-In (Direct Staff Lookup by User ID)
        # -------------------------------------------------------------
        if portal_type == "staff":
            if "@" in identifier:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Invalid User ID or password",
                )

            staff = db.query(StaffMember).filter(
                func.lower(StaffMember.username) == norm_identifier,
                StaffMember.can_login.is_(True),
            ).first()

            if not staff:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Invalid User ID or password",
                )

            return AuthService._create_staff_auth_session(db, staff, password)

        # -------------------------------------------------------------
        # Branch 2: Administrator Portal Sign-In (or Default)
        # -------------------------------------------------------------
        try:
            identifier = validate_email_id(identifier)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(exc),
            )

        doctor = db.query(Doctor).filter(func.lower(Doctor.email) == identifier.lower()).first()

        if not doctor:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid email or password",
            )

        if not doctor.is_active:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Inactive user account",
            )

        if not doctor.hashed_password:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="This account was registered using Google. Please sign in with Google or reset password.",
            )

        if not verify_password(password, doctor.hashed_password):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid email or password",
            )

        # Transparently rehash legacy PBKDF2 passwords to bcrypt on successful login
        if needs_rehash(doctor.hashed_password):
            doctor.hashed_password = hash_password(password)
            db.commit()

        tenant = doctor.tenant
        if not tenant:
            slug = generate_unique_tenant_slug(db, doctor.full_name)
            tenant = Tenant(doctor_id=doctor.id, slug=slug, status="active")
            db.add(tenant)
            db.commit()
            db.refresh(tenant)

        access_token = create_access_token(
            subject=str(doctor.id),
            claims={
                "doctor_id": str(doctor.id),
                "role": "Clinic Admin",
                "user_type": "doctor",
            },
        )

        return AuthResponse(
            access_token=access_token,
            token_type="bearer",
            doctor=DoctorResponse(
                id=doctor.id,
                full_name=doctor.full_name,
                email=doctor.email,
                avatar_url=doctor.avatar_url,
                auth_provider=doctor.auth_provider,
                onboarding_completed=doctor.onboarding_completed,
                role="Clinic Admin",
                user_type="doctor",
            ),
            tenant=TenantResponse.model_validate(tenant),
        )

    @staticmethod
    def change_password(
        db: Session,
        current_doctor: Doctor,
        new_password: str,
        current_password: Optional[str] = None,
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
        tenant = current_doctor.tenant
        if not tenant:
            slug = generate_unique_tenant_slug(db, current_doctor.full_name)
            tenant = Tenant(doctor_id=current_doctor.id, slug=slug, status="active")
            db.add(tenant)
            db.commit()
            db.refresh(tenant)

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

            staff.hashed_password = hash_password(new_password)
            staff.must_change_password = False
            staff.token_version = (staff.token_version or 1) + 1
            db.commit()
            db.refresh(staff)

            access_token = create_access_token(
                subject=str(staff.id),
                claims={
                    "doctor_id": str(current_doctor.id),
                    "role": staff.role,
                    "user_type": "staff",
                    "staff_id": str(staff.id),
                    "username": staff.username,
                    "token_version": staff.token_version,
                },
            )

            return AuthResponse(
                access_token=access_token,
                token_type="bearer",
                doctor=DoctorResponse(
                    id=staff.id,
                    full_name=staff.full_name,
                    email=staff.email or f"{staff.username}@staff.clinic",
                    username=staff.username,
                    avatar_url=None,
                    auth_provider="staff_credentials",
                    onboarding_completed=True,
                    role=staff.role,
                    user_type="staff",
                    staff_id=staff.id,
                    must_change_password=False,
                ),
                tenant=TenantResponse.model_validate(tenant),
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

            current_doctor.hashed_password = hash_password(new_password)
            db.commit()
            db.refresh(current_doctor)

            access_token = create_access_token(
                subject=str(current_doctor.id),
                claims={
                    "doctor_id": str(current_doctor.id),
                    "role": "Clinic Admin",
                    "user_type": "doctor",
                },
            )

            return AuthResponse(
                access_token=access_token,
                token_type="bearer",
                doctor=DoctorResponse(
                    id=current_doctor.id,
                    full_name=current_doctor.full_name,
                    email=current_doctor.email,
                    avatar_url=current_doctor.avatar_url,
                    auth_provider=current_doctor.auth_provider,
                    onboarding_completed=current_doctor.onboarding_completed,
                    role="Clinic Admin",
                    user_type="doctor",
                    must_change_password=False,
                ),
                tenant=TenantResponse.model_validate(tenant),
            )

    @staticmethod
    def reset_staff_password_with_code(
        db: Session,
        username: str,
        code: str,
        new_password: str,
    ) -> StaffCodeResetResponse:
        """
        Verify a 6-digit clinic-issued reset code and set or reset a staff member's password.
        Enforces per-User-ID failure lockout, uniform timing across missing/ineligible accounts,
        strong password validation, and immediate session/code revocation via token_version.
        """
        cleaned_username = (username or "").strip()
        norm_username = cleaned_username.lower()
        raw_code = code if isinstance(code, str) else ""

        # Issue #69: strictly reject '@' and invalid User ID characters with uniform generic 400
        if "@" in cleaned_username or not (3 <= len(norm_username) <= 60 and USERNAME_REGEX.match(norm_username)):
            verify_staff_reset_code(_DUMMY_STAFF, raw_code)
            logger.warning("staff_reset_password_failed", staff_id=None, success=False)
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid User ID or code",
            )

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

        staff = (
            db.query(StaffMember)
            .options(joinedload(StaffMember.doctor))
            .filter(func.lower(StaffMember.username) == norm_username)
            .first()
        )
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
        now = datetime.now(timezone.utc)
        new_hash = hash_password(new_password)
        updated_rows = (
            db.query(StaffMember)
            .filter(
                StaffMember.id == staff.id,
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
            limiter._limiter.hit(fail_limit_item, fail_key)
            logger.warning(
                "staff_reset_password_failed",
                staff_id=str(staff.id),
                success=False,
            )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid User ID or code",
            )
        db.commit()
        db.expire(staff)

        limiter._limiter.clear(fail_limit_item, fail_key)
        logger.info(
            "staff_reset_password_succeeded",
            staff_id=str(staff.id),
            success=True,
        )
        return StaffCodeResetResponse(detail="Password set. Please log in.")


auth_service = AuthService()
