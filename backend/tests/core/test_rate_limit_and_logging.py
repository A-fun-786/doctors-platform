
from app.core.config import get_settings
from app.core.logging import get_logger, setup_logging
from app.core.sentry import init_sentry


def test_health_check_observability_fields(client):
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "healthy"
    assert data["service"] == "doctor-platform-api"
    assert "environment" in data
    assert "sentry_enabled" in data
    assert data["rate_limiting_enabled"] is True
    assert data["version"] == "0.1.0"


def test_auth_login_rate_limiting_triggers_429(client):
    # RATE_LIMIT_AUTH is 5/minute, so 5 requests should pass to route logic and 6th must return 429
    responses = []
    for _ in range(6):
        res = client.post(
            "/api/v1/auth/login",
            json={"email": "ratelimit-test@test.com", "password": "wrongpassword123"},
        )
        responses.append(res.status_code)

    # First 5 should be 401 Unauthorized (because bad credentials), 6th must be 429 Too Many Requests
    assert responses[:5] == [401, 401, 401, 401, 401]
    assert responses[5] == 429

    # Additional requests should continue to return 429
    res_429 = client.post(
        "/api/v1/auth/login",
        json={"email": "ratelimit-test@test.com", "password": "wrongpassword123"},
    )
    assert res_429.status_code == 429
    data = res_429.json()
    assert "Rate limit exceeded" in data.get("error", "")
    assert "Rate limit exceeded" in data.get("detail", "")


def test_sentry_init_with_empty_dsn():
    """Ensure init_sentry returns False and does not raise exception when DSN is empty."""
    settings = get_settings()
    original_dsn = settings.SENTRY_DSN
    try:
        settings.SENTRY_DSN = ""
        assert init_sentry() is False
    finally:
        settings.SENTRY_DSN = original_dsn


def test_logger_setup_and_levels():
    """Ensure setup_logging and get_logger configure and return bound structlog loggers."""
    logger = setup_logging()
    assert logger is not None

    test_logger = get_logger("test_unit")
    assert test_logger is not None
    # Verify logging at info and warning levels does not raise errors
    test_logger.info("test_info_event", metric=123)
    test_logger.warning("test_warning_event", reason="testing")


def test_request_logs_include_actor_context_and_clear_after_request(client, db_session, monkeypatch):
    """Ensure authenticated requests bind actor_type/actor_id/actor_role to HTTP logs and clear context afterwards."""
    import uuid
    import structlog
    import app.main as main_module
    from app.core.security import create_access_token
    from app.models.doctor import Doctor
    from app.models.staff import StaffMember

    owner = Doctor(
        id=uuid.uuid4(),
        email="log-owner@clinic.com",
        full_name="Clinic Owner",
        phone="+919876543210",
        onboarding_completed=True,
    )
    db_session.add(owner)
    db_session.flush()

    staff_doc = StaffMember(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        full_name="Dr. Staff Member",
        email="log-staff@clinic.com",
        phone="+919876543211",
        role="Doctor",
        department="Clinical",
        can_login=True,
        status="active",
        token_version=1,
    )
    db_session.add(staff_doc)
    db_session.commit()

    staff_token = create_access_token(
        subject=str(staff_doc.id),
        token_version=1,
        claims={"user_type": "staff"},
    )
    owner_token = create_access_token(
        subject=str(owner.id),
        token_version=1,
        claims={"user_type": "doctor"},
    )

    captured_events = []
    orig_info = main_module.logger.info
    orig_warning = main_module.logger.warning

    def capture_info(event, **kwargs):
        captured_events.append(("info", event, kwargs))
        return orig_info(event, **kwargs)

    def capture_warning(event, **kwargs):
        captured_events.append(("warning", event, kwargs))
        return orig_warning(event, **kwargs)

    monkeypatch.setattr(main_module.logger, "info", capture_info)
    monkeypatch.setattr(main_module.logger, "warning", capture_warning)

    res_403 = client.post(
        "/api/v1/doctor/appointments",
        json={
            "staff_id": str(staff_doc.id),
            "patient_name": "Test Patient",
            "date": "2026-10-05",
            "start_time": "10:00",
            "end_time": "10:30",
        },
        headers={"Authorization": f"Bearer {staff_token}"},
    )
    assert res_403.status_code == 403
    assert structlog.contextvars.get_contextvars() == {}
    warn_events = [e for e in captured_events if e[0] == "warning" and e[1] == "http_request_client_error"]
    assert len(warn_events) == 1
    assert warn_events[0][2]["actor_type"] == "staff"
    assert warn_events[0][2]["actor_id"] == str(staff_doc.id)
    assert warn_events[0][2]["actor_role"] == "Doctor"
    assert warn_events[0][2]["tenant_doctor_id"] == str(owner.id)

    captured_events.clear()
    res_owner = client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert res_owner.status_code == 200
    assert structlog.contextvars.get_contextvars() == {}
    info_events = [e for e in captured_events if e[0] == "info" and e[1] == "http_request_success"]
    assert len(info_events) == 1
    assert info_events[0][2]["actor_type"] == "doctor"
    assert info_events[0][2]["actor_id"] == str(owner.id)
    assert info_events[0][2]["actor_role"] == "Clinic Admin"
    assert info_events[0][2]["tenant_doctor_id"] == str(owner.id)

    # Also verify anonymous request has no leaked actor context
    captured_events.clear()
    res_health = client.get("/api/v1/health")
    assert res_health.status_code == 200
    health_events = [e for e in captured_events if e[0] == "info" and e[1] == "http_request_success"]
    assert len(health_events) == 1
    assert "actor_type" not in health_events[0][2]
    assert "actor_id" not in health_events[0][2]


