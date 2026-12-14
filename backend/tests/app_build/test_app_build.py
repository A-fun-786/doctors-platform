import uuid
import pytest
from app.models.doctor import Doctor
from app.models.tenant import Tenant
from app.services.app_build_service import (
    sanitize_package_segment,
    compute_app_identity,
    prepare_project_workspace,
)


def test_sanitize_package_segment():
    assert sanitize_package_segment("Dr. Sarah Johnson!") == "drsarahjohnson"
    assert sanitize_package_segment("123 Clinic") == "a123clinic"
    assert sanitize_package_segment("   ") == "app"
    assert sanitize_package_segment("St. Jude's Children's Hospital") == "stjudeschildrenshospital"


def test_compute_app_identity():
    doc = Doctor(
        id=uuid.uuid4(),
        email="sarah@example.com",
        full_name="Dr. Sarah Johnson",
    )
    tenant = Tenant(
        id=uuid.uuid4(),
        doctor_id=doc.id,
        slug="dr-sarah-johnson",
        clinic_name="Johnson Family Health Center",
    )

    identity = compute_app_identity(doc, tenant)
    assert identity["app_name"] == "Johnson Family Health Center"
    assert identity["package_name"] == "com.docspace.drsarahjohnson.johnsonfamilyhealthcenter"


def test_prepare_project_workspace():
    doc = Doctor(
        id=uuid.uuid4(),
        email="testdoc@docspace.com",
        full_name="Dr. Test User",
        speciality="Cardiologist",
        bio="Test Bio 123",
    )
    tenant = Tenant(
        id=uuid.uuid4(),
        doctor_id=doc.id,
        slug="dr-test-user",
        clinic_name="Heart Care Clinic",
        service_appointment=True,
        service_video_consultation=False,
    )

    build_id = "test_build_" + uuid.uuid4().hex[:8]
    workspace = prepare_project_workspace(build_id, doc, tenant)

    try:
        assert workspace.exists()
        
        # Check build.gradle.kts
        gradle_content = (workspace / "app" / "build.gradle.kts").read_text(encoding="utf-8")
        assert "com.docspace.drtestuser.heartcareclinic" in gradle_content
        assert "{{PACKAGE_NAME}}" not in gradle_content

        # Check strings.xml
        strings_content = (workspace / "app" / "src" / "main" / "res" / "values" / "strings.xml").read_text(encoding="utf-8")
        assert "Heart Care Clinic" in strings_content
        assert "{{APP_NAME}}" not in strings_content

        # Check DoctorConfig.kt
        config_content = (
            workspace
            / "app"
            / "src"
            / "main"
            / "kotlin"
            / "com"
            / "docspace"
            / "template"
            / "config"
            / "DoctorConfig.kt"
        ).read_text(encoding="utf-8")
        assert "Dr. Test User" in config_content
        assert "Heart Care Clinic" in config_content
        assert "Cardiologist" in config_content
        assert "Test Bio 123" in config_content
        assert "const val SERVICE_APPOINTMENT: Boolean = true" in config_content
        assert "const val SERVICE_VIDEO_CONSULTATION: Boolean = false" in config_content
        assert "{{DOCTOR_NAME}}" not in config_content

    finally:
        import shutil
        if workspace.exists():
            shutil.rmtree(workspace, ignore_errors=True)


def test_app_build_routes(client, db_session, tmp_path, monkeypatch):
    import subprocess
    import threading
    from unittest.mock import MagicMock
    from app.core.config import get_settings
    from app.core.rate_limit import limiter
    from app.core.security import create_access_token
    from app.core.storage import LocalStorage
    from app.services import app_build_service

    limiter.reset()
    apks_dir = tmp_path / "apks"
    logs_dir = tmp_path / "logs"
    ws_dir = tmp_path / "workspaces"
    apks_dir.mkdir()
    logs_dir.mkdir()
    ws_dir.mkdir()
    monkeypatch.setattr(app_build_service, "APKS_DIR", apks_dir)
    monkeypatch.setattr(app_build_service, "LOGS_DIR", logs_dir)
    monkeypatch.setattr(app_build_service, "WORKSPACES_DIR", ws_dir)
    monkeypatch.setattr(app_build_service, "get_storage", lambda: LocalStorage(base_dir=str(tmp_path / "uploads")))
    app_build_service.reset_build_semaphore(1)

    build_done = threading.Event()
    original_run_gradle = app_build_service.run_gradle_build

    def tracked_run_gradle(*args, **kwargs):
        try:
            return original_run_gradle(*args, **kwargs)
        finally:
            build_done.set()

    monkeypatch.setattr(subprocess, "run", lambda *a, **kw: MagicMock(returncode=1))
    monkeypatch.setattr(app_build_service, "run_gradle_build", tracked_run_gradle)

    doc = Doctor(
        id=uuid.uuid4(),
        email="appdoc@example.com",
        full_name="Dr. App Builder",
        is_active=True,
    )
    other_doc = Doctor(
        id=uuid.uuid4(),
        email="otherdoc@example.com",
        full_name="Dr. Other Tenant",
        is_active=True,
    )
    db_session.add_all([doc, other_doc])
    db_session.flush()

    tenant = Tenant(
        id=uuid.uuid4(),
        doctor_id=doc.id,
        slug="dr-app-builder",
        clinic_name="Wellness Center",
    )
    other_tenant = Tenant(
        id=uuid.uuid4(),
        doctor_id=other_doc.id,
        slug="dr-other-tenant",
        clinic_name="Other Clinic",
    )
    db_session.add_all([tenant, other_tenant])
    db_session.commit()

    token = create_access_token(subject=str(doc.id))
    other_token = create_access_token(subject=str(other_doc.id))

    task_id = None
    try:
        # Test preview (builds_enabled is False by default)
        res = client.get(
            "/api/v1/doctor/app/preview",
            headers={"Authorization": f"Bearer {token}"},
        )
        assert res.status_code == 200
        data = res.json()
        assert data["app_name"] == "Wellness Center"
        assert data["package_name"] == "com.docspace.drappbuilder.wellnesscenter"
        assert data["builds_enabled"] is False

        # Build trigger is rejected with 503 when ENABLE_ANDROID_APK_BUILDS is False
        res_disabled = client.post(
            "/api/v1/doctor/app/build",
            headers={"Authorization": f"Bearer {token}"},
        )
        assert res_disabled.status_code == 503

        # Enable flag and test build trigger + IDOR isolation (mocked Gradle, no real build)
        monkeypatch.setattr(get_settings(), "ENABLE_ANDROID_APK_BUILDS", True)
        res_build = client.post(
            "/api/v1/doctor/app/build",
            headers={"Authorization": f"Bearer {token}"},
        )
        assert res_build.status_code == 202
        build_data = res_build.json()
        assert "task_id" in build_data
        task_id = build_data["task_id"]
        assert build_done.wait(timeout=5)

        # Test status for owning doctor
        res_status = client.get(
            f"/api/v1/doctor/app/build/{task_id}/status",
            headers={"Authorization": f"Bearer {token}"},
        )
        assert res_status.status_code == 200
        assert res_status.json()["task_id"] == task_id

        # Cross-tenant IDOR protection: other doctor must get 404 on status and logs
        res_other_status = client.get(
            f"/api/v1/doctor/app/build/{task_id}/status",
            headers={"Authorization": f"Bearer {other_token}"},
        )
        assert res_other_status.status_code == 404

        res_other_logs = client.get(
            f"/api/v1/doctor/app/build/{task_id}/logs",
            headers={"Authorization": f"Bearer {other_token}"},
        )
        assert res_other_logs.status_code == 404
    finally:
        if task_id:
            app_build_service._BUILD_TASKS.pop(task_id, None)
        app_build_service.reset_build_semaphore(1)
        limiter.reset()


