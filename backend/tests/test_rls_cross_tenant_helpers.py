"""Unit tests verifying PostgreSQL RLS ordering and cross-tenant helper dispatch."""
from types import SimpleNamespace
import uuid

from fastapi.security import HTTPAuthorizationCredentials
from starlette.requests import Request

import app.api.deps as deps_mod
import app.core.database as db_mod
from app.core.security import create_access_token, hash_refresh_token
from app.models.doctor import Doctor
from app.models.refresh_token import RefreshToken
from app.models.staff import StaffMember
from app.models.tenant import Tenant
from app.services.auth_service import AuthService
from app.services.tenant_service import rename_tenant_slug
from datetime import datetime, timedelta, timezone


def _seed_clinic_and_staff(db_session, slug_prefix: str, email: str, username: str):
    doc = Doctor(
        email=f"owner-{slug_prefix}@clinic.com",
        full_name=f"Dr. {slug_prefix}",
        auth_provider="email",
        is_active=True,
        email_verified=True,
    )
    db_session.add(doc)
    db_session.flush()

    tenant = Tenant(
        doctor_id=doc.id,
        slug=f"{slug_prefix}-{uuid.uuid4().hex[:6]}",
        clinic_name=f"Clinic {slug_prefix}",
        status="active",
    )
    db_session.add(tenant)
    db_session.flush()

    staff = StaffMember(
        doctor_id=doc.id,
        tenant_id=tenant.id,
        full_name=f"Staff {slug_prefix}",
        role="Receptionist",
        status="active",
        can_login=True,
        email=email,
        username=username,
        token_version=1,
    )
    db_session.add(staff)
    db_session.commit()
    return doc, tenant, staff


def test_get_current_doctor_sets_rls_context_before_staff_query(db_session, monkeypatch):
    doc, tenant, staff = _seed_clinic_and_staff(
        db_session,
        "rls-deps",
        "staff.deps@clinic.com",
        "staff@rls-deps.gosmartclinic.com",
    )

    events = []
    orig_set = deps_mod.set_db_tenant_context
    orig_query = db_session.query

    def spy_set(db, tid):
        events.append(("set_db_tenant_context", tid))
        return orig_set(db, tid)

    def spy_query(*entities, **kwargs):
        if entities and entities[0] is StaffMember:
            events.append(("query_staff", None))
        return orig_query(*entities, **kwargs)

    monkeypatch.setattr(deps_mod, "set_db_tenant_context", spy_set)
    monkeypatch.setattr(db_session, "query", spy_query)

    token = create_access_token(
        subject=str(staff.id),
        token_version=1,
        tenant_id=str(tenant.id),
        scope="tenant",
        claims={
            "user_type": "staff",
            "staff_id": str(staff.id),
            "doctor_id": str(doc.id),
            "token_version": 1,
        },
    )
    req = Request({
        "type": "http",
        "method": "GET",
        "path": "/api/v1/appointments",
        "headers": [],
        "query_string": b"",
    })

    resolved = deps_mod.get_current_doctor(
        request=req,
        credentials=HTTPAuthorizationCredentials(scheme="Bearer", credentials=token),
        db=db_session,
    )
    assert resolved.id == doc.id
    assert events.index(("set_db_tenant_context", tenant.id)) < events.index(("query_staff", None))


def test_refresh_session_sets_rls_context_before_staff_query_and_post_commit_reload(
    db_session, monkeypatch
):
    doc, tenant, staff = _seed_clinic_and_staff(
        db_session,
        "rls-refresh",
        "staff.refresh@clinic.com",
        "staff@rls-refresh.gosmartclinic.com",
    )
    raw_rt = f"rt_{uuid.uuid4().hex}"
    db_session.add(
        RefreshToken(
            user_id=staff.id,
            tenant_id=tenant.id,
            scope="tenant",
            user_type="staff",
            token_hash=hash_refresh_token(raw_rt),
            family_id=uuid.uuid4(),
            token_version=1,
            expires_at=datetime.now(timezone.utc) + timedelta(days=7),
        )
    )
    db_session.commit()

    events = []
    orig_set = db_mod.set_db_tenant_context
    orig_query = db_session.query
    orig_commit = db_session.commit

    def spy_set(db, tid):
        events.append(("set_db_tenant_context", tid))
        return orig_set(db, tid)

    def spy_query(*entities, **kwargs):
        if entities and entities[0] is StaffMember:
            events.append(("query_staff", None))
        return orig_query(*entities, **kwargs)

    def spy_commit():
        events.append(("commit", None))
        return orig_commit()

    monkeypatch.setattr(db_mod, "set_db_tenant_context", spy_set)
    monkeypatch.setattr(db_session, "query", spy_query)
    monkeypatch.setattr(db_session, "commit", spy_commit)

    res = AuthService.refresh_session(db_session, raw_rt, host_ctx=None, request=None)
    assert res.doctor.staff_id == staff.id

    first_set_idx = events.index(("set_db_tenant_context", tenant.id))
    staff_query_idx = events.index(("query_staff", None))
    assert first_set_idx < staff_query_idx

    # Also re-binds after commit before _build_staff_auth_response reloads staff
    last_commit_idx = len(events) - 1 - events[::-1].index(("commit", None))
    assert ("set_db_tenant_context", tenant.id) in events[last_commit_idx + 1 :]


