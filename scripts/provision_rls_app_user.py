#!/usr/bin/env python3
"""Idempotent least-privilege PostgreSQL role provisioner and RLS verifier for P0-3.

Provisions and verifies a NOBYPASSRLS runtime role (default: `app_user`) using a
direct owner/migration connection (`MIGRATION_DATABASE_URL`), while keeping
`alembic_version` read-only and locking down `SECURITY DEFINER` RLS helpers.
"""

from __future__ import annotations

import argparse
import os
import re
import sys
from collections.abc import Sequence
from typing import Any
from urllib.parse import urlsplit

import psycopg
from psycopg import sql

ROLE_NAME_PATTERN = re.compile(r"^[a-z_][a-z0-9_]{0,62}$")
RESERVED_ROLE_NAMES = frozenset(
    {
        "postgres",
        "neondb_owner",
        "neon_superuser",
        "rdsadmin",
        "cloudsqlsuperuser",
    }
)
MIN_PRODUCTION_PASSWORD_LENGTH = 16

RLS_TENANT_TABLES = (
    "staff_members",
    "appointments",
    "schedules",
    "idempotency_records",
    "audit_events",
    "inventory_items",
    "inventory_batches",
    "inventory_transactions",
)

RLS_HELPER_FUNCTIONS = (
    "rls_staff_login_email_exists",
    "rls_conflicting_staff_usernames",
)

HELPER_FUNCTION_SIGNATURES = (
    "public.rls_staff_login_email_exists(TEXT, UUID)",
    "public.rls_conflicting_staff_usernames(UUID, TEXT)",
)


def validate_role_name(role: str) -> str:
    """Validate that `role` is a safe, non-reserved lowercase PostgreSQL identifier."""
    if not isinstance(role, str) or not ROLE_NAME_PATTERN.fullmatch(role):
        raise ValueError(
            "Role name must match ^[a-z_][a-z0-9_]{0,62}$ (lowercase letters, digits, underscores)."
        )
    if role in RESERVED_ROLE_NAMES or role.startswith("pg_"):
        raise ValueError(
            f"Refusing to manage reserved administrative/system PostgreSQL role '{role}'."
        )
    return role


def validate_password(password: str | None, *, allow_weak_password: bool = False) -> str:
    """Enforce non-empty and minimum-length password policy without echoing secrets."""
    if not password or not password.strip():
        raise ValueError(
            "App user password is required (pass --password or set APP_USER_PASSWORD)."
        )
    if not allow_weak_password and len(password) < MIN_PRODUCTION_PASSWORD_LENGTH:
        raise ValueError(
            f"App user password must be at least {MIN_PRODUCTION_PASSWORD_LENGTH} characters "
            "(use --allow-weak-password only for local or CI testing)."
        )
    return password


def normalize_libpq_url(url: str | None) -> str:
    """Normalize SQLAlchemy PostgreSQL URLs (`postgresql+psycopg://`, `postgres://`) to `postgresql://`."""
    cleaned = (url or "").strip()
    if not cleaned:
        raise ValueError(
            "Database URL is required (pass --migration-url or set MIGRATION_DATABASE_URL)."
        )

    scheme, sep, rest = cleaned.partition("://")
    if not sep:
        raise ValueError("Invalid database URL: missing '://' scheme separator.")

    scheme_lower = scheme.lower()
    if scheme_lower == "postgres" or scheme_lower == "postgresql" or scheme_lower.startswith("postgresql+"):
        normalized = f"postgresql://{rest}"
    else:
        raise ValueError(
            f"Unsupported database URL scheme '{scheme}'; expected postgresql:// or postgres://."
        )

    parsed = urlsplit(normalized)
    if not parsed.hostname and not parsed.path.lstrip("/"):
        raise ValueError("Invalid PostgreSQL URL: missing host and database name.")

    return normalized


def is_pooler_url(url: str) -> bool:
    """Return True if the normalized URL targets a Neon PgBouncer `-pooler.` host."""
    try:
        host = (urlsplit(url).hostname or "").lower()
    except ValueError:
        return False
    return "-pooler." in host


