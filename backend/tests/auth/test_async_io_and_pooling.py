import concurrent.futures
import json
import os
import tempfile
import threading
import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock, patch

import httpx
from fastapi import BackgroundTasks
from fastapi.testclient import TestClient
from google.auth.transport import requests as google_requests
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import QueuePool

from app.core.config import get_settings
from app.core.database import get_db
from app.core.rate_limit import limiter
from app.core.security import (
    _get_google_session,
    _google_certs_cache,
    close_google_http_session,
    hash_token,
    verify_google_token,
)
from app.main import app
from app.models.base import Base
from app.models.doctor import Doctor
from app.models.verification_token import EmailVerificationToken
from app.services.auth_service import auth_service
from app.services.email_service import (
    MemoryEmailBackend,
    ResendEmailBackend,
    close_resend_http_client,
    email_service,
)


def _create_temp_queuepool_engine():
    tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
    tmp.close()
    engine = create_engine(
        f"sqlite:///{tmp.name}",
        connect_args={"check_same_thread": False, "timeout": 10},
        poolclass=QueuePool,
        pool_size=1,
        max_overflow=0,
        pool_timeout=0.25,
    )
    Base.metadata.create_all(bind=engine)
    session_factory = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    return tmp.name, engine, session_factory


def test_register_closes_request_db_before_email_io():
    """
    Assert request DB session is closed and its QueuePool connection is released
    BEFORE email_service.send_verification_email executes inside BackgroundTasks.
    """
    db_path, pool_engine, PoolSessionLocal = _create_temp_queuepool_engine()
    events = []
    checked_out_during_email = []

    def override_get_db():
        db = PoolSessionLocal()
        orig_close = db.close

        def tracked_close():
            events.append("db_closed")
            return orig_close()

        db.close = tracked_close
        try:
            yield db
        except Exception:
            db.rollback()
            raise
        finally:
            orig_close()

    def fake_send_verification(*args, **kwargs):
        events.append("email_io")
        checked_out_during_email.append(pool_engine.pool.checkedout())
        return True

    app.dependency_overrides[get_db] = override_get_db
    limiter.reset()
    try:
        with patch.object(email_service, "send_verification_email", side_effect=fake_send_verification):
            with TestClient(app) as client:
                res = client.post(
                    "/api/v1/auth/register",
                    json={
                        "email": f"dr.pool.reg.{uuid.uuid4().hex[:6]}@example.com",
                        "password": "StrongPassword2026!",
                        "full_name": "Dr. Pool Register",
                    },
                )
        assert res.status_code == 201
        data = res.json()
        assert data["verification_email_queued"] is True
        assert data["verification_email_sent"] is True
        assert events[:2] == ["db_closed", "email_io"]
        assert checked_out_during_email == [0]
        assert pool_engine.pool.checkedout() == 0

        # Background task stamped sent_at via short-lived session and closed it
        check_db = PoolSessionLocal()
        try:
            tokens = check_db.query(EmailVerificationToken).all()
            assert len(tokens) == 2
            assert all(tok.sent_at is not None for tok in tokens)
        finally:
            check_db.close()
        assert pool_engine.pool.checkedout() == 0
    finally:
        app.dependency_overrides.clear()
        limiter.reset()
        pool_engine.dispose()
        if os.path.exists(db_path):
            os.unlink(db_path)


