"""030_enable_postgres_rls

Revision ID: 030_enable_postgres_rls
Revises: 029_subdomain_workspaces_foundation
Create Date: 2026-12-13 00:20:00.000000

Enables and FORCES PostgreSQL Row-Level Security (RLS) on the 5 core tenant data tables:
- staff_members
- appointments
- schedules
- idempotency_records
- audit_events

Auth/host-bootstrap tables (tenants, tenant_domains, doctors, refresh_tokens,
email_verification_tokens) intentionally remain outside RLS so unauthenticated apex
refresh/verification/password-reset flows and host resolution never deadlock on fail-closed RLS.

Role Separation Reference (Production / Staging / CI):
  -- Run as superuser / migration_user after `alembic upgrade head`:
  CREATE ROLE app_user LOGIN PASSWORD '<secret>' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  GRANT USAGE ON SCHEMA public TO app_user;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
  GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO app_user;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_user;
"""
from typing import Sequence, Union

from alembic import op


# revision identifiers, used by Alembic.
revision: str = "030_enable_postgres_rls"
down_revision: Union[str, Sequence[str], None] = "029_subdomain_workspaces_foundation"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

RLS_TENANT_TABLES = (
    "staff_members",
    "appointments",
    "schedules",
    "idempotency_records",
    "audit_events",
)


def upgrade() -> None:
    if op.get_context().dialect.name != "postgresql":
        return

    for table_name in RLS_TENANT_TABLES:
        op.execute(f"ALTER TABLE {table_name} ENABLE ROW LEVEL SECURITY;")
        op.execute(f"ALTER TABLE {table_name} FORCE ROW LEVEL SECURITY;")
        op.execute(f"DROP POLICY IF EXISTS tenant_isolation ON {table_name};")
        op.execute(
            f"""
            CREATE POLICY tenant_isolation ON {table_name}
              USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
              WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
            """
        )


def downgrade() -> None:
    if op.get_context().dialect.name != "postgresql":
        return

    for table_name in reversed(RLS_TENANT_TABLES):
        op.execute(f"DROP POLICY IF EXISTS tenant_isolation ON {table_name};")
        op.execute(f"ALTER TABLE {table_name} NO FORCE ROW LEVEL SECURITY;")
        op.execute(f"ALTER TABLE {table_name} DISABLE ROW LEVEL SECURITY;")