def test_run_gradle_build_cleans_workspace_on_success_and_failure(tmp_path, monkeypatch):
    """Verify run_gradle_build always removes workspace_path in finally (success, failure, timeout)."""
    import subprocess
    from unittest.mock import MagicMock
    from app.services import app_build_service

    apks_dir = tmp_path / "apks"
    logs_dir = tmp_path / "logs"
    apks_dir.mkdir()
    logs_dir.mkdir()
    monkeypatch.setattr(app_build_service, "APKS_DIR", apks_dir)
    monkeypatch.setattr(app_build_service, "LOGS_DIR", logs_dir)

    identity = {
        "app_name": "Test Clinic",
        "package_name": "com.docspace.test.clinic",
        "clinic_segment": "testclinic",
    }

    try:
        # 1. Success path copies APK and removes workspace
        ws_ok = tmp_path / "ws_ok"
        apk_out = ws_ok / "app" / "build" / "outputs" / "apk" / "release"
        apk_out.mkdir(parents=True)
        (apk_out / "app-release.apk").write_bytes(b"dummy-apk")

        with monkeypatch.context() as m:
            m.setattr(subprocess, "run", lambda *a, **kw: MagicMock(returncode=0))
            app_build_service.run_gradle_build("build-ok-1234", ws_ok, identity)

        assert not ws_ok.exists()
        assert (apks_dir / "testclinic_build-ok.apk").exists()
        assert app_build_service._BUILD_TASKS["build-ok-1234"]["status"] == "completed"

        # 2. Failure path removes workspace and does not record stale workspace_path
        ws_fail = tmp_path / "ws_fail"
        ws_fail.mkdir()
        with monkeypatch.context() as m:
            m.setattr(subprocess, "run", lambda *a, **kw: MagicMock(returncode=1))
            app_build_service.run_gradle_build("build-fail-1234", ws_fail, identity)

        assert not ws_fail.exists()
        assert app_build_service._BUILD_TASKS["build-fail-1234"]["status"] == "failed"
        assert "workspace_path" not in app_build_service._BUILD_TASKS["build-fail-1234"]
        assert (logs_dir / "build-fail-1234.log").exists()

        # 3. Timeout path removes workspace
        ws_timeout = tmp_path / "ws_timeout"
        ws_timeout.mkdir()

        def raise_timeout(*args, **kwargs):
            raise subprocess.TimeoutExpired(cmd="./gradlew", timeout=300)

        with monkeypatch.context() as m:
            m.setattr(subprocess, "run", raise_timeout)
            app_build_service.run_gradle_build("build-timeout-1234", ws_timeout, identity)

        assert not ws_timeout.exists()
        assert app_build_service._BUILD_TASKS["build-timeout-1234"]["status"] == "failed"
    finally:
        for bid in ("build-ok-1234", "build-fail-1234", "build-timeout-1234"):
            app_build_service._BUILD_TASKS.pop(bid, None)


