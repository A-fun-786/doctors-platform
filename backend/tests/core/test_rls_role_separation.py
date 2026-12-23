"""Tests for P0-3 RLS role separation: Phase 1 (Alembic & runtime role guard) and Phase 2 (container entrypoint & config alignment)."""

from __future__ import annotations

import fnmatch
import importlib.util
import os
from pathlib import Path
import shlex
import stat
import subprocess
import sys
from types import SimpleNamespace
from unittest.mock import MagicMock

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
import psycopg
from psycopg import sql as psycopg_sql
from pydantic import ValidationError
import pytest
from sqlalchemy import create_engine
from sqlalchemy.exc import OperationalError, ProgrammingError
import yaml

from app.core.config import Settings
import app.core.db_roles as db_roles_mod
from app.core.db_roles import (
    escape_alembic_config_url,
    extract_db_username,
    is_neon_pooler_url,
    resolve_migration_database_url,
    verify_runtime_rls_role,
)
import app.main as main_mod
from app.main import app


BACKEND_DIR = Path(__file__).resolve().parents[2]
REPO_ROOT = BACKEND_DIR.parent
ENTRYPOINT_SH = BACKEND_DIR / "entrypoint.sh"


def _clear_migration_and_prod_env(monkeypatch: pytest.MonkeyPatch) -> None:
    for key in (
        "ENVIRONMENT",
        "DATABASE_URL",
        "MIGRATION_DATABASE_URL",
        "RUN_MIGRATIONS_ON_STARTUP",
        "ALLOW_BYPASSRLS_RUNTIME_ROLE",
        "ALLOW_MOCK_AUTH",
        "JWT_SECRET_KEY",
        "GOOGLE_CLIENT_ID",
        "CORS_ORIGINS",
        "EMAIL_BACKEND",
        "RESEND_API_KEY",
        "EMAIL_FROM",
        "REDIS_URL",
        "PROXY_SHARED_SECRET",
        "COOKIE_DOMAIN",
        "FRONTEND_URL",
    ):
        monkeypatch.delenv(key, raising=False)


def _base_prod_kwargs(env_name: str = "production") -> dict:
    return {
        "_env_file": None,
        "ENVIRONMENT": env_name,
        "ALLOW_MOCK_AUTH": False,
        "JWT_SECRET_KEY": "a" * 32,
        "GOOGLE_CLIENT_ID": "valid-google-client-id",
        "DATABASE_URL": "postgresql+psycopg://app_user:app_pw@ep-demo-pooler.us-east-2.aws.neon.tech:5432/neondb",
        "CORS_ORIGINS": "https://clinic.gosmartclinic.com",
        "EMAIL_BACKEND": "resend",
        "RESEND_API_KEY": "re_test_valid_key",
        "EMAIL_FROM": "noreply@gosmartclinic.com",
        "REDIS_URL": "redis://localhost:6379/0",
        "PROXY_SHARED_SECRET": "proxy-secret-min-32-chars-prod-ok",
    }


def test_resolve_migration_url_precedence_all_tiers():
    """Verify 5-tier precedence and whitespace trimming/fallthrough."""
    fake_settings = SimpleNamespace(
        MIGRATION_DATABASE_URL="  postgresql+psycopg://settings_mig:pw@direct/db  ",
        DATABASE_URL="postgresql+psycopg://settings_db:pw@pooler/db",
    )

    # Tier 1: Explicit programmatic configured_url wins over everything
    assert (
        resolve_migration_database_url(
            configured_url="  postgresql+psycopg://configured:pw@host/db  ",
            env={
                "MIGRATION_DATABASE_URL": "postgresql+psycopg://env_mig:pw@host/db",
                "DATABASE_URL": "postgresql+psycopg://env_db:pw@host/db",
            },
            settings_obj=fake_settings,
        )
        == "postgresql+psycopg://configured:pw@host/db"
    )

    # Tier 2: env MIGRATION_DATABASE_URL wins when configured_url is None/whitespace
    assert (
        resolve_migration_database_url(
            configured_url="   ",
            env={
                "MIGRATION_DATABASE_URL": "  postgresql+psycopg://env_mig:pw@host/db  ",
                "DATABASE_URL": "postgresql+psycopg://env_db:pw@host/db",
            },
            settings_obj=fake_settings,
        )
        == "postgresql+psycopg://env_mig:pw@host/db"
    )

    # Tier 3: env DATABASE_URL beats settings.MIGRATION_DATABASE_URL (preserves CLI overrides)
    assert (
        resolve_migration_database_url(
            configured_url=None,
            env={
                "MIGRATION_DATABASE_URL": "   ",
                "DATABASE_URL": "  postgresql+psycopg://cli_branch:pw@host/db  ",
            },
            settings_obj=fake_settings,
        )
        == "postgresql+psycopg://cli_branch:pw@host/db"
    )

    # Tier 4: settings.MIGRATION_DATABASE_URL wins when env vars are unset/whitespace
    assert (
        resolve_migration_database_url(
            configured_url=None,
            env={"MIGRATION_DATABASE_URL": "", "DATABASE_URL": "   "},
            settings_obj=fake_settings,
        )
        == "postgresql+psycopg://settings_mig:pw@direct/db"
    )

    # Tier 5: settings.DATABASE_URL fallback
    fallback_settings = SimpleNamespace(
        MIGRATION_DATABASE_URL="   ",
        DATABASE_URL="  postgresql+psycopg://settings_db:pw@pooler/db  ",
    )
    assert (
        resolve_migration_database_url(
            configured_url=None,
            env={},
            settings_obj=fallback_settings,
        )
        == "postgresql+psycopg://settings_db:pw@pooler/db"
    )

    # All tiers empty raises ValueError
    with pytest.raises(ValueError, match="No migration or runtime database URL"):
        resolve_migration_database_url(
            configured_url=None,
            env={},
            settings_obj=SimpleNamespace(MIGRATION_DATABASE_URL=None, DATABASE_URL=""),
        )


def test_escape_alembic_config_url_percent_encoding():
    """Verify '%' escaping preserves percent-encoded passwords in Alembic Config."""
    assert escape_alembic_config_url("") == ""

    raw_url = "postgresql+psycopg://neondb_owner:p%40ss%25word%2F1%2B2@ep-direct.neon.tech:5432/neondb"
    cfg = Config()
    cfg.set_main_option("sqlalchemy.url", escape_alembic_config_url(raw_url))
    assert cfg.get_main_option("sqlalchemy.url") == raw_url


def test_is_neon_pooler_url_and_extract_db_username():
    """Verify Neon -pooler. host detection and safe username extraction."""
    assert is_neon_pooler_url(
        "postgresql+psycopg://app_user:pw@ep-cool-leaf-123-pooler.us-east-2.aws.neon.tech:5432/neondb?sslmode=require"
    )
    assert is_neon_pooler_url(
        "postgresql+psycopg://app_user:pw@EP-COOL-LEAF-POOLER.us-east-2.aws.neon.tech/neondb"
    )
    assert not is_neon_pooler_url(
        "postgresql+psycopg://neondb_owner:pw@ep-cool-leaf-123.us-east-2.aws.neon.tech:5432/neondb"
    )
    assert not is_neon_pooler_url("postgresql+psycopg://postgres:postgres@localhost:5432/doctor_platform")
    # Must inspect host only, not username or database name
    assert not is_neon_pooler_url("postgresql+psycopg://my-pooler.user:pw@localhost:5432/db-pooler.local")
    assert not is_neon_pooler_url("sqlite:///./test.db")
    assert not is_neon_pooler_url("sqlite:///:memory:")
    assert not is_neon_pooler_url("")
    assert not is_neon_pooler_url("not-a-valid-url")

    assert (
        extract_db_username("postgresql+psycopg://app_user:p%40ss@ep-pooler.neon.tech/db")
        == "app_user"
    )
    assert (
        extract_db_username("postgres://user%2B1%40clinic:pw@localhost:5432/db")
        == "user+1@clinic"
    )
    assert extract_db_username("sqlite:///./test.db") is None
    assert extract_db_username("sqlite:///:memory:") is None
    assert extract_db_username("") is None
    assert extract_db_username("not-a-valid-url") is None