def test_resend_and_forgot_password_do_not_hold_db_pool_on_slow_smtp():
    """
    With QueuePool(pool_size=1, max_overflow=0), slow email I/O in resend-verification
    and forgot-password must NOT hold the single DB connection; concurrent
    GET /api/v1/health/database must succeed immediately without pool TimeoutError.
    """
    db_path, pool_engine, PoolSessionLocal = _create_temp_queuepool_engine()

    def override_get_db():
        db = PoolSessionLocal()
        try:
            yield db
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    limiter.reset()
    try:
        email = f"dr.slow.smtp.{uuid.uuid4().hex[:6]}@example.com"
        with patch.object(email_service, "send_verification_email", return_value=True):
            with TestClient(app) as client:
                reg = client.post(
                    "/api/v1/auth/register",
                    json={
                        "email": email,
                        "password": "StrongPassword2026!",
                        "full_name": "Dr. Slow SMTP",
                    },
                )
                assert reg.status_code == 201

        # Clear 60s resend cooldown in DB
        seed_db = PoolSessionLocal()
        try:
            past_time = datetime.now(timezone.utc) - timedelta(seconds=65)
            seed_db.query(EmailVerificationToken).update(
                {"created_at": past_time, "sent_at": past_time}
            )
            seed_db.commit()
        finally:
            seed_db.close()

        # 1. Slow resend-verification must not starve concurrent health check
        in_resend_io = threading.Event()
        release_resend_io = threading.Event()

        def slow_resend(*args, **kwargs):
            in_resend_io.set()
            release_resend_io.wait(timeout=5.0)
            return True

        limiter.reset()
        with patch.object(email_service, "send_verification_email", side_effect=slow_resend):
            with concurrent.futures.ThreadPoolExecutor(max_workers=1) as executor:
                def call_resend():
                    with TestClient(app) as c1:
                        return c1.post("/api/v1/auth/resend-verification", json={"email": email})

                fut = executor.submit(call_resend)
                assert in_resend_io.wait(timeout=3.0), "Background resend task did not start"
                assert pool_engine.pool.checkedout() == 0

                with TestClient(app) as c2:
                    health_res = c2.get("/api/v1/health/database")
                assert health_res.status_code == 200
                assert health_res.json()["database"] == "connected"

                release_resend_io.set()
                resend_res = fut.result(timeout=5.0)
                assert resend_res.status_code == 200

        # 2. Slow forgot-password must not starve concurrent health check
        in_forgot_io = threading.Event()
        release_forgot_io = threading.Event()

        def slow_forgot(*args, **kwargs):
            in_forgot_io.set()
            release_forgot_io.wait(timeout=5.0)
            return True

        limiter.reset()
        with patch.object(email_service, "send_password_reset_email", side_effect=slow_forgot):
            with concurrent.futures.ThreadPoolExecutor(max_workers=1) as executor:
                def call_forgot():
                    with TestClient(app) as c1:
                        return c1.post("/api/v1/auth/forgot-password", json={"email": email})

                fut = executor.submit(call_forgot)
                assert in_forgot_io.wait(timeout=3.0), "Background forgot-password task did not start"
                assert pool_engine.pool.checkedout() == 0

                with TestClient(app) as c2:
                    health_res = c2.get("/api/v1/health/database")
                assert health_res.status_code == 200
                assert health_res.json()["database"] == "connected"

                release_forgot_io.set()
                forgot_res = fut.result(timeout=5.0)
                assert forgot_res.status_code == 200

        assert pool_engine.pool.checkedout() == 0
    finally:
        app.dependency_overrides.clear()
        limiter.reset()
        pool_engine.dispose()
        if os.path.exists(db_path):
            os.unlink(db_path)


def test_resend_background_failure_preserves_prior_token(db_session, client):
    """
    When background email delivery fails on resend-verification:
    - sent_at on the newly created tokens remains None
    - previously issued unused OTP remains valid (used_at is None) and can verify the account
    """
    prev_backend = email_service.backend
    mem_backend = MemoryEmailBackend()
    email_service.set_backend(mem_backend)
    try:
        email = f"dr.preserve.{uuid.uuid4().hex[:6]}@example.com"
        reg_res = client.post(
            "/api/v1/auth/register",
            json={
                "email": email,
                "password": "StrongPassword2026!",
                "full_name": "Dr. Preserve OTP",
            },
        )
        assert reg_res.status_code == 201
        assert len(mem_backend.outbox) == 1

        first_otp = None
        for line in mem_backend.outbox[0]["text"].splitlines():
            if "code is: " in line:
                first_otp = line.split("code is: ")[1].strip()
                break
        assert first_otp is not None

        doc = db_session.query(Doctor).filter(Doctor.email == email).first()
        doc_id = doc.id
        past_time = datetime.now(timezone.utc) - timedelta(seconds=65)
        initial_tokens = (
            db_session.query(EmailVerificationToken)
            .filter(EmailVerificationToken.doctor_id == doc_id)
            .all()
        )
        initial_ids = [t.id for t in initial_tokens]
        for t in initial_tokens:
            t.created_at = past_time
            t.sent_at = past_time
        db_session.commit()

        # Simulate provider failure during background resend dispatch
        limiter.reset()
        with patch.object(email_service, "send_verification_email", return_value=False):
            resend_res = client.post("/api/v1/auth/resend-verification", json={"email": email})
        assert resend_res.status_code == 200

        # New tokens stay sent_at=None, old tokens remain unused
        all_tokens = (
            db_session.query(EmailVerificationToken)
            .filter(EmailVerificationToken.doctor_id == doc_id)
            .all()
        )
        assert len(all_tokens) == 4
        for tok in all_tokens:
            if tok.id in initial_ids:
                assert tok.used_at is None
            else:
                assert tok.sent_at is None

        # User can still verify using the earlier OTP
        limiter.reset()
        verify_res = client.post(
            "/api/v1/auth/verify-email",
            json={"email": email, "code": first_otp},
        )
        assert verify_res.status_code == 200
        assert verify_res.json()["doctor"]["email_verified"] is True
    finally:
        email_service.set_backend(prev_backend)


