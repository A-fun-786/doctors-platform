import uuid
from datetime import date, time, timedelta
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.database import get_db, transactional
from app.core.exceptions import (
    ConflictException,
    NotFoundException,
    register_exception_handlers,
)
from app.core.rate_limit import limiter
from app.core.security import create_access_token
from app.main import app
from app.models.appointment import Appointment
from app.models.base import Base
from app.models.doctor import Doctor
from app.models.staff import StaffMember
from app.models.tenant import Tenant
from app.repositories import AppointmentRepository, StaffRepository, escape_ilike
from app.services.staff_service import StaffService

TEST_DATABASE_URL = "sqlite:///:memory:"
test_engine = create_engine(
    TEST_DATABASE_URL,
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)


@pytest.fixture(scope="function")
def db_session():
    Base.metadata.create_all(bind=test_engine)
    db = TestingSessionLocal()
    try:
        yield db
    finally:
        db.close()
        Base.metadata.drop_all(bind=test_engine)


@pytest.fixture(scope="function")
def client(db_session):
    def override_get_db():
        try:
            yield db_session
        except Exception:
            db_session.rollback()
            raise

    app.dependency_overrides[get_db] = override_get_db
    limiter.reset()
    with TestClient(app, raise_server_exceptions=False) as c:
        yield c
    app.dependency_overrides.clear()


@pytest.fixture
def clinic_env(db_session):
    doc1 = Doctor(
        email="owner1@clinic.test",
        full_name="Dr. Owner One",
        auth_provider="email",
    )
    doc2 = Doctor(
        email="owner2@clinic.test",
        full_name="Dr. Owner Two",
        auth_provider="email",
    )
    db_session.add_all([doc1, doc2])
    db_session.commit()
    db_session.refresh(doc1)
    db_session.refresh(doc2)

    t1 = Tenant(doctor_id=doc1.id, slug="clinic-one", clinic_name="Clinic One")
    t2 = Tenant(doctor_id=doc2.id, slug="clinic-two", clinic_name="Clinic Two")
    db_session.add_all([t1, t2])

    staff_list = [
        StaffMember(
            doctor_id=doc1.id,
            full_name="Alice Reception",
            phone="+91-9000000001",
            role="Receptionist",
            department="Front Desk",
            status="active",
            username="alice.rec",
            can_login=True,
            base_salary_paise=3500000,
            emergency_contact="9999999999",
            notes="Confidential HR note",
        ),
        StaffMember(
            doctor_id=doc1.id,
            full_name="Bob_100% Surgeon",
            phone="+91-9000000002",
            role="Surgeon",
            department="Clinical",
            status="active",
            username="bob.surg",
            can_login=False,
        ),
        StaffMember(
            doctor_id=doc1.id,
            full_name="Charlie Nurse",
            phone="+91-9000000003",
            role="Nurse",
            department="Nursing",
            status="on_leave",
            username="charlie.nurse",
            can_login=False,
        ),
        StaffMember(
            doctor_id=doc2.id,
            full_name="Foreign Staff",
            phone="+91-9000000004",
            role="Receptionist",
            department="Front Desk",
            status="active",
            username="foreign.staff",
            can_login=False,
        ),
    ]
    db_session.add_all(staff_list)
    db_session.commit()

    owner_token = create_access_token(str(doc1.id))
    staff_token = create_access_token(
        str(staff_list[0].id),
        claims={"user_type": "staff", "token_version": staff_list[0].token_version},
    )
    return {
        "doc1": doc1,
        "doc2": doc2,
        "staff": staff_list,
        "owner_headers": {"Authorization": f"Bearer {owner_token}"},
        "staff_headers": {"Authorization": f"Bearer {staff_token}"},
    }


def test_escape_ilike_escapes_wildcards():
    assert escape_ilike("100%_test\\path") == "100\\%\\_test\\\\path"


def test_staff_repository_tenant_isolation_and_pagination(db_session, clinic_env):
    repo = StaffRepository(db_session)
    doc1 = clinic_env["doc1"]
    foreign_staff = clinic_env["staff"][3]

    # Tenant isolation: doc1 cannot fetch doc2's staff
    assert repo.get_for_doctor(doc1.id, foreign_staff.id) is None

    # Pagination
    page1, total = repo.list_for_doctor(doc1.id, page=1, page_size=2)
    page2, _ = repo.list_for_doctor(doc1.id, page=2, page_size=2)
    assert total == 3
    assert len(page1) == 2
    assert len(page2) == 1
    assert {s.full_name for s in page1 + page2} == {
        "Alice Reception",
        "Bob_100% Surgeon",
        "Charlie Nurse",
    }


