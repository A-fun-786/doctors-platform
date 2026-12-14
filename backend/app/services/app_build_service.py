import json
import os
import re
import shutil
import subprocess
import threading
import time
import uuid
from pathlib import Path
from typing import Dict, Any, Optional

import httpx
import structlog

from app.core.cache import _get_redis_client
from app.core.config import get_settings
from app.core.storage import BaseStorage, LocalStorage, get_storage, resolve_storage_url
from app.models.doctor import Doctor
from app.models.tenant import Tenant

logger = structlog.get_logger(__name__)

# Root of the workspace
WORKSPACE_ROOT = Path(__file__).resolve().parent.parent.parent.parent
TEMPLATE_DIR = WORKSPACE_ROOT / "android-template"
BUILDS_DIR = WORKSPACE_ROOT / "backend" / "builds"
APKS_DIR = BUILDS_DIR / "apks"
WORKSPACES_DIR = BUILDS_DIR / "workspaces"
LOGS_DIR = BUILDS_DIR / "logs"

DEFAULT_ARTIFACT_MAX_AGE_SECONDS = 86400
DEFAULT_MAX_APKS = 50
VALID_BUILD_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{7,63}$")
_DOCTOR_TAG_RE = re.compile(r"^[a-f0-9]{32}$")

# In-memory build status cache: {task_id: {"status": "...", "progress": 0, ...}}
_BUILD_TASKS: Dict[str, Dict[str, Any]] = {}
_LOCK = threading.Lock()
_SEMAPHORE_LOCK = threading.Lock()
_BUILD_SEMAPHORE: Optional[threading.Semaphore] = None
_BUILD_SEMAPHORE_LIMIT: Optional[int] = None
_APK_TASK_REDIS_PREFIX = "apk_build_task"
_APK_TASK_TTL_SECONDS = 86400


def _persist_build_task(task: Dict[str, Any]) -> Dict[str, Any]:
    """Store build task state in local memory and best-effort Redis for multi-replica visibility."""
    snapshot = dict(task)
    build_id = snapshot["task_id"]
    with _LOCK:
        _BUILD_TASKS[build_id] = snapshot
    client = _get_redis_client()
    if client is not None:
        try:
            client.setex(
                f"{_APK_TASK_REDIS_PREFIX}:{build_id}",
                _APK_TASK_TTL_SECONDS,
                json.dumps(snapshot),
            )
        except Exception as exc:
            logger.warning("apk_task_redis_save_failed", build_id=build_id, error=str(exc))
    return dict(snapshot)


def _load_build_task(build_id: str) -> Optional[Dict[str, Any]]:
    """Load build task state, preferring Redis when configured so all replicas stay consistent."""
    client = _get_redis_client()
    if client is not None:
        try:
            raw = client.get(f"{_APK_TASK_REDIS_PREFIX}:{build_id}")
            if raw is not None:
                parsed = json.loads(raw)
                if isinstance(parsed, dict):
                    with _LOCK:
                        _BUILD_TASKS[build_id] = parsed
                    return dict(parsed)
        except Exception as exc:
            logger.warning("apk_task_redis_load_failed", build_id=build_id, error=str(exc))
    with _LOCK:
        return dict(_BUILD_TASKS[build_id]) if build_id in _BUILD_TASKS else None


class BuildCapacityExceededError(RuntimeError):
    """Raised when all local concurrent APK build slots are occupied."""


class BuildDisabledError(RuntimeError):
    """Raised when APK builds are disabled via configuration."""


class BuildConfigurationError(RuntimeError):
    """Raised when APK build offloading is misconfigured."""


class BuildOffloadError(RuntimeError):
    """Raised when dispatching a build to an external webhook runner fails."""


def is_valid_build_id(build_id: str) -> bool:
    """Validate build/task ID format to block glob injection and path traversal."""
    return bool(isinstance(build_id, str) and VALID_BUILD_ID_RE.fullmatch(build_id))


def _format_doctor_tag(doctor_id: Any) -> str:
    return str(doctor_id).replace("-", "").lower()


def _apk_filename(identity: Dict[str, str], build_id: str) -> str:
    doctor_tag = identity.get("doctor_tag")
    if doctor_tag:
        return f"{identity['clinic_segment']}_{doctor_tag}_{build_id[:8]}.apk"
    return f"{identity['clinic_segment']}_{build_id[:8]}.apk"


