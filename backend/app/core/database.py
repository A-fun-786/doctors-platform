from contextlib import contextmanager
from typing import Generator
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker, Session
from sqlalchemy.exc import OperationalError
from tenacity import retry, stop_after_attempt, wait_exponential, retry_if_exception_type
from app.core.config import get_settings

from app.models.base import Base
import app.models  # noqa: F401 — Ensure all models are registered

settings = get_settings()

connect_args = {"check_same_thread": False} if settings.DATABASE_URL.startswith("sqlite") else {}

engine = create_engine(
    settings.DATABASE_URL,
    pool_pre_ping=True,
    pool_size=settings.DB_POOL_SIZE,
    max_overflow=settings.DB_MAX_OVERFLOW,
    pool_recycle=300,
    connect_args=connect_args,
)

SessionLocal = sessionmaker(
    autocommit=False,
    autoflush=False,
    bind=engine,
)


def init_db() -> None:
    """Create all registered database tables (for local development/testing)."""
    Base.metadata.create_all(bind=engine)


@retry(
    reraise=True,
    stop=stop_after_attempt(3),
    wait=wait_exponential(multiplier=0.1, min=0.1, max=1.0),
    retry=retry_if_exception_type(OperationalError),
)
def create_session_with_retry() -> Session:
    """Create a database session (connection health is verified on checkout via pool_pre_ping=True)."""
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

