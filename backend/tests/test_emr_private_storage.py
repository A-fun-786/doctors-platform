import io
from fractions import Fraction
from pathlib import Path
from types import SimpleNamespace
from typing import Optional
from unittest.mock import MagicMock, patch

import pytest
from fastapi import HTTPException, UploadFile
from PIL import Image
from starlette.datastructures import Headers

from app.core.config import Settings
from app.core.storage import (
    LocalStorage,
    PrivateLocalStorage,
    PrivateS3Storage,
    get_private_storage,
    get_storage,
    reset_private_storage,
    reset_storage,
)
from app.core.uploads import (
    EMR_ATTACHMENT_MAX_BYTES,
    EMR_ATTACHMENT_MAX_DIMENSION_PX,
    EMR_ATTACHMENT_MAX_PIXELS,
    sanitize_attachment_filename,
    validate_and_sanitize_emr_attachment,
    validate_and_sanitize_image,
)


def _make_upload_file(
    data: bytes,
    filename: str = "report.pdf",
    content_type: Optional[str] = "application/pdf",
) -> UploadFile:
    headers = Headers({"content-type": content_type}) if content_type is not None else Headers()
    return UploadFile(file=io.BytesIO(data), filename=filename, headers=headers)


def _make_image_bytes(
    fmt: str,
    size: tuple[int, int] = (32, 24),
    color: tuple[int, int, int] = (120, 160, 200),
    exif_bytes: Optional[bytes] = None,
) -> bytes:
    buf = io.BytesIO()
    img = Image.new("RGB", size, color=color)
    save_kwargs = {}
    if exif_bytes is not None:
        save_kwargs["exif"] = exif_bytes
    img.save(buf, format=fmt, **save_kwargs)
    return buf.getvalue()


def _make_minimal_pdf() -> bytes:
    return b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n"


# ---------------------------------------------------------------------------
# Task 1.1: Settings & Startup Validation (AC-1.1)
# ---------------------------------------------------------------------------


def test_private_storage_settings_defaults_and_valid_isolation(tmp_path):
    pub_dir = tmp_path / "public_uploads"
    priv_dir = tmp_path / "private_emr"

    cfg = Settings(
        _env_file=None,
        ENVIRONMENT="development",
        STORAGE_BACKEND="local",
        STORAGE_LOCAL_DIR=str(pub_dir),
        PRIVATE_STORAGE_BACKEND="local",
        PRIVATE_STORAGE_LOCAL_DIR=str(priv_dir),
        EMR_PRESIGNED_URL_TTL_SECONDS=120,
    )
    assert cfg.PRIVATE_STORAGE_BACKEND == "local"
    assert cfg.EMR_PRESIGNED_URL_TTL_SECONDS == 120


def test_private_storage_settings_rejects_overlapping_local_dirs(tmp_path):
    pub_dir = tmp_path / "uploads"

    # Equal directory
    with pytest.raises(ValueError, match="PRIVATE_STORAGE_LOCAL_DIR must not equal"):
        Settings(
            _env_file=None,
            ENVIRONMENT="development",
            STORAGE_BACKEND="local",
            STORAGE_LOCAL_DIR=str(pub_dir),
            PRIVATE_STORAGE_LOCAL_DIR=str(pub_dir),
        )

    # Nested inside public dir
    with pytest.raises(ValueError, match="PRIVATE_STORAGE_LOCAL_DIR must not equal"):
        Settings(
            _env_file=None,
            ENVIRONMENT="development",
            STORAGE_BACKEND="local",
            STORAGE_LOCAL_DIR=str(pub_dir),
            PRIVATE_STORAGE_LOCAL_DIR=str(pub_dir / "emr"),
        )

    # Parent of public dir
    with pytest.raises(ValueError, match="PRIVATE_STORAGE_LOCAL_DIR must not equal"):
        Settings(
            _env_file=None,
            ENVIRONMENT="development",
            STORAGE_BACKEND="local",
            STORAGE_LOCAL_DIR=str(pub_dir),
            PRIVATE_STORAGE_LOCAL_DIR=str(tmp_path),
        )