def _parse_apk_filename(filename: str) -> Optional[Dict[str, Optional[str]]]:
    """Parse `{clinic}_{doctor_tag}_{task_prefix}.apk` or legacy `{clinic}_{task_prefix}.apk`."""
    if not filename.endswith(".apk"):
        return None
    stem = filename[:-4]
    parts = stem.split("_")
    if len(parts) >= 3 and _DOCTOR_TAG_RE.fullmatch(parts[-2].lower()):
        doctor_tag = parts[-2].lower()
        return {
            "clinic_segment": "_".join(parts[:-2]),
            "doctor_tag": doctor_tag,
            "doctor_id": str(uuid.UUID(doctor_tag)),
            "task_prefix": parts[-1].lower(),
        }
    if len(parts) >= 2:
        return {
            "clinic_segment": "_".join(parts[:-1]),
            "doctor_tag": None,
            "doctor_id": None,
            "task_prefix": parts[-1].lower(),
        }
    return None


def _storage_object_exists(storage: BaseStorage, key: str) -> tuple[bool, Optional[int]]:
    """Check whether an artifact exists in storage and return (exists, size)."""
    try:
        entries = storage.list_files(key)
        for entry in entries:
            if entry.get("key") == key:
                return True, entry.get("size")
    except Exception:
        pass

    # Fallback for custom storage implementations that do not override list_files()
    if type(storage).list_files is BaseStorage.list_files:
        try:
            data, _ = storage.get_file(key)
            return True, len(data)
        except FileNotFoundError:
            return False, None
        except Exception:
            return False, None

    return False, None


def _has_active_local_builds() -> bool:
    with _LOCK:
        return any(
            info.get("build_mode", "local") == "local"
            and info.get("status") in {"preparing", "compiling"}
            for info in _BUILD_TASKS.values()
        )


def _get_build_semaphore() -> threading.Semaphore:
    """Return the process-wide APK build concurrency semaphore."""
    global _BUILD_SEMAPHORE, _BUILD_SEMAPHORE_LIMIT
    limit = max(1, int(get_settings().MAX_CONCURRENT_APK_BUILDS))
    with _SEMAPHORE_LOCK:
        if _BUILD_SEMAPHORE is None or (
            _BUILD_SEMAPHORE_LIMIT != limit and not _has_active_local_builds()
        ):
            _BUILD_SEMAPHORE = threading.Semaphore(limit)
            _BUILD_SEMAPHORE_LIMIT = limit
        return _BUILD_SEMAPHORE


def reset_build_semaphore(limit: Optional[int] = None) -> threading.Semaphore:
    """Reset the build semaphore (primarily for isolated test runs)."""
    global _BUILD_SEMAPHORE, _BUILD_SEMAPHORE_LIMIT
    resolved = max(
        1,
        int(limit if limit is not None else get_settings().MAX_CONCURRENT_APK_BUILDS),
    )
    with _SEMAPHORE_LOCK:
        _BUILD_SEMAPHORE = threading.Semaphore(resolved)
        _BUILD_SEMAPHORE_LIMIT = resolved
        return _BUILD_SEMAPHORE