def test_apk_build_concurrency_semaphore_rejects_excess_concurrent_builds(client, db_session, tmp_path, monkeypatch):
    """Verify MAX_CONCURRENT_APK_BUILDS=1 rejects simultaneous builds with 429 and releases on completion/failure."""
    import subprocess
    import threading
    from unittest.mock import MagicMock
    from app.core.config import get_settings
    from app.core.rate_limit import limiter
    from app.core.security import create_access_token
    from app.core.storage import LocalStorage
    from app.services import app_build_service

    limiter.reset()
    apks_dir = tmp_path / "apks"
    logs_dir = tmp_path / "logs"
    ws_dir = tmp_path / "workspaces"
    apks_dir.mkdir()
    logs_dir.mkdir()
    ws_dir.mkdir()

    monkeypatch.setattr(app_build_service, "APKS_DIR", apks_dir)
    monkeypatch.setattr(app_build_service, "LOGS_DIR", logs_dir)
    monkeypatch.setattr(app_build_service, "WORKSPACES_DIR", ws_dir)
    monkeypatch.setattr(app_build_service, "get_storage", lambda: LocalStorage(base_dir=str(tmp_path / "uploads")))
    monkeypatch.setattr(get_settings(), "ENABLE_ANDROID_APK_BUILDS", True)
    monkeypatch.setattr(get_settings(), "APK_BUILD_MODE", "local")
    monkeypatch.setattr(get_settings(), "MAX_CONCURRENT_APK_BUILDS", 1)
    monkeypatch.setattr(get_settings(), "STORAGE_BACKEND", "local")
    app_build_service.reset_build_semaphore(1)

    doc = Doctor(
        id=uuid.uuid4(),
        email="concurrentdoc@example.com",
        full_name="Dr. Concurrent",
        is_active=True,
    )
    db_session.add(doc)
    db_session.flush()
    tenant = Tenant(
        id=uuid.uuid4(),
        doctor_id=doc.id,
        slug="dr-concurrent",
        clinic_name="Concurrent Clinic",
    )
    db_session.add(tenant)
    db_session.commit()

    headers = {"Authorization": f"Bearer {create_access_token(str(doc.id))}"}

    build_started = threading.Event()
    allow_finish = threading.Event()
    build_finished = threading.Event()
    call_count = 0

    def blocked_subprocess_run(*args, **kwargs):
        nonlocal call_count
        call_count += 1
        build_started.set()
        if call_count == 1:
            allow_finish.wait(timeout=5)
            # Fail the first build so we also verify semaphore release on failure
            return MagicMock(returncode=1)
        return MagicMock(returncode=1)

    original_run_gradle = app_build_service.run_gradle_build

    def tracked_run_gradle(*args, **kwargs):
        try:
            return original_run_gradle(*args, **kwargs)
        finally:
            build_finished.set()

    monkeypatch.setattr(subprocess, "run", blocked_subprocess_run)
    monkeypatch.setattr(app_build_service, "run_gradle_build", tracked_run_gradle)

    created_ids = []
    try:
        res1 = client.post("/api/v1/doctor/app/build", headers=headers)
        assert res1.status_code == 202
        created_ids.append(res1.json()["task_id"])
        assert build_started.wait(timeout=5)

        # Second concurrent build must fail fast with 429 + Retry-After from concurrency semaphore
        res2 = client.post("/api/v1/doctor/app/build", headers=headers)
        assert res2.status_code == 429
        assert res2.headers.get("retry-after") == "60"
        assert "Maximum concurrent APK builds" in res2.json()["detail"]

        # Unblock first build and wait for completion + semaphore release
        allow_finish.set()
        assert build_finished.wait(timeout=5)

        # Now a subsequent build acquires the released slot and succeeds (202)
        build_finished.clear()
        res3 = client.post("/api/v1/doctor/app/build", headers=headers)
        assert res3.status_code == 202
        created_ids.append(res3.json()["task_id"])
        assert build_finished.wait(timeout=5)
    finally:
        allow_finish.set()
        for tid in created_ids:
            app_build_service._BUILD_TASKS.pop(tid, None)
        app_build_service.reset_build_semaphore(1)
        limiter.reset()


def test_prune_old_build_artifacts_removes_stale_workspaces_logs_and_apks(tmp_path, monkeypatch):
    """Verify prune_old_build_artifacts removes expired workspaces/logs/APKs and caps retained APK count."""
    import os
    import time
    from app.services import app_build_service

    apks_dir = tmp_path / "apks"
    logs_dir = tmp_path / "logs"
    ws_dir = tmp_path / "workspaces"
    apks_dir.mkdir()
    logs_dir.mkdir()
    ws_dir.mkdir()

    monkeypatch.setattr(app_build_service, "APKS_DIR", apks_dir)
    monkeypatch.setattr(app_build_service, "LOGS_DIR", logs_dir)
    monkeypatch.setattr(app_build_service, "WORKSPACES_DIR", ws_dir)

    now = time.time()
    old_ts = now - 7200  # 2 hours old

    # Seed workspaces: 1 stale orphan, 1 recent, 1 active build with old mtime
    stale_ws = ws_dir / "stale-orphan-ws"
    stale_ws.mkdir()
    (stale_ws / "temp.txt").write_text("stale", encoding="utf-8")
    os.utime(stale_ws, (old_ts, old_ts))

    recent_ws = ws_dir / "recent-ws"
    recent_ws.mkdir()

    active_ws_id = "active-build-ws"
    active_ws = ws_dir / active_ws_id
    active_ws.mkdir()
    os.utime(active_ws, (old_ts, old_ts))
    app_build_service._BUILD_TASKS[active_ws_id] = {"task_id": active_ws_id, "status": "compiling"}

    # Seed logs: 1 stale, 1 recent
    stale_log = logs_dir / "old-build.log"
    stale_log.write_text("old log", encoding="utf-8")
    os.utime(stale_log, (old_ts, old_ts))
    recent_log = logs_dir / "new-build.log"
    recent_log.write_text("new log", encoding="utf-8")

    # Seed APKs: 1 expired + 3 recent (with max_apks=2 -> oldest of the 3 recent is also pruned)
    expired_apk = apks_dir / "clinic_expired1.apk"
    expired_apk.write_bytes(b"old")
    os.utime(expired_apk, (old_ts, old_ts))

    apk_old_recent = apks_dir / "clinic_recent01.apk"
    apk_mid_recent = apks_dir / "clinic_recent02.apk"
    apk_new_recent = apks_dir / "clinic_recent03.apk"
    for idx, apk in enumerate((apk_old_recent, apk_mid_recent, apk_new_recent)):
        apk.write_bytes(b"apk")
        ts = now - (300 - idx * 100)
        os.utime(apk, (ts, ts))

    try:
        summary = app_build_service.prune_old_build_artifacts(max_age_seconds=3600, max_apks=2)
        assert summary == {"apks_removed": 2, "logs_removed": 1, "workspaces_removed": 1}

        assert not stale_ws.exists()
        assert recent_ws.exists()
        assert active_ws.exists()

        assert not stale_log.exists()
        assert recent_log.exists()

        assert not expired_apk.exists()
        assert not apk_old_recent.exists()
        assert apk_mid_recent.exists()
        assert apk_new_recent.exists()
    finally:
        app_build_service._BUILD_TASKS.pop(active_ws_id, None)