def test_verify_google_token_reuses_pooled_session_and_timeout():
    """
    Verify verify_google_token uses a shared pooled requests.Session with timeout=5.0,
    caches cert GET responses in TTLCache across repeated calls, and force-refreshes once
    on key rotation (kid miss).
    """
    close_google_http_session()
    try:
        session = _get_google_session()
        assert session.adapters["https://"]._pool_connections == 10
        assert session.adapters["https://"]._pool_maxsize == 20

        mock_http_response = MagicMock()
        mock_http_response.status_code = 200
        mock_http_response.headers = {"Content-Type": "application/json"}
        mock_http_response.content = json.dumps({"keys": [{"kid": "k1"}]}).encode("utf-8")

        seen_requests = []
        seen_sessions = []

        def fake_verify_oauth2_token(cred, request, audience=None):
            seen_requests.append(request)
            seen_sessions.append(request.session)
            resp = request("https://www.googleapis.com/oauth2/v3/certs", method="GET")
            assert resp.status == 200
            return {
                "email": "pooled.google@example.com",
                "name": "Dr. Pooled Google",
                "sub": "google-sub-pooled",
                "iss": "https://accounts.google.com",
                "email_verified": True,
            }

        with patch.object(session, "request", return_value=mock_http_response) as mock_req, patch(
            "app.core.security.id_token.verify_oauth2_token",
            side_effect=fake_verify_oauth2_token,
        ):
            payload1 = verify_google_token("fake-jwt-1")
            payload2 = verify_google_token("fake-jwt-2")

        assert payload1["email"] == "pooled.google@example.com"
        assert payload2["email"] == "pooled.google@example.com"
        assert isinstance(seen_requests[0], google_requests.Request)
        assert seen_requests[0] is seen_requests[1]
        assert seen_sessions[0] is session
        assert seen_sessions[1] is session
        # Cert endpoint called once across 2 verifications thanks to TTLCache
        assert mock_req.call_count == 1
        assert mock_req.call_args.kwargs["timeout"] == 5.0
        assert len(_google_certs_cache) == 1

        # Simulate kid miss / Google key rotation -> cache clears & retries once
        attempts = {"count": 0}

        def fake_verify_with_rotation(cred, request, audience=None):
            attempts["count"] += 1
            request("https://www.googleapis.com/oauth2/v3/certs", method="GET")
            if attempts["count"] == 1:
                raise ValueError('Unable to find a signing key that matches: "rotated-kid"')
            return {
                "email": "rotated.google@example.com",
                "name": "Dr. Rotated",
                "sub": "google-sub-rotated",
                "iss": "https://accounts.google.com",
                "email_verified": True,
            }

        with patch.object(session, "request", return_value=mock_http_response) as mock_rot_req, patch(
            "app.core.security.id_token.verify_oauth2_token",
            side_effect=fake_verify_with_rotation,
        ):
            rotated_payload = verify_google_token("fake-jwt-rotated")

        assert rotated_payload["email"] == "rotated.google@example.com"
        assert attempts["count"] == 2
        assert mock_rot_req.call_count == 1
        assert mock_rot_req.call_args.kwargs["timeout"] == 5.0
    finally:
        close_google_http_session()


