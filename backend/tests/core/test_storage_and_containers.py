import io
from pathlib import Path
from unittest.mock import MagicMock, patch
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.storage import (
    LocalStorage,
    S3Storage,
    get_storage,
    reset_storage,
)
from app.main import app


def test_local_storage_crud(tmp_path):
    storage = LocalStorage(base_dir=str(tmp_path))
    content = b"test file content"
    dest = "icons/sample.png"

    # Save
    saved_key = storage.save_file(content, dest, content_type="image/png")
    assert saved_key == "icons/sample.png"

    # Retrieve
    retrieved_data, content_type = storage.get_file(dest)
    assert retrieved_data == content
    assert content_type == "image/png"

    # URL
    url = storage.get_url(dest)
    assert url == "/uploads/icons/sample.png"

    # Delete
    assert storage.delete_file(dest) is True
    assert storage.delete_file("icons/nonexistent.png") is False


def test_local_storage_path_traversal_protection(tmp_path):
    base = tmp_path / "uploads"
    storage = LocalStorage(base_dir=str(base))
    with pytest.raises(ValueError, match="Path traversal"):
        storage.save_file(b"bad", "../../secret.txt")
    # Sibling directory prefix bypass test (/tmp/.../uploads_evil starts with /tmp/.../uploads)
    with pytest.raises(ValueError, match="Path traversal"):
        storage.save_file(b"bad", "../uploads_evil/pwn.txt")


def test_s3_storage_mocked():
    with patch("boto3.client") as mock_boto:
        mock_client = MagicMock()
        mock_boto.return_value = mock_client
        mock_client.get_object.return_value = {
            "Body": io.BytesIO(b"s3 payload"),
            "ContentType": "image/png",
        }
        mock_client.generate_presigned_url.return_value = "https://r2.cloudflarestorage.com/test?token=123"

        with patch("app.core.storage.get_settings") as mock_settings:
            settings_mock = MagicMock()
            settings_mock.STORAGE_BACKEND = "s3"
            settings_mock.S3_BUCKET_NAME = "my-r2-bucket"
            settings_mock.S3_ENDPOINT_URL = "https://acc.r2.cloudflarestorage.com"
            settings_mock.S3_ACCESS_KEY_ID = "key"
            settings_mock.S3_SECRET_ACCESS_KEY = "secret"
            settings_mock.S3_REGION_NAME = "auto"
            settings_mock.S3_PUBLIC_CUSTOM_DOMAIN = ""
            mock_settings.return_value = settings_mock

            storage = S3Storage()

            # Save
            storage.save_file(b"s3 payload", "icons/icon.png", content_type="image/png")
            mock_client.put_object.assert_called_once_with(
                Bucket="my-r2-bucket",
                Key="icons/icon.png",
                Body=b"s3 payload",
                ContentType="image/png",
            )

            # Retrieve
            data, ctype = storage.get_file("icons/icon.png")
            assert data == b"s3 payload"
            assert ctype == "image/png"

            # URL
            presigned_url = storage.get_url("icons/icon.png")
            assert "r2.cloudflarestorage.com" in presigned_url

            # Delete
            assert storage.delete_file("icons/icon.png") is True
            mock_client.delete_object.assert_called_once_with(
                Bucket="my-r2-bucket", Key="icons/icon.png"
            )


def test_s3_public_custom_domain():
    with patch("boto3.client"):
        with patch("app.core.storage.get_settings") as mock_settings:
            settings_mock = MagicMock()
            settings_mock.STORAGE_BACKEND = "s3"
            settings_mock.S3_BUCKET_NAME = "my-bucket"
            settings_mock.S3_ENDPOINT_URL = ""
            settings_mock.S3_ACCESS_KEY_ID = "k"
            settings_mock.S3_SECRET_ACCESS_KEY = "s"
            settings_mock.S3_REGION_NAME = "auto"
            settings_mock.S3_PUBLIC_CUSTOM_DOMAIN = "https://cdn.docspace.app"
            mock_settings.return_value = settings_mock

            storage = S3Storage()
            url = storage.get_url("icons/dr_smith.png")
            assert url == "https://cdn.docspace.app/icons/dr_smith.png"