@pytest.mark.parametrize("env_name", ["staging", "production"])
def test_settings_production_migration_validation(monkeypatch: pytest.MonkeyPatch, env_name: str):
    """Validate MIGRATION_DATABASE_URL and RUN_MIGRATIONS_ON_STARTUP rules across environments."""
    _clear_migration_and_prod_env(monkeypatch)

    # Defaults in development are safe and allow RUN_MIGRATIONS_ON_STARTUP=True for local compose
    dev = Settings(_env_file=None, ENVIRONMENT="development")
    assert dev.MIGRATION_DATABASE_URL is None
    assert dev.RUN_MIGRATIONS_ON_STARTUP is False
    assert dev.ALLOW_BYPASSRLS_RUNTIME_ROLE is False

    dev_auto = Settings(_env_file=None, ENVIRONMENT="development", RUN_MIGRATIONS_ON_STARTUP=True)
    assert dev_auto.RUN_MIGRATIONS_ON_STARTUP is True

    # Production/staging without RUN_MIGRATIONS_ON_STARTUP passes without MIGRATION_DATABASE_URL
    base_ok = Settings(**_base_prod_kwargs(env_name))
    assert base_ok.RUN_MIGRATIONS_ON_STARTUP is False
    assert base_ok.MIGRATION_DATABASE_URL is None

    # SQLite MIGRATION_DATABASE_URL is rejected in production/staging
    with pytest.raises(ValidationError, match="SQLite is not supported for MIGRATION_DATABASE_URL"):
        Settings(
            **_base_prod_kwargs(env_name),
            MIGRATION_DATABASE_URL="sqlite:///./mig.db",
        )

    # Non-PostgreSQL MIGRATION_DATABASE_URL is rejected in production/staging
    with pytest.raises(ValidationError, match="valid PostgreSQL URL"):
        Settings(
            **_base_prod_kwargs(env_name),
            MIGRATION_DATABASE_URL="mysql://root:pw@localhost/db",
        )

    # RUN_MIGRATIONS_ON_STARTUP=True requires non-empty MIGRATION_DATABASE_URL
    with pytest.raises(ValidationError, match="MIGRATION_DATABASE_URL must be set"):
        Settings(
            **_base_prod_kwargs(env_name),
            RUN_MIGRATIONS_ON_STARTUP=True,
            MIGRATION_DATABASE_URL="   ",
        )

    # RUN_MIGRATIONS_ON_STARTUP=True rejects identical DB username on runtime & migration URLs
    kwargs_same_user = _base_prod_kwargs(env_name)
    kwargs_same_user["DATABASE_URL"] = (
        "postgresql+psycopg://neondb_owner:pw@ep-demo-pooler.us-east-2.aws.neon.tech:5432/neondb"
    )
    with pytest.raises(ValidationError, match="distinct migration/owner database role"):
        Settings(
            **kwargs_same_user,
            RUN_MIGRATIONS_ON_STARTUP=True,
            MIGRATION_DATABASE_URL="postgresql+psycopg://neondb_owner:pw@ep-demo.us-east-2.aws.neon.tech:5432/neondb",
        )

    # Distinct runtime app_user and migration neondb_owner succeeds
    distinct_ok = Settings(
        **_base_prod_kwargs(env_name),
        RUN_MIGRATIONS_ON_STARTUP=True,
        MIGRATION_DATABASE_URL="  postgresql+psycopg://neondb_owner:pw@ep-demo.us-east-2.aws.neon.tech:5432/neondb  ",
    )
    assert (
        distinct_ok.MIGRATION_DATABASE_URL
        == "postgresql+psycopg://neondb_owner:pw@ep-demo.us-east-2.aws.neon.tech:5432/neondb"
    )


@pytest.mark.parametrize("env_name", ["staging", "production", " staging ", " production "])
def test_settings_symmetric_postgres_url_and_environment_whitespace_validation(
    monkeypatch: pytest.MonkeyPatch,
    env_name: str,
):
    """
    Regression test for P1-QA-001 & P1-QA-002:
    - Both DATABASE_URL and MIGRATION_DATABASE_URL reject SQLite (case-insensitive),
      non-PostgreSQL schemes, and malformed 'postgresql_invalid://' prefixes in
      production and staging (even when ENVIRONMENT has leading/trailing whitespace).
    - Whitespace-padded ENVIRONMENT=' production ' still enforces production checks.
    """
    _clear_migration_and_prod_env(monkeypatch)

    # Whitespace-padded ENVIRONMENT=' production ' must still enforce ALLOW_MOCK_AUTH=False
    if env_name.strip() == "production":
        bad_mock_kwargs = _base_prod_kwargs(env_name)
        bad_mock_kwargs["ALLOW_MOCK_AUTH"] = True
        with pytest.raises(ValidationError, match="ALLOW_MOCK_AUTH must be False"):
            Settings(**bad_mock_kwargs)

    # Symmetric rejection of SQLite (mixed case) on both DATABASE_URL and MIGRATION_DATABASE_URL
    for bad_sqlite in ("sqlite:///./prod.db", "SQLITE:///./prod.db", "sqlite+pysqlite:///:memory:"):
        kwargs_db = _base_prod_kwargs(env_name)
        kwargs_db["DATABASE_URL"] = bad_sqlite
        with pytest.raises(ValidationError, match="SQLite is not supported for DATABASE_URL"):
            Settings(**kwargs_db)

        with pytest.raises(ValidationError, match="SQLite is not supported for MIGRATION_DATABASE_URL"):
            Settings(**_base_prod_kwargs(env_name), MIGRATION_DATABASE_URL=bad_sqlite)

    # Symmetric rejection of non-PostgreSQL and malformed scheme prefixes (P1-QA-002)
    for bad_scheme in (
        "mysql://root:pw@localhost:3306/db",
        "postgresql_invalid://user:pw@localhost:5432/db",
        "postgres_invalid://user:pw@localhost:5432/db",
        "postgresql://",
        "   ",
    ):
        kwargs_db = _base_prod_kwargs(env_name)
        kwargs_db["DATABASE_URL"] = bad_scheme
        with pytest.raises(ValidationError, match="DATABASE_URL must be a valid PostgreSQL URL"):
            Settings(**kwargs_db)

        if bad_scheme.strip():
            with pytest.raises(ValidationError, match="MIGRATION_DATABASE_URL must be a valid PostgreSQL URL"):
                Settings(**_base_prod_kwargs(env_name), MIGRATION_DATABASE_URL=bad_scheme)

    # Valid PostgreSQL schemes pass and normalize whitespace on both fields
    for valid_scheme in (
        "  postgresql://app_user:pw@localhost:5432/db  ",
        "postgresql+psycopg://app_user:pw@localhost:5432/db",
        "postgres://app_user:pw@localhost:5432/db",
    ):
        kwargs_ok = _base_prod_kwargs(env_name)
        kwargs_ok["DATABASE_URL"] = valid_scheme
        ok = Settings(**kwargs_ok, MIGRATION_DATABASE_URL=valid_scheme)
        assert ok.DATABASE_URL == valid_scheme.strip()
        assert ok.MIGRATION_DATABASE_URL == valid_scheme.strip()
        assert ok.is_cookie_secure is True


