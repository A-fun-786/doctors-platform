"""Database role separation, migration URL precedence, and runtime RLS verification helpers."""

from __future__ import annotations

import os
from typing import Any, Mapping, Optional

from sqlalchemy import text
from sqlalchemy.engine import Engine
from sqlalchemy.engine.url import make_url

from app.core.logging import get_logger

logger = get_logger("db_roles")


def escape_alembic_config_url(url: str) -> str:
    """Escape '%' characters for Alembic's configparser-backed set_main_option()."""
    if not url:
        return ""
    return url.replace("%", "%%")


def resolve_migration_database_url(
    configured_url: Optional[str] = None,
    env: Optional[Mapping[str, str]] = None,
    settings_obj: Optional[Any] = None,
) -> str:
    """
    Resolve the database URL for Alembic migrations with deterministic 5-tier precedence:
      1. Explicit programmatic `configured_url` (e.g., `config.get_main_option("sqlalchemy.url")`)
      2. `env["MIGRATION_DATABASE_URL"]` (trimmed, non-empty)
      3. `env["DATABASE_URL"]` (trimmed, non-empty; preserves explicit CLI overrides)
      4. `settings.MIGRATION_DATABASE_URL` (trimmed, non-empty)
      5. `settings.DATABASE_URL` (default fallback)
    """
    if configured_url and configured_url.strip():
        return configured_url.strip()

    environ = os.environ if env is None else env

    env_migration_url = (environ.get("MIGRATION_DATABASE_URL") or "").strip()
    if env_migration_url:
        return env_migration_url

    env_database_url = (environ.get("DATABASE_URL") or "").strip()
    if env_database_url:
        return env_database_url

    if settings_obj is None:
        from app.core.config import get_settings

        settings_obj = get_settings()

    settings_migration_url = (getattr(settings_obj, "MIGRATION_DATABASE_URL", None) or "").strip()
    if settings_migration_url:
        return settings_migration_url

    settings_database_url = (getattr(settings_obj, "DATABASE_URL", None) or "").strip()
    if settings_database_url:
        return settings_database_url

    raise ValueError("No migration or runtime database URL is configured.")


def is_neon_pooler_url(url: Optional[str]) -> bool:
    """Return True if the URL host targets a Neon PgBouncer `-pooler.` endpoint."""
    cleaned = (url or "").strip()
    if not cleaned:
        return False
    try:
        parsed = make_url(cleaned)
    except Exception:
        return False
    host = (parsed.host or "").lower()
    return "-pooler." in host


def extract_db_username(url: Optional[str]) -> Optional[str]:
    """Safely extract the decoded database username from a SQLAlchemy URL."""
    cleaned = (url or "").strip()
    if not cleaned:
        return None
    try:
        parsed = make_url(cleaned)
    except Exception:
        return None
    username = parsed.username
    return username if username else None


def validate_postgres_url(url: Optional[str], *, field_name: str) -> str:
    """
    Validate that `url` is a well-formed PostgreSQL SQLAlchemy URL.

    Rejects SQLite (case-insensitive), non-PostgreSQL schemes (including malformed
    prefixes like `postgresql_invalid://`), and URLs missing both host and database.
    """
    cleaned = (url or "").strip()
    if not cleaned:
        raise ValueError(
            f"{field_name} must be a valid PostgreSQL URL in production or staging."
        )
    try:
        parsed = make_url(cleaned)
    except Exception as exc:
        raise ValueError(
            f"{field_name} must be a valid PostgreSQL URL in production or staging."
        ) from exc

    backend = parsed.get_backend_name().lower()
    if backend == "sqlite":
        raise ValueError(
            f"SQLite is not supported for {field_name} in production or staging. "
            f"Use a PostgreSQL {field_name}."
        )
    if backend not in {"postgresql", "postgres"}:
        raise ValueError(
            f"{field_name} must be a valid PostgreSQL URL in production or staging "
            f"(got scheme '{parsed.drivername}')."
        )
    if not parsed.host and not parsed.database:
        raise ValueError(
            f"{field_name} must be a valid PostgreSQL URL with a host or database name "
            "in production or staging."
        )
    return cleaned


def verify_runtime_rls_role(
    engine: Engine,
    *,
    allow_bypass: bool = False,
) -> Optional[dict[str, Any]]:
    """
    Fail-closed guard verifying the runtime PostgreSQL role does not bypass RLS.

    No-op on non-PostgreSQL dialects (returns None). On PostgreSQL, inspects
    `pg_roles` for `current_user`: if `rolsuper` or `rolbypassrls` is True,
    raises `RuntimeError` unless `allow_bypass=True` (in which case it logs a
    CRITICAL warning event `runtime_db_role_bypasses_rls`).
    """
    if engine.dialect.name != "postgresql":
        return None

    with engine.connect() as conn:
        row = conn.execute(
            text(
                "SELECT current_user, r.rolsuper, r.rolbypassrls "
                "FROM pg_roles AS r "
                "WHERE r.rolname = current_user"
            )
        ).fetchone()

    if row is None:
        raise RuntimeError(
            "Unable to verify PostgreSQL runtime role privileges for current_user."
        )

    role_name = str(row[0])
    is_super = bool(row[1])
    is_bypass_rls = bool(row[2])
    bypasses_rls = is_super or is_bypass_rls

    role_info: dict[str, Any] = {
        "role": role_name,
        "rolsuper": is_super,
        "rolbypassrls": is_bypass_rls,
        "bypasses_rls": bypasses_rls,
        "allow_bypass": allow_bypass,
    }

    if bypasses_rls:
        if allow_bypass:
            logger.critical(
                "runtime_db_role_bypasses_rls",
                role=role_name,
                rolsuper=is_super,
                rolbypassrls=is_bypass_rls,
                message=(
                    f"Runtime database role '{role_name}' has rolsuper={is_super} or "
                    f"rolbypassrls={is_bypass_rls}, which silently disables PostgreSQL RLS. "
                    "Allowed only because ALLOW_BYPASSRLS_RUNTIME_ROLE=true; unset immediately after cutover."
                ),
            )
            return role_info

        raise RuntimeError(
            f"Runtime database role '{role_name}' has rolsuper={is_super}, "
            f"rolbypassrls={is_bypass_rls}, which bypasses PostgreSQL Row-Level Security (RLS). "
            "Configure DATABASE_URL to use a NOBYPASSRLS/NOSUPERUSER role (such as 'app_user') "
            "or set ALLOW_BYPASSRLS_RUNTIME_ROLE=true temporarily during staged cutover."
        )

    logger.info(
        "runtime_rls_role_verified",
        role=role_name,
        rolsuper=is_super,
        rolbypassrls=is_bypass_rls,
    )
    return role_info