def test_private_storage_settings_rejects_blank_local_dir_in_local_mode():
    with pytest.raises(ValueError, match="PRIVATE_STORAGE_LOCAL_DIR must not be blank"):
        Settings(
            _env_file=None,
            ENVIRONMENT="development",
            STORAGE_BACKEND="local",
            PRIVATE_STORAGE_BACKEND="",
            PRIVATE_STORAGE_LOCAL_DIR="   ",
        )


def test_private_storage_settings_rejects_bucket_collision_even_with_whitespace():
    with pytest.raises(ValueError, match="EMR_S3_BUCKET must not equal S3_BUCKET_NAME"):
        Settings(
            _env_file=None,
            ENVIRONMENT="development",
            STORAGE_BACKEND="s3",
            S3_BUCKET_NAME="shared-bucket",
            S3_ACCESS_KEY_ID="key",
            S3_SECRET_ACCESS_KEY="secret",
            PRIVATE_STORAGE_BACKEND="s3",
            EMR_S3_BUCKET=" shared-bucket ",
        )


def test_private_storage_settings_rejects_invalid_ttl_and_backend():
    for bad_ttl in (0, 29, 301, 3600):
        with pytest.raises(ValueError, match="EMR_PRESIGNED_URL_TTL_SECONDS"):
            Settings(
                _env_file=None,
                ENVIRONMENT="development",
                STORAGE_BACKEND="local",
                EMR_PRESIGNED_URL_TTL_SECONDS=bad_ttl,
            )

    with pytest.raises(ValueError, match="PRIVATE_STORAGE_BACKEND"):
        Settings(
            _env_file=None,
            ENVIRONMENT="development",
            STORAGE_BACKEND="local",
            PRIVATE_STORAGE_BACKEND="gcs",
        )

    # Boundary TTL values (30 and 300) are valid
    assert Settings(_env_file=None, ENVIRONMENT="development", EMR_PRESIGNED_URL_TTL_SECONDS=30).EMR_PRESIGNED_URL_TTL_SECONDS == 30
    assert Settings(_env_file=None, ENVIRONMENT="development", EMR_PRESIGNED_URL_TTL_SECONDS=300).EMR_PRESIGNED_URL_TTL_SECONDS == 300


def test_private_storage_settings_s3_parity_and_existing_compat():
    # Explicit PRIVATE_STORAGE_BACKEND='s3' requires EMR_S3_BUCKET & S3 credentials
    with pytest.raises(ValueError, match="EMR_S3_BUCKET must be set"):
        Settings(
            _env_file=None,
            ENVIRONMENT="development",
            STORAGE_BACKEND="local",
            PRIVATE_STORAGE_BACKEND="s3",
            EMR_S3_BUCKET="",
            S3_ACCESS_KEY_ID="key",
            S3_SECRET_ACCESS_KEY="secret",
        )

    with pytest.raises(ValueError, match="S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY"):
        Settings(
            _env_file=None,
            ENVIRONMENT="development",
            STORAGE_BACKEND="local",
            PRIVATE_STORAGE_BACKEND="s3",
            EMR_S3_BUCKET="emr-private-bucket",
            S3_ACCESS_KEY_ID="",
            S3_SECRET_ACCESS_KEY="",
        )

    # Existing STORAGE_BACKEND='s3' tests without EMR_S3_BUCKET continue to succeed
    legacy_s3 = Settings(
        _env_file=None,
        ENVIRONMENT="development",
        STORAGE_BACKEND="s3",
        S3_BUCKET_NAME="public-bucket",
        S3_ACCESS_KEY_ID="key",
        S3_SECRET_ACCESS_KEY="secret",
    )
    assert legacy_s3.STORAGE_BACKEND == "s3"
    assert legacy_s3.PRIVATE_STORAGE_BACKEND == ""


# ---------------------------------------------------------------------------
# Task 1.2: PrivateLocalStorage, PrivateS3Storage & Singleton (AC-1.2)
# ---------------------------------------------------------------------------