def test_resend_email_backend_reuses_httpx_client_with_timeout():
    """
    Verify ResendEmailBackend reuses a single shared httpx.Client configured with
    httpx.Timeout(5.0, connect=3.0, read=5.0) across multiple sends and closes on shutdown.
    """
    close_resend_http_client()
    settings = get_settings()
    orig_key = settings.RESEND_API_KEY
    settings.RESEND_API_KEY = "re_test_dummy_key"

    mock_client = MagicMock(spec=httpx.Client)
    mock_client.is_closed = False
    mock_response = MagicMock()
    mock_response.status_code = 200
    mock_client.post.return_value = mock_response

    try:
        with patch("app.services.email_service.httpx.Client", return_value=mock_client) as mock_ctor:
            backend = ResendEmailBackend()
            assert backend.send("a@example.com", "Subject 1", "Body 1") is True
            assert backend.send("b@example.com", "Subject 2", "Body 2") is True
            assert backend.send("c@example.com", "Subject 3", "Body 3") is True

        assert mock_ctor.call_count == 1
        timeout_arg = mock_ctor.call_args.kwargs["timeout"]
        assert isinstance(timeout_arg, httpx.Timeout)
        assert timeout_arg.connect == 3.0
        assert timeout_arg.read == 5.0
        assert timeout_arg.write == 5.0
        assert timeout_arg.pool == 5.0
        assert mock_client.post.call_count == 3
        mock_client.close.assert_not_called()

        close_resend_http_client()
        mock_client.close.assert_called_once()
    finally:
        settings.RESEND_API_KEY = orig_key
        close_resend_http_client()


def test_lifespan_shutdown_closes_pooled_http_clients():
    """Verify FastAPI lifespan shutdown closes both Resend and Google pooled HTTP clients."""
    with patch("app.services.email_service.close_resend_http_client") as mock_close_resend, patch(
        "app.core.security.close_google_http_session"
    ) as mock_close_google:
        with TestClient(app) as client:
            res = client.get("/health")
            assert res.status_code == 200
        mock_close_resend.assert_called_once()
        mock_close_google.assert_called_once()


def test_register_does_not_hold_db_pool_on_slow_smtp():
    """
    With QueuePool(pool_size=1, max_overflow=0), slow email I/O in POST /auth/register
    must NOT hold the single DB connection; concurrent GET /api/v1/health/database
    must succeed immediately without pool TimeoutError.
    """
    db_path, pool_engine, PoolSessionLocal = _create_temp_queuepool_engine()

    def override_get_db():
        db = PoolSessionLocal()
        try:
            yield db
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    in_register_io = threading.Event()
    release_register_io = threading.Event()

    def slow_register_email(*args, **kwargs):
        in_register_io.set()
        release_register_io.wait(timeout=5.0)
        return True

    app.dependency_overrides[get_db] = override_get_db
    limiter.reset()
    try:
        email = f"dr.slow.reg.{uuid.uuid4().hex[:6]}@example.com"
        with patch.object(email_service, "send_verification_email", side_effect=slow_register_email):
            with concurrent.futures.ThreadPoolExecutor(max_workers=1) as executor:
                def call_register():
                    with TestClient(app) as c1:
                        return c1.post(
                            "/api/v1/auth/register",
                            json={
                                "email": email,
                                "password": "StrongPassword2026!",
                                "full_name": "Dr. Slow Register",
                            },
                        )

                fut = executor.submit(call_register)
                assert in_register_io.wait(timeout=3.0), "Background register task did not start"
                assert pool_engine.pool.checkedout() == 0

                with TestClient(app) as c2:
                    health_res = c2.get("/api/v1/health/database")
                assert health_res.status_code == 200
                assert health_res.json()["database"] == "connected"

                release_register_io.set()
                reg_res = fut.result(timeout=5.0)
                assert reg_res.status_code == 201
                assert reg_res.json()["verification_email_queued"] is True

        assert pool_engine.pool.checkedout() == 0
    finally:
        app.dependency_overrides.clear()
        limiter.reset()
        pool_engine.dispose()
        if os.path.exists(db_path):
            os.unlink(db_path)


