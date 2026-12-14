import hmac
import uuid
from pathlib import Path
from typing import Literal, Optional
from fastapi import APIRouter, Depends, Header, HTTPException, Request, UploadFile, File, status
from fastapi.responses import FileResponse, RedirectResponse, Response
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.deps import get_current_doctor, require_doctor_owner, require_tenant_scope
from app.core.config import get_settings
from app.core.database import get_db
from app.core.rate_limit import limiter
from app.core.storage import get_storage, resolve_storage_url
from app.core.uploads import validate_and_sanitize_image
from app.models.doctor import Doctor
from app.services.app_build_service import (
    BuildCapacityExceededError,
    BuildConfigurationError,
    BuildDisabledError,
    BuildOffloadError,
    apply_webhook_build_callback,
    is_valid_build_id,
    trigger_app_build,
    get_build_status,
    get_build_logs,
    get_latest_doctor_apk,
    compute_app_identity,
    WORKSPACE_ROOT,
)

router = APIRouter(prefix="/doctor/app", tags=["doctor-app"])

UPLOAD_ICONS_DIR = WORKSPACE_ROOT / "backend" / "uploads" / "icons"


class WebhookBuildCallbackRequest(BaseModel):
    status: Literal["compiling", "completed", "failed"]
    progress: Optional[int] = None
    storage_key: Optional[str] = None
    file_size: Optional[int] = None
    error: Optional[str] = None


def _verify_task_ownership(task_id: str, current_doctor: Doctor) -> dict:
    """Fetch build task info and verify it belongs to current_doctor (preventing cross-tenant IDOR)."""
    if not is_valid_build_id(task_id):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Build task '{task_id}' not found.",
        )

    task_info = get_build_status(task_id)
    if not task_info:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Build task '{task_id}' not found.",
        )

    owner_id = task_info.get("doctor_id")
    if owner_id is None or owner_id != str(current_doctor.id):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Build task '{task_id}' not found.",
        )
    return task_info


@router.get("/preview", dependencies=[Depends(require_tenant_scope)])
def get_app_preview(
    current_doctor: Doctor = Depends(get_current_doctor),
):
    """Retrieve app branding preview and latest built APK info if available."""
    tenant = current_doctor.tenant
    identity = compute_app_identity(current_doctor, tenant)
    latest_apk = get_latest_doctor_apk(current_doctor, tenant)
    settings = get_settings()
    return {
        "app_name": identity["app_name"],
        "package_name": identity["package_name"],
        "has_custom_icon": bool(current_doctor.app_icon_url),
        "app_icon_url": resolve_storage_url(current_doctor.app_icon_url, prefix="icons/"),
        "latest_apk": latest_apk,
        "builds_enabled": bool(
            settings.ENABLE_ANDROID_APK_BUILDS
            and settings.APK_BUILD_MODE.lower() != "disabled"
        ),
    }


@router.post("/icon", dependencies=[Depends(require_tenant_scope)])
def upload_app_icon(
    file: UploadFile = File(...),
    current_doctor: Doctor = Depends(require_doctor_owner),
    db: Session = Depends(get_db),
):
    """Upload a custom 512x512 app launcher icon for the doctor's Android app."""
    sanitized_bytes, ext, canonical_mime = validate_and_sanitize_image(file)

    storage = get_storage()
    filename = f"icon_{current_doctor.id}_{uuid.uuid4().hex[:8]}{ext}"
    storage_path = f"icons/{filename}"

    storage.save_file(
        sanitized_bytes,
        destination_path=storage_path,
        content_type=canonical_mime,
    )
    file_url = storage.get_url(storage_path)

    # Update doctor record with canonical storage key (resolved dynamically on read)
    current_doctor.app_icon_url = storage_path
    db.commit()
    db.refresh(current_doctor)

    return {
        "message": "Custom app icon successfully uploaded.",
        "icon_filename": filename,
        "app_icon_url": file_url,
    }