def test_cross_tenant_helpers_sqlite_and_postgres_dialect_dispatch(db_session):
    _, tenant_a, staff_a = _seed_clinic_and_staff(
        db_session,
        "rls-a",
        "shared.staff@clinic.com",
        "priya@target-host.localhost:3000",
    )
    _, tenant_b, _ = _seed_clinic_and_staff(
        db_session,
        "rls-b",
        "other.staff@clinic.com",
        "alex@other-host.localhost:3000",
    )

    assert db_mod.staff_login_email_exists(db_session, "SHARED.STAFF@CLINIC.COM") is True
    assert db_mod.staff_login_email_exists(db_session, "shared.staff@clinic.com", exclude_staff_id=staff_a.id) is False
    assert db_mod.staff_login_email_exists(db_session, "nobody@clinic.com") is False

    conflicts = db_mod.get_conflicting_staff_usernames_for_host(
        db_session, tenant_b.id, "target-host.localhost:3000"
    )
    assert conflicts == {"priya@target-host.localhost:3000"}

    # Verify PostgreSQL dialect branch calls the SECURITY DEFINER SQL functions cleanly
    recorded = []

    class FakeResult:
        def __init__(self, scalar_val=None, rows=None):
            self._scalar = scalar_val
            self._rows = rows or []

        def scalar(self):
            return self._scalar

        def fetchall(self):
            return self._rows

    class FakePgDb:
        def get_bind(self):
            return SimpleNamespace(dialect=SimpleNamespace(name="postgresql"))

        def execute(self, stmt, params):
            sql = str(stmt)
            recorded.append((sql, params))
            if "rls_staff_login_email_exists" in sql:
                return FakeResult(scalar_val=True)
            return FakeResult(rows=[("priya@target-host.gosmartclinic.com",)])

    fake_db = FakePgDb()
    assert db_mod.staff_login_email_exists(fake_db, "User@Clinic.com", exclude_staff_id=staff_a.id) is True
    assert "public.rls_staff_login_email_exists" in recorded[0][0]
    assert recorded[0][1]["email"] == "user@clinic.com"
    assert recorded[0][1]["exclude_id"] == str(staff_a.id)

    pg_conflicts = db_mod.get_conflicting_staff_usernames_for_host(
        fake_db, tenant_a.id, "Target-Host.GoSmartClinic.com"
    )
    assert pg_conflicts == {"priya@target-host.gosmartclinic.com"}
    assert "public.rls_conflicting_staff_usernames" in recorded[1][0]
    assert recorded[1][1]["host"] == "target-host.gosmartclinic.com"


def test_rename_tenant_slug_avoids_cross_tenant_username_collision(db_session):
    from app.core.config import get_settings

    target_host = get_settings().tenant_hostname("brand-new-care")
    _, tenant_a, _ = _seed_clinic_and_staff(
        db_session,
        "slug-a",
        "a@clinic.com",
        f"priya@{target_host}",
    )
    doc_b, tenant_b, staff_b = _seed_clinic_and_staff(
        db_session,
        "slug-b",
        "b@clinic.com",
        f"priya@{get_settings().tenant_hostname('old-clinic')}",
    )
    db_session.refresh(doc_b)

    resp = rename_tenant_slug(
        db_session,
        doc_b,
        "brand-new-care",
    )
    assert resp.new_slug == "brand-new-care"
    db_session.refresh(staff_b)
    assert staff_b.username == f"priya1@{target_host}"
    assert tenant_a.id != tenant_b.id
