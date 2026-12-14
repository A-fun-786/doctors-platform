"""031_rls_cross_tenant_helpers

Revision ID: 031_rls_cross_tenant_helpers
Revises: 030_enable_postgres_rls
Create Date: 2026-12-14 12:25:00.000000

Adds narrow SECURITY DEFINER PostgreSQL functions for the two intentionally
cross-tenant uniqueness checks on `staff_members`:
1. `public.rls_staff_login_email_exists(p_email TEXT, p_exclude_staff_id UUID DEFAULT NULL)`
   Returns a boolean indicating whether a login-enabled staff member already
   claims `p_email`, so apex doctor registration/OAuth and staff creation/update
   enforce Issue #36 and global email uniqueness under FORCE ROW LEVEL SECURITY
   with NOBYPASSRLS roles without exposing any staff rows or PII.
2. `public.rls_conflicting_staff_usernames(p_exclude_tenant_id UUID, p_host TEXT)`
   Returns only lowercased usernames belonging to other tenants on `p_host` so
   slug rename collision suffixing respects global `uq_staff_username_lower`.
"""
from typing import Sequence, Union

from alembic import op


# revision identifiers, used by Alembic.
revision: str = "031_rls_cross_tenant_helpers"
down_revision: Union[str, Sequence[str], None] = "030_enable_postgres_rls"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if op.get_context().dialect.name != "postgresql":
        return

    op.execute(
        """
        CREATE OR REPLACE FUNCTION public.rls_staff_login_email_exists(
            p_email TEXT,
            p_exclude_staff_id UUID DEFAULT NULL
        )
        RETURNS BOOLEAN
        LANGUAGE sql
        STABLE
        SECURITY DEFINER
        SET search_path = public, pg_temp
        AS $$
            SELECT EXISTS (
                SELECT 1
                FROM public.staff_members
                WHERE lower(email) = lower(p_email)
                  AND can_login IS TRUE
                  AND (p_exclude_staff_id IS NULL OR id <> p_exclude_staff_id)
            );
        $$;
        """
    )
    op.execute(
        "GRANT EXECUTE ON FUNCTION public.rls_staff_login_email_exists(TEXT, UUID) TO PUBLIC;"
    )

    op.execute(
        """
        CREATE OR REPLACE FUNCTION public.rls_conflicting_staff_usernames(
            p_exclude_tenant_id UUID,
            p_host TEXT
        )
        RETURNS TABLE(username TEXT)
        LANGUAGE sql
        STABLE
        SECURITY DEFINER
        SET search_path = public, pg_temp
        AS $$
            SELECT lower(sm.username) AS username
            FROM public.staff_members AS sm
            WHERE sm.tenant_id IS DISTINCT FROM p_exclude_tenant_id
              AND sm.username IS NOT NULL
              AND split_part(lower(sm.username), '@', 2) = lower(p_host);
        $$;
        """
    )
    op.execute(
        "GRANT EXECUTE ON FUNCTION public.rls_conflicting_staff_usernames(UUID, TEXT) TO PUBLIC;"
    )


def downgrade() -> None:
    if op.get_context().dialect.name != "postgresql":
        return

    op.execute("DROP FUNCTION IF EXISTS public.rls_conflicting_staff_usernames(UUID, TEXT);")
    op.execute("DROP FUNCTION IF EXISTS public.rls_staff_login_email_exists(TEXT, UUID);")