def test_private_local_storage_crud_and_url_blocked(tmp_path):
    pub_dir = tmp_path / "public_uploads"
    priv_dir = tmp_path / "private_emr"

    with patch("app.core.storage.get_settings") as mock_settings:
        mock_settings.return_value = SimpleNamespace(
            STORAGE_LOCAL_DIR=str(pub_dir),
            PRIVATE_STORAGE_LOCAL_DIR=str(priv_dir),
        )
        storage = PrivateLocalStorage()
        key = "emr/tenant-1/patient-1/doc.pdf"
        saved_key = storage.save_file(b"%PDF-1.4\n%%EOF", key, content_type="application/pdf")
        assert saved_key == key
        assert (priv_dir / key).is_file()
        assert not (pub_dir / key).exists()

        data, _ = storage.get_file(key)
        assert data == b"%PDF-1.4\n%%EOF"

        with pytest.raises(NotImplementedError):
            storage.get_url(key)

        assert storage.delete_file(key) is True
        assert storage.delete_file(key) is False


def test_private_local_storage_rejects_overlap_and_traversal(tmp_path):
    pub_dir = tmp_path / "uploads"
    priv_dir = tmp_path / "private_emr"

    with patch("app.core.storage.get_settings") as mock_settings:
        mock_settings.return_value = SimpleNamespace(
            STORAGE_LOCAL_DIR=str(pub_dir),
            PRIVATE_STORAGE_LOCAL_DIR=str(priv_dir),
        )
        with pytest.raises(ValueError, match="must not equal or overlap"):
            PrivateLocalStorage(base_dir=str(pub_dir))

        with pytest.raises(ValueError, match="must not equal or overlap"):
            PrivateLocalStorage(base_dir=str(pub_dir / "nested"))

        with pytest.raises(ValueError, match="must not equal or overlap"):
            PrivateLocalStorage(base_dir=str(tmp_path))

        with pytest.raises(ValueError, match="must not be blank"):
            PrivateLocalStorage(base_dir="   ")

        storage = PrivateLocalStorage()
        with pytest.raises(ValueError, match="Path traversal"):
            storage.save_file(b"x", "../../etc/passwd")
        with pytest.raises(ValueError, match="Path traversal"):
            storage.get_file("../private_emr_evil/leak.pdf")


def test_private_s3_storage_isolated_from_public_domain_and_caps_ttl():
    with patch("boto3.client") as mock_boto:
        mock_client = MagicMock()
        mock_boto.return_value = mock_client
        mock_client.get_object.return_value = {
            "Body": io.BytesIO(b"private-pdf"),
            "ContentType": "application/pdf",
        }
        mock_client.generate_presigned_url.return_value = "https://private-r2.example.com/signed?x=1"

        with patch("app.core.storage.get_settings") as mock_settings:
            mock_settings.return_value = SimpleNamespace(
                S3_BUCKET_NAME="public-bucket",
                EMR_S3_BUCKET="emr-private-bucket",
                S3_PUBLIC_CUSTOM_DOMAIN="https://cdn.public-clinic.com",
                S3_ENDPOINT_URL="https://acc.r2.cloudflarestorage.com",
                S3_ACCESS_KEY_ID="k",
                S3_SECRET_ACCESS_KEY="s",
                S3_REGION_NAME="auto",
                EMR_PRESIGNED_URL_TTL_SECONDS=240,
            )

            storage = PrivateS3Storage()
            assert storage.bucket_name == "emr-private-bucket"
            assert storage.public_domain == ""

            key = "emr/t1/p1/lab.pdf"
            storage.save_file(b"private-pdf", key, content_type="application/pdf")
            put_kwargs = mock_client.put_object.call_args.kwargs
            assert put_kwargs["Bucket"] == "emr-private-bucket"
            assert put_kwargs["Key"] == key
            assert "ACL" not in put_kwargs

            # Exceeding TTL gets capped to min(EMR_PRESIGNED_URL_TTL_SECONDS, 300) = 240
            url = storage.get_url(key, expires_in=3600)
            assert url == "https://private-r2.example.com/signed?x=1"
            presign_kwargs = mock_client.generate_presigned_url.call_args.kwargs
            assert presign_kwargs["ExpiresIn"] == 240
            assert presign_kwargs["Params"] == {
                "Bucket": "emr-private-bucket",
                "Key": key,
                "ResponseCacheControl": "private, no-store",
            }
            assert "ResponseContentDisposition" not in presign_kwargs["Params"]
            assert "ResponseContentType" not in presign_kwargs["Params"]

            # Optional response headers are forwarded when non-None
            storage.get_url(
                key,
                expires_in=60,
                response_content_disposition='inline; filename="lab.pdf"',
                response_content_type="application/pdf",
            )
            presign_kwargs_2 = mock_client.generate_presigned_url.call_args.kwargs
            assert presign_kwargs_2["ExpiresIn"] == 60
            assert presign_kwargs_2["Params"]["ResponseContentDisposition"] == 'inline; filename="lab.pdf"'
            assert presign_kwargs_2["Params"]["ResponseContentType"] == "application/pdf"