def provision_app_user(conn: Any, *, role: str, password: str) -> dict[str, Any]:
    """Idempotently create/update least-privilege `role` and apply schema/table/function grants."""
    role = validate_role_name(role)

    preflight_row = conn.execute(
        "SELECT current_user, current_database(), r.rolsuper, r.rolbypassrls, r.rolcreaterole "
        "FROM pg_roles AS r WHERE r.rolname = current_user"
    ).fetchone()
    if preflight_row is None:
        raise RuntimeError("Unable to inspect current_user privileges in pg_roles.")

    current_user = str(preflight_row[0])
    current_db = str(preflight_row[1])
    is_super = bool(preflight_row[2])
    is_bypassrls = bool(preflight_row[3])
    is_createrole = bool(preflight_row[4])

    if not ((is_super or is_bypassrls) and (is_super or is_createrole)):
        raise RuntimeError(
            f"Connected role '{current_user}' lacks required privileges "
            "(need rolsuper/rolbypassrls and rolcreaterole). "
            "Connect with the direct owner MIGRATION_DATABASE_URL (e.g., 'neondb_owner')."
        )
    if current_user == role:
        raise RuntimeError(
            f"Refusing to provision target role '{role}' while connected as '{current_user}'."
        )

    role_exists_row = conn.execute(
        "SELECT 1 FROM pg_roles WHERE rolname = %s",
        (role,),
    ).fetchone()

    role_ident = sql.Identifier(role)
    pw_lit = sql.Literal(password)
    if role_exists_row is None:
        conn.execute(
            sql.SQL(
                "CREATE ROLE {role} LOGIN PASSWORD {pw} "
                "NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;"
            ).format(role=role_ident, pw=pw_lit)
        )
        action = "created"
    else:
        conn.execute(
            sql.SQL(
                "ALTER ROLE {role} LOGIN PASSWORD {pw} "
                "NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;"
            ).format(role=role_ident, pw=pw_lit)
        )
        action = "updated"

    conn.execute(
        sql.SQL("GRANT CONNECT ON DATABASE {db} TO {role};").format(
            db=sql.Identifier(current_db),
            role=role_ident,
        )
    )
    conn.execute(
        sql.SQL("REVOKE CREATE ON SCHEMA public FROM {role};").format(role=role_ident)
    )
    conn.execute(
        sql.SQL("GRANT USAGE ON SCHEMA public TO {role};").format(role=role_ident)
    )
    conn.execute(
        sql.SQL(
            "GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO {role};"
        ).format(role=role_ident)
    )
    conn.execute(
        sql.SQL("GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO {role};").format(
            role=role_ident
        )
    )

    alembic_row = conn.execute(
        "SELECT to_regclass('public.alembic_version') IS NOT NULL"
    ).fetchone()
    if alembic_row and bool(alembic_row[0]):
        conn.execute(
            sql.SQL(
                "REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.alembic_version FROM {role};"
            ).format(role=role_ident)
        )

    conn.execute(
        sql.SQL("GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO {role};").format(
            role=role_ident
        )
    )

    for sig in HELPER_FUNCTION_SIGNATURES:
        regproc_row = conn.execute(
            "SELECT to_regprocedure(%s) IS NOT NULL",
            (sig.lower(),),
        ).fetchone()
        if regproc_row and bool(regproc_row[0]):
            conn.execute(sql.SQL(f"REVOKE ALL ON FUNCTION {sig} FROM PUBLIC;"))
            conn.execute(
                sql.SQL(f"GRANT EXECUTE ON FUNCTION {sig} TO {{role}};").format(
                    role=role_ident
                )
            )

    conn.execute(
        sql.SQL(
            "ALTER DEFAULT PRIVILEGES IN SCHEMA public "
            "GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO {role};"
        ).format(role=role_ident)
    )
    conn.execute(
        sql.SQL(
            "ALTER DEFAULT PRIVILEGES IN SCHEMA public "
            "GRANT USAGE, SELECT ON SEQUENCES TO {role};"
        ).format(role=role_ident)
    )

    return {
        "action": action,
        "role": role,
        "database": current_db,
        "operator": current_user,
    }