@router.post(
    "/build",
    status_code=status.HTTP_202_ACCEPTED,
    dependencies=[Depends(require_tenant_scope)],
)
@limiter.limit("3/hour")
def start_app_build(
    request: Request,
    current_doctor: Doctor = Depends(require_doctor_owner),
):
    """Trigger background build of the doctor's personalized Jetpack Compose Android app."""
    settings = get_settings()
    if not settings.ENABLE_ANDROID_APK_BUILDS or settings.APK_BUILD_MODE.lower() == "disabled":
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Android APK builds are currently disabled on this server.",
        )

    tenant = current_doctor.tenant
    try:
        task_info = trigger_app_build(
            doctor=current_doctor,
            tenant=tenant,
            custom_icon_path=current_doctor.app_icon_url,
        )
    except BuildCapacityExceededError as exc:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=str(exc),
            headers={"Retry-After": "60"},
        ) from exc
    except (BuildDisabledError, BuildConfigurationError) as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except BuildOffloadError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc
    return {
        "message": "Build started successfully.",
        "task_id": task_info["task_id"],
        "status": task_info["status"],
        "app_name": task_info["app_name"],
        "package_name": task_info["package_name"],
    }


@router.get("/build/{task_id}/status", dependencies=[Depends(require_tenant_scope)])
def check_build_status(
    task_id: str,
    current_doctor: Doctor = Depends(get_current_doctor),
):
    """Poll the status and progress of an active APK build."""
    return _verify_task_ownership(task_id, current_doctor)


@router.get("/build/{task_id}/logs", dependencies=[Depends(require_tenant_scope)])
def check_build_logs(
    task_id: str,
    current_doctor: Doctor = Depends(get_current_doctor),
):
    """Retrieve full compilation log output for an APK build."""
    _verify_task_ownership(task_id, current_doctor)
    return {"task_id": task_id, "logs": get_build_logs(task_id)}


@router.post("/build/{task_id}/webhook-callback")
def webhook_build_callback(
    task_id: str,
    payload: WebhookBuildCallbackRequest,
    x_build_webhook_secret: Optional[str] = Header(default=None),
):
    """Receive asynchronous build status updates from an external APK build webhook runner."""
    settings = get_settings()
    expected_secret = (settings.APK_BUILD_WEBHOOK_SECRET or "").strip()
    if not expected_secret:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Webhook callback secret is not configured.",
        )
    if not x_build_webhook_secret or not hmac.compare_digest(x_build_webhook_secret, expected_secret):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid webhook secret.",
        )

    if not is_valid_build_id(task_id):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Build task '{task_id}' not found.",
        )

    updated = apply_webhook_build_callback(
        build_id=task_id,
        status_value=payload.status,
        progress=payload.progress,
        storage_key=payload.storage_key,
        file_size=payload.file_size,
        error=payload.error,
    )
    if not updated:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Build task '{task_id}' not found.",
        )
    return updated


@router.get("/download/{task_id}")
def download_app_apk(
    task_id: str,
):
    """Download the generated .apk file once the build is completed.
    Permits direct downloads so doctors and their patients can sideload via link or QR code.
    """
    if not is_valid_build_id(task_id):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Build task '{task_id}' not found.",
        )

    task_info = get_build_status(task_id)
    if not task_info:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Build task '{task_id}' not found.",
        )

    if task_info["status"] != "completed" or (
        not task_info.get("apk_path") and not task_info.get("storage_key")
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Build is currently '{task_info['status']}'. APK is not ready for download.",
        )

    filename = task_info.get("apk_filename") or f"DocSpace_{task_id[:8]}.apk"
    storage_key = task_info.get("storage_key")
    if storage_key:
        storage = get_storage()
        download_url = storage.get_url(storage_key, expires_in=300)
        if download_url.startswith(("http://", "https://")):
            return RedirectResponse(
                url=download_url,
                status_code=status.HTTP_307_TEMPORARY_REDIRECT,
            )

    apk_path_str = task_info.get("apk_path")
    if apk_path_str:
        apk_path = Path(apk_path_str)
        if apk_path.exists():
            return FileResponse(
                path=str(apk_path),
                filename=filename,
                media_type="application/vnd.android.package-archive",
            )

    if storage_key:
        storage = get_storage()
        try:
            data, content_type = storage.get_file(storage_key)
        except FileNotFoundError as exc:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="APK file is missing from build storage.",
            ) from exc
        return Response(
            content=data,
            media_type=content_type or "application/vnd.android.package-archive",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail="APK file is missing from build storage.",
    )

