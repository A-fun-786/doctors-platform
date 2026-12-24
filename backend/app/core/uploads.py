import io
import re
from pathlib import PurePosixPath
from typing import Optional, Tuple
from fastapi import HTTPException, UploadFile, status
from PIL import Image, ImageOps, UnidentifiedImageError

# Guard against decompression bomb attacks
Image.MAX_IMAGE_PIXELS = 4096 * 4096

ALLOWED_MIME_TYPES = {
    "image/png",
    "image/jpeg",
    "image/jpg",
    "image/webp",
}

FORMAT_TO_META = {
    "PNG": (".png", "image/png"),
    "JPEG": (".jpg", "image/jpeg"),
    "WEBP": (".webp", "image/webp"),
}

DEFAULT_MAX_UPLOAD_BYTES = 2 * 1024 * 1024  # 2 MB
MAX_DIMENSION_PX = 2048
CHUNK_SIZE = 64 * 1024  # 64 KB

EMR_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024  # 10 MB
EMR_ATTACHMENT_MAX_DIMENSION_PX = 8192
EMR_ATTACHMENT_MAX_PIXELS = 4096 * 4096
EMR_ALLOWED_PDF_MIME_TYPES = {
    "application/pdf",
    "application/octet-stream",
}
EMR_ALLOWED_IMAGE_MIME_TYPES = {
    "image/jpeg",
    "image/jpg",
    "image/png",
    "image/webp",
    "application/octet-stream",
}
_FILENAME_MAX_LEN = 180


def validate_and_sanitize_image(
    file: UploadFile,
    max_bytes: int = DEFAULT_MAX_UPLOAD_BYTES,
) -> Tuple[bytes, str, str]:
    """
    Stream-read, validate, and re-encode an uploaded image (avatar or app icon).

    Security guarantees:
    1. Streaming size limit prevents OOM DoS (HTTP 413 on oversized uploads).
    2. Strict format allowlist (PNG, JPEG, WebP) blocks SVG/HTML stored XSS.
    3. Magic-byte decoding & Pillow re-encoding strips EXIF metadata and polyglot payloads.
    4. Ignores untrusted client filename extensions.

    Returns:
        (sanitized_bytes, safe_extension, canonical_content_type)
    """
    raw_content_type = (file.content_type or "").lower().split(";")[0].strip()
    if raw_content_type not in ALLOWED_MIME_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file must be a valid PNG, JPEG, or WebP image (SVG and other formats are not permitted).",
        )

    buffer = io.BytesIO()
    total_read = 0
    file.file.seek(0)
    while True:
        chunk = file.file.read(CHUNK_SIZE)
        if not chunk:
            break
        total_read += len(chunk)
        if total_read > max_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=f"Image file size exceeds the maximum allowed limit of {max_bytes // (1024 * 1024)} MB.",
            )
        buffer.write(chunk)

    if total_read == 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded image file is empty.",
        )

    raw_bytes = buffer.getvalue()

    try:
        # 1. Verify structural integrity
        with Image.open(io.BytesIO(raw_bytes)) as verify_img:
            verify_img.verify()

        # 2. Re-open to inspect dimensions, format, and re-encode cleanly
        with Image.open(io.BytesIO(raw_bytes)) as img:
            detected_format = (img.format or "").upper()
            if detected_format not in FORMAT_TO_META:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Unsupported or corrupted image binary format. Allowed formats: PNG, JPEG, WebP.",
                )

            width, height = img.size
            if width <= 0 or height <= 0 or width > MAX_DIMENSION_PX or height > MAX_DIMENSION_PX:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Image dimensions ({width}x{height}) exceed maximum allowed {MAX_DIMENSION_PX}x{MAX_DIMENSION_PX}px.",
                )

            ext, canonical_mime = FORMAT_TO_META[detected_format]
            out_buf = io.BytesIO()

            if detected_format == "JPEG":
                if img.mode not in ("RGB", "L"):
                    img = img.convert("RGB")
                img.save(out_buf, format="JPEG", quality=90, optimize=True)
            elif detected_format == "PNG":
                if img.mode not in ("RGB", "RGBA", "L", "LA", "P"):
                    img = img.convert("RGBA")
                img.save(out_buf, format="PNG", optimize=True)
            else:  # WEBP
                if img.mode not in ("RGB", "RGBA"):
                    img = img.convert("RGBA")
                img.save(out_buf, format="WEBP", quality=90)

            return out_buf.getvalue(), ext, canonical_mime
    except HTTPException:
        raise
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or corrupted image file content.",
        ) from exc


def sanitize_attachment_filename(raw_filename: Optional[str], fallback_ext: str) -> str:
    """
    Sanitize an untrusted client filename for DB storage and Content-Disposition headers.

    Strips path traversal segments, control/CRLF characters, and quotes; collapses
    unsafe characters; clamps total length <= 180 chars; and enforces fallback_ext.
    """
    ext = (fallback_ext or "").strip().lower()
    if ext and not ext.startswith("."):
        ext = f".{ext}"

    cleaned = re.sub(r"[\x00-\x1f\x7f\"'`]+", "", raw_filename or "").strip()
    segments = [
        seg for seg in re.split(r"[/\\]+", cleaned)
        if seg and seg not in {".", ".."}
    ]
    leaf = segments[-1] if segments else ""

    if leaf:
        # Strip untrusted client extension so canonical ext is always enforced
        stem = PurePosixPath(leaf).stem if "." in leaf and not leaf.startswith(".") else leaf
    else:
        stem = ""

    stem = re.sub(r"[^A-Za-z0-9._-]+", "_", stem)
    stem = re.sub(r"\.{2,}", ".", stem)
    stem = re.sub(r"_{2,}", "_", stem)
    stem = stem.strip("._-")

    if not stem:
        stem = "attachment"

    max_stem_len = max(1, _FILENAME_MAX_LEN - len(ext))
    stem = stem[:max_stem_len].rstrip("._-") or "attachment"
    return f"{stem}{ext}"


