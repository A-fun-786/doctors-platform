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

    # Under FORCE ROW LEVEL SECURITY, SECURITY DEFINER functions execute with their
    # owner's privileges and still obey RLS unless the owner has SUPERUSER or BYPASSRLS.
    op.execute(
        """
        DO $$
        DECLARE
            v_can_bypass BOOLEAN;
            v_force_rls BOOLEAN;
        BEGIN
            SELECT (r.rolsuper OR r.rolbypassrls)
              INTO v_can_bypass
              FROM pg_roles AS r
             WHERE r.rolname = current_user;

            SELECT c.relforcerowsecurity
              INTO v_force_rls
              FROM pg_class AS c
              JOIN pg_namespace AS n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relname = 'staff_members';

            IF COALESCE(v_force_rls, FALSE) AND NOT COALESCE(v_can_bypass, FALSE) THEN
                RAISE EXCEPTION
                    'Migration role "%" must have SUPERUSER or BYPASSRLS so SECURITY DEFINER RLS helpers can query across tenants under FORCE ROW LEVEL SECURITY.',
                    current_user;
            END IF;
        END $$;
        """
    )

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
        "REVOKE ALL ON FUNCTION public.rls_staff_login_email_exists(TEXT, UUID) FROM PUBLIC;"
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
        "REVOKE ALL ON FUNCTION public.rls_conflicting_staff_usernames(UUID, TEXT) FROM PUBLIC;"
    )
    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
                GRANT EXECUTE ON FUNCTION public.rls_staff_login_email_exists(TEXT, UUID) TO app_user;
                GRANT EXECUTE ON FUNCTION public.rls_conflicting_staff_usernames(UUID, TEXT) TO app_user;
            END IF;
        END $$;
        """
    )


def downgrade() -> None:
    if op.get_context().dialect.name != "postgresql":
        return

    op.execute("DROP FUNCTION IF EXISTS public.rls_conflicting_staff_usernames(UUID, TEXT);")
    op.execute("DROP FUNCTION IF EXISTS public.rls_staff_login_email_exists(TEXT, UUID);")