def test_successful_apk_build_uploads_to_storage_backend(client, db_session, tmp_path, monkeypatch):
    """Verify completed build uploads APK to storage, deletes local S3 copy, and downloads via storage."""
    import subprocess
    from unittest.mock import MagicMock
    from app.core.config import get_settings
    from app.services import app_build_service

    class FakeS3Storage:
        def __init__(self):
            self.saved = {}
            self.objects = []

        def save_file(self, file_content, destination_path, content_type=None):
            data = file_content if isinstance(file_content, bytes) else file_content.read()
            self.saved[destination_path] = (data, content_type)
            self.objects = [
                {"key": k, "size": len(v[0]), "mtime": 1700000000.0}
                for k, v in self.saved.items()
            ]
            return destination_path

        def get_url(self, file_path, expires_in=3600):
            return f"https://r2.example.com/{file_path}?sig=abc"

        def list_files(self, prefix=""):
            return [obj for obj in self.objects if obj["key"].startswith(prefix)]

    fake_s3 = FakeS3Storage()
    apks_dir = tmp_path / "apks"
    logs_dir = tmp_path / "logs"
    apks_dir.mkdir()
    logs_dir.mkdir()

    monkeypatch.setattr(app_build_service, "APKS_DIR", apks_dir)
    monkeypatch.setattr(app_build_service, "LOGS_DIR", logs_dir)
    monkeypatch.setattr(app_build_service, "get_storage", lambda: fake_s3)
    monkeypatch.setattr("app.api.routes.app_build.get_storage", lambda: fake_s3)
    monkeypatch.setattr(get_settings(), "STORAGE_BACKEND", "s3")

    doc = Doctor(
        id=uuid.uuid4(),
        email="s3apk@example.com",
        full_name="Dr. Storage Test",
        is_active=True,
    )
    tenant = Tenant(
        id=uuid.uuid4(),
        doctor_id=doc.id,
        slug="dr-storage-test",
        clinic_name="Cloud Clinic",
    )

    build_id = "s3build1-0000-0000-0000-000000000001"
    identity = app_build_service.compute_app_identity(doc, tenant)
    ws_path = tmp_path / "ws_s3"
    apk_out = ws_path / "app" / "build" / "outputs" / "apk" / "release"
    apk_out.mkdir(parents=True)
    (apk_out / "app-release.apk").write_bytes(b"PK-apk-binary")

    try:
        with monkeypatch.context() as m:
            m.setattr(subprocess, "run", lambda *a, **kw: MagicMock(returncode=0))
            app_build_service.run_gradle_build(build_id, ws_path, identity)

        expected_filename = f"{identity['clinic_segment']}_{identity['doctor_tag']}_{build_id[:8]}.apk"
        expected_key = f"apks/{expected_filename}"
        assert expected_key in fake_s3.saved
        data, content_type = fake_s3.saved[expected_key]
        assert data == b"PK-apk-binary"
        assert content_type == "application/vnd.android.package-archive"

        # Local APK copy must be removed when STORAGE_BACKEND == "s3"
        assert not (apks_dir / expected_filename).exists()

        task = app_build_service._BUILD_TASKS[build_id]
        assert task["status"] == "completed"
        assert task["apk_path"] is None
        assert task["storage_key"] == expected_key

        # Download endpoint redirects to presigned/custom storage URL
        dl_res = client.get(f"/api/v1/doctor/app/download/{build_id}", follow_redirects=False)
        assert dl_res.status_code == 307
        assert dl_res.headers["location"] == f"https://r2.example.com/{expected_key}?sig=abc"

        # Simulate replica restart (clear in-memory cache) and verify status + latest APK still resolve
        app_build_service._BUILD_TASKS.pop(build_id, None)
        replica_status = app_build_service.get_build_status(build_id)
        assert replica_status is not None
        assert replica_status["storage_key"] == expected_key

        latest = app_build_service.get_latest_doctor_apk(doc, tenant)
        assert latest is not None
        assert latest["storage_key"] == expected_key
    finally:
        app_build_service._BUILD_TASKS.pop(build_id, None)