def _detect_emr_image_format(raw_bytes: bytes) -> Optional[str]:
    if raw_bytes.startswith(b"\xff\xd8\xff"):
        return "JPEG"
    if raw_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        return "PNG"
    if len(raw_bytes) >= 12 and raw_bytes[:4] == b"RIFF" and raw_bytes[8:12] == b"WEBP":
        return "WEBP"
    return None


def validate_and_sanitize_emr_attachment(
    file: UploadFile,
    max_bytes: int = EMR_ATTACHMENT_MAX_BYTES,
) -> Tuple[bytes, str, str]:
    """
    Stream-read, validate, and sanitize a private EMR attachment (PDF, JPEG, PNG, or WEBP).

    Security guarantees:
    1. Streaming size cap (HTTP 413 on > max_bytes, HTTP 400 on 0 bytes).
    2. Strict magic-byte allowlist + declared MIME spoofing rejection.
    3. PDF header & trailing %%EOF structural check.
    4. Pillow verify(), EXIF orientation normalization via exif_transpose, dimension/pixel caps,
       and re-encoding without EXIF metadata.

    Returns:
        (sanitized_bytes, safe_extension, canonical_content_type)
    """
    buffer = io.BytesIO()
    total_read = 0
    file.file.seek(0)
    while True:
        chunk = file.file.read(CHUNK_SIZE)
        if not chunk:
            break
        total_read += len(chunk)
        if total_read > max_bytes:
            limit_label = (
                f"{max_bytes // (1024 * 1024)} MB"
                if max_bytes >= 1024 * 1024
                else f"{max_bytes} bytes"
            )
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=f"Attachment file size exceeds the maximum allowed limit of {limit_label}.",
            )
        buffer.write(chunk)

    if total_read == 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded attachment file is empty.",
        )

    raw_bytes = buffer.getvalue()
    raw_content_type = (file.content_type or "").lower().split(";")[0].strip()

    # PDF path
    if raw_bytes.startswith(b"%PDF-"):
        if raw_content_type and raw_content_type not in EMR_ALLOWED_PDF_MIME_TYPES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Uploaded PDF attachment has a mismatched Content-Type.",
            )
        if len(raw_bytes) < 8 or not raw_bytes[5:6].isdigit() or b"%%EOF" not in raw_bytes[-2048:]:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid or truncated PDF attachment.",
            )
        return raw_bytes, ".pdf", "application/pdf"

    # Image path (magic-byte allowlist: JPEG, PNG, WEBP)
    expected_format = _detect_emr_image_format(raw_bytes)
    if expected_format is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported attachment format. Allowed formats: PDF, JPEG, PNG, WebP.",
        )

    if raw_content_type and raw_content_type not in EMR_ALLOWED_IMAGE_MIME_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded image attachment has a mismatched Content-Type.",
        )

    try:
        with Image.open(io.BytesIO(raw_bytes)) as verify_img:
            verify_img.verify()

        with Image.open(io.BytesIO(raw_bytes)) as img:
            detected_format = (img.format or "").upper()
            if detected_format != expected_format or detected_format not in FORMAT_TO_META:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Unsupported or corrupted image binary format. Allowed formats: JPEG, PNG, WebP.",
                )

            width, height = img.size
            if (
                width <= 0
                or height <= 0
                or width > EMR_ATTACHMENT_MAX_DIMENSION_PX
                or height > EMR_ATTACHMENT_MAX_DIMENSION_PX
                or (width * height) > EMR_ATTACHMENT_MAX_PIXELS
            ):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Image dimensions ({width}x{height}) exceed allowed limits.",
                )

            transposed = ImageOps.exif_transpose(img)
            t_width, t_height = transposed.size
            if (
                t_width <= 0
                or t_height <= 0
                or t_width > EMR_ATTACHMENT_MAX_DIMENSION_PX
                or t_height > EMR_ATTACHMENT_MAX_DIMENSION_PX
                or (t_width * t_height) > EMR_ATTACHMENT_MAX_PIXELS
            ):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Image dimensions ({t_width}x{t_height}) exceed allowed limits.",
                )

            # Strip any residual metadata dicts before clean re-encoding
            transposed.info.clear()
            ext, canonical_mime = FORMAT_TO_META[detected_format]
            out_buf = io.BytesIO()

            if detected_format == "JPEG":
                if transposed.mode not in ("RGB", "L"):
                    transposed = transposed.convert("RGB")
                transposed.save(out_buf, format="JPEG", quality=90, optimize=True)
            elif detected_format == "PNG":
                if transposed.mode not in ("RGB", "RGBA", "L", "LA", "P"):
                    transposed = transposed.convert("RGBA")
                transposed.save(out_buf, format="PNG", optimize=True)
            else:  # WEBP
                if transposed.mode not in ("RGB", "RGBA"):
                    transposed = transposed.convert("RGBA")
                transposed.save(out_buf, format="WEBP", quality=90)

            return out_buf.getvalue(), ext, canonical_mime
    except HTTPException:
        raise
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError, SyntaxError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or corrupted image file content.",
        ) from exc