def test_forgot_password_background_failure_preserves_prior_token(db_session, client):
    """
    When background email delivery fails on forgot-password:
    - sent_at on the newly created password_reset tokens remains None
    - previously issued unused password_reset OTP remains valid (used_at is None)
      and can still reset the password
    """
    prev_backend = email_service.backend
    mem_backend = MemoryEmailBackend()
    email_service.set_backend(mem_backend)
    try:
        email = f"dr.forgot.preserve.{uuid.uuid4().hex[:6]}@example.com"
        reg_res = client.post(
            "/api/v1/auth/register",
            json={
                "email": email,
                "password": "InitialPassword2026!",
                "full_name": "Dr. Forgot Preserve",
            },
        )
        assert reg_res.status_code == 201
        mem_backend.clear()

        limiter.reset()
        forgot1 = client.post("/api/v1/auth/forgot-password", json={"email": email})
        assert forgot1.status_code == 200
        assert len(mem_backend.outbox) == 1

        first_otp = None
        for line in mem_backend.outbox[0]["text"].splitlines():
            if "reset code is: " in line:
                first_otp = line.split("reset code is: ")[1].strip()
                break
        assert first_otp is not None

        doc = db_session.query(Doctor).filter(Doctor.email == email).first()
        doc_id = doc.id
        past_time = datetime.now(timezone.utc) - timedelta(seconds=65)
        initial_reset_tokens = (
            db_session.query(EmailVerificationToken)
            .filter(
                EmailVerificationToken.doctor_id == doc_id,
                EmailVerificationToken.purpose == "password_reset",
            )
            .all()
        )
        initial_ids = [t.id for t in initial_reset_tokens]
        assert len(initial_ids) == 2
        for t in initial_reset_tokens:
            t.created_at = past_time
            t.sent_at = past_time
        db_session.commit()

        # Second forgot-password fails in background (False return and exception)
        limiter.reset()
        with patch.object(email_service, "send_password_reset_email", return_value=False):
            forgot2 = client.post("/api/v1/auth/forgot-password", json={"email": email})
        assert forgot2.status_code == 200

        limiter.reset()
        with patch.object(email_service, "send_password_reset_email", side_effect=RuntimeError("SMTP down")):
            forgot3 = client.post("/api/v1/auth/forgot-password", json={"email": email})
        assert forgot3.status_code == 200

        all_reset_tokens = (
            db_session.query(EmailVerificationToken)
            .filter(
                EmailVerificationToken.doctor_id == doc_id,
                EmailVerificationToken.purpose == "password_reset",
            )
            .all()
        )
        assert len(all_reset_tokens) == 6
        for tok in all_reset_tokens:
            if tok.id in initial_ids:
                assert tok.used_at is None
            else:
                assert tok.sent_at is None

        # User can still reset password using the earlier OTP
        limiter.reset()
        reset_res = client.post(
            "/api/v1/auth/reset-password",
            json={
                "email": email,
                "code": first_otp,
                "new_password": "UpdatedPassword2026!",
            },
        )
        assert reset_res.status_code == 200
        assert "access_token" in reset_res.json()
    finally:
        email_service.set_backend(prev_backend)