def prune_old_build_artifacts(
    max_age_seconds: int = DEFAULT_ARTIFACT_MAX_AGE_SECONDS,
    max_apks: int = DEFAULT_MAX_APKS,
) -> Dict[str, int]:
    """Prune stale build workspaces, logs, and excess/expired APKs from disk."""
    now = time.time()
    cutoff = now - max(0, max_age_seconds)

    with _LOCK:
        active_ids = {
            tid
            for tid, info in _BUILD_TASKS.items()
            if info.get("status") in {"preparing", "compiling"}
        }

    workspaces_removed = 0
    if WORKSPACES_DIR.exists():
        for entry in WORKSPACES_DIR.iterdir():
            if entry.name in active_ids:
                continue
            try:
                if entry.stat().st_mtime < cutoff:
                    if entry.is_dir():
                        shutil.rmtree(entry, ignore_errors=True)
                    else:
                        entry.unlink(missing_ok=True)
                    workspaces_removed += 1
            except FileNotFoundError:
                continue

    logs_removed = 0
    if LOGS_DIR.exists():
        for entry in LOGS_DIR.glob("*.log"):
            if entry.stem in active_ids:
                continue
            try:
                if entry.stat().st_mtime < cutoff:
                    entry.unlink(missing_ok=True)
                    logs_removed += 1
            except FileNotFoundError:
                continue

    apks_removed = 0
    if APKS_DIR.exists():
        remaining_apks = []
        for entry in APKS_DIR.glob("*.apk"):
            try:
                mtime = entry.stat().st_mtime
            except FileNotFoundError:
                continue
            if mtime < cutoff:
                entry.unlink(missing_ok=True)
                apks_removed += 1
            else:
                remaining_apks.append((mtime, entry))

        if max_apks >= 0 and len(remaining_apks) > max_apks:
            remaining_apks.sort(key=lambda item: item[0], reverse=True)
            for _, excess_apk in remaining_apks[max_apks:]:
                excess_apk.unlink(missing_ok=True)
                apks_removed += 1

    # Also prune stale/excess APKs stored in LocalStorage (e.g. webhook-uploaded artifacts)
    try:
        storage = get_storage()
        if isinstance(storage, LocalStorage):
            stored_apks = [
                entry
                for entry in storage.list_files("apks/")
                if entry.get("key", "").endswith(".apk")
            ]
            active_prefixes = {aid[:8].lower() for aid in active_ids}
            remaining_stored = []
            for entry in stored_apks:
                key = entry["key"]
                parsed = _parse_apk_filename(Path(key).name)
                if parsed and parsed["task_prefix"] in active_prefixes:
                    continue
                if float(entry.get("mtime", 0.0)) < cutoff:
                    if storage.delete_file(key):
                        apks_removed += 1
                else:
                    remaining_stored.append(entry)

            if max_apks >= 0 and len(remaining_stored) > max_apks:
                remaining_stored.sort(key=lambda e: float(e.get("mtime", 0.0)), reverse=True)
                for excess_entry in remaining_stored[max_apks:]:
                    if storage.delete_file(excess_entry["key"]):
                        apks_removed += 1
    except Exception as exc:
        logger.warning("local_storage_apk_prune_failed", error=str(exc))

    if workspaces_removed or logs_removed or apks_removed:
        logger.info(
            "apk_build_artifacts_pruned",
            workspaces_removed=workspaces_removed,
            logs_removed=logs_removed,
            apks_removed=apks_removed,
        )

    return {
        "apks_removed": apks_removed,
        "logs_removed": logs_removed,
        "workspaces_removed": workspaces_removed,
    }


def sanitize_package_segment(name: str, fallback: str = "app") -> str:
    """Sanitize arbitrary strings into valid Android package name segments."""
    cleaned = re.sub(r"[^a-zA-Z0-9_]", "", name.lower())
    if not cleaned:
        return fallback
    # Segment must not start with a digit
    if cleaned[0].isdigit():
        cleaned = f"a{cleaned}"
    return cleaned


def compute_app_identity(doctor: Doctor, tenant: Optional[Tenant]) -> Dict[str, str]:
    """Compute unique app name and package name according to project rules:
    App Name: Clinic Name (or Doctor Name Clinic)
    Package Name: com.docspace.{doctorname}.{clinicname}
    """
    clean_doctor = sanitize_package_segment(doctor.full_name, fallback="doctor")
    clinic_candidate = (tenant.clinic_name if tenant and tenant.clinic_name else "").strip()
    clean_clinic = sanitize_package_segment(clinic_candidate, fallback="clinic")

    app_name = clinic_candidate if clinic_candidate else f"{doctor.full_name}'s Clinic"
    package_name = f"com.docspace.{clean_doctor}.{clean_clinic}"

    identity = {
        "app_name": app_name,
        "package_name": package_name,
        "doctor_segment": clean_doctor,
        "clinic_segment": clean_clinic,
    }
    if getattr(doctor, "id", None) is not None:
        identity["doctor_id"] = str(doctor.id)
        identity["doctor_tag"] = _format_doctor_tag(doctor.id)
    return identity


