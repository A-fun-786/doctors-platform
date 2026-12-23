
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


def test_auth_rate_limit_separate_buckets_behind_shared_edge_hop(client, monkeypatch):
    """With TRUSTED_PROXY_COUNT=2, two users sharing the same Edge hop get independent auth rate-limit buckets."""
    from app.core.rate_limit import limiter

    get_settings.cache_clear()
    try:
        monkeypatch.setattr(get_settings(), "TRUSTED_PROXY_COUNT", 2)
        limiter.reset()

        user_a_headers = {"X-Forwarded-For": "198.51.100.10, 76.76.21.99"}
        user_b_headers = {"X-Forwarded-For": "203.0.113.55, 76.76.21.99"}

        user_a_statuses = [
            client.post(
                "/api/v1/auth/login",
                json={"email": "user-a@test.com", "password": "wrongpassword123"},
                headers=user_a_headers,
            ).status_code
            for _ in range(5)
        ]
        user_b_statuses = [
            client.post(
                "/api/v1/auth/login",
                json={"email": "user-b@test.com", "password": "wrongpassword123"},
                headers=user_b_headers,
            ).status_code
            for _ in range(5)
        ]

        assert user_a_statuses == [401, 401, 401, 401, 401]
        assert user_b_statuses == [401, 401, 401, 401, 401]

        sixth_a = client.post(
            "/api/v1/auth/login",
            json={"email": "user-a@test.com", "password": "wrongpassword123"},
            headers=user_a_headers,
        )
        assert sixth_a.status_code == 429

        sixth_b = client.post(
            "/api/v1/auth/login",
            json={"email": "user-b@test.com", "password": "wrongpassword123"},
            headers=user_b_headers,
        )
        assert sixth_b.status_code == 429
    finally:
        limiter.reset()
        get_settings.cache_clear()