def test_concurrent_out_of_order_resend_and_forgot_password_preserves_latest_usable_token(db_session, client):
    """
    PH1-HIGH-01 regression test:
    When two concurrent resend_verification or forgot_password requests are queued
    (A created at t1, B created at t2 > t1) and B completes delivery BEFORE A:
    - B must remain usable (used_at is None, sent_at is not None)
    - A must NOT invalidate B (0 usable tokens must never occur)
    - If B fails while A succeeds, A must remain usable.
    """
    prev_backend = email_service.backend
    mem_backend = MemoryEmailBackend()
    email_service.set_backend(mem_backend)
    try:
        email = f"dr.outoforder.{uuid.uuid4().hex[:6]}@example.com"
        reg_res = client.post(
            "/api/v1/auth/register",
            json={
                "email": email,
                "password": "StrongPassword2026!",
                "full_name": "Dr. OutOfOrder",
            },
        )
        assert reg_res.status_code == 201
        doc = db_session.query(Doctor).filter(Doctor.email == email).first()
        past_time = datetime.now(timezone.utc) - timedelta(seconds=65)
        db_session.query(EmailVerificationToken).filter(
            EmailVerificationToken.doctor_id == doc.id
        ).update({"created_at": past_time, "sent_at": past_time})
        db_session.commit()

        # 1. Queue two concurrent resend_verification tasks (A older, B newer)
        bg_a = BackgroundTasks()
        bg_b = BackgroundTasks()
        auth_service.resend_verification(db_session, email, background_tasks=bg_a)
        auth_service.resend_verification(db_session, email, background_tasks=bg_b)

        assert len(bg_a.tasks) == 1
        assert len(bg_b.tasks) == 1
        otp_a = bg_a.tasks[0].kwargs["otp"]
        otp_b = bg_b.tasks[0].kwargs["otp"]
        assert otp_a != otp_b

        # Execute B FIRST, then A SECOND (out-of-order completion)
        task_b = bg_b.tasks[0]
        task_a = bg_a.tasks[0]
        assert task_b.func(*task_b.args, **task_b.kwargs) is True
        assert task_a.func(*task_a.args, **task_a.kwargs) is True

        # B must remain usable, A must be superseded
        tok_b = (
            db_session.query(EmailVerificationToken)
            .filter(EmailVerificationToken.token_hash == hash_token(otp_b))
            .first()
        )
        tok_a = (
            db_session.query(EmailVerificationToken)
            .filter(EmailVerificationToken.token_hash == hash_token(otp_a))
            .first()
        )
        assert tok_b is not None and tok_b.sent_at is not None and tok_b.used_at is None
        assert tok_a is not None and tok_a.sent_at is not None and tok_a.used_at is not None

        # Verify email succeeds with B's OTP
        limiter.reset()
        ver_res = client.post("/api/v1/auth/verify-email", json={"email": email, "code": otp_b})
        assert ver_res.status_code == 200
        assert ver_res.json()["doctor"]["email_verified"] is True

        # 2. Out-of-order forgot_password: B finishes before A -> B stays usable
        bg_fp_a = BackgroundTasks()
        bg_fp_b = BackgroundTasks()
        auth_service.forgot_password(db_session, email, background_tasks=bg_fp_a)
        auth_service.forgot_password(db_session, email, background_tasks=bg_fp_b)
        reset_otp_a = bg_fp_a.tasks[0].kwargs["otp"]
        reset_otp_b = bg_fp_b.tasks[0].kwargs["otp"]

        fp_task_b = bg_fp_b.tasks[0]
        fp_task_a = bg_fp_a.tasks[0]
        assert fp_task_b.func(*fp_task_b.args, **fp_task_b.kwargs) is True
        assert fp_task_a.func(*fp_task_a.args, **fp_task_a.kwargs) is True

        fp_tok_b = (
            db_session.query(EmailVerificationToken)
            .filter(EmailVerificationToken.token_hash == hash_token(reset_otp_b))
            .first()
        )
        fp_tok_a = (
            db_session.query(EmailVerificationToken)
            .filter(EmailVerificationToken.token_hash == hash_token(reset_otp_a))
            .first()
        )
        assert fp_tok_b is not None and fp_tok_b.sent_at is not None and fp_tok_b.used_at is None
        assert fp_tok_a is not None and fp_tok_a.sent_at is not None and fp_tok_a.used_at is not None

        # 3. Newer task C fails while older task D succeeds -> D stays usable
        db_session.query(EmailVerificationToken).filter(
            EmailVerificationToken.doctor_id == doc.id,
            EmailVerificationToken.purpose == "password_reset",
        ).update({"sent_at": past_time})
        db_session.commit()

        bg_fp_d = BackgroundTasks()
        bg_fp_c = BackgroundTasks()
        auth_service.forgot_password(db_session, email, background_tasks=bg_fp_d)
        auth_service.forgot_password(db_session, email, background_tasks=bg_fp_c)
        reset_otp_d = bg_fp_d.tasks[0].kwargs["otp"]
        reset_otp_c = bg_fp_c.tasks[0].kwargs["otp"]

        with patch.object(email_service, "send_password_reset_email", return_value=False):
            assert bg_fp_c.tasks[0].func(*bg_fp_c.tasks[0].args, **bg_fp_c.tasks[0].kwargs) is False
        assert bg_fp_d.tasks[0].func(*bg_fp_d.tasks[0].args, **bg_fp_d.tasks[0].kwargs) is True

        fp_tok_d = (
            db_session.query(EmailVerificationToken)
            .filter(EmailVerificationToken.token_hash == hash_token(reset_otp_d))
            .first()
        )
        fp_tok_c = (
            db_session.query(EmailVerificationToken)
            .filter(EmailVerificationToken.token_hash == hash_token(reset_otp_c))
            .first()
        )
        assert fp_tok_d is not None and fp_tok_d.sent_at is not None and fp_tok_d.used_at is None
        assert fp_tok_c is not None and fp_tok_c.sent_at is None

        limiter.reset()
        reset_res = client.post(
            "/api/v1/auth/reset-password",
            json={
                "email": email,
                "code": reset_otp_d,
                "new_password": "SecureBrandNewPass2026!",
            },
        )
        assert reset_res.status_code == 200
    finally:
        email_service.set_backend(prev_backend)