def prepare_project_workspace(
    build_id: str,
    doctor: Doctor,
    tenant: Optional[Tenant],
    custom_icon_path: Optional[str] = None,
) -> Path:
    """Clone the template into a separate isolated workspace and inject doctor configurations."""
    identity = compute_app_identity(doctor, tenant)
    target_workspace = WORKSPACES_DIR / build_id

    if target_workspace.exists():
        shutil.rmtree(target_workspace)

    # 1. Copy android-template into isolated build workspace (excluding build caches & temp files)
    shutil.copytree(
        TEMPLATE_DIR,
        target_workspace,
        ignore=shutil.ignore_patterns(".gradle", ".idea", ".kotlin", "build", "*.dex", "*.class"),
    )

    try:
        # 2. Inject values into app/build.gradle.kts
        app_gradle_file = target_workspace / "app" / "build.gradle.kts"
        if app_gradle_file.exists():
            content = app_gradle_file.read_text(encoding="utf-8")
            content = content.replace("{{PACKAGE_NAME}}", identity["package_name"])
            app_gradle_file.write_text(content, encoding="utf-8")

        # 3. Inject app_name into strings.xml
        strings_file = target_workspace / "app" / "src" / "main" / "res" / "values" / "strings.xml"
        if strings_file.exists():
            content = strings_file.read_text(encoding="utf-8")
            safe_app_name = (
                identity["app_name"]
                .replace("&", "&amp;")
                .replace("<", "&lt;")
                .replace(">", "&gt;")
                .replace("'", "\\'")
                .replace('"', '\\"')
            )
            content = content.replace("{{APP_NAME}}", safe_app_name)
            strings_file.write_text(content, encoding="utf-8")

        # 4. Inject DoctorConfig.kt
        config_file = (
            target_workspace
            / "app"
            / "src"
            / "main"
            / "kotlin"
            / "com"
            / "docspace"
            / "template"
            / "config"
            / "DoctorConfig.kt"
        )
        if config_file.exists():
            content = config_file.read_text(encoding="utf-8")

            def _escape_kotlin(s: Optional[str]) -> str:
                if not s:
                    return ""
                return s.replace("\\", "\\\\").replace('"', '\\"')

            services = tenant if tenant else None
            replacements = {
                "{{DOCTOR_NAME}}": _escape_kotlin(doctor.full_name),
                "{{CLINIC_NAME}}": _escape_kotlin(tenant.clinic_name if tenant else ""),
                "{{SPECIALITY}}": _escape_kotlin(doctor.speciality or "Healthcare Practitioner"),
                "{{BIO}}": (doctor.bio or "").replace('"""', '\"\"\"'),
                "{{LOCATION}}": _escape_kotlin(tenant.location if tenant else ""),
                "{{AVATAR_URL}}": _escape_kotlin(resolve_storage_url(doctor.avatar_url, prefix="avatars/") or ""),
                "{{PHONE}}": _escape_kotlin(doctor.phone or ""),
                "{{EMAIL}}": _escape_kotlin(doctor.email or ""),
                "{{SLUG}}": _escape_kotlin(tenant.slug if tenant else ""),
                "{{SERVICE_APPOINTMENT}}": "true" if (services and services.service_appointment) else "false",
                "{{SERVICE_VIDEO_CONSULTATION}}": "true" if (services and services.service_video_consultation) else "false",
                "{{SERVICE_MEDICINE_INVENTORY}}": "true" if (services and services.service_medicine_inventory) else "false",
                "{{SERVICE_LAB_REPORTS}}": "true" if (services and services.service_lab_reports) else "false",
            }

            for placeholder, value in replacements.items():
                content = content.replace(placeholder, value)

            config_file.write_text(content, encoding="utf-8")

        # 5. Handle Custom App Icon if available, or auto-apply default clinic logo
        icon_to_use = custom_icon_path or doctor.app_icon_url
        dest_icon = target_workspace / "app" / "src" / "main" / "res" / "drawable" / "custom_icon.png"
        if icon_to_use:
            try:
                dest_icon.parent.mkdir(parents=True, exist_ok=True)
                public_dir = (WORKSPACE_ROOT / "public").resolve()
                public_icon = (public_dir / icon_to_use.lstrip("/")).resolve()
                if Path(icon_to_use).is_file():
                    shutil.copy2(icon_to_use, dest_icon)
                elif public_icon.is_relative_to(public_dir) and public_icon.is_file():
                    # Built-in public default logo (e.g. /emblem-only.png)
                    shutil.copy2(public_icon, dest_icon)
                else:
                    # Resolve via storage abstraction (stripping /uploads/ prefix if present)
                    clean_key = icon_to_use.split("?")[0].replace("/uploads/", "").lstrip("/")
                    storage = get_storage()
                    data, _ = storage.get_file(clean_key)
                    with open(dest_icon, "wb") as f:
                        f.write(data)
            except Exception as e:
                print(f"Warning: Could not copy custom icon: {e}")
        else:
            # Auto-apply default logo if no icon or image was uploaded
            default_emblem = WORKSPACE_ROOT / "public" / "emblem-only.png"
            if default_emblem.is_file():
                try:
                    dest_icon.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(default_emblem, dest_icon)
                except Exception as e:
                    print(f"Warning: Could not copy default clinic emblem: {e}")
    except Exception:
        if target_workspace.exists():
            shutil.rmtree(target_workspace, ignore_errors=True)
        raise

    return target_workspace