def test_production_settings_rejects_local_apk_builds_when_enabled(monkeypatch):
    """Verify production settings block ENABLE_ANDROID_APK_BUILDS=True unless APK_BUILD_MODE='webhook'."""
    from pydantic import ValidationError
    from app.core.config import Settings

    for env_key in (
        "ENVIRONMENT",
        "ALLOW_MOCK_AUTH",
        "JWT_SECRET_KEY",
        "GOOGLE_CLIENT_ID",
        "DATABASE_URL",
        "CORS_ORIGINS",
        "EMAIL_BACKEND",
        "RESEND_API_KEY",
        "EMAIL_FROM",
        "ENABLE_ANDROID_APK_BUILDS",
        "APK_BUILD_MODE",
    ):
        monkeypatch.delenv(env_key, raising=False)

    base_prod_kwargs = dict(
        _env_file=None,
        ENVIRONMENT="production",
        ALLOW_MOCK_AUTH=False,
        JWT_SECRET_KEY="a" * 32,
        GOOGLE_CLIENT_ID="valid-google-client-id",
        DATABASE_URL="postgresql+psycopg://user:pass@localhost:5432/db",
        CORS_ORIGINS="https://app.gosmartclinic.com",
        EMAIL_BACKEND="resend",
        RESEND_API_KEY="re_valid_key",
        EMAIL_FROM="noreply@gosmartclinic.com",
        REDIS_URL="redis://localhost:6379/0",
        PROXY_SHARED_SECRET="proxy-secret-min-32-chars-prod-ok",
    )

    with pytest.raises(ValidationError, match="APK_BUILD_MODE must be 'webhook'"):
        Settings(
            **base_prod_kwargs,
            ENABLE_ANDROID_APK_BUILDS=True,
            APK_BUILD_MODE="local",
        )

    with pytest.raises(ValidationError, match="APK_BUILD_MODE must be 'webhook'"):
        Settings(
            **base_prod_kwargs,
            ENABLE_ANDROID_APK_BUILDS=True,
            APK_BUILD_MODE="disabled",
        )

    with pytest.raises(ValidationError, match="APK_BUILD_WEBHOOK_URL must be set"):
        Settings(
            **base_prod_kwargs,
            ENABLE_ANDROID_APK_BUILDS=True,
            APK_BUILD_MODE="webhook",
            APK_BUILD_WEBHOOK_URL="",
        )

    with pytest.raises(ValidationError, match="APK_BUILD_WEBHOOK_SECRET must be set"):
        Settings(
            **base_prod_kwargs,
            ENABLE_ANDROID_APK_BUILDS=True,
            APK_BUILD_MODE="webhook",
            APK_BUILD_WEBHOOK_URL="https://builder.gosmartclinic.com/build",
            APK_BUILD_WEBHOOK_SECRET="",
        )

    webhook_prod = Settings(
        **base_prod_kwargs,
        ENABLE_ANDROID_APK_BUILDS=True,
        APK_BUILD_MODE="webhook",
        APK_BUILD_WEBHOOK_URL="https://builder.gosmartclinic.com/build",
        APK_BUILD_WEBHOOK_SECRET="whsec_prod_secret",
    )
    assert webhook_prod.APK_BUILD_MODE == "webhook"

    disabled_prod = Settings(
        **base_prod_kwargs,
        ENABLE_ANDROID_APK_BUILDS=False,
        APK_BUILD_MODE="local",
    )
    assert disabled_prod.ENABLE_ANDROID_APK_BUILDS is False


def test_webhook_apk_build_offload_dispatches_http_request(client, db_session, monkeypatch):
    """Verify APK_BUILD_MODE='webhook' offloads builds via HTTP POST without invoking local Gradle."""
    from unittest.mock import MagicMock
    from app.core.config import get_settings
    from app.core.rate_limit import limiter
    from app.core.security import create_access_token
    from app.services import app_build_service

    limiter.reset()
    doc = Doctor(
        id=uuid.uuid4(),
        email="webhookdoc@example.com",
        full_name="Dr. Webhook",
        is_active=True,
    )
    db_session.add(doc)
    db_session.flush()
    tenant = Tenant(
        id=uuid.uuid4(),
        doctor_id=doc.id,
        slug="dr-webhook",
        clinic_name="Webhook Clinic",
    )
    db_session.add(tenant)
    db_session.commit()

    monkeypatch.setattr(get_settings(), "ENABLE_ANDROID_APK_BUILDS", True)
    monkeypatch.setattr(get_settings(), "APK_BUILD_MODE", "webhook")
    monkeypatch.setattr(get_settings(), "APK_BUILD_WEBHOOK_URL", "https://builder.example.com/hook")
    monkeypatch.setattr(get_settings(), "APK_BUILD_WEBHOOK_SECRET", "webhook-secret-xyz")

    captured_calls = []

    class FakeWebhookClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, tb):
            return False

        def post(self, url, json=None, headers=None, **kwargs):
            captured_calls.append({"url": url, "json": json, "headers": headers})
            resp = MagicMock()
            resp.raise_for_status = MagicMock()
            return resp

    monkeypatch.setattr(app_build_service.httpx, "Client", FakeWebhookClient)
    monkeypatch.setattr(
        app_build_service,
        "prepare_project_workspace",
        lambda *a, **kw: (_ for _ in ()).throw(AssertionError("Local workspace must not be created in webhook mode")),
    )

    headers = {"Authorization": f"Bearer {create_access_token(str(doc.id))}"}
    task_id = None
    try:
        res = client.post("/api/v1/doctor/app/build", headers=headers)
        assert res.status_code == 202
        data = res.json()
        task_id = data["task_id"]
        assert data["status"] == "queued"
        assert len(captured_calls) == 1
        assert captured_calls[0]["url"] == "https://builder.example.com/hook"
        assert captured_calls[0]["headers"]["X-Build-Webhook-Secret"] == "webhook-secret-xyz"
        assert captured_calls[0]["json"]["build_id"] == task_id
        assert captured_calls[0]["json"]["package_name"] == "com.docspace.drwebhook.webhookclinic"
    finally:
        if task_id:
            app_build_service._BUILD_TASKS.pop(task_id, None)
        limiter.reset()