def test_verify_runtime_rls_role_sqlite_noop():
    """Confirm SQLite engines return None without running PostgreSQL catalog queries."""
    sqlite_engine = create_engine("sqlite:///:memory:")
    try:
        assert verify_runtime_rls_role(sqlite_engine, allow_bypass=False) is None
        assert verify_runtime_rls_role(sqlite_engine, allow_bypass=True) is None
    finally:
        sqlite_engine.dispose()


def _make_mock_pg_engine(row):
    mock_conn = MagicMock()
    mock_conn.execute.return_value.fetchone.return_value = row
    mock_ctx = MagicMock()
    mock_ctx.__enter__.return_value = mock_conn
    mock_ctx.__exit__.return_value = False

    mock_engine = MagicMock()
    mock_engine.dialect.name = "postgresql"
    mock_engine.connect.return_value = mock_ctx
    return mock_engine


def test_verify_runtime_rls_role_blocks_bypassrls_and_superuser(monkeypatch: pytest.MonkeyPatch):
    """Verify fail-closed blocking of BYPASSRLS/SUPERUSER roles and staged override logging."""
    # rolbypassrls=True (e.g. Neon neondb_owner) blocks when allow_bypass=False
    bypass_engine = _make_mock_pg_engine(("neondb_owner", False, True))
    with pytest.raises(RuntimeError, match="neondb_owner.*NOBYPASSRLS"):
        verify_runtime_rls_role(bypass_engine, allow_bypass=False)

    # rolsuper=True (e.g. postgres) blocks when allow_bypass=False
    super_engine = _make_mock_pg_engine(("postgres", True, False))
    with pytest.raises(RuntimeError, match="postgres.*rolsuper=True"):
        verify_runtime_rls_role(super_engine, allow_bypass=False)

    # allow_bypass=True emits CRITICAL structured log and returns metadata
    captured_critical = []
    monkeypatch.setattr(
        db_roles_mod.logger,
        "critical",
        lambda event, **kw: captured_critical.append((event, kw)),
    )
    override_info = verify_runtime_rls_role(bypass_engine, allow_bypass=True)
    assert override_info == {
        "role": "neondb_owner",
        "rolsuper": False,
        "rolbypassrls": True,
        "bypasses_rls": True,
        "allow_bypass": True,
    }
    assert len(captured_critical) == 1
    assert captured_critical[0][0] == "runtime_db_role_bypasses_rls"
    assert captured_critical[0][1]["role"] == "neondb_owner"

    # app_user (rolsuper=False, rolbypassrls=False) passes cleanly
    app_engine = _make_mock_pg_engine(("app_user", False, False))
    app_info = verify_runtime_rls_role(app_engine, allow_bypass=False)
    assert app_info == {
        "role": "app_user",
        "rolsuper": False,
        "rolbypassrls": False,
        "bypasses_rls": False,
        "allow_bypass": False,
    }

    # Missing pg_roles row fails closed
    empty_engine = _make_mock_pg_engine(None)
    with pytest.raises(RuntimeError, match="Unable to verify PostgreSQL runtime role"):
        verify_runtime_rls_role(empty_engine, allow_bypass=False)

    # Unreachable DB propagates OperationalError (fail-closed)
    broken_engine = MagicMock()
    broken_engine.dialect.name = "postgresql"
    broken_engine.connect.side_effect = OperationalError("SELECT 1", {}, Exception("connection refused"))
    with pytest.raises(OperationalError, match="connection refused"):
        verify_runtime_rls_role(broken_engine, allow_bypass=False)


def test_lifespan_enforces_rls_role_check_in_production_and_staging(monkeypatch: pytest.MonkeyPatch):
    """Verify FastAPI lifespan runs verify_runtime_rls_role in production/staging and skips in dev/test."""
    calls: list[bool] = []

    def fake_verify_ok(engine, *, allow_bypass=False):
        calls.append(allow_bypass)
        return {"role": "app_user", "bypasses_rls": False, "allow_bypass": allow_bypass}

    monkeypatch.setattr(db_roles_mod, "verify_runtime_rls_role", fake_verify_ok)

    # Skips in development and test
    for non_prod_env in ("development", "test"):
        calls.clear()
        monkeypatch.setattr(
            main_mod,
            "settings",
            SimpleNamespace(
                ENVIRONMENT=non_prod_env,
                ALLOW_BYPASSRLS_RUNTIME_ROLE=False,
                STORAGE_BACKEND="local",
                REDIS_URL="",
                SENTRY_DSN="",
            ),
        )
        with TestClient(app):
            pass
        assert calls == []

    # Runs in staging and production, forwarding ALLOW_BYPASSRLS_RUNTIME_ROLE
    for prod_env, allow_flag in (("staging", False), ("production", True)):
        calls.clear()
        monkeypatch.setattr(
            main_mod,
            "settings",
            SimpleNamespace(
                ENVIRONMENT=prod_env,
                ALLOW_BYPASSRLS_RUNTIME_ROLE=allow_flag,
                STORAGE_BACKEND="s3",
                REDIS_URL="redis://localhost:6379/0",
                SENTRY_DSN="https://example@sentry.io/1",
            ),
        )
        with TestClient(app):
            pass
        assert calls == [allow_flag]

    # Propagates RuntimeError when role check fails closed
    def fake_verify_fail(engine, *, allow_bypass=False):
        raise RuntimeError("BYPASSRLS role blocked")

    monkeypatch.setattr(db_roles_mod, "verify_runtime_rls_role", fake_verify_fail)
    monkeypatch.setattr(
        main_mod,
        "settings",
        SimpleNamespace(
            ENVIRONMENT="production",
            ALLOW_BYPASSRLS_RUNTIME_ROLE=False,
            STORAGE_BACKEND="s3",
            REDIS_URL="redis://localhost:6379/0",
            SENTRY_DSN="https://example@sentry.io/1",
        ),
    )
    with pytest.raises(RuntimeError, match="BYPASSRLS role blocked"):
        with TestClient(app):
            pass


