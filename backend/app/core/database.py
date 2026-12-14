import uuid
from contextlib import contextmanager
from typing import Generator, Optional, Set
from sqlalchemy import create_engine, func, text
from sqlalchemy.orm import sessionmaker, Session
from app.core.config import get_settings

from app.models.base import Base
import app.models  # noqa: F401 — Ensure all models are registered

settings = get_settings()

is_sqlite = settings.DATABASE_URL.startswith("sqlite")
connect_args = (
    {"check_same_thread": False}
    if is_sqlite
    else {"connect_timeout": settings.DB_CONNECT_TIMEOUT}
)

engine_kwargs = {
    "pool_pre_ping": True,
    "pool_recycle": 300,
    "connect_args": connect_args,
}
if settings.DATABASE_URL != "sqlite:///:memory:":
    engine_kwargs.update(
        {
            "pool_size": settings.DB_POOL_SIZE,
            "max_overflow": settings.DB_MAX_OVERFLOW,
            "pool_timeout": settings.DB_POOL_TIMEOUT,
        }
    )

engine = create_engine(settings.DATABASE_URL, **engine_kwargs)

SessionLocal = sessionmaker(
    autocommit=False,
    autoflush=False,
    bind=engine,
)


def init_db() -> None:
    """Create all registered database tables (for local development/testing)."""
    Base.metadata.create_all(bind=engine)


def create_session_with_retry() -> Session:
    """
    Create a database session.
    Connection liveness is checked on pool checkout via engine `pool_pre_ping=True`.
    """
    return SessionLocal()


def get_db() -> Generator[Session, None, None]:
    """Dependency that provides a database session, rolls back on error, and ensures closure."""
    db = create_session_with_retry()
    try:
        yield db
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


@contextmanager
def transactional(db: Session) -> Generator[Session, None, None]:
    """
    Context manager for explicit atomic database transactions.
    Commits on clean exit and rolls back immediately on any exception.
    """
    try:
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise


def set_db_tenant_context(db: Session, tenant_id: Optional[uuid.UUID]) -> None:
    """
    Bind transaction-local PostgreSQL RLS tenant context (`app.tenant_id`).
    No-op on non-PostgreSQL dialects (e.g. SQLite unit tests).
    Uses `is_local=true` so connection-pool checkout/return can never leak tenant context.
    """
    if tenant_id is None:
        return
    bind = db.get_bind()
    if bind is not None and bind.dialect.name == "postgresql":
        db.execute(
            text("SELECT set_config('app.tenant_id', :tid, true)"),
            {"tid": str(tenant_id)},
        )


def staff_login_email_exists(
    db: Session,
    email: str,
    exclude_staff_id: Optional[uuid.UUID] = None,
) -> bool:
    """
    Check across all tenants whether `email` is already used by a login-enabled StaffMember.

    On PostgreSQL, delegates to the narrow SECURITY DEFINER function
    `public.rls_staff_login_email_exists` so apex registration/OAuth and staff creation
    enforce Issue #36 and global email uniqueness even under FORCE ROW LEVEL SECURITY
    with a NOBYPASSRLS database role.
    """
    norm_email = (email or "").strip().lower()
    if not norm_email:
        return False

    bind = db.get_bind()
    if bind is not None and bind.dialect.name == "postgresql":
        exists = db.execute(
            text(
                "SELECT public.rls_staff_login_email_exists("
                ":email, CAST(:exclude_id AS uuid))"
            ),
            {
                "email": norm_email,
                "exclude_id": str(exclude_staff_id) if exclude_staff_id is not None else None,
            },
        ).scalar()
        return bool(exists)

    from app.models.staff import StaffMember

    query = db.query(StaffMember.id).filter(
        func.lower(StaffMember.email) == norm_email,
        StaffMember.can_login.is_(True),
    )
    if exclude_staff_id is not None:
        query = query.filter(StaffMember.id != exclude_staff_id)
    return query.first() is not None


def get_conflicting_staff_usernames_for_host(
    db: Session,
    exclude_tenant_id: uuid.UUID,
    host: str,
) -> Set[str]:
    """
    Return lowercased staff usernames belonging to other tenants on `@host`.

    On PostgreSQL, delegates to `public.rls_conflicting_staff_usernames` so slug
    renaming detects cross-tenant username collisions under FORCE ROW LEVEL SECURITY.
    """
    norm_host = (host or "").strip().lower()
    if not norm_host:
        return set()

    bind = db.get_bind()
    if bind is not None and bind.dialect.name == "postgresql":
        rows = db.execute(
            text(
                "SELECT username FROM public.rls_conflicting_staff_usernames("
                "CAST(:exclude_tid AS uuid), :host)"
            ),
            {
                "exclude_tid": str(exclude_tenant_id),
                "host": norm_host,
            },
        ).fetchall()
        return {row[0] for row in rows if row[0]}

    from app.models.staff import StaffMember

    rows = (
        db.query(func.lower(StaffMember.username))
        .filter(
            StaffMember.tenant_id != exclude_tenant_id,
            StaffMember.username.isnot(None),
        )
        .all()
    )
    return {
        row[0]
        for row in rows
        if row[0] and "@" in row[0] and row[0].split("@", 1)[1] == norm_host
    }