def test_staff_search_escapes_ilike_wildcards(client, clinic_env):
    # Searching "%" must only match Bob_100% Surgeon, not all staff
    res = client.get("/api/v1/staff?search=%25", headers=clinic_env["owner_headers"])
    assert res.status_code == 200
    data = res.json()
    assert len(data) == 1
    assert data[0]["full_name"] == "Bob_100% Surgeon"


def test_staff_endpoint_pagination_and_total_header(client, clinic_env):
    res = client.get("/api/v1/staff?page=1&page_size=2", headers=clinic_env["owner_headers"])
    assert res.status_code == 200
    assert res.headers.get("X-Total-Count") == "3"
    assert len(res.json()) == 2

    # Passing page_size without page defaults to page=1
    res_size_only = client.get("/api/v1/staff?page_size=2", headers=clinic_env["owner_headers"])
    assert res_size_only.status_code == 200
    assert res_size_only.headers.get("X-Total-Count") == "3"
    assert len(res_size_only.json()) == 2

    # Out-of-range page returns empty list with accurate total count
    res_empty = client.get("/api/v1/staff?page=99&page_size=2", headers=clinic_env["owner_headers"])
    assert res_empty.status_code == 200
    assert res_empty.headers.get("X-Total-Count") == "3"
    assert res_empty.json() == []


def test_staff_service_accepts_injected_repository(db_session, clinic_env):
    repo = StaffRepository(db_session)
    service = StaffService(db_session, repo=repo)
    items = service.list_staff(clinic_env["doc1"].id, status="on_leave")
    assert len(items) == 1
    assert items[0].full_name == "Charlie Nurse"


def test_transactional_context_manager_commits_and_rolls_back(db_session, clinic_env):
    doc1 = clinic_env["doc1"]

    # Successful transaction commits
    with transactional(db_session):
        db_session.add(
            StaffMember(
                doctor_id=doc1.id,
                full_name="Committed Member",
                phone="+91-9000000010",
                role="Clerk",
                department="Administration",
                status="active",
            )
        )
    assert StaffRepository(db_session).list_for_doctor(doc1.id, search="Committed Member")[1] == 1

    # Failed transaction rolls back atomically
    with pytest.raises(RuntimeError):
        with transactional(db_session):
            db_session.add(
                StaffMember(
                    doctor_id=doc1.id,
                    full_name="RolledBack Member",
                    phone="+91-9000000011",
                    role="Clerk",
                    department="Administration",
                    status="active",
                )
            )
            raise RuntimeError("Simulated mid-transaction failure")

    assert StaffRepository(db_session).list_for_doctor(doc1.id, search="RolledBack Member")[1] == 0


def test_centralized_exception_handlers_format_and_safety():
    isolated_app = FastAPI()
    register_exception_handlers(isolated_app)

    @isolated_app.get("/not-found")
    def raise_not_found():
        raise NotFoundException("Clinic record missing")

    @isolated_app.get("/conflict")
    def raise_conflict():
        raise ConflictException("Slot already taken", error_code="SLOT_CONFLICT")

    @isolated_app.get("/crash")
    def raise_unhandled():
        raise ValueError("secret-internal-db-password-leak")

    tc = TestClient(isolated_app, raise_server_exceptions=False)

    r1 = tc.get("/not-found", headers={"X-Request-Id": "req-123"})
    assert r1.status_code == 404
    assert r1.json()["detail"] == "Clinic record missing"
    assert r1.json()["error_code"] == "NOT_FOUND"
    assert r1.json()["request_id"] == "req-123"
    assert r1.headers["X-Request-Id"] == "req-123"

    r2 = tc.get("/conflict")
    assert r2.status_code == 409
    assert r2.json()["error_code"] == "SLOT_CONFLICT"

    r3 = tc.get("/crash")
    assert r3.status_code == 500
    assert r3.json()["error_code"] == "INTERNAL_SERVER_ERROR"
    assert "secret-internal-db-password-leak" not in r3.text


