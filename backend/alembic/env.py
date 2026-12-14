import logging
import os
import sys
from logging.config import fileConfig

import sqlalchemy
from sqlalchemy import pool, text
from alembic import context

# Add backend root to sys.path
sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))

from app.core.db_roles import (
    escape_alembic_config_url,
    is_neon_pooler_url,
    resolve_migration_database_url,
)
from app.models import Base

alembic_logger = logging.getLogger("alembic.env")

# this is the Alembic Config object, which provides
# access to the values within the .ini file in use.
config = context.config

# Interpret the config file for Python logging.
# This line sets up loggers basically.
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

# Set database URL dynamically using 5-tier precedence (configured_url > env > settings)
database_url = resolve_migration_database_url(
    configured_url=config.get_main_option("sqlalchemy.url"),
)
config.set_main_option("sqlalchemy.url", escape_alembic_config_url(database_url))

target_metadata = Base.metadata


def run_migrations_offline() -> None:
    """Run migrations in 'offline' mode.

    This configures the context with just a URL
    and not an Engine, though an Engine is acceptable
    here as well.  By skipping the Engine creation
    we don't even need a DBAPI to be available.

    Calls to context.execute() here emit the given string to the
    script output.
    """
    url = config.get_main_option("sqlalchemy.url")
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        render_as_batch=True,
    )

    with context.begin_transaction():
        context.run_migrations()


def _is_insufficient_privilege_error(exc: Exception) -> bool:
    """Return True when a DB exception represents PostgreSQL SQLSTATE 42501."""
    orig = getattr(exc, "orig", exc)
    code = getattr(orig, "pgcode", None) or getattr(orig, "sqlstate", None)
    if code == "42501":
        return True
    if "insufficientprivilege" in type(orig).__name__.lower():
        return True
    return "must be owner of table alembic_version" in str(exc).lower()


def run_migrations_online() -> None:
    """Run migrations in 'online' mode.

    In this scenario we need to create an Engine
    and associate a connection with the context.
    """
    resolved_url = config.get_main_option("sqlalchemy.url") or database_url
    connectable = sqlalchemy.engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )

    with connectable.connect() as connection:
        if connection.dialect.name == "postgresql":
            if is_neon_pooler_url(resolved_url):
                alembic_logger.warning(
                    "Running Alembic migrations against a Neon '-pooler.' endpoint is discouraged; "
                    "set MIGRATION_DATABASE_URL to the direct (non-pooler) database URL."
                )
            try:
                connection.execute(
                    text(
                        "CREATE TABLE IF NOT EXISTS alembic_version ("
                        "version_num VARCHAR(128) NOT NULL, "
                        "CONSTRAINT alembic_version_pkc PRIMARY KEY (version_num))"
                    )
                )
                connection.execute(
                    text("ALTER TABLE alembic_version ALTER COLUMN version_num TYPE VARCHAR(128)")
                )
                connection.commit()
            except Exception as exc:
                if _is_insufficient_privilege_error(exc):
                    try:
                        connection.rollback()
                    except Exception:
                        pass
                    raise RuntimeError(
                        "Insufficient PostgreSQL privileges to create or alter 'alembic_version'. "
                        "Set MIGRATION_DATABASE_URL to the direct owner/migration role (e.g. 'neondb_owner') "
                        "when running Alembic, and set RUN_MIGRATIONS_ON_STARTUP=false on runtime app containers."
                    ) from exc
                raise

        context.configure(
            connection=connection,
            target_metadata=target_metadata,
            render_as_batch=True,
        )

        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