def verify_rls_setup(conn: Any, *, role: str) -> list[str]:
    """Verify least-privilege role attributes, FORCE RLS tables, helper functions, and alembic_version."""
    role = validate_role_name(role)
    errors: list[str] = []

    role_row = conn.execute(
        "SELECT rolcanlogin, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole "
        "FROM pg_roles WHERE rolname = %s",
        (role,),
    ).fetchone()

    role_exists = role_row is not None
    if not role_exists:
        errors.append(f"Role '{role}' does not exist.")
    else:
        can_login = bool(role_row[0])
        is_super = bool(role_row[1])
        is_bypass = bool(role_row[2])
        can_createdb = bool(role_row[3])
        can_createrole = bool(role_row[4])
        bad_attrs: list[str] = []
        if not can_login:
            bad_attrs.append("rolcanlogin=False")
        if is_super:
            bad_attrs.append("rolsuper=True")
        if is_bypass:
            bad_attrs.append("rolbypassrls=True")
        if can_createdb:
            bad_attrs.append("rolcreatedb=True")
        if can_createrole:
            bad_attrs.append("rolcreaterole=True")
        if bad_attrs:
            errors.append(
                f"Role '{role}' violates least-privilege attributes ({', '.join(bad_attrs)})."
            )

    table_rows = conn.execute(
        "SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity "
        "FROM pg_class AS c "
        "JOIN pg_namespace AS n ON n.oid = c.relnamespace "
        "WHERE n.nspname = 'public' "
        "AND c.relname = ANY(%s)",
        (list(RLS_TENANT_TABLES),),
    ).fetchall()
    table_map = {str(r[0]): (bool(r[1]), bool(r[2])) for r in table_rows}
    for tbl in RLS_TENANT_TABLES:
        if tbl not in table_map:
            errors.append(
                f"Missing RLS tenant table 'public.{tbl}' (run 'alembic upgrade head')."
            )
            continue
        rls_enabled, rls_forced = table_map[tbl]
        if not rls_enabled or not rls_forced:
            errors.append(
                f"Table 'public.{tbl}' does not enforce FORCE ROW LEVEL SECURITY "
                f"(relrowsecurity={rls_enabled}, relforcerowsecurity={rls_forced}; "
                "apply migrations 030_enable_postgres_rls / 032_inventory_management)."
            )

    if role_exists:
        fn_rows = conn.execute(
            "SELECT p.proname, p.prosecdef, (r.rolsuper OR r.rolbypassrls) AS owner_can_bypass, "
            "has_function_privilege('public', p.oid, 'EXECUTE') AS public_exec, "
            "has_function_privilege(%s, p.oid, 'EXECUTE') AS role_exec "
            "FROM pg_proc AS p "
            "JOIN pg_namespace AS n ON n.oid = p.pronamespace "
            "JOIN pg_roles AS r ON r.oid = p.proowner "
            "WHERE n.nspname = 'public' "
            "AND p.proname IN ('rls_staff_login_email_exists', 'rls_conflicting_staff_usernames')",
            (role,),
        ).fetchall()
        fn_map = {
            str(r[0]): (bool(r[1]), bool(r[2]), bool(r[3]), bool(r[4])) for r in fn_rows
        }
        for fn_name in RLS_HELPER_FUNCTIONS:
            if fn_name not in fn_map:
                errors.append(
                    f"Missing RLS helper function 'public.{fn_name}' "
                    "(apply migration 031_rls_cross_tenant_helpers)."
                )
                continue
            prosecdef, owner_can_bypass, public_exec, role_exec = fn_map[fn_name]
            if not prosecdef:
                errors.append(f"Function 'public.{fn_name}' is not SECURITY DEFINER.")
            if not owner_can_bypass:
                errors.append(
                    f"Owner of 'public.{fn_name}' lacks SUPERUSER/BYPASSRLS."
                )
            if public_exec:
                errors.append(
                    f"PUBLIC must NOT have EXECUTE privilege on 'public.{fn_name}'."
                )
            if not role_exec:
                errors.append(
                    f"Role '{role}' lacks EXECUTE privilege on 'public.{fn_name}'."
                )

        alembic_row = conn.execute(
            "SELECT "
            "to_regclass('public.alembic_version') IS NOT NULL, "
            "CASE WHEN to_regclass('public.alembic_version') IS NOT NULL "
            "     THEN has_table_privilege(%s, 'public.alembic_version', 'INSERT') ELSE FALSE END, "
            "CASE WHEN to_regclass('public.alembic_version') IS NOT NULL "
            "     THEN has_table_privilege(%s, 'public.alembic_version', 'UPDATE') ELSE FALSE END, "
            "CASE WHEN to_regclass('public.alembic_version') IS NOT NULL "
            "     THEN has_table_privilege(%s, 'public.alembic_version', 'DELETE') ELSE FALSE END, "
            "CASE WHEN to_regclass('public.alembic_version') IS NOT NULL "
            "     THEN has_table_privilege(%s, 'public.alembic_version', 'TRUNCATE') ELSE FALSE END",
            (role, role, role, role),
        ).fetchone()
        if not alembic_row or not bool(alembic_row[0]):
            errors.append(
                "Table 'public.alembic_version' does not exist (run 'alembic upgrade head' first)."
            )
        else:
            priv_names = ("INSERT", "UPDATE", "DELETE", "TRUNCATE")
            bad_privs = [
                priv for priv, has_priv in zip(priv_names, alembic_row[1:]) if bool(has_priv)
            ]
            if bad_privs:
                errors.append(
                    f"Role '{role}' has disallowed write privilege(s) ({', '.join(bad_privs)}) "
                    "on 'public.alembic_version'."
                )

    return errors