def test_webhook_build_completes_via_storage_upload_and_callback(client, db_session, tmp_path, monkeypatch):
    """Verify webhook builds transition from queued to completed on storage upload and callback."""
    from unittest.mock import MagicMock
    from app.core.config import get_settings
    from app.core.rate_limit import limiter
    from app.core.security import create_access_token
    from app.core.storage import LocalStorage
    from app.services import app_build_service

    limiter.reset()
    storage = LocalStorage(base_dir=str(tmp_path / "storage"))
    monkeypatch.setattr(app_build_service, "get_storage", lambda: storage)
    monkeypatch.setattr("app.api.routes.app_build.get_storage", lambda: storage)
    monkeypatch.setattr(get_settings(), "ENABLE_ANDROID_APK_BUILDS", True)
    monkeypatch.setattr(get_settings(), "APK_BUILD_MODE", "webhook")
    monkeypatch.setattr(get_settings(), "APK_BUILD_WEBHOOK_URL", "https://builder.example.com/hook")
    monkeypatch.setattr(get_settings(), "APK_BUILD_WEBHOOK_SECRET", "cb-secret-123")
    monkeypatch.setattr(get_settings(), "STORAGE_BACKEND", "local")

    class OkClient:
        def __init__(self, *a, **kw):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def post(self, *a, **kw):
            resp = MagicMock()
            resp.raise_for_status = MagicMock()
            return resp

    monkeypatch.setattr(app_build_service.httpx, "Client", OkClient)

    doc = Doctor(
        id=uuid.uuid4(),
        email="whcomplete@example.com",
        full_name="Dr. WH Complete",
        is_active=True,
    )
    db_session.add(doc)
    db_session.flush()
    tenant = Tenant(
        id=uuid.uuid4(),
        doctor_id=doc.id,
        slug="dr-wh-complete",
        clinic_name="WH Clinic",
    )
    db_session.add(tenant)
    db_session.commit()
    headers = {"Authorization": f"Bearer {create_access_token(str(doc.id))}"}

    task_id = None
    try:
        res_start = client.post("/api/v1/doctor/app/build", headers=headers)
        assert res_start.status_code == 202
        task_id = res_start.json()["task_id"]
        assert res_start.json()["status"] == "queued"

        # Before artifact upload, status is queued and download returns 400
        res_status_1 = client.get(f"/api/v1/doctor/app/build/{task_id}/status", headers=headers)
        assert res_status_1.status_code == 200
        assert res_status_1.json()["status"] == "queued"
        assert client.get(f"/api/v1/doctor/app/download/{task_id}").status_code == 400

        # Invalid callback secret returns 401; valid callback updates progress
        bad_cb = client.post(
            f"/api/v1/doctor/app/build/{task_id}/webhook-callback",
            json={"status": "compiling", "progress": 60},
            headers={"X-Build-Webhook-Secret": "wrong"},
        )
        assert bad_cb.status_code == 401

        # External runner uploads APK to storage_key while task is still queued
        storage_key = app_build_service._BUILD_TASKS[task_id]["storage_key"]
        storage.save_file(b"WEBHOOK_APK_BYTES", storage_key, "application/vnd.android.package-archive")

        # Polling status detects artifact in storage and completes build
        res_status_2 = client.get(f"/api/v1/doctor/app/build/{task_id}/status", headers=headers)
        assert res_status_2.status_code == 200
        assert res_status_2.json()["status"] == "completed"
        assert res_status_2.json()["file_size"] == len(b"WEBHOOK_APK_BYTES")

        # Download streams uploaded APK
        dl = client.get(f"/api/v1/doctor/app/download/{task_id}")
        assert dl.status_code == 200
        assert dl.content == b"WEBHOOK_APK_BYTES"

        # Webhook callback can also explicitly finalize/fail a task
        cb_ok = client.post(
            f"/api/v1/doctor/app/build/{task_id}/webhook-callback",
            json={"status": "completed", "progress": 100, "file_size": 17},
            headers={"X-Build-Webhook-Secret": "cb-secret-123"},
        )
        assert cb_ok.status_code == 200
        assert cb_ok.json()["status"] == "completed"
    finally:
        if task_id:
            app_build_service._BUILD_TASKS.pop(task_id, None)
        limiter.reset()