def _finalize_apk_artifact(
    build_id: str,
    source_apk: Path,
    identity: Dict[str, str],
) -> None:
    """Copy built APK to APKS_DIR, upload to remote storage when configured, and clean local copy on S3."""
    APKS_DIR.mkdir(parents=True, exist_ok=True)
    final_apk_name = _apk_filename(identity, build_id)
    final_apk_path = APKS_DIR / final_apk_name
    shutil.copy2(source_apk, final_apk_path)
    file_size = final_apk_path.stat().st_size

    settings = get_settings()
    storage = get_storage()
    is_s3 = settings.STORAGE_BACKEND.lower() == "s3"
    is_local_storage = isinstance(storage, LocalStorage)

    storage_key: Optional[str] = None
    if is_s3 or not is_local_storage:
        storage_key = f"apks/{final_apk_name}"
        with open(final_apk_path, "rb") as apk_file:
            storage.save_file(
                apk_file,
                destination_path=storage_key,
                content_type="application/vnd.android.package-archive",
            )

    if is_s3:
        # Avoid retaining large APKs on ephemeral local container disks when backed by R2/S3
        final_apk_path.unlink(missing_ok=True)
        resolved_local_path = None
    else:
        resolved_local_path = str(final_apk_path)

    with _LOCK:
        if build_id not in _BUILD_TASKS:
            _BUILD_TASKS[build_id] = {"task_id": build_id}
        _BUILD_TASKS[build_id].update(
            {
                "status": "completed",
                "progress": 100,
                "apk_path": resolved_local_path,
                "storage_key": storage_key,
                "apk_filename": final_apk_name,
                "file_size": file_size,
            }
        )


def run_gradle_build(
    build_id: str,
    workspace_path: Path,
    identity: Dict[str, str],
    semaphore: Optional[threading.Semaphore] = None,
):
    """Execute Gradle assembleRelease in a background thread and track status."""
    log_file_path = LOGS_DIR / f"{build_id}.log"
    LOGS_DIR.mkdir(parents=True, exist_ok=True)

    try:
        with _LOCK:
            if build_id not in _BUILD_TASKS:
                _BUILD_TASKS[build_id] = {"task_id": build_id}
            _BUILD_TASKS[build_id]["status"] = "compiling"
            _BUILD_TASKS[build_id]["progress"] = 35

        # Ensure gradlew has executable permissions
        gradlew = workspace_path / "gradlew"
        if gradlew.exists():
            os.chmod(gradlew, 0o755)

        # Look for Android SDK & Java Home
        env = os.environ.copy()
        candidate_sdk = Path.home() / "Library" / "Android" / "sdk"
        if "ANDROID_HOME" not in env:
            if candidate_sdk.exists():
                env["ANDROID_HOME"] = str(candidate_sdk)

        sdk_dir_val = env.get("ANDROID_HOME", str(candidate_sdk))
        local_props = workspace_path / "local.properties"
        local_props.write_text(f"sdk.dir={sdk_dir_val}\n", encoding="utf-8")

        # Check Android Studio bundled Java if standard JAVA_HOME is not set
        if "JAVA_HOME" not in env or not Path(env["JAVA_HOME"]).exists():
            candidate_jbr = Path("/Applications/Android Studio.app/Contents/jbr/Contents/Home")
            if candidate_jbr.exists():
                env["JAVA_HOME"] = str(candidate_jbr)
                env["PATH"] = f"{candidate_jbr}/bin:{env.get('PATH', '')}"

        # Execute build command streaming to log file
        cmd = ["./gradlew", "assembleRelease", "--no-daemon", "--stacktrace"]
        with open(log_file_path, "w", encoding="utf-8") as log_f:
            log_f.write("=== DocSpace Build Engine v1.0 ===\n")
            log_f.write(f"Target App: {identity['app_name']}\n")
            log_f.write(f"Package: {identity['package_name']}\n")
            log_f.write(f"JAVA_HOME: {env.get('JAVA_HOME', 'default')}\n")
            log_f.write(f"ANDROID_HOME: {sdk_dir_val}\n")
            log_f.write(f"Command: {' '.join(cmd)}\n\n")
            log_f.flush()

            proc = subprocess.run(
                cmd,
                cwd=workspace_path,
                env=env,
                stdout=log_f,
                stderr=subprocess.STDOUT,
                text=True,
                timeout=300,
            )

        expected_apk = workspace_path / "app" / "build" / "outputs" / "apk" / "release" / "app-release.apk"
        debug_apk = workspace_path / "app" / "build" / "outputs" / "apk" / "debug" / "app-debug.apk"

        if proc.returncode == 0 and expected_apk.exists():
            _finalize_apk_artifact(build_id, expected_apk, identity)
        elif debug_apk.exists():
            _finalize_apk_artifact(build_id, debug_apk, identity)
        else:
            last_log = ""
            if log_file_path.exists():
                last_log = log_file_path.read_text(encoding="utf-8")[-1500:]

            with _LOCK:
                _BUILD_TASKS[build_id]["status"] = "failed"
                _BUILD_TASKS[build_id]["error"] = f"Gradle compilation exited with code {proc.returncode}.\n{last_log}"

    except subprocess.TimeoutExpired:
        with _LOCK:
            _BUILD_TASKS[build_id]["status"] = "failed"
            _BUILD_TASKS[build_id]["error"] = "Build timed out after 300 seconds."
    except Exception as e:
        with _LOCK:
            _BUILD_TASKS[build_id]["status"] = "failed"
            _BUILD_TASKS[build_id]["error"] = str(e)
    finally:
        if workspace_path.exists():
            shutil.rmtree(workspace_path, ignore_errors=True)
        if semaphore is not None:
            semaphore.release()
        try:
            prune_old_build_artifacts()
        except Exception as exc:
            logger.warning("apk_artifact_prune_failed", build_id=build_id, error=str(exc))