def test_alembic_env_uses_migration_database_url_over_database_url(tmp_path: Path):
    """Run Alembic CLI subprocess proving MIGRATION_DATABASE_URL takes precedence over DATABASE_URL."""
    mig_db = tmp_path / "migration_target.db"
    broken_dir = tmp_path / "nonexistent_dir"
    broken_db = broken_dir / "should_not_be_used.db"

    env = os.environ.copy()
    env["MIGRATION_DATABASE_URL"] = f"sqlite:///{mig_db}"
    env["DATABASE_URL"] = f"sqlite:///{broken_db}"

    res = subprocess.run(
        [sys.executable, "-m", "alembic", "current"],
        cwd=str(BACKEND_DIR),
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert res.returncode == 0, f"alembic current failed:\nSTDOUT: {res.stdout}\nSTDERR: {res.stderr}"
    assert mig_db.exists()
    assert not broken_dir.exists()

    # Also verify explicit env DATABASE_URL works when MIGRATION_DATABASE_URL is blank/unset
    cli_override_db = tmp_path / "cli_override.db"
    env_cli = os.environ.copy()
    env_cli["MIGRATION_DATABASE_URL"] = "   "
    env_cli["DATABASE_URL"] = f"sqlite:///{cli_override_db}"

    res_cli = subprocess.run(
        [sys.executable, "-m", "alembic", "current"],
        cwd=str(BACKEND_DIR),
        env=env_cli,
        capture_output=True,
        text=True,
        check=False,
    )
    assert res_cli.returncode == 0, (
        f"alembic current CLI override failed:\nSTDOUT: {res_cli.stdout}\nSTDERR: {res_cli.stderr}"
    )
    assert cli_override_db.exists()


@pytest.mark.parametrize("err_attr", ["pgcode", "sqlstate"])
def test_alembic_env_insufficient_privilege_actionable_error(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    err_attr: str,
):
    """Mock SQLSTATE 42501 during alembic_version DDL and assert actionable RuntimeError."""
    orig_exc = SimpleNamespace(**{err_attr: "42501"})
    prog_err = ProgrammingError(
        "CREATE TABLE IF NOT EXISTS alembic_version (...)",
        {},
        orig_exc,
    )

    mock_conn = MagicMock()
    mock_conn.dialect.name = "postgresql"
    mock_conn.execute.side_effect = prog_err

    mock_ctx = MagicMock()
    mock_ctx.__enter__.return_value = mock_conn
    mock_ctx.__exit__.return_value = False

    mock_engine = MagicMock()
    mock_engine.connect.return_value = mock_ctx

    monkeypatch.setattr("sqlalchemy.engine_from_config", lambda *args, **kwargs: mock_engine)

    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    cfg.set_main_option(
        "sqlalchemy.url",
        escape_alembic_config_url(
            "postgresql+psycopg://app_user:p%40ss@ep-demo-pooler.us-east-2.aws.neon.tech:5432/neondb"
        ),
    )

    with pytest.raises(RuntimeError) as exc_info:
        command.current(cfg)

    msg = str(exc_info.value)
    assert "MIGRATION_DATABASE_URL" in msg
    assert "RUN_MIGRATIONS_ON_STARTUP=false" in msg
    captured = capsys.readouterr()
    assert "-pooler." in captured.err


# ---------------------------------------------------------------------------
# Phase 2: Fail-Safe Container Entrypoint, Dockerfile & Compose Alignment
# ---------------------------------------------------------------------------


def _run_entrypoint_with_stubs(
    tmp_path: Path,
    extra_env: dict[str, str] | None = None,
) -> tuple[subprocess.CompletedProcess[str], list[str]]:
    """Run backend/entrypoint.sh hermetically with stub alembic and uvicorn binaries."""
    bin_dir = tmp_path / "stub_bin"
    bin_dir.mkdir(exist_ok=True)
    log_file = tmp_path / "invocations.log"
    if log_file.exists():
        log_file.unlink()

    alembic_stub = bin_dir / "alembic"
    alembic_stub.write_text(
        "#!/usr/bin/env sh\n"
        "{\n"
        "  printf 'alembic'\n"
        '  for arg in "$@"; do\n'
        "    printf '|%s' \"$arg\"\n"
        "  done\n"
        "  printf '\\n'\n"
        '} >> "${STUB_LOG_FILE}"\n'
        'exit "${STUB_ALEMBIC_EXIT:-0}"\n',
        encoding="utf-8",
    )
    alembic_stub.chmod(0o755)

    uvicorn_stub = bin_dir / "uvicorn"
    uvicorn_stub.write_text(
        "#!/usr/bin/env sh\n"
        "{\n"
        "  printf 'uvicorn'\n"
        '  for arg in "$@"; do\n'
        "    printf '|%s' \"$arg\"\n"
        "  done\n"
        "  printf '\\n'\n"
        '} >> "${STUB_LOG_FILE}"\n',
        encoding="utf-8",
    )
    uvicorn_stub.chmod(0o755)

    env = {
        "PATH": f"{bin_dir}{os.pathsep}/usr/bin{os.pathsep}/bin" if os.name != "nt" else f"{bin_dir}{os.pathsep}{os.environ.get('PATH', '')}",
        "STUB_LOG_FILE": str(log_file),
    }
    if extra_env:
        env.update(extra_env)

    sh_bin = r"C:\Program Files\Git\bin\sh.exe" if os.name == "nt" and Path(r"C:\Program Files\Git\bin\sh.exe").is_file() else "sh"
    res = subprocess.run(
        [sh_bin, str(ENTRYPOINT_SH)],
        cwd=str(BACKEND_DIR),
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    invocations = log_file.read_text(encoding="utf-8").splitlines() if log_file.exists() else []
    return res, invocations


def test_entrypoint_syntax_and_permissions():
    """Verify backend/entrypoint.sh exists, is executable, uses LF endings, and passes sh -n."""
    assert ENTRYPOINT_SH.exists(), f"Missing {ENTRYPOINT_SH}"
    raw_bytes = ENTRYPOINT_SH.read_bytes()
    assert b"\r\n" not in raw_bytes, "entrypoint.sh must use LF line endings, not CRLF"

    if os.name != "nt":
        mode = ENTRYPOINT_SH.stat().st_mode
        assert mode & stat.S_IXUSR, "entrypoint.sh must have owner executable bit (0o100)"
        assert os.access(ENTRYPOINT_SH, os.X_OK)

    text = raw_bytes.decode("utf-8")
    first_line = text.splitlines()[0]
    assert first_line == "#!/usr/bin/env sh"
    assert "set -eu" in text

    sh_bin = r"C:\Program Files\Git\bin\sh.exe" if os.name == "nt" and Path(r"C:\Program Files\Git\bin\sh.exe").is_file() else "sh"
    syntax_res = subprocess.run(
        [sh_bin, "-n", str(ENTRYPOINT_SH)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert syntax_res.returncode == 0, syntax_res.stderr


@pytest.mark.parametrize(
    "flag_override",
    [
        None,
        "",
        "   ",
        "false",
        "FALSE",
        "  False  ",
    ],
)
def test_entrypoint_defaults_to_no_migrations(tmp_path: Path, flag_override: str | None):
    """When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn."""
    extra_env: dict[str, str] = {}
    if flag_override is not None:
        extra_env["RUN_MIGRATIONS_ON_STARTUP"] = flag_override

    res, invocations = _run_entrypoint_with_stubs(tmp_path, extra_env)
    assert res.returncode == 0, f"STDERR: {res.stderr}"
    assert invocations == [
        "uvicorn|app.main:app|--host|0.0.0.0|--port|8000|--workers|1|--proxy-headers|--forwarded-allow-ips=*"
    ]

    # Also verify custom PORT and UVICORN_WORKERS are propagated
    custom_env = dict(extra_env, PORT="9090", UVICORN_WORKERS="4")
    res_custom, inv_custom = _run_entrypoint_with_stubs(tmp_path, custom_env)
    assert res_custom.returncode == 0, f"STDERR: {res_custom.stderr}"
    assert inv_custom == [
        "uvicorn|app.main:app|--host|0.0.0.0|--port|9090|--workers|4|--proxy-headers|--forwarded-allow-ips=*"
    ]


@pytest.mark.parametrize("flag_value", ["true", "TRUE", "  True  "])
def test_entrypoint_dev_opt_in_runs_migrations_then_uvicorn(tmp_path: Path, flag_value: str):
    """In development with RUN_MIGRATIONS_ON_STARTUP=true, alembic runs before uvicorn; alembic failure aborts."""
    res, invocations = _run_entrypoint_with_stubs(
        tmp_path,
        {"ENVIRONMENT": "development", "RUN_MIGRATIONS_ON_STARTUP": flag_value},
    )
    assert res.returncode == 0, f"STDERR: {res.stderr}"
    assert invocations == [
        "alembic|upgrade|head",
        "uvicorn|app.main:app|--host|0.0.0.0|--port|8000|--workers|1|--proxy-headers|--forwarded-allow-ips=*",
    ]

    # If alembic fails, uvicorn must never be started
    res_fail, inv_fail = _run_entrypoint_with_stubs(
        tmp_path,
        {
            "ENVIRONMENT": "development",
            "RUN_MIGRATIONS_ON_STARTUP": "true",
            "STUB_ALEMBIC_EXIT": "2",
        },
    )
    assert res_fail.returncode == 2
    assert inv_fail == ["alembic|upgrade|head"]


@pytest.mark.parametrize("env_name", ["production", "staging", " Production ", "STAGING"])
@pytest.mark.parametrize("migration_url", [None, "", "   \t  "])
def test_entrypoint_production_blocks_startup_migrations_without_migration_url(
    tmp_path: Path,
    env_name: str,
    migration_url: str | None,
):
    """Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL."""
    extra_env = {
        "ENVIRONMENT": env_name,
        "RUN_MIGRATIONS_ON_STARTUP": "true",
    }
    if migration_url is not None:
        extra_env["MIGRATION_DATABASE_URL"] = migration_url

    res, invocations = _run_entrypoint_with_stubs(tmp_path, extra_env)
    assert res.returncode == 1
    assert invocations == []
    assert "MIGRATION_DATABASE_URL" in res.stderr
    assert "RUN_MIGRATIONS_ON_STARTUP=false" in res.stderr


@pytest.mark.parametrize("env_name", ["production", "staging"])
def test_entrypoint_production_allows_startup_migrations_with_migration_url(
    tmp_path: Path,
    env_name: str,
):
    """Allow startup migrations in prod/staging only when MIGRATION_DATABASE_URL is explicitly provided."""
    res, invocations = _run_entrypoint_with_stubs(
        tmp_path,
        {
            "ENVIRONMENT": env_name,
            "RUN_MIGRATIONS_ON_STARTUP": "true",
            "MIGRATION_DATABASE_URL": "postgresql+psycopg://neondb_owner:secret@ep-direct.neon.tech/neondb?sslmode=require",
        },
    )
    assert res.returncode == 0, f"STDERR: {res.stderr}"
    assert invocations == [
        "alembic|upgrade|head",
        "uvicorn|app.main:app|--host|0.0.0.0|--port|8000|--workers|1|--proxy-headers|--forwarded-allow-ips=*",
    ]


@pytest.mark.parametrize("bad_flag", ["maybe", "1", "0", "on", "off", "yes", "no", "enabled", "true\nfalse", "tru"])
def test_entrypoint_rejects_invalid_boolean_flag(tmp_path: Path, bad_flag: str):
    """Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn."""
    res, invocations = _run_entrypoint_with_stubs(
        tmp_path,
        {"RUN_MIGRATIONS_ON_STARTUP": bad_flag},
    )
    assert res.returncode == 1
    assert invocations == []
    assert "ERROR: Invalid RUN_MIGRATIONS_ON_STARTUP=" in res.stderr


def test_entrypoint_exec_replaces_pid_and_empty_port_workers_fallback(tmp_path: Path):
    """Verify exec replaces wrapper shell PID with uvicorn PID and blank PORT/UVICORN_WORKERS fall back cleanly."""
    bin_dir = tmp_path / "pid_bin"
    bin_dir.mkdir(exist_ok=True)
    pid_log = tmp_path / "pids.log"

    uvicorn_stub = bin_dir / "uvicorn"
    uvicorn_stub.write_text(
        "#!/usr/bin/env sh\n"
        'printf "uvicorn:%s:%s\\n" "$$" "$*" >> "${PID_LOG}"\n',
        encoding="utf-8",
    )
    uvicorn_stub.chmod(0o755)

    env = {
        "PATH": f"{bin_dir}{os.pathsep}/usr/bin{os.pathsep}/bin" if os.name != "nt" else f"{bin_dir}{os.pathsep}{os.environ.get('PATH', '')}",
        "PID_LOG": str(pid_log),
    }
    quoted_ep = shlex.quote(str(ENTRYPOINT_SH))
    sh_bin = r"C:\Program Files\Git\bin\sh.exe" if os.name == "nt" and Path(r"C:\Program Files\Git\bin\sh.exe").is_file() else "sh"
    res = subprocess.run(
        [sh_bin, "-c", f'printf "parent:%s\\n" "$$" >> "$PID_LOG"; exec {quoted_ep}'],
        cwd=str(BACKEND_DIR),
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert res.returncode == 0, res.stderr
    lines = pid_log.read_text(encoding="utf-8").splitlines()
    assert len(lines) == 2
    parent_pid = lines[0].split(":", 2)[1]
    uvicorn_pid = lines[1].split(":", 2)[1]
    assert parent_pid == uvicorn_pid, f"exec did not replace PID: {lines}"

    for empty_val in ("", "   "):
        res_empty, inv_empty = _run_entrypoint_with_stubs(
            tmp_path,
            {"PORT": empty_val, "UVICORN_WORKERS": empty_val},
        )
        assert res_empty.returncode == 0, res_empty.stderr
        assert inv_empty == [
            "uvicorn|app.main:app|--host|0.0.0.0|--port|8000|--workers|1|--proxy-headers|--forwarded-allow-ips=*"
        ]


def test_dockerfile_compose_and_env_example_alignment():
    """Verify Dockerfile, .dockerignore, docker-compose.yml, CI build, and .env.example align with P0-3."""
    dockerfile_text = (BACKEND_DIR / "Dockerfile").read_text(encoding="utf-8")
    assert "FROM python:3.12-slim AS builder" in dockerfile_text
    assert "FROM python:3.12-slim AS runtime" in dockerfile_text
    assert "WORKDIR /app" in dockerfile_text
    assert "COPY --from=builder /opt/venv /opt/venv" in dockerfile_text
    assert 'ENV PATH="/opt/venv/bin:$PATH"' in dockerfile_text
    assert 'CMD ["/app/entrypoint.sh"]' in dockerfile_text
    assert "COPY --chown=appuser:appuser . /app" in dockerfile_text
    assert "chmod 755 /app/entrypoint.sh" in dockerfile_text
    assert "RUN_MIGRATIONS_ON_STARTUP:-true" not in dockerfile_text
    assert "USER appuser" in dockerfile_text
    assert "EXPOSE 8000" in dockerfile_text
    assert "/api/v1/health/database" in dockerfile_text
    assert (
        dockerfile_text.index("COPY --chown=appuser:appuser . /app")
        < dockerfile_text.index("chmod 755 /app/entrypoint.sh")
        < dockerfile_text.index("USER appuser")
    )

    dockerignore_lines = [
        line.strip()
        for line in (BACKEND_DIR / ".dockerignore").read_text(encoding="utf-8").splitlines()
        if line.strip() and not line.strip().startswith("#")
    ]
    for required_ctx_path in (
        "entrypoint.sh",
        "requirements.txt",
        "alembic.ini",
        "alembic/env.py",
        "app/main.py",
    ):
        assert (BACKEND_DIR / required_ctx_path).is_file(), f"Missing {required_ctx_path} in backend/"
        path_parts = Path(required_ctx_path).parts
        ancestors = [
            "/".join(path_parts[: idx + 1]) for idx in range(len(path_parts))
        ]
        ignored = False
        for pattern in dockerignore_lines:
            is_negation = pattern.startswith("!")
            raw_pat = (pattern[1:] if is_negation else pattern).strip().lstrip("/").rstrip("/")
            if any(fnmatch.fnmatch(candidate, raw_pat) for candidate in ancestors):
                ignored = not is_negation
        assert not ignored, f"backend/.dockerignore must not exclude {required_ctx_path} from build context"

    compose_data = yaml.safe_load((REPO_ROOT / "docker-compose.yml").read_text(encoding="utf-8"))
    backend_service = compose_data["services"]["backend"]
    assert backend_service["build"]["context"] == "./backend"
    assert backend_service["build"]["dockerfile"] == "Dockerfile"
    assert (REPO_ROOT / backend_service["build"]["context"] / backend_service["build"]["dockerfile"]).is_file()
    frontend_service = compose_data["services"]["frontend"]
    assert (REPO_ROOT / frontend_service["build"]["context"] / frontend_service["build"]["dockerfile"]).is_file()
    assert backend_service["depends_on"]["postgres"]["condition"] == "service_healthy"
    assert "./backend/.env" in backend_service["env_file"]
    backend_env = backend_service["environment"]
    assert backend_env["RUN_MIGRATIONS_ON_STARTUP"] == "${RUN_MIGRATIONS_ON_STARTUP:-true}"
    assert "@postgres:5432/" in backend_env["DATABASE_URL"]
    top_level_volumes = set((compose_data.get("volumes") or {}).keys())
    assert {"postgres_data", "backend_uploads"}.issubset(top_level_volumes)
    assert "backend_uploads:/app/uploads" in backend_service.get("volumes", [])
    assert "/app/uploads" in dockerfile_text

    ci_data = yaml.safe_load((REPO_ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8"))
    build_steps = [
        step
        for job in ci_data.get("jobs", {}).values()
        for step in job.get("steps", [])
        if str(step.get("uses", "")).startswith("docker/build-push-action@")
    ]
    assert build_steps, "CI workflow must include a docker/build-push-action step"
    assert any(
        step.get("with", {}).get("context") == "./backend"
        and step.get("with", {}).get("file") == "./backend/Dockerfile"
        for step in build_steps
    ), "CI docker/build-push-action must build ./backend/Dockerfile with context ./backend"

    env_example = (BACKEND_DIR / ".env.example").read_text(encoding="utf-8")
    for required_token in (
        "DATABASE_URL=",
        "MIGRATION_DATABASE_URL=",
        "RUN_MIGRATIONS_ON_STARTUP=false",
        "ALLOW_BYPASSRLS_RUNTIME_ROLE=false",
        "app_user",
        "-pooler",
        "neondb_owner",
    ):
        assert required_token in env_example, f"backend/.env.example missing {required_token!r}"


def _load_provision_module():
    script_path = REPO_ROOT / "scripts" / "provision_rls_app_user.py"
    spec = importlib.util.spec_from_file_location("provision_rls_app_user", script_path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class _FakeResult:
    def __init__(self, rows: list[tuple] | None = None):
        self._rows = rows or []

    def fetchone(self):
        return self._rows[0] if self._rows else None

    def fetchall(self):
        return list(self._rows)


class _FakePsycopgConnection:
    """Minimal psycopg-compatible fake connection recording SQL strings and returning canned rows."""

    def __init__(self, handler):
        self._handler = handler
        self.executed: list[tuple[str, tuple | None]] = []

    def execute(self, query, params=None):
        if isinstance(query, psycopg_sql.Composable):
            sql_text = query.as_string(None)
        else:
            sql_text = str(query)
        self.executed.append((sql_text, params))
        rows = self._handler(sql_text, params)
        return _FakeResult(rows)

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False


def test_provision_script_role_validation_and_reserved_names():
    """Validate safe PostgreSQL role identifier rules and rejection of reserved admin/injection names."""
    mod = _load_provision_module()

    for valid in ("app_user", "rls_runtime_1", "_app_reader"):
        assert mod.validate_role_name(valid) == valid

    for invalid in (
        "",
        "AppUser",
        "1app",
        "app-user",
        "app_user; DROP TABLE doctors;--",
        "app_user' OR '1'='1",
        "app user",
        "a" * 64,
        "pg_read_all_data",
    ):
        with pytest.raises(ValueError):
            mod.validate_role_name(invalid)

    for reserved in ("postgres", "neondb_owner", "neon_superuser", "rdsadmin", "cloudsqlsuperuser"):
        with pytest.raises(ValueError, match="reserved"):
            mod.validate_role_name(reserved)


def test_provision_script_password_policy_and_url_normalization():
    """Validate password length policy, --allow-weak-password, and libpq URL normalization."""
    mod = _load_provision_module()

    for bad_pw in (None, "", "   ", "short15chars123"):
        with pytest.raises(ValueError) as exc_info:
            mod.validate_password(bad_pw, allow_weak_password=False)
        if bad_pw and bad_pw.strip():
            assert bad_pw not in str(exc_info.value)

    strong_special = "p'a\\s%$s@w0rd!_min16"
    assert mod.validate_password(strong_special, allow_weak_password=False) == strong_special
    assert mod.validate_password("app_user_ci", allow_weak_password=True) == "app_user_ci"
    with pytest.raises(ValueError):
        mod.validate_password("   ", allow_weak_password=True)

    assert (
        mod.normalize_libpq_url(
            "  postgresql+psycopg://neondb_owner:p%40ss%25w@ep-direct.neon.tech:5432/neondb?sslmode=require  "
        )
        == "postgresql://neondb_owner:p%40ss%25w@ep-direct.neon.tech:5432/neondb?sslmode=require"
    )
    assert (
        mod.normalize_libpq_url("postgres://postgres:pw@localhost:5432/app")
        == "postgresql://postgres:pw@localhost:5432/app"
    )
    assert mod.is_pooler_url("postgresql://u:p@ep-demo-pooler.us-east-2.aws.neon.tech/neondb") is True
    assert mod.is_pooler_url("postgresql://u:p@ep-demo.us-east-2.aws.neon.tech/neondb") is False

    for bad_url in ("", "   ", "sqlite:///local.db", "mysql://root:pw@localhost/db", "not-a-url"):
        with pytest.raises(ValueError):
            mod.normalize_libpq_url(bad_url)


def test_provision_script_generates_idempotent_least_privilege_sql(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
):
    """Verify provisioning emits idempotent least-privilege SQL and never leaks passwords."""
    mod = _load_provision_module()
    secret_pw = "Qu0t'e\\Back%$At@16+Chars!"
    executed_all: list[str] = []

    for role_exists in (False, True):
        def _handler(sql_text: str, params, _exists=role_exists):
            if "FROM pg_roles AS r WHERE r.rolname = current_user" in sql_text:
                return [("neondb_owner", "neondb", False, True, True)]
            if "SELECT 1 FROM pg_roles WHERE rolname" in sql_text:
                return [(1,)] if _exists else []
            if "to_regclass('public.alembic_version')" in sql_text and "has_table_privilege" not in sql_text:
                return [(True,)]
            if "to_regprocedure" in sql_text:
                return [(True,)]
            if "SELECT rolcanlogin, rolsuper" in sql_text:
                return [(True, False, False, False, False)]
            if "FROM pg_class AS c" in sql_text:
                return [(tbl, True, True) for tbl in mod.RLS_TENANT_TABLES]
            if "FROM pg_proc AS p" in sql_text:
                return [(fn, True, True, False, True) for fn in mod.RLS_HELPER_FUNCTIONS]
            if "has_table_privilege" in sql_text:
                return [(True, False, False, False, False)]
            return []

        fake_conn = _FakePsycopgConnection(_handler)
        monkeypatch.setattr(mod.psycopg, "connect", lambda *a, **kw: fake_conn)
        monkeypatch.delenv("MIGRATION_DATABASE_URL", raising=False)
        monkeypatch.delenv("APP_USER_PASSWORD", raising=False)

        rc = mod.main(
            [
                "--migration-url",
                "postgresql+psycopg://neondb_owner:ownerpw@ep-demo-pooler.neon.tech/neondb?sslmode=require",
                "--role",
                "app_user",
                "--password",
                secret_pw,
            ]
        )
        assert rc == 0
        captured = capsys.readouterr()
        assert secret_pw not in captured.out
        assert secret_pw not in captured.err
        assert "ownerpw" not in captured.out
        assert "ownerpw" not in captured.err
        assert "-pooler." in captured.err

        sql_batch = "\n".join(stmt for stmt, _ in fake_conn.executed)
        executed_all.append(sql_batch)
        expected_verb = 'ALTER ROLE "app_user"' if role_exists else 'CREATE ROLE "app_user"'
        assert expected_verb in sql_batch
        assert "NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS" in sql_batch
        assert 'GRANT CONNECT ON DATABASE "neondb" TO "app_user"' in sql_batch
        assert 'REVOKE CREATE ON SCHEMA public FROM "app_user"' in sql_batch
        assert 'GRANT USAGE ON SCHEMA public TO "app_user"' in sql_batch
        assert 'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "app_user"' in sql_batch
        assert 'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "app_user"' in sql_batch
        assert 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.alembic_version FROM "app_user"' in sql_batch
        assert 'GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO "app_user"' in sql_batch
        assert "REVOKE ALL ON FUNCTION public.rls_staff_login_email_exists(TEXT, UUID) FROM PUBLIC" in sql_batch
        assert 'GRANT EXECUTE ON FUNCTION public.rls_staff_login_email_exists(TEXT, UUID) TO "app_user"' in sql_batch
        assert "REVOKE ALL ON FUNCTION public.rls_conflicting_staff_usernames(UUID, TEXT) FROM PUBLIC" in sql_batch
        assert 'GRANT EXECUTE ON FUNCTION public.rls_conflicting_staff_usernames(UUID, TEXT) TO "app_user"' in sql_batch
        assert (
            'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "app_user"'
            in sql_batch
        )
        assert (
            'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO "app_user"'
            in sql_batch
        )

    # Attempting to provision as non-owner app_user fails closed at preflight
    def _unpriv_handler(sql_text: str, params):
        if "FROM pg_roles AS r WHERE r.rolname = current_user" in sql_text:
            return [("app_user", "neondb", False, False, False)]
        return []

    unpriv_conn = _FakePsycopgConnection(_unpriv_handler)
    monkeypatch.setattr(mod.psycopg, "connect", lambda *a, **kw: unpriv_conn)
    rc_unpriv = mod.main(
        [
            "--migration-url",
            "postgresql://app_user:pw@localhost/neondb",
            "--role",
            "app_user",
            "--password",
            secret_pw,
        ]
    )
    assert rc_unpriv == 1
    assert "lacks required privileges" in capsys.readouterr().err

    # Self-provisioning refusal: even a privileged role cannot provision itself (current_user == role)
    def _self_prov_handler(sql_text: str, params):
        if "FROM pg_roles AS r WHERE r.rolname = current_user" in sql_text:
            return [("custom_runtime", "neondb", False, True, True)]
        return []

    self_conn = _FakePsycopgConnection(_self_prov_handler)
    monkeypatch.setattr(mod.psycopg, "connect", lambda *a, **kw: self_conn)
    rc_self = mod.main(
        [
            "--migration-url",
            "postgresql://custom_runtime:pw@localhost/neondb",
            "--role",
            "custom_runtime",
            "--password",
            secret_pw,
        ]
    )
    assert rc_self == 1
    assert "Refusing to provision target role 'custom_runtime'" in capsys.readouterr().err


def test_provision_script_verify_only_detects_misconfigurations(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
):
    """Verify --verify-only catches BYPASSRLS, missing FORCE RLS, PUBLIC EXECUTE, and alembic_version write grants."""
    mod = _load_provision_module()

    scenarios = [
        (
            "rolbypassrls=True",
            (True, False, True, False, False),
            [(tbl, True, True) for tbl in mod.RLS_TENANT_TABLES],
            [(fn, True, True, False, True) for fn in mod.RLS_HELPER_FUNCTIONS],
            (True, False, False, False, False),
            "rolbypassrls=True",
        ),
        (
            "missing FORCE RLS",
            (True, False, False, False, False),
            [
                ("staff_members", True, False),
                ("appointments", True, True),
                ("schedules", True, True),
                ("idempotency_records", True, True),
                ("audit_events", True, True),
            ],
            [(fn, True, True, False, True) for fn in mod.RLS_HELPER_FUNCTIONS],
            (True, False, False, False, False),
            "FORCE ROW LEVEL SECURITY",
        ),
        (
            "PUBLIC EXECUTE on helper",
            (True, False, False, False, False),
            [(tbl, True, True) for tbl in mod.RLS_TENANT_TABLES],
            [
                ("rls_staff_login_email_exists", True, True, True, True),
                ("rls_conflicting_staff_usernames", True, True, False, True),
            ],
            (True, False, False, False, False),
            "PUBLIC must NOT have EXECUTE",
        ),
        (
            "DELETE on alembic_version",
            (True, False, False, False, False),
            [(tbl, True, True) for tbl in mod.RLS_TENANT_TABLES],
            [(fn, True, True, False, True) for fn in mod.RLS_HELPER_FUNCTIONS],
            (True, False, False, True, False),
            "DELETE",
        ),
    ]

    for label, role_row, table_rows, fn_rows, alembic_row, expected_err in scenarios:
        def _handler(
            sql_text: str,
            params,
            _r=role_row,
            _t=table_rows,
            _f=fn_rows,
            _a=alembic_row,
        ):
            if "SELECT rolcanlogin, rolsuper" in sql_text:
                return [_r]
            if "FROM pg_class AS c" in sql_text:
                return _t
            if "FROM pg_proc AS p" in sql_text:
                return _f
            if "has_table_privilege" in sql_text:
                return [_a]
            return []

        fake_conn = _FakePsycopgConnection(_handler)
        monkeypatch.setattr(mod.psycopg, "connect", lambda *a, **kw: fake_conn)
        rc = mod.main(
            [
                "--migration-url",
                "postgresql://neondb_owner:pw@ep-direct.neon.tech/neondb",
                "--role",
                "app_user",
                "--verify-only",
            ]
        )
        assert rc == 1, f"Scenario '{label}' should have failed verification"
        stderr = capsys.readouterr().err
        assert expected_err in stderr, f"Scenario '{label}' stderr missing '{expected_err}': {stderr}"

    # Verify --app-url check catches non-zero appointments count (RLS not enforced)
    def _ok_migration_handler(sql_text: str, params):
        if "SELECT rolcanlogin, rolsuper" in sql_text:
            return [(True, False, False, False, False)]
        if "FROM pg_class AS c" in sql_text:
            return [(tbl, True, True) for tbl in mod.RLS_TENANT_TABLES]
        if "FROM pg_proc AS p" in sql_text:
            return [(fn, True, True, False, True) for fn in mod.RLS_HELPER_FUNCTIONS]
        if "has_table_privilege" in sql_text:
            return [(True, False, False, False, False)]
        return []

    def _bad_app_handler(sql_text: str, params):
        if "SELECT current_user" in sql_text:
            return [("app_user",)]
        if "to_regclass('public.appointments')" in sql_text:
            return [(True,)]
        if "SELECT COUNT(*) FROM public.appointments" in sql_text:
            return [(3,)]
        return []

    conns = iter(
        [
            _FakePsycopgConnection(_ok_migration_handler),
            _FakePsycopgConnection(_bad_app_handler),
        ]
    )
    monkeypatch.setattr(mod.psycopg, "connect", lambda *a, **kw: next(conns))
    rc_app_fail = mod.main(
        [
            "--migration-url",
            "postgresql://neondb_owner:pw@ep-direct.neon.tech/neondb",
            "--role",
            "app_user",
            "--verify-only",
            "--app-url",
            "postgresql://app_user:pw@ep-pooler.neon.tech/neondb",
        ]
    )
    assert rc_app_fail == 1
    assert "Fail-closed RLS check failed" in capsys.readouterr().err

    # Verify missing role in verify_rls_setup reports missing role and skips privilege queries
    def _missing_role_handler(sql_text: str, params):
        if "SELECT rolcanlogin, rolsuper" in sql_text:
            return []
        if "FROM pg_class AS c" in sql_text:
            return []
        return []

    missing_role_conn = _FakePsycopgConnection(_missing_role_handler)
    monkeypatch.setattr(mod.psycopg, "connect", lambda *a, **kw: missing_role_conn)
    rc_missing_role = mod.main(
        [
            "--migration-url",
            "postgresql://neondb_owner:pw@ep-direct.neon.tech/neondb",
            "--role",
            "app_user",
            "--verify-only",
        ]
    )
    assert rc_missing_role == 1
    missing_stderr = capsys.readouterr().err
    assert "Role 'app_user' does not exist." in missing_stderr
    assert not any(
        "has_function_privilege" in sql_text or "has_table_privilege" in sql_text
        for sql_text, _ in missing_role_conn.executed
    )

    # Verify --app-url wrong-user mismatch reports expected vs actual role
    def _wrong_user_app_handler(sql_text: str, params):
        if "SELECT current_user" in sql_text:
            return [("postgres",)]
        if "to_regclass('public.appointments')" in sql_text:
            return [(True,)]
        if "SELECT COUNT(*) FROM public.appointments" in sql_text:
            return [(0,)]
        return []

    wrong_user_conns = iter(
        [
            _FakePsycopgConnection(_ok_migration_handler),
            _FakePsycopgConnection(_wrong_user_app_handler),
        ]
    )
    monkeypatch.setattr(mod.psycopg, "connect", lambda *a, **kw: next(wrong_user_conns))
    rc_wrong_user = mod.main(
        [
            "--migration-url",
            "postgresql://neondb_owner:pw@ep-direct.neon.tech/neondb",
            "--role",
            "app_user",
            "--verify-only",
            "--app-url",
            "postgresql://postgres:pw@localhost/neondb",
        ]
    )
    assert rc_wrong_user == 1
    assert "--app-url connected as 'postgres' instead of expected role 'app_user'." in capsys.readouterr().err

    # P3-QA-001: Pre-migration --verify-only --app-url preserves all verify_rls_setup diagnostics
    def _pre_migration_handler(sql_text: str, params):
        if "SELECT rolcanlogin, rolsuper" in sql_text:
            return [(True, False, False, False, False)]
        if "FROM pg_class AS c" in sql_text:
            return []
        if "FROM pg_proc AS p" in sql_text:
            return []
        if "has_table_privilege" in sql_text:
            return [(False, False, False, False, False)]
        return []

    def _pre_migration_app_handler(sql_text: str, params):
        if "SELECT current_user" in sql_text:
            return [("app_user",)]
        if "to_regclass('public.appointments')" in sql_text:
            return [(False,)]
        raise psycopg.errors.UndefinedTable("relation \"public.appointments\" does not exist")

    pre_mig_conns = iter(
        [
            _FakePsycopgConnection(_pre_migration_handler),
            _FakePsycopgConnection(_pre_migration_app_handler),
        ]
    )
    monkeypatch.setattr(mod.psycopg, "connect", lambda *a, **kw: next(pre_mig_conns))
    rc_pre_mig = mod.main(
        [
            "--migration-url",
            "postgresql://neondb_owner:pw@ep-direct.neon.tech/neondb",
            "--role",
            "app_user",
            "--verify-only",
            "--app-url",
            "postgresql://app_user:pw@ep-pooler.neon.tech/neondb",
        ]
    )
    assert rc_pre_mig == 1
    pre_mig_stderr = capsys.readouterr().err
    assert "RLS role separation verification failed:" in pre_mig_stderr
    assert "Missing RLS tenant table 'public.appointments'" in pre_mig_stderr
    assert "Missing RLS helper function 'public.rls_staff_login_email_exists'" in pre_mig_stderr
    assert "Table 'public.alembic_version' does not exist" in pre_mig_stderr
    assert "Live --app-url RLS probe failed: table 'public.appointments' does not exist" in pre_mig_stderr

    # Also verify InsufficientPrivilege inside verify_app_connection is captured as diagnostic
    def _insuff_priv_app_handler(sql_text: str, params):
        if "SELECT current_user" in sql_text:
            return [("app_user",)]
        if "to_regclass('public.appointments')" in sql_text:
            return [(True,)]
        raise psycopg.errors.InsufficientPrivilege("permission denied for table appointments")

    insuff_conns = iter(
        [
            _FakePsycopgConnection(_ok_migration_handler),
            _FakePsycopgConnection(_insuff_priv_app_handler),
        ]
    )
    monkeypatch.setattr(mod.psycopg, "connect", lambda *a, **kw: next(insuff_conns))
    rc_insuff = mod.main(
        [
            "--migration-url",
            "postgresql://neondb_owner:pw@ep-direct.neon.tech/neondb",
            "--role",
            "app_user",
            "--verify-only",
            "--app-url",
            "postgresql://app_user:pw@ep-pooler.neon.tech/neondb",
        ]
    )
    assert rc_insuff == 1
    assert "Live --app-url RLS probe failed on public.appointments" in capsys.readouterr().err