def test_storage_factory_selection():
    reset_storage()
    with patch("app.core.storage.get_settings") as mock_settings:
        mock_settings.return_value.STORAGE_BACKEND = "local"
        mock_settings.return_value.STORAGE_LOCAL_DIR = "uploads"
        inst = get_storage()
        assert isinstance(inst, LocalStorage)

    reset_storage()


def test_s3_config_validation():
    # S3 backend missing bucket name raises ValueError
    with pytest.raises(ValueError, match="S3_BUCKET_NAME must be set"):
        Settings(
            ENVIRONMENT="development",
            STORAGE_BACKEND="s3",
            S3_BUCKET_NAME="",
            S3_ACCESS_KEY_ID="key",
            S3_SECRET_ACCESS_KEY="secret",
        )

    # S3 backend missing access keys raises ValueError
    with pytest.raises(ValueError, match="S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY"):
        Settings(
            ENVIRONMENT="development",
            STORAGE_BACKEND="s3",
            S3_BUCKET_NAME="bucket",
            S3_ACCESS_KEY_ID="",
            S3_SECRET_ACCESS_KEY="",
        )


def test_static_uploads_serving(tmp_path):
    storage = LocalStorage(base_dir=str(tmp_path))
    storage.save_file(b"hello image", "icons/test.png", content_type="image/png")

    # With TestClient, check that uploads endpoint serves files
    client = TestClient(app)
    # The uploads endpoint mounts settings.STORAGE_LOCAL_DIR
    # Save directly to uploads directory to test static serving
    from app.core.config import get_settings
    settings = get_settings()
    local_target = Path(settings.STORAGE_LOCAL_DIR) / "test_ping.txt"
    local_target.parent.mkdir(parents=True, exist_ok=True)
    local_target.write_bytes(b"pong")

    try:
        response = client.get("/uploads/test_ping.txt")
        assert response.status_code == 200
        assert response.content == b"pong"
    finally:
        if local_target.exists():
            local_target.unlink()


def _make_valid_png_bytes(width: int = 32, height: int = 32) -> bytes:
    from PIL import Image
    buf = io.BytesIO()
    img = Image.new("RGBA", (width, height), color=(20, 120, 220, 255))
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_upload_avatar_and_icon_security_hardening(client, db_session, tmp_path, monkeypatch):
    import uuid
    from app.core.security import create_access_token
    from app.core.storage import LocalStorage
    from app.models.doctor import Doctor
    from app.models.tenant import Tenant

    storage = LocalStorage(base_dir=str(tmp_path))
    monkeypatch.setattr("app.api.routes.auth.get_storage", lambda: storage)
    monkeypatch.setattr("app.api.routes.doctor.get_storage", lambda: storage)

    doc = Doctor(
        id=uuid.uuid4(),
        email="uploadsec@example.com",
        full_name="Dr. Upload Security",
        is_active=True,
    )
    db_session.add(doc)
    db_session.flush()
    tenant = Tenant(id=uuid.uuid4(), doctor_id=doc.id, slug="dr-upload-sec", status="active")
    db_session.add(tenant)
    db_session.commit()

    headers = {"Authorization": f"Bearer {create_access_token(str(doc.id))}"}

    # 1. Stored XSS via SVG upload must be rejected (400)
    svg_payload = b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(localStorage.getItem("token"))</script></svg>'
    res_svg = client.post(
        "/api/v1/doctor/avatar",
        headers=headers,
        files={"file": ("exploit.svg", svg_payload, "image/svg+xml")},
    )
    assert res_svg.status_code == 400

    # 2. Spoofed MIME type (image/png header with HTML/JS body) must fail magic-byte check (400)
    res_spoof = client.post(
        "/api/v1/doctor/app/icon",
        headers=headers,
        files={"file": ("exploit.html", b"<html><script>alert(1)</script></html>", "image/png")},
    )
    assert res_spoof.status_code == 400

    # 3. Oversized payload (> 2 MB) must be rejected with 413 Payload Too Large
    oversized = b"\x89PNG\r\n\x1a\n" + (b"A" * (2 * 1024 * 1024 + 1024))
    res_large = client.post(
        "/api/v1/doctor/avatar",
        headers=headers,
        files={"file": ("huge.png", oversized, "image/png")},
    )
    assert res_large.status_code == 413

    # 4. Valid PNG with malicious filename extension (.html) is re-encoded and forced to .png
    valid_png = _make_valid_png_bytes()
    res_valid = client.post(
        "/api/v1/doctor/avatar",
        headers=headers,
        files={"file": ("tricky.html", valid_png, "image/png")},
    )
    assert res_valid.status_code == 200
    avatar_url = res_valid.json()["avatar_url"]
    assert avatar_url.endswith(".png")
    assert not avatar_url.endswith(".html")

    # 5. Profile update rejects javascript: scheme in avatar_url
    res_js = client.put(
        "/api/v1/doctor/profile",
        headers=headers,
        json={"avatar_url": "javascript:alert(document.domain)"},
    )
    assert res_js.status_code == 422