def test_sentry_scrubs_phi_and_credentials_and_validates_sample_rates():
    """Verify Sentry hooks strip credentials/PHI and Settings validates sample rates."""
    import pytest
    from pydantic import ValidationError
    from app.core.config import Settings
    from app.core.sentry import _scrub_event, _scrub_breadcrumb

    event = {
        "user": {"email": "doc@clinic.com", "ip_address": "1.2.3.4"},
        "extra": {
            "patient_name": "Alice Patient",
            "patient_contact": "+919876543210",
            "password": "secret",
            "request_id": "req-123",
        },
        "request": {
            "headers": {"Authorization": "Bearer abc", "X-Request-Id": "req-123"},
            "data": {"otp": "123456", "slot": "09:00"},
        },
        "breadcrumbs": {
            "values": [
                {"data": {"phone": "9999999999", "status": 200}},
            ]
        },
    }
    scrubbed = _scrub_event(event, {})
    assert "user" not in scrubbed
    assert scrubbed["extra"]["patient_name"] == "[REDACTED]"
    assert scrubbed["extra"]["patient_contact"] == "[REDACTED]"
    assert scrubbed["extra"]["password"] == "[REDACTED]"
    assert scrubbed["extra"]["request_id"] == "req-123"
    assert scrubbed["request"]["headers"]["Authorization"] == "[REDACTED]"
    assert scrubbed["request"]["headers"]["X-Request-Id"] == "req-123"
    assert scrubbed["request"]["data"]["otp"] == "[REDACTED]"
    assert scrubbed["request"]["data"]["slot"] == "09:00"
    assert scrubbed["breadcrumbs"]["values"][0]["data"]["phone"] == "[REDACTED]"
    assert scrubbed["breadcrumbs"]["values"][0]["data"]["status"] == 200

    crumb = _scrub_breadcrumb({"data": {"email": "a@b.com", "action": "click"}}, {})
    assert crumb["data"]["email"] == "[REDACTED]"
    assert crumb["data"]["action"] == "click"

    with pytest.raises(ValidationError, match="Sentry sample rates"):
        Settings(_env_file=None, SENTRY_TRACES_SAMPLE_RATE=1.5)
    with pytest.raises(ValidationError, match="Sentry sample rates"):
        Settings(_env_file=None, SENTRY_PROFILES_SAMPLE_RATE=-0.1)