def test_task_id_validation_and_cross_tenant_apk_isolation(client, db_session, tmp_path, monkeypatch):
    """Verify invalid/glob/short task IDs fail closed (404) and same-clinic-segment tenants are isolated."""
    from app.core.rate_limit import limiter
    from app.core.security import create_access_token
    from app.core.storage import LocalStorage
    from app.services import app_build_service

    limiter.reset()
    apks_dir = tmp_path / "apks"
    apks_dir.mkdir()
    storage = LocalStorage(base_dir=str(tmp_path / "storage"))

    monkeypatch.setattr(app_build_service, "APKS_DIR", apks_dir)
    monkeypatch.setattr(app_build_service, "get_storage", lambda: storage)
    monkeypatch.setattr("app.api.routes.app_build.get_storage", lambda: storage)

    doc1 = Doctor(id=uuid.uuid4(), email="iso1@example.com", full_name="Doc One", is_active=True)
    doc2 = Doctor(id=uuid.uuid4(), email="iso2@example.com", full_name="Doc Two", is_active=True)
    db_session.add_all([doc1, doc2])
    db_session.flush()
    # Both tenants have empty clinic_name -> both sanitize to clinic_segment="clinic"
    t1 = Tenant(id=uuid.uuid4(), doctor_id=doc1.id, slug="iso-doc-1", clinic_name="")
    t2 = Tenant(id=uuid.uuid4(), doctor_id=doc2.id, slug="iso-doc-2", clinic_name="")
    db_session.add_all([t1, t2])
    db_session.commit()

    tok1 = create_access_token(str(doc1.id))
    tok2 = create_access_token(str(doc2.id))

    # 1. Seed unscoped legacy APK and verify glob metacharacters & short prefix never leak or 500
    (apks_dir / "secretclinic_deadbeef.apk").write_bytes(b"SECRET_APK")
    assert app_build_service.get_build_status("*") is None
    assert app_build_service.get_build_status("?") is None
    assert app_build_service.get_build_status("d") is None
    assert app_build_service.get_build_status("../secret") is None

    assert client.get("/api/v1/doctor/app/download/*").status_code == 404
    assert client.get("/api/v1/doctor/app/download/%3F").status_code == 404
    assert client.get("/api/v1/doctor/app/download/d").status_code == 404

    # 2. Unscoped clinic_11223344.apk must not leak to Doctor 2 via /preview or /status
    (apks_dir / "clinic_11223344.apk").write_bytes(b"LEGACY_UNSCOPED")
    prev2 = client.get("/api/v1/doctor/app/preview", headers={"Authorization": f"Bearer {tok2}"})
    assert prev2.status_code == 200
    assert prev2.json()["latest_apk"] is None
    st2_legacy = client.get(
        "/api/v1/doctor/app/build/11223344/status",
        headers={"Authorization": f"Bearer {tok2}"},
    )
    assert st2_legacy.status_code == 404

    # 3. Doctor-scoped APK for Doc 1 (clinic_<doc1tag>_aabbccdd.apk) stays isolated from Doc 2
    doc1_identity = app_build_service.compute_app_identity(doc1, t1)
    doc1_apk_name = app_build_service._apk_filename(doc1_identity, "aabbccdd-0000-0000-0000-000000000000")
    (apks_dir / doc1_apk_name).write_bytes(b"DOC1_SCOPED_APK")

    prev1 = client.get("/api/v1/doctor/app/preview", headers={"Authorization": f"Bearer {tok1}"})
    assert prev1.status_code == 200
    assert prev1.json()["latest_apk"]["apk_filename"] == doc1_apk_name

    prev2_after = client.get("/api/v1/doctor/app/preview", headers={"Authorization": f"Bearer {tok2}"})
    assert prev2_after.status_code == 200
    assert prev2_after.json()["latest_apk"] is None

    st1 = client.get(
        "/api/v1/doctor/app/build/aabbccdd/status",
        headers={"Authorization": f"Bearer {tok1}"},
    )
    assert st1.status_code == 200

    st2 = client.get(
        "/api/v1/doctor/app/build/aabbccdd/status",
        headers={"Authorization": f"Bearer {tok2}"},
    )
    assert st2.status_code == 404
    limiter.reset()


def test_build_mode_disabled_missing_webhook_failure_and_local_storage_dedup(
    client, db_session, tmp_path, monkeypatch
):
    """Verify disabled (503), missing webhook (503), failing webhook (502), local storage dedup, and lifespan prune."""
    import os
    import subprocess
    import time
    from unittest.mock import MagicMock
    from fastapi.testclient import TestClient
    from app.core.config import get_settings
    from app.core.rate_limit import limiter
    from app.core.security import create_access_token
    from app.core.storage import LocalStorage
    from app.main import app
    from app.services import app_build_service

    limiter.reset()
    builds_dir = tmp_path / "builds"
    apks_dir = builds_dir / "apks"
    ws_dir = builds_dir / "workspaces"
    logs_dir = builds_dir / "logs"
    for d in (apks_dir, ws_dir, logs_dir):
        d.mkdir(parents=True)

    # Seed stale workspace to test lifespan startup pruning
    stale_ws = ws_dir / "stale-lifespan-ws"
    stale_ws.mkdir()
    old_ts = time.time() - 90000
    os.utime(stale_ws, (old_ts, old_ts))

    uploads_dir = tmp_path / "uploads"
    storage = LocalStorage(base_dir=str(uploads_dir))

    monkeypatch.setattr(app_build_service, "BUILDS_DIR", builds_dir)
    monkeypatch.setattr(app_build_service, "APKS_DIR", apks_dir)
    monkeypatch.setattr(app_build_service, "WORKSPACES_DIR", ws_dir)
    monkeypatch.setattr(app_build_service, "LOGS_DIR", logs_dir)
    monkeypatch.setattr(app_build_service, "get_storage", lambda: storage)
    monkeypatch.setattr(get_settings(), "STORAGE_BACKEND", "local")

    with TestClient(app) as lifespan_client:
        assert not stale_ws.exists(), "Expected lifespan startup to prune stale workspace"
        assert lifespan_client.get("/health").status_code == 200

    doc = Doctor(id=uuid.uuid4(), email="modes@example.com", full_name="Dr. Modes", is_active=True)
    db_session.add(doc)
    db_session.flush()
    tenant = Tenant(id=uuid.uuid4(), doctor_id=doc.id, slug="dr-modes", clinic_name="Modes Clinic")
    db_session.add(tenant)
    db_session.commit()
    headers = {"Authorization": f"Bearer {create_access_token(str(doc.id))}"}

    # 1. APK_BUILD_MODE='disabled' -> preview builds_enabled=False, POST /build -> 503
    monkeypatch.setattr(get_settings(), "ENABLE_ANDROID_APK_BUILDS", True)
    monkeypatch.setattr(get_settings(), "APK_BUILD_MODE", "disabled")
    prev_res = client.get("/api/v1/doctor/app/preview", headers=headers)
    assert prev_res.status_code == 200
    assert prev_res.json()["builds_enabled"] is False
    assert client.post("/api/v1/doctor/app/build", headers=headers).status_code == 503

    # 2. APK_BUILD_MODE='webhook' with empty URL -> 503
    monkeypatch.setattr(get_settings(), "APK_BUILD_MODE", "webhook")
    monkeypatch.setattr(get_settings(), "APK_BUILD_WEBHOOK_URL", "")
    assert client.post("/api/v1/doctor/app/build", headers=headers).status_code == 503

    # 3. APK_BUILD_MODE='webhook' with HTTP error -> 502
    monkeypatch.setattr(get_settings(), "APK_BUILD_WEBHOOK_URL", "https://builder.invalid.test/hook")

    class FailingClient:
        def __init__(self, *a, **kw):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def post(self, *a, **kw):
            raise RuntimeError("connect timeout")

    monkeypatch.setattr(app_build_service.httpx, "Client", FailingClient)
    assert client.post("/api/v1/doctor/app/build", headers=headers).status_code == 502

    # 4. STORAGE_BACKEND='local' does not save duplicate APK into uploads/apks/
    local_ws = ws_dir / "local-dedup-ws"
    apk_out = local_ws / "app" / "build" / "outputs" / "apk" / "release"
    apk_out.mkdir(parents=True)
    (apk_out / "app-release.apk").write_bytes(b"LOCAL_ONLY_APK")
    ident = app_build_service.compute_app_identity(doc, tenant)
    build_id = "dedup123-0000-0000-0000-000000000000"
    try:
        with monkeypatch.context() as m:
            m.setattr(subprocess, "run", lambda *a, **kw: MagicMock(returncode=0))
            app_build_service.run_gradle_build(build_id, local_ws, ident)
        expected_name = app_build_service._apk_filename(ident, build_id)
        assert (apks_dir / expected_name).exists()
        assert not (uploads_dir / "apks" / expected_name).exists()
    finally:
        app_build_service._BUILD_TASKS.pop(build_id, None)
        app_build_service._BUILD_TASKS.clear()
        limiter.reset()