def get_build_logs(build_id: str) -> str:
    """Retrieve full logs for an active or finished build."""
    if not is_valid_build_id(build_id):
        return "Build log not found or not yet started."
    log_file_path = LOGS_DIR / f"{build_id}.log"
    if log_file_path.exists():
        return log_file_path.read_text(encoding="utf-8")
    return "Build log not found or not yet started."


def apply_webhook_build_callback(
    build_id: str,
    status_value: str,
    progress: Optional[int] = None,
    storage_key: Optional[str] = None,
    file_size: Optional[int] = None,
    error: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """Update build task state from an external webhook build runner callback."""
    if not is_valid_build_id(build_id):
        return None
    task = _load_build_task(build_id)
    if not task:
        return None
    task["status"] = status_value
    if progress is not None:
        task["progress"] = progress
    elif status_value == "completed":
        task["progress"] = 100
    elif status_value == "compiling":
        task["progress"] = max(int(task.get("progress") or 0), 50)
    if storage_key:
        task["storage_key"] = storage_key
    if file_size is not None:
        task["file_size"] = file_size
    if error is not None:
        task["error"] = error
    return _persist_build_task(task)


def dispatch_webhook_build(
    build_id: str,
    doctor: Doctor,
    tenant: Optional[Tenant],
    identity: Dict[str, str],
    custom_icon_path: Optional[str] = None,
) -> Dict[str, Any]:
    """Offload APK compilation to an external webhook build runner."""
    settings = get_settings()
    webhook_url = (settings.APK_BUILD_WEBHOOK_URL or "").strip()
    if not webhook_url:
        raise BuildConfigurationError(
            "APK_BUILD_WEBHOOK_URL must be configured when APK_BUILD_MODE is 'webhook'."
        )

    final_apk_name = _apk_filename(identity, build_id)
    storage_key = f"apks/{final_apk_name}"
    task_entry = {
        "task_id": build_id,
        "doctor_id": str(doctor.id),
        "status": "queued",
        "progress": 15,
        "build_mode": "webhook",
        "app_name": identity["app_name"],
        "package_name": identity["package_name"],
        "apk_path": None,
        "storage_key": storage_key,
        "apk_filename": final_apk_name,
        "file_size": None,
        "error": None,
    }
    _persist_build_task(task_entry)

    icon_value = custom_icon_path or doctor.app_icon_url
    payload = {
        "build_id": build_id,
        "doctor_id": str(doctor.id),
        "tenant_slug": tenant.slug if tenant else None,
        "app_name": identity["app_name"],
        "package_name": identity["package_name"],
        "clinic_segment": identity["clinic_segment"],
        "doctor_segment": identity["doctor_segment"],
        "doctor_name": doctor.full_name,
        "clinic_name": tenant.clinic_name if tenant else "",
        "speciality": doctor.speciality or "Healthcare Practitioner",
        "bio": doctor.bio or "",
        "location": tenant.location if tenant else "",
        "avatar_url": resolve_storage_url(doctor.avatar_url, prefix="avatars/"),
        "app_icon_url": resolve_storage_url(icon_value, prefix="icons/"),
        "phone": doctor.phone or "",
        "email": doctor.email or "",
        "storage_key": storage_key,
    }
    headers = {"Content-Type": "application/json"}
    if settings.APK_BUILD_WEBHOOK_SECRET:
        headers["X-Build-Webhook-Secret"] = settings.APK_BUILD_WEBHOOK_SECRET

    try:
        with httpx.Client(timeout=10.0) as client:
            response = client.post(webhook_url, json=payload, headers=headers)
            response.raise_for_status()
    except Exception as exc:
        task_entry["status"] = "failed"
        task_entry["error"] = f"Webhook build dispatch failed: {exc}"
        _persist_build_task(task_entry)
        raise BuildOffloadError(f"Failed to dispatch APK build to webhook: {exc}") from exc

    return dict(task_entry)


def trigger_app_build(
    doctor: Doctor,
    tenant: Optional[Tenant],
    custom_icon_path: Optional[str] = None,
) -> Dict[str, Any]:
    """Prepare the project and trigger the background compilation task or webhook offload."""
    settings = get_settings()
    mode = settings.APK_BUILD_MODE.lower().strip()
    if mode == "disabled":
        raise BuildDisabledError("Android APK builds are disabled via APK_BUILD_MODE.")

    build_id = str(uuid.uuid4())
    identity = compute_app_identity(doctor, tenant)

    if mode == "webhook":
        return dispatch_webhook_build(
            build_id=build_id,
            doctor=doctor,
            tenant=tenant,
            identity=identity,
            custom_icon_path=custom_icon_path,
        )

    sem = _get_build_semaphore()
    if not sem.acquire(blocking=False):
        raise BuildCapacityExceededError(
            "Maximum concurrent APK builds reached. Please try again once the active build completes."
        )

    workspace_path: Optional[Path] = None
    try:
        APKS_DIR.mkdir(parents=True, exist_ok=True)
        WORKSPACES_DIR.mkdir(parents=True, exist_ok=True)

        with _LOCK:
            _BUILD_TASKS[build_id] = {
                "task_id": build_id,
                "doctor_id": str(doctor.id),
                "status": "preparing",
                "progress": 10,
                "build_mode": "local",
                "app_name": identity["app_name"],
                "package_name": identity["package_name"],
                "apk_path": None,
                "storage_key": None,
                "apk_filename": None,
                "file_size": None,
                "error": None,
            }

        workspace_path = prepare_project_workspace(build_id, doctor, tenant, custom_icon_path)

        thread = threading.Thread(
            target=run_gradle_build,
            args=(build_id, workspace_path, identity),
            kwargs={"semaphore": sem},
            daemon=True,
        )
        thread.start()
        with _LOCK:
            return dict(_BUILD_TASKS[build_id])
    except Exception as exc:
        if workspace_path is not None and workspace_path.exists():
            shutil.rmtree(workspace_path, ignore_errors=True)
        with _LOCK:
            if build_id in _BUILD_TASKS:
                _BUILD_TASKS[build_id]["status"] = "failed"
                _BUILD_TASKS[build_id]["error"] = str(exc)
        sem.release()
        raise


def get_build_status(build_id: str) -> Optional[Dict[str, Any]]:
    if not is_valid_build_id(build_id):
        return None

    task = _load_build_task(build_id)

    if task is not None:
        # Webhook-offloaded builds complete asynchronously via storage upload or callback
        if task.get("status") == "queued" and task.get("storage_key"):
            try:
                storage = get_storage()
                exists, obj_size = _storage_object_exists(storage, task["storage_key"])
                if exists:
                    task["status"] = "completed"
                    task["progress"] = 100
                    if obj_size is not None:
                        task["file_size"] = obj_size
                    task = _persist_build_task(task)
            except Exception as exc:
                logger.warning("apk_webhook_storage_check_failed", build_id=build_id, error=str(exc))
        return task

    # Check APKS_DIR using strict directory iteration + parsed task segment equality (no glob metacharacters)
    prefix = build_id[:8].lower()
    if APKS_DIR.exists():
        for apk_file in sorted(APKS_DIR.iterdir(), key=lambda p: p.name):
            if not apk_file.is_file():
                continue
            parsed = _parse_apk_filename(apk_file.name)
            if not parsed:
                continue
            if parsed["task_prefix"] == prefix:
                return {
                    "task_id": build_id,
                    "doctor_id": parsed["doctor_id"],
                    "doctor_tag": parsed["doctor_tag"],
                    "status": "completed",
                    "progress": 100,
                    "app_name": (parsed["clinic_segment"] or "").replace("_", " ").title(),
                    "package_name": "",
                    "apk_path": str(apk_file),
                    "storage_key": None,
                    "apk_filename": apk_file.name,
                    "file_size": apk_file.stat().st_size,
                    "error": None,
                }

    # Fallback to configured storage backend (resilient across S3/R2-backed replicas)
    try:
        storage = get_storage()
        stored_apks = storage.list_files("apks/")
        for entry in stored_apks:
            key = entry.get("key", "")
            filename = Path(key).name
            parsed = _parse_apk_filename(filename)
            if not parsed:
                continue
            if parsed["task_prefix"] == prefix:
                return {
                    "task_id": build_id,
                    "doctor_id": parsed["doctor_id"],
                    "doctor_tag": parsed["doctor_tag"],
                    "status": "completed",
                    "progress": 100,
                    "app_name": (parsed["clinic_segment"] or "").replace("_", " ").title(),
                    "package_name": "",
                    "apk_path": None,
                    "storage_key": key,
                    "apk_filename": filename,
                    "file_size": entry.get("size"),
                    "error": None,
                }
    except Exception as exc:
        logger.warning("apk_storage_status_lookup_failed", build_id=build_id, error=str(exc))

    return None


def get_latest_doctor_apk(doctor: Doctor, tenant: Optional[Tenant]) -> Optional[Dict[str, Any]]:
    """Check if an APK was already generated for this doctor and return it immediately."""
    identity = compute_app_identity(doctor, tenant)
    clinic_seg = identity["clinic_segment"]
    doctor_tag = identity.get("doctor_tag")

    if APKS_DIR.exists() and doctor_tag:
        matching = []
        for entry in APKS_DIR.iterdir():
            if not entry.is_file():
                continue
            parsed = _parse_apk_filename(entry.name)
            if (
                parsed
                and parsed["clinic_segment"] == clinic_seg
                and parsed["doctor_tag"] == doctor_tag
            ):
                matching.append(entry)
        matching.sort(key=lambda p: p.stat().st_mtime, reverse=True)
        if matching:
            latest = matching[0]
            parsed_latest = _parse_apk_filename(latest.name)
            task_id = parsed_latest["task_prefix"] if parsed_latest else "latest"
            return {
                "task_id": task_id,
                "status": "completed",
                "progress": 100,
                "app_name": identity["app_name"],
                "package_name": identity["package_name"],
                "apk_path": str(latest),
                "storage_key": None,
                "apk_filename": latest.name,
                "file_size": latest.stat().st_size,
            }

    # Fallback to configured storage backend for multi-replica / S3 deployments
    if doctor_tag:
        try:
            storage = get_storage()
            stored = []
            for entry in storage.list_files(f"apks/{clinic_seg}_{doctor_tag}_"):
                key = entry.get("key", "")
                parsed = _parse_apk_filename(Path(key).name)
                if (
                    parsed
                    and parsed["clinic_segment"] == clinic_seg
                    and parsed["doctor_tag"] == doctor_tag
                ):
                    stored.append((entry, parsed))
            if stored:
                stored.sort(key=lambda pair: float(pair[0].get("mtime", 0.0)), reverse=True)
                latest_entry, parsed_latest = stored[0]
                key = latest_entry["key"]
                filename = Path(key).name
                return {
                    "task_id": parsed_latest["task_prefix"] or "latest",
                    "status": "completed",
                    "progress": 100,
                    "app_name": identity["app_name"],
                    "package_name": identity["package_name"],
                    "apk_path": None,
                    "storage_key": key,
                    "apk_filename": filename,
                    "file_size": latest_entry.get("size"),
                }
        except Exception as exc:
            logger.warning("apk_storage_latest_lookup_failed", doctor_id=str(doctor.id), error=str(exc))

    with _LOCK:
        completed_tasks = [
            dict(info)
            for info in _BUILD_TASKS.values()
            if info.get("doctor_id") == str(doctor.id)
            and info.get("status") == "completed"
            and (info.get("apk_path") or info.get("storage_key"))
        ]
    if completed_tasks:
        return completed_tasks[-1]

    return None