def test_private_s3_storage_fails_closed_on_missing_or_colliding_bucket():
    with patch("boto3.client") as mock_boto:
        with patch("app.core.storage.get_settings") as mock_settings:
            mock_settings.return_value = SimpleNamespace(
                S3_BUCKET_NAME="public-bucket",
                EMR_S3_BUCKET="",
                S3_ACCESS_KEY_ID="k",
                S3_SECRET_ACCESS_KEY="s",
                S3_ENDPOINT_URL="",
                S3_REGION_NAME="auto",
            )
            with pytest.raises(ValueError, match="EMR_S3_BUCKET"):
                PrivateS3Storage()
            mock_boto.assert_not_called()

            mock_settings.return_value.EMR_S3_BUCKET = "public-bucket"
            with pytest.raises(ValueError, match="must not equal S3_BUCKET_NAME"):
                PrivateS3Storage()
            mock_boto.assert_not_called()


def test_get_private_storage_independent_singleton_and_fail_closed(tmp_path):
    reset_storage()
    reset_private_storage()
    pub_dir = tmp_path / "public_uploads"
    priv_dir = tmp_path / "private_emr"

    try:
        with patch("app.core.storage.get_settings") as mock_settings:
            mock_settings.return_value = SimpleNamespace(
                STORAGE_BACKEND="local",
                STORAGE_LOCAL_DIR=str(pub_dir),
                PRIVATE_STORAGE_BACKEND="",
                PRIVATE_STORAGE_LOCAL_DIR=str(priv_dir),
                S3_BUCKET_NAME="",
                EMR_S3_BUCKET="",
            )
            pub = get_storage()
            priv = get_private_storage()
            assert isinstance(pub, LocalStorage)
            assert isinstance(priv, PrivateLocalStorage)
            assert pub is not priv
            assert pub.base_dir != priv.base_dir

            # Resetting private storage leaves public singleton intact
            reset_private_storage()
            assert get_storage() is pub
            assert get_private_storage() is not priv

        # S3 fallback without EMR_S3_BUCKET fails closed when get_private_storage() is invoked
        reset_private_storage()
        with patch("app.core.storage.get_settings") as mock_settings:
            mock_settings.return_value = SimpleNamespace(
                STORAGE_BACKEND="s3",
                PRIVATE_STORAGE_BACKEND="",
                S3_BUCKET_NAME="public-bucket",
                EMR_S3_BUCKET="",
                S3_ACCESS_KEY_ID="k",
                S3_SECRET_ACCESS_KEY="s",
                S3_ENDPOINT_URL="",
                S3_REGION_NAME="auto",
            )
            with pytest.raises(ValueError, match="EMR_S3_BUCKET"):
                get_private_storage()
    finally:
        reset_storage()
        reset_private_storage()


# ---------------------------------------------------------------------------
# Task 1.3: Medical File Sanitizer & Filename Sanitization (AC-1.3, AC-1.4)
# ---------------------------------------------------------------------------


def test_validate_emr_attachment_accepts_pdf_png_webp():
    pdf_bytes = _make_minimal_pdf()
    out_bytes, ext, mime = validate_and_sanitize_emr_attachment(
        _make_upload_file(pdf_bytes, "lab.pdf", "application/pdf")
    )
    assert out_bytes == pdf_bytes
    assert ext == ".pdf"
    assert mime == "application/pdf"

    png_bytes = _make_image_bytes("PNG", (40, 30))
    out_png, ext_png, mime_png = validate_and_sanitize_emr_attachment(
        _make_upload_file(png_bytes, "xray.png", "image/png")
    )
    assert ext_png == ".png"
    assert mime_png == "image/png"
    assert out_png.startswith(b"\x89PNG\r\n\x1a\n")

    webp_bytes = _make_image_bytes("WEBP", (40, 30))
    out_webp, ext_webp, mime_webp = validate_and_sanitize_emr_attachment(
        _make_upload_file(webp_bytes, "scan.webp", "image/webp")
    )
    assert ext_webp == ".webp"
    assert mime_webp == "image/webp"
    assert out_webp[:4] == b"RIFF" and out_webp[8:12] == b"WEBP"