def test_webhook_apk_build_state_persists_across_replicas_via_redis(client, db_session, monkeypatch):
    """Webhook build dispatch, callback, and status polling stay consistent across replicas via Redis."""
    from app.core.config import get_settings
    from app.core.rate_limit import limiter
    from app.core.security import create_access_token
    from app.models.doctor import Doctor
    from app.models.tenant import Tenant
    from app.services import app_build_service

    doc = Doctor(
        email="replica-apk@clinic.com",
        full_name="Dr. Replica",
        auth_provider="email",
        email_verified=True,
        is_active=True,
    )
    db_session.add(doc)
    db_session.commit()
    db_session.refresh(doc)

    tenant = Tenant(doctor_id=doc.id, slug="replica-clinic", clinic_name="Replica Clinic", status="active")
    db_session.add(tenant)
    db_session.commit()

    token = create_access_token(
        subject=str(doc.id),
        token_version=doc.token_version or 1,
        claims={"user_type": "doctor"},
    )
    headers = {"Authorization": f"Bearer {token}"}

    class FakeRedis:
        def __init__(self):
            self.store = {}

        def setex(self, key, ttl, value):
            self.store[key] = value
            return True

        def get(self, key):
            return self.store.get(key)

    fake_redis = FakeRedis()
    settings = get_settings()
    monkeypatch.setattr(settings, "ENABLE_ANDROID_APK_BUILDS", True)
    monkeypatch.setattr(settings, "APK_BUILD_MODE", "webhook")
    monkeypatch.setattr(settings, "APK_BUILD_WEBHOOK_URL", "https://builder.example.com/hook")
    monkeypatch.setattr(settings, "APK_BUILD_WEBHOOK_SECRET", "replica-secret-123")
    monkeypatch.setattr(app_build_service, "_get_redis_client", lambda: fake_redis)

    class OkClient:
        def __init__(self, *a, **kw):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def post(self, *a, **kw):
            class _OkResp:
                def raise_for_status(self):
                    return None

            return _OkResp()

    monkeypatch.setattr(app_build_service.httpx, "Client", OkClient)

    try:
        limiter.reset()
        # Replica A dispatches the build
        start_resp = client.post("/api/v1/doctor/app/build", headers=headers)
        assert start_resp.status_code == 202, start_resp.json()
        task_id = start_resp.json()["task_id"]

        # Simulate Replica B with empty in-memory _BUILD_TASKS receiving webhook callback
        app_build_service._BUILD_TASKS.clear()
        cb_resp = client.post(
            f"/api/v1/doctor/app/build/{task_id}/webhook-callback",
            json={"status": "compiling", "progress": 65},
            headers={"X-Build-Webhook-Secret": "replica-secret-123"},
        )
        assert cb_resp.status_code == 200
        assert cb_resp.json()["status"] == "compiling"
        assert cb_resp.json()["progress"] == 65

        # Simulate Replica A (or C) polling status after in-memory cache miss
        app_build_service._BUILD_TASKS.clear()
        status_resp = client.get(f"/api/v1/doctor/app/build/{task_id}/status", headers=headers)
        assert status_resp.status_code == 200
        assert status_resp.json()["status"] == "compiling"
        assert status_resp.json()["progress"] == 65
    finally:
        app_build_service._BUILD_TASKS.clear()
        limiter.reset()