def test_request_logs_emit_xff_hop_count_and_low_proxy_warning(client, monkeypatch):
    """HTTP logs emit integer xff_hop_count without raw XFF IP values, and lifespan warns on low TRUSTED_PROXY_COUNT."""
    import asyncio
    import os
    from fastapi import Request
    from fastapi.testclient import TestClient
    import app.main as main_module
    from app.core.config import Settings
    from app.core.database import get_db

    settings_fields = set(Settings.model_fields.keys())
    for env_key in list(os.environ):
        if env_key.upper() in settings_fields:
            monkeypatch.delenv(env_key, raising=False)

    get_settings.cache_clear()
    try:
        monkeypatch.setattr(get_settings(), "TRUSTED_PROXY_COUNT", 2)

        captured_info = []
        captured_errors = []
        orig_info = main_module.logger.info
        orig_error = main_module.logger.error

        def capture_info(event, **kwargs):
            captured_info.append((event, kwargs))
            return orig_info(event, **kwargs)

        def capture_error(event, **kwargs):
            captured_errors.append((event, kwargs))
            return orig_error(event, **kwargs)

        monkeypatch.setattr(main_module.logger, "info", capture_info)
        monkeypatch.setattr(main_module.logger, "error", capture_error)

        res = client.get(
            "/api/v1/health",
            headers={"X-Forwarded-For": "1.2.3.4, 198.51.100.10, 76.76.21.99"},
        )
        assert res.status_code == 200

        req_logs = [kwargs for event, kwargs in captured_info if event == "http_request_success"]
        assert len(req_logs) == 1
        assert req_logs[0]["xff_hop_count"] == 3
        assert type(req_logs[0]["xff_hop_count"]) is int
        assert req_logs[0]["client_ip"] == "198.51.100.10"
        serialized_values = " ".join(str(v) for v in req_logs[0].values())
        assert "1.2.3.4" not in serialized_values
        assert "76.76.21.99" not in serialized_values

        captured_info.clear()
        res_no_xff = client.get("/api/v1/health")
        assert res_no_xff.status_code == 200
        no_xff_logs = [kwargs for event, kwargs in captured_info if event == "http_request_success"]
        assert len(no_xff_logs) == 1
        assert no_xff_logs[0]["xff_hop_count"] == 0

        # 5xx server error path logs xff_hop_count via http_request_server_error
        class FailingSession:
            def execute(self, *args, **kwargs):
                raise RuntimeError("Simulated DB outage")

        def failing_get_db():
            yield FailingSession()

        orig_override = main_module.app.dependency_overrides.get(get_db)
        main_module.app.dependency_overrides[get_db] = failing_get_db
        try:
            res_503 = client.get(
                "/api/v1/health/database",
                headers={"X-Forwarded-For": "198.51.100.10, 76.76.21.99"},
            )
            assert res_503.status_code == 503
        finally:
            if orig_override is None:
                main_module.app.dependency_overrides.pop(get_db, None)
            else:
                main_module.app.dependency_overrides[get_db] = orig_override

        server_err_logs = [kwargs for event, kwargs in captured_errors if event == "http_request_server_error"]
        assert len(server_err_logs) == 1
        assert server_err_logs[0]["xff_hop_count"] == 2
        assert type(server_err_logs[0]["xff_hop_count"]) is int
        assert server_err_logs[0]["client_ip"] == "198.51.100.10"
        assert "76.76.21.99" not in " ".join(str(v) for v in server_err_logs[0].values())

        # Unhandled middleware exception path logs xff_hop_count via http_request_unhandled_exception
        captured_errors.clear()
        unhandled_req = Request(
            {
                "type": "http",
                "method": "GET",
                "path": "/api/v1/boom",
                "headers": [(b"x-forwarded-for", b"1.2.3.4, 198.51.100.10, 76.76.21.99")],
                "client": ("10.0.0.5", 8000),
            }
        )

        async def boom_call_next(_request):
            raise RuntimeError("Simulated unhandled middleware exception")

        try:
            asyncio.run(main_module.request_lifecycle_middleware(unhandled_req, boom_call_next))
            assert False, "Expected RuntimeError to propagate"
        except RuntimeError:
            pass

        unhandled_logs = [kwargs for event, kwargs in captured_errors if event == "http_request_unhandled_exception"]
        assert len(unhandled_logs) == 1
        assert unhandled_logs[0]["xff_hop_count"] == 3
        assert type(unhandled_logs[0]["xff_hop_count"]) is int
        assert unhandled_logs[0]["client_ip"] == "198.51.100.10"
        unhandled_serialized = " ".join(str(v) for v in unhandled_logs[0].values())
        assert "1.2.3.4" not in unhandled_serialized
        assert "76.76.21.99" not in unhandled_serialized

        # Lifespan warning check for TRUSTED_PROXY_COUNT=1 in production and staging
        captured_warnings = []
        orig_warning = main_module.logger.warning

        def capture_warning(event, **kwargs):
            captured_warnings.append((event, kwargs))
            return orig_warning(event, **kwargs)

        monkeypatch.setattr(main_module.logger, "warning", capture_warning)
        # In CI, app.core.database.engine uses the superuser migration DB URL; isolate lifespan warning checks from RLS role enforcement.
        monkeypatch.setattr("app.core.db_roles.verify_runtime_rls_role", lambda *args, **kwargs: None)

        low_proxy_prod_settings = Settings(
            _env_file=None,
            ENVIRONMENT="production",
            ALLOW_MOCK_AUTH=False,
            JWT_SECRET_KEY="a" * 32,
            GOOGLE_CLIENT_ID="valid-id",
            DATABASE_URL="postgresql+psycopg://user:pass@localhost:5432/db",
            CORS_ORIGINS="https://gosmartclinic.com",
            EMAIL_BACKEND="resend",
            RESEND_API_KEY="re_valid_test_key",
            EMAIL_FROM="noreply@gosmartclinic.com",
            REDIS_URL="redis://localhost:6379/0",
            PROXY_SHARED_SECRET="proxy-secret-min-32-chars-prod-ok",
            TRUSTED_PROXY_COUNT=1,
            ALLOW_BYPASSRLS_RUNTIME_ROLE=True,
            INTERNAL_MAINTENANCE_SECRET="",
            STORAGE_BACKEND="s3",
            S3_BUCKET_NAME="bucket",
            S3_ACCESS_KEY_ID="key",
            S3_SECRET_ACCESS_KEY="secret",
            SENTRY_DSN="https://key@sentry.io/123",
        )
        monkeypatch.setattr(main_module, "get_settings", lambda: low_proxy_prod_settings)
        with TestClient(main_module.app):
            pass

        low_proxy_events = [
            kwargs for event, kwargs in captured_warnings if event == "production_low_trusted_proxy_count"
        ]
        assert len(low_proxy_events) == 1
        assert low_proxy_events[0]["trusted_proxy_count"] == 1
        assert low_proxy_events[0]["environment"] == "production"
        assert any(
            event == "production_maintenance_secret_missing" and kwargs.get("environment") == "production"
            for event, kwargs in captured_warnings
        )

        # Staging with TRUSTED_PROXY_COUNT=1 and empty INTERNAL_MAINTENANCE_SECRET also emits warnings
        captured_warnings.clear()
        low_proxy_staging_settings = Settings(
            _env_file=None,
            ENVIRONMENT="staging",
            REDIS_URL="redis://localhost:6379/0",
            PROXY_SHARED_SECRET="proxy-secret-min-32-chars-staging-ok",
            TRUSTED_PROXY_COUNT=1,
            ALLOW_BYPASSRLS_RUNTIME_ROLE=True,
            INTERNAL_MAINTENANCE_SECRET="",
        )
        monkeypatch.setattr(main_module, "get_settings", lambda: low_proxy_staging_settings)
        with TestClient(main_module.app):
            pass

        staging_low_proxy_events = [
            kwargs for event, kwargs in captured_warnings if event == "production_low_trusted_proxy_count"
        ]
        assert len(staging_low_proxy_events) == 1
        assert staging_low_proxy_events[0]["trusted_proxy_count"] == 1
        assert staging_low_proxy_events[0]["environment"] == "staging"
        assert any(
            event == "production_maintenance_secret_missing" and kwargs.get("environment") == "staging"
            for event, kwargs in captured_warnings
        )

        # With unset TRUSTED_PROXY_COUNT (defaults to 2) and INTERNAL_MAINTENANCE_SECRET set, warnings are absent
        for env_name, settings_kwargs in (
            (
                "production",
                dict(
                    ENVIRONMENT="production",
                    ALLOW_MOCK_AUTH=False,
                    JWT_SECRET_KEY="a" * 32,
                    GOOGLE_CLIENT_ID="valid-id",
                    DATABASE_URL="postgresql+psycopg://user:pass@localhost:5432/db",
                    CORS_ORIGINS="https://gosmartclinic.com",
                    EMAIL_BACKEND="resend",
                    RESEND_API_KEY="re_valid_test_key",
                    EMAIL_FROM="noreply@gosmartclinic.com",
                    REDIS_URL="redis://localhost:6379/0",
                    PROXY_SHARED_SECRET="proxy-secret-min-32-chars-prod-ok",
                    INTERNAL_MAINTENANCE_SECRET="maint-secret-ok",
                    STORAGE_BACKEND="s3",
                    S3_BUCKET_NAME="bucket",
                    S3_ACCESS_KEY_ID="key",
                    S3_SECRET_ACCESS_KEY="secret",
                    SENTRY_DSN="https://key@sentry.io/123",
                ),
            ),
            (
                "staging",
                dict(
                    ENVIRONMENT="staging",
                    REDIS_URL="redis://localhost:6379/0",
                    PROXY_SHARED_SECRET="proxy-secret-min-32-chars-staging-ok",
                    INTERNAL_MAINTENANCE_SECRET="maint-secret-ok",
                ),
            ),
        ):
            captured_warnings.clear()
            healthy_settings = Settings(_env_file=None, **settings_kwargs)
            assert healthy_settings.TRUSTED_PROXY_COUNT == 2, f"Expected default 2 for {env_name}"
            monkeypatch.setattr(main_module, "get_settings", lambda hs=healthy_settings: hs)
            with TestClient(main_module.app):
                pass

            assert not any(event == "production_low_trusted_proxy_count" for event, _ in captured_warnings)
            assert not any(event == "production_maintenance_secret_missing" for event, _ in captured_warnings)
    finally:
        get_settings.cache_clear()