def test_validate_emr_attachment_strips_exif_and_honors_orientation():
    exif = Image.Exif()
    exif[0x0112] = 6  # Orientation: Rotate 90 CW -> 40x20 becomes 20x40
    exif[0x010F] = "SecretPhoneMaker"
    exif[0x0110] = "SecretPhoneModel"
    exif[0x8825] = {
        1: "N",
        2: (Fraction(12, 1), Fraction(30, 1), Fraction(0, 1)),
    }  # GPSInfo tag (Pillow requires float, Fraction, or IFDRational)

    jpeg_with_exif = _make_image_bytes("JPEG", size=(40, 20), exif_bytes=exif.tobytes())
    assert b"SecretPhoneMaker" in jpeg_with_exif
    with Image.open(io.BytesIO(jpeg_with_exif)) as input_img:
        assert input_img.getexif().get_ifd(0x8825)[1] == "N"

    out_bytes, ext, mime = validate_and_sanitize_emr_attachment(
        _make_upload_file(jpeg_with_exif, "wound.jpg", "image/jpeg")
    )
    assert ext == ".jpg"
    assert mime == "image/jpeg"
    assert b"SecretPhoneMaker" not in out_bytes
    assert b"SecretPhoneModel" not in out_bytes

    with Image.open(io.BytesIO(out_bytes)) as sanitized_img:
        assert sanitized_img.size == (20, 40)
        assert len(sanitized_img.getexif()) == 0
        assert sanitized_img.getexif().get_ifd(0x8825) == {}
        assert "exif" not in sanitized_img.info


def test_validate_emr_attachment_rejects_oversized_with_413():
    assert EMR_ATTACHMENT_MAX_BYTES == 10 * 1024 * 1024
    oversized = b"%PDF-1.4\n" + (b"0" * 2048) + b"\n%%EOF"
    with pytest.raises(HTTPException) as exc_info:
        validate_and_sanitize_emr_attachment(
            _make_upload_file(oversized, "huge.pdf", "application/pdf"),
            max_bytes=1024,
        )
    assert exc_info.value.status_code == 413