def test_avatar_and_icon_persist_canonical_storage_keys_for_s3(client, db_session, monkeypatch):
    """Verify avatars and app icons persist canonical storage keys and resolve dynamic URLs on read."""
    import uuid
    from app.core.security import create_access_token
    from app.models.doctor import Doctor
    from app.models.tenant import Tenant

    class FakeS3Storage:
        def __init__(self):
            self.counter = 0

        def save_file(self, file_content, destination_path, content_type=None):
            return destination_path

        def get_url(self, file_path, expires_in=3600):
            self.counter += 1
            return f"https://bucket.example.com/{file_path}?sig={self.counter}"

    fake_s3 = FakeS3Storage()
    monkeypatch.setattr("app.api.routes.auth.get_storage", lambda: fake_s3)
    monkeypatch.setattr("app.api.routes.app_build.get_storage", lambda: fake_s3)
    monkeypatch.setattr("app.core.storage.get_storage", lambda: fake_s3)

    doc = Doctor(
        id=uuid.uuid4(),
        email="s3keys@example.com",
        full_name="Dr. S3 Keys",
        is_active=True,
    )
    db_session.add(doc)
    db_session.flush()
    tenant = Tenant(id=uuid.uuid4(), doctor_id=doc.id, slug="dr-s3-keys", status="active")
    db_session.add(tenant)
    db_session.commit()

    headers = {"Authorization": f"Bearer {create_access_token(str(doc.id))}"}
    valid_png = _make_valid_png_bytes()

    av_res = client.post("/api/v1/auth/avatar", headers=headers, files={"file": ("a.png", valid_png, "image/png")})
    assert av_res.status_code == 200
    assert "sig=1" in av_res.json()["avatar_url"]

    icon_res = client.post("/api/v1/doctor/app/icon", headers=headers, files={"file": ("i.png", valid_png, "image/png")})
    assert icon_res.status_code == 200
    assert "sig=2" in icon_res.json()["app_icon_url"]

    db_session.refresh(doc)
    assert doc.avatar_url.startswith("avatars/")
    assert "sig=" not in doc.avatar_url
    assert doc.app_icon_url.startswith("icons/")
    assert "sig=" not in doc.app_icon_url

    me_res = client.get("/api/v1/auth/me", headers=headers)
    assert me_res.status_code == 200
    assert me_res.json()["avatar_url"].startswith("https://bucket.example.com/avatars/")

    preview_res = client.get("/api/v1/doctor/app/preview", headers=headers)
    assert preview_res.status_code == 200
    assert preview_res.json()["app_icon_url"].startswith("https://bucket.example.com/icons/")

