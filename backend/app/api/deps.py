import uuid
from typing import Optional
from fastapi import Depends, HTTPException, status, Request
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
import jwt
import structlog
from sqlalchemy.orm import Session, joinedload

from app.core.config import get_settings
from app.core.csrf import validate_cookie_csrf
from app.core.database import get_db
from app.core.security import decode_access_token
from app.models.doctor import Doctor
from app.models.staff import StaffMember
from app.models.tenant import Tenant

# HTTP Bearer token extractor (auto_error=False allows HttpOnly cookie fallback)
security_scheme = HTTPBearer(auto_error=False)


def get_current_doctor(
    request: Request,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security_scheme),
    db: Session = Depends(get_db),
) -> Doctor:
    """
    Dependency that extracts the JWT token from Authorization: Bearer or HttpOnly cookie,
    validates the token, and returns the active Doctor for the tenant context.
    If a staff member is authenticated, returns their clinic Doctor with
    _current_staff attached so multi-tenant operations scoped to doctor.id work seamlessly.
    """
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    bearer_token = credentials.credentials if credentials and credentials.credentials else None
    cookie_token = request.cookies.get(get_settings().ACCESS_COOKIE_NAME) if not bearer_token else None
    token = bearer_token or cookie_token
    if not token:
        raise credentials_exception
    if cookie_token and request.method.upper() in {"POST", "PUT", "PATCH", "DELETE"}:
        validate_cookie_csrf(request)
    
    try:
        payload = decode_access_token(token)
        sub_str: str = payload.get("sub")
        if sub_str is None:
            raise credentials_exception
        user_id = uuid.UUID(sub_str)
        user_type: str = payload.get("user_type", "doctor")
        if user_type not in ("doctor", "staff"):
            raise credentials_exception
    except (jwt.PyJWTError, ValueError, TypeError):
        raise credentials_exception

    # Handle Staff Member authentication
    if user_type == "staff":
        staff = (
            db.query(StaffMember)
            .options(joinedload(StaffMember.doctor).joinedload(Doctor.tenant))
            .filter(StaffMember.id == user_id)
            .first()
        )
        if staff is None or not staff.can_login:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Staff portal access is disabled or revoked",
                headers={"WWW-Authenticate": "Bearer"},
            )
        if staff.status != "active":
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Staff account is inactive or suspended",
                headers={"WWW-Authenticate": "Bearer"},
            )

        jwt_token_version = payload.get("token_version")
        if (
            isinstance(jwt_token_version, bool)
            or not isinstance(jwt_token_version, int)
            or jwt_token_version is None or staff.token_version != jwt_token_version
        ):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Credentials have changed. Please log in again.",
                headers={"WWW-Authenticate": "Bearer"},
            )

        doctor = staff.doctor
        if doctor is None or not doctor.is_active:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Clinic account is inactive",
                headers={"WWW-Authenticate": "Bearer"},
            )

        request.state.actor_type = "staff"
        request.state.actor_id = str(staff.id)
        request.state.actor_role = staff.role
        request.state.tenant_doctor_id = str(doctor.id)
        structlog.contextvars.bind_contextvars(
            actor_type="staff",
            actor_id=str(staff.id),
            actor_role=staff.role,
            tenant_doctor_id=str(doctor.id),
        )

        if staff.must_change_password:
            path = request.url.path.rstrip("/")
            allowed_paths = {
                "/api/v1/auth/change-password",
                "/api/v1/auth/me",
                "/api/v1/auth/logout",
            }
            if path not in allowed_paths:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Password change required. You must change your password before accessing the clinic portal.",
                )

        doctor._current_staff = staff
        doctor._is_staff = True
        doctor._staff_id = staff.id
        return doctor

    # Handle Doctor Owner authentication
    doctor = (
        db.query(Doctor)
        .options(joinedload(Doctor.tenant))
        .filter(Doctor.id == user_id)
        .first()
    )
    if doctor is None:
        raise credentials_exception
    if not doctor.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Inactive user account",
            headers={"WWW-Authenticate": "Bearer"},
        )

    jwt_token_version = payload.get("token_version")
    if (
        isinstance(jwt_token_version, bool)
        or not isinstance(jwt_token_version, int)
        or int(doctor.token_version or 1) != jwt_token_version
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Credentials have changed. Please log in again.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    request.state.actor_type = "doctor"
    request.state.actor_id = str(doctor.id)
    request.state.actor_role = "Clinic Admin"
    request.state.tenant_doctor_id = str(doctor.id)
    structlog.contextvars.bind_contextvars(
        actor_type="doctor",
        actor_id=str(doctor.id),
        actor_role="Clinic Admin",
        tenant_doctor_id=str(doctor.id),
    )

    doctor._current_staff = None
    doctor._is_staff = False
    return doctor


def require_doctor_owner(
    current_doctor: Doctor = Depends(get_current_doctor),
) -> Doctor:
    """
    Dependency that guarantees only the Clinic Administrator (owner account) can perform
    the action (e.g., managing clinic roster, issuing credentials, financial administration).
    """
    if getattr(current_doctor, "_is_staff", False):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access restricted to clinic administrator only",
        )
    return current_doctor


def is_staff_doctor(doctor: Doctor) -> bool:
    """
    Returns True if the authenticated user is an employed clinic doctor (Staff Doctor).
    Employed doctors have clinical privileges (consultations, view own bookings, mark completed)
    but cannot manage clinic appointments, reschedule other doctors, or book appointments.
    Uses the canonical is_doctor_role classifier across all medical specialties.
    """
    staff = getattr(doctor, "_current_staff", None)
    if not staff:
        return False
    return staff.is_doctor


def get_active_tenant_by_slug(slug: str, db: Session = Depends(get_db)) -> Tenant:
    """
    Dependency & helper that fetches an active Tenant by its slug and validates
    that an associated doctor practice exists, raising a 404 if not found.
    Eagerly loads the associated doctor to eliminate lazy-load N+1 queries.
    """
    tenant = (
        db.query(Tenant)
        .options(joinedload(Tenant.doctor))
        .filter(Tenant.slug == slug.lower(), Tenant.status == "active")
        .first()
    )
    if not tenant or not tenant.doctor:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Doctor practice with link '{slug}' was not found.",
        )
    return tenant
