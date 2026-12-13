import uuid
from contextlib import contextmanager
from typing import Generator
from sqlalchemy import create_engine, text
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


def set_db_tenant_context(db: Session, tenant_id: uuid.UUID) -> None:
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