def verify_app_connection(app_conn: Any, *, role: str) -> list[str]:
    """Verify live `app_user` session identity and fail-closed RLS behavior."""
    role = validate_role_name(role)
    errors: list[str] = []

    user_row = app_conn.execute("SELECT current_user").fetchone()
    actual_user = str(user_row[0]) if user_row else ""
    if actual_user != role:
        errors.append(
            f"--app-url connected as '{actual_user or '<unknown>'}' instead of expected role '{role}'."
        )

    try:
        exists_row = app_conn.execute(
            "SELECT to_regclass('public.appointments') IS NOT NULL"
        ).fetchone()
        if not exists_row or not bool(exists_row[0]):
            errors.append(
                "Live --app-url RLS probe failed: table 'public.appointments' does not exist "
                "(run 'alembic upgrade head' first)."
            )
            return errors

        count_row = app_conn.execute("SELECT COUNT(*) FROM public.appointments").fetchone()
        row_count = int(count_row[0]) if count_row and count_row[0] is not None else -1
        if row_count != 0:
            errors.append(
                f"Fail-closed RLS check failed on public.appointments without app.tenant_id "
                f"(expected 0 rows, got {row_count})."
            )
    except psycopg.Error as exc:
        errors.append(f"Live --app-url RLS probe failed on public.appointments: {exc}")

    return errors


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Idempotently provision and verify the non-owner NOBYPASSRLS PostgreSQL "
            "runtime role (app_user) for P0-3 RLS separation."
        )
    )
    parser.add_argument(
        "--migration-url",
        default=None,
        help="Direct owner PostgreSQL URL (defaults to MIGRATION_DATABASE_URL env var).",
    )
    parser.add_argument(
        "--role",
        default="app_user",
        help="Target least-privilege runtime role name (default: app_user).",
    )
    parser.add_argument(
        "--password",
        default=None,
        help="Password for the target role (defaults to APP_USER_PASSWORD env var; never echoed).",
    )
    parser.add_argument(
        "--verify-only",
        action="store_true",
        help="Skip provisioning mutations and only verify role, RLS, helper, and privilege state.",
    )
    parser.add_argument(
        "--app-url",
        default=None,
        help="Optional runtime app_user PostgreSQL URL to verify live connection and fail-closed RLS.",
    )
    parser.add_argument(
        "--allow-weak-password",
        action="store_true",
        help="Allow passwords shorter than 16 characters (for local/CI test environments only).",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    try:
        role = validate_role_name(args.role)
        raw_migration_url = (
            args.migration_url
            if args.migration_url is not None
            else os.environ.get("MIGRATION_DATABASE_URL")
        )
        migration_url = normalize_libpq_url(raw_migration_url)

        password: str | None = None
        if not args.verify_only:
            raw_password = (
                args.password
                if args.password is not None
                else os.environ.get("APP_USER_PASSWORD")
            )
            password = validate_password(
                raw_password,
                allow_weak_password=args.allow_weak_password,
            )

        app_url: str | None = None
        if args.app_url is not None:
            app_url = normalize_libpq_url(args.app_url)
    except ValueError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2

    if is_pooler_url(migration_url):
        print(
            "WARNING: --migration-url targets a Neon '-pooler.' endpoint; "
            "prefer the direct (non-pooler) owner URL for provisioning and migrations.",
            file=sys.stderr,
        )

    errors: list[str] = []
    try:
        with psycopg.connect(migration_url, autocommit=True) as conn:
            if not args.verify_only:
                assert password is not None
                summary = provision_app_user(conn, role=role, password=password)
                print(
                    f"Provisioned role '{summary['role']}' ({summary['action']}) "
                    f"on database '{summary['database']}' as '{summary['operator']}'."
                )

            errors = verify_rls_setup(conn, role=role)

        if app_url is not None:
            try:
                with psycopg.connect(app_url, autocommit=True) as app_conn:
                    errors.extend(verify_app_connection(app_conn, role=role))
            except psycopg.Error as exc:
                errors.append(f"Live --app-url connection/probe failed: {exc}")
    except (psycopg.Error, RuntimeError, ValueError) as exc:
        if errors:
            print("RLS role separation verification failed:", file=sys.stderr)
            for err in errors:
                print(f"  - {err}", file=sys.stderr)
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    if errors:
        print("RLS role separation verification failed:", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1

    print(f"PASS: RLS role '{role}' passed all least-privilege and enforcement checks.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