def test_input_validation_edge_cases(client, clinic_env):
    headers = clinic_env["owner_headers"]
    future_date = (date.today() + timedelta(days=5)).isoformat()

    # Whitespace-only patient_name rejected
    res_blank = client.post(
        "/api/v1/doctor/appointments",
        headers=headers,
        json={
            "patient_name": "   ",
            "date": future_date,
            "start_time": "10:00:00",
            "end_time": "10:30:00",
        },
    )
    assert res_blank.status_code == 422
    assert res_blank.json()["error_code"] == "VALIDATION_ERROR"
    assert "patient_name must not be blank" in res_blank.json()["detail"]
    assert len(res_blank.json()["errors"]) >= 1

    # Inverted date range rejected
    res_dates = client.get(
        "/api/v1/doctor/appointments?from=2026-12-20&to=2026-12-10",
        headers=headers,
    )
    assert res_dates.status_code == 400

    # Invalid pagination bounds rejected
    res_page = client.get("/api/v1/staff?page=0", headers=headers)
    assert res_page.status_code == 422


def test_rbac_and_security_headers(client, clinic_env):
    # Staff member cannot create staff (403) and sees masked HR fields
    res_create = client.post(
        "/api/v1/staff",
        headers=clinic_env["staff_headers"],
        json={
            "full_name": "Unauthorized Add",
            "phone": "+91-9000000099",
            "role": "Nurse",
            "department": "Nursing",
        },
    )
    assert res_create.status_code == 403

    res_list = client.get(
        "/api/v1/staff",
        headers={**clinic_env["staff_headers"], "Origin": "http://localhost:3000"},
    )
    assert res_list.status_code == 200
    assert res_list.headers["X-Content-Type-Options"] == "nosniff"
    assert res_list.headers["X-Frame-Options"] == "DENY"
    assert "X-Request-Id" in res_list.headers
    exposed = res_list.headers.get("Access-Control-Expose-Headers", "")
    assert "X-Total-Count" in exposed
    assert "X-Request-Id" in exposed
    alice = next(s for s in res_list.json() if s["username"] == "alice.rec")
    assert alice["base_salary_paise"] is None
    assert alice["emergency_contact"] is None
    assert alice["notes"] is None


def test_appointment_repository_and_indexes(db_session, clinic_env):
    doc1 = clinic_env["doc1"]
    appt_date = date.today() + timedelta(days=3)
    appt = Appointment(
        doctor_id=doc1.id,
        patient_name="Repo Patient",
        date=appt_date,
        start_time=time(9, 0),
        end_time=time(9, 30),
        status="BOOKED",
    )
    db_session.add(appt)
    db_session.commit()

    repo = AppointmentRepository(db_session)
    items, total = repo.list_for_doctor(doc1.id, status_filter="BOOKED", from_date=appt_date, to_date=appt_date)
    assert total == 1
    assert items[0].patient_name == "Repo Patient"

    appt_index_names = {idx.name for idx in Appointment.__table__.indexes}
    assert "ix_appointments_doctor_date_status" in appt_index_names
    staff_index_names = {idx.name for idx in StaffMember.__table__.indexes}
    assert "idx_staff_doctor_status" in staff_index_names
    assert "uq_staff_username_lower" in staff_index_names


@pytest.mark.parametrize(
    "orig,expected_status,expected_code",
    [
        (Exception("UNIQUE constraint failed: staff_members.username"), 409, "INTEGRITY_ERROR"),
        (type("UniqueViolation", (), {})(), 409, "INTEGRITY_ERROR"),
        (type("Pg3Unique", (), {"sqlstate": "23505"})(), 409, "INTEGRITY_ERROR"),
        (type("Pg2Unique", (), {"pgcode": "23505"})(), 409, "INTEGRITY_ERROR"),
        (
            type("Pg3NotNull", (), {"sqlstate": "23502", "__str__": lambda self: "duplicate entry in row"})(),
            500,
            "DATABASE_ERROR",
        ),
        (Exception("NOT NULL constraint failed: staff_members.doctor_id"), 500, "DATABASE_ERROR"),
        (Exception("FOREIGN KEY constraint failed"), 500, "DATABASE_ERROR"),
    ],
)
def test_integrity_error_handler_only_maps_unique_violations_to_409(orig, expected_status, expected_code):
    import asyncio
    import json
    from fastapi import FastAPI
    from sqlalchemy.exc import IntegrityError
    from starlette.requests import Request
    from app.core.exceptions import register_exception_handlers

    app = FastAPI()
    register_exception_handlers(app)
    handler = app.exception_handlers[IntegrityError]
    request = Request({"type": "http", "method": "POST", "path": "/api/v1/test", "headers": []})

    exc = IntegrityError("INSERT INTO staff_members ...", {}, orig)
    resp = asyncio.run(handler(request, exc))
    payload = json.loads(resp.body)

    assert resp.status_code == expected_status
    assert payload["error_code"] == expected_code
    assert "INSERT INTO" not in payload["detail"]
    assert "constraint failed" not in payload["detail"].lower()