def test_validate_emr_attachment_rejects_spoofed_empty_and_corrupted_files():
    # Empty 0-byte file
    with pytest.raises(HTTPException) as exc_empty:
        validate_and_sanitize_emr_attachment(_make_upload_file(b"", "empty.pdf", "application/pdf"))
    assert exc_empty.value.status_code == 400

    # SVG / HTML / GIF / EXE payloads disguised with PDF or JPEG MIME
    for payload, fname, ctype in [
        (b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', "xss.svg", "image/svg+xml"),
        (b"<html><body><script>alert(1)</script></body></html>", "fake.pdf", "application/pdf"),
        (b"GIF89a\x01\x00\x01\x00\x80\x00\x00\xff\xff\xff\x00\x00\x00!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;", "anim.gif", "image/gif"),
        (b"MZ\x90\x00binary", "evil.pdf", "application/pdf"),
    ]:
        with pytest.raises(HTTPException) as exc:
            validate_and_sanitize_emr_attachment(_make_upload_file(payload, fname, ctype))
        assert exc.value.status_code == 400

    # MIME vs magic-byte spoofing (PNG bytes with application/pdf, PDF bytes with image/png)
    png_bytes = _make_image_bytes("PNG", (16, 16))
    with pytest.raises(HTTPException) as exc_spoof_img:
        validate_and_sanitize_emr_attachment(_make_upload_file(png_bytes, "fake.pdf", "application/pdf"))
    assert exc_spoof_img.value.status_code == 400

    pdf_bytes = _make_minimal_pdf()
    with pytest.raises(HTTPException) as exc_spoof_pdf:
        validate_and_sanitize_emr_attachment(_make_upload_file(pdf_bytes, "fake.png", "image/png"))
    assert exc_spoof_pdf.value.status_code == 400

    # Truncated PDF & corrupted JPEG
    with pytest.raises(HTTPException) as exc_trunc_pdf:
        validate_and_sanitize_emr_attachment(_make_upload_file(b"%PDF-1.4\ntruncated", "bad.pdf", "application/pdf"))
    assert exc_trunc_pdf.value.status_code == 400

    with pytest.raises(HTTPException) as exc_bad_jpg:
        validate_and_sanitize_emr_attachment(_make_upload_file(b"\xff\xd8\xff\xe0corrupted", "bad.jpg", "image/jpeg"))
    assert exc_bad_jpg.value.status_code == 400


def test_validate_emr_attachment_rejects_excessive_dimensions():
    wide_png = _make_image_bytes("PNG", size=(EMR_ATTACHMENT_MAX_DIMENSION_PX + 1, 8))
    with pytest.raises(HTTPException) as exc_wide:
        validate_and_sanitize_emr_attachment(_make_upload_file(wide_png, "wide.png", "image/png"))
    assert exc_wide.value.status_code == 400


def test_validate_emr_attachment_rejects_total_pixel_cap_and_decompression_bomb():
    # Total pixel cap: both dimensions <= EMR_ATTACHMENT_MAX_DIMENSION_PX (8192)
    # but width * height (4097 * 4097) exceeds EMR_ATTACHMENT_MAX_PIXELS (4096 * 4096).
    pixel_cap_buf = io.BytesIO()
    Image.new("1", (4097, 4097), 0).save(pixel_cap_buf, format="PNG")
    assert 4097 <= EMR_ATTACHMENT_MAX_DIMENSION_PX
    assert 4097 * 4097 > EMR_ATTACHMENT_MAX_PIXELS
    with pytest.raises(HTTPException) as exc_pixels:
        validate_and_sanitize_emr_attachment(
            _make_upload_file(pixel_cap_buf.getvalue(), "huge_pixels.png", "image/png")
        )
    assert exc_pixels.value.status_code == 400
    assert "exceed allowed limits" in exc_pixels.value.detail

    # DecompressionBombError: width * height (6000 * 6000) > 2 * Image.MAX_IMAGE_PIXELS
    bomb_buf = io.BytesIO()
    Image.new("1", (6000, 6000), 0).save(bomb_buf, format="PNG")
    assert 6000 <= EMR_ATTACHMENT_MAX_DIMENSION_PX
    assert 6000 * 6000 > 2 * (Image.MAX_IMAGE_PIXELS or 0)
    with pytest.raises(HTTPException) as exc_bomb:
        validate_and_sanitize_emr_attachment(
            _make_upload_file(bomb_buf.getvalue(), "bomb.png", "image/png")
        )
    assert exc_bomb.value.status_code == 400
    assert "Invalid or corrupted image" in exc_bomb.value.detail


def test_sanitize_attachment_filename_and_existing_avatar_validator():
    assert sanitize_attachment_filename("../../etc/passwd", ".pdf") == "passwd.pdf"
    assert sanitize_attachment_filename("..\\..\\windows\\cmd.exe", ".jpg") == "cmd.jpg"

    crlf_clean = sanitize_attachment_filename('lab\r\nSet-Cookie: a=1"report.pdf', ".pdf")
    assert "\r" not in crlf_clean
    assert "\n" not in crlf_clean
    assert '"' not in crlf_clean
    assert crlf_clean.endswith(".pdf")

    for empty_like in (None, "", "   ", "../../", "..."):
        assert sanitize_attachment_filename(empty_like, ".png") == "attachment.png"

    long_name = sanitize_attachment_filename("a" * 300 + ".webp", ".webp")
    assert len(long_name) <= 180
    assert long_name.endswith(".webp")

    # Existing avatar validator behavior remains intact
    avatar_png = _make_image_bytes("PNG", (64, 64))
    out_avatar, avatar_ext, avatar_mime = validate_and_sanitize_image(
        _make_upload_file(avatar_png, "avatar.png", "image/png")
    )
    assert avatar_ext == ".png"
    assert avatar_mime == "image/png"
    assert out_avatar.startswith(b"\x89PNG\r\n\x1a\n")