def test_resend_and_forgot_password_no_post_commit_selects_or_open_transaction():
    """
    PH1-MED-01 regression test:
    Verify resend_verification and forgot_password with BackgroundTasks do not trigger
    lazy SELECT queries after db.commit() and leave db.in_transaction() == False
    on both normal and early-return paths.
    """
    db_path, pool_engine, PoolSessionLocal = _create_temp_queuepool_engine()
    sql_statements = []

    def before_cursor_execute(conn, cursor, statement, parameters, context, executemany):
        sql_statements.append(statement.strip())

    event.listen(pool_engine, "before_cursor_execute", before_cursor_execute)
    try:
        db = PoolSessionLocal()
        try:
            with patch.object(email_service, "send_verification_email", return_value=True):
                email = f"dr.notx.{uuid.uuid4().hex[:6]}@example.com"
                reg_bg = BackgroundTasks()
                auth_service.register_email(
                    db=db,
                    email=email,
                    password="StrongPassword2026!",
                    full_name="Dr. NoPostCommitTx",
                    background_tasks=reg_bg,
                )
                assert db.in_transaction() is False

            # Early returns (unknown email) must not leave an open transaction
            sql_statements.clear()
            auth_service.resend_verification(db, "missing.user@example.com", background_tasks=BackgroundTasks())
            assert db.in_transaction() is False
            auth_service.forgot_password(db, "missing.user@example.com", background_tasks=BackgroundTasks())
            assert db.in_transaction() is False

            # Happy-path resend_verification: zero queries after INSERT into email_verification_tokens
            sql_statements.clear()
            bg_resend = BackgroundTasks()
            auth_service.resend_verification(db, email, background_tasks=bg_resend)
            assert db.in_transaction() is False
            assert pool_engine.pool.checkedout() == 0
            insert_idx = max(
                i for i, stmt in enumerate(sql_statements) if "INSERT INTO email_verification_tokens" in stmt
            )
            post_insert_selects = [
                stmt for stmt in sql_statements[insert_idx + 1:] if stmt.upper().startswith("SELECT")
            ]
            assert post_insert_selects == [], f"Unexpected post-commit SELECTs: {post_insert_selects}"

            # Happy-path forgot_password: zero queries after INSERT into email_verification_tokens
            sql_statements.clear()
            bg_forgot = BackgroundTasks()
            auth_service.forgot_password(db, email, background_tasks=bg_forgot)
            assert db.in_transaction() is False
            assert pool_engine.pool.checkedout() == 0
            insert_idx = max(
                i for i, stmt in enumerate(sql_statements) if "INSERT INTO email_verification_tokens" in stmt
            )
            post_insert_selects = [
                stmt for stmt in sql_statements[insert_idx + 1:] if stmt.upper().startswith("SELECT")
            ]
            assert post_insert_selects == [], f"Unexpected post-commit SELECTs: {post_insert_selects}"
        finally:
            db.close()
    finally:
        event.remove(pool_engine, "before_cursor_execute", before_cursor_execute)
        pool_engine.dispose()
        if os.path.exists(db_path):
            os.unlink(db_path)
