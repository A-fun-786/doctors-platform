"""Atomic single-use owner cross-domain session handoff service (FR-9)."""
import hashlib
import hmac
import json
import secrets
import threading
import time
import uuid
from typing import Any, Dict, Optional, Tuple

from fastapi import HTTPException, Request, status
from sqlalchemy.orm import Session, joinedload

from app.core.config import Settings, get_settings
from app.core.host_context import HostContext
from app.core.logging import get_logger
from app.models.doctor import Doctor
from app.models.tenant import Tenant

logger = get_logger("handoff_service")

HANDOFF_TTL_SECONDS = 60
_HANDOFF_REDIS_PREFIX = "gsc:handoff:"

_memory_lock = threading.Lock()
_memory_store: Dict[str, Tuple[float, str]] = {}
_redis_client_cache: Dict[str, Any] = {}


def _now_monotonic() -> float:
    return time.monotonic()


def reset_handoff_store_for_tests() -> None:
    with _memory_lock:
        _memory_store.clear()


def _get_redis_client(cfg: Settings):
    redis_url = (cfg.REDIS_URL or "").strip()
    if not redis_url:
        return None
    cached = _redis_client_cache.get(redis_url)
    if cached is not None:
        return cached
    import redis
    client = redis.Redis.from_url(
        redis_url,
        decode_responses=True,
        socket_connect_timeout=2,
        socket_timeout=2,
    )
    _redis_client_cache[redis_url] = client
    return client


def _code_storage_key(raw_code: str) -> str:
    digest = hashlib.sha256(raw_code.encode("utf-8")).hexdigest()
    return f"{_HANDOFF_REDIS_PREFIX}{digest}"


def compute_user_agent_hash(request: Optional[Request]) -> str:
    ua = ""
    if request is not None:
        ua = (request.headers.get("user-agent") or "").strip()
    return hashlib.sha256(ua.encode("utf-8")).hexdigest()


def apex_base_url(settings_obj: Optional[Settings] = None) -> str:
    cfg = settings_obj or get_settings()
    base_dom = (cfg.TENANT_BASE_DOMAIN or "localhost:3000").strip().lower()
    is_local = base_dom.startswith(("localhost", "127.0.0.1"))
    scheme = "http" if (is_local and not cfg.is_cookie_secure) else "https"
    return f"{scheme}://{base_dom}"


def _store_payload(key: str, payload_json: str, ttl_seconds: int, cfg: Settings) -> None:
    client = _get_redis_client(cfg)
    if client is not None:
        client.set(key, payload_json, ex=ttl_seconds)
        return

    if cfg.ENVIRONMENT.lower() in {"production", "staging"}:
        raise RuntimeError("REDIS_URL is required for handoff codes in production/staging.")

    now = _now_monotonic()
    with _memory_lock:
        # Opportunistically prune expired entries
        expired = [k for k, (exp, _) in _memory_store.items() if exp <= now]
        for k in expired:
            _memory_store.pop(k, None)
        _memory_store[key] = (now + ttl_seconds, payload_json)


def _atomic_getdel_payload(key: str, cfg: Settings) -> Optional[str]:
    client = _get_redis_client(cfg)
    if client is not None:
        if hasattr(client, "getdel"):
            val = client.getdel(key)
            return val if isinstance(val, str) else None
        lua = "local v = redis.call('GET', KEYS[1]); if v then redis.call('DEL', KEYS[1]); end; return v"
        val = client.eval(lua, 1, key)
        return val if isinstance(val, str) else None

    now = _now_monotonic()
    with _memory_lock:
        entry = _memory_store.pop(key, None)
        if entry is None:
            return None
        expires_at, payload_json = entry
        if expires_at <= now:
            return None
        return payload_json


def issue_handoff_code(
    doctor: Doctor,
    tenant: Tenant,
    target_scope: str,
    request: Optional[Request] = None,
    ttl_seconds: int = HANDOFF_TTL_SECONDS,
    settings_obj: Optional[Settings] = None,
) -> Tuple[str, str]:
    """
    Mint a single-use 256-bit handoff code (60s TTL) for an authenticated clinic owner.
    - Forward (`target_scope == 'tenant'`): apex -> `{slug}.{TENANT_BASE_DOMAIN}/auth/handoff#code=...`
    - Reverse (`target_scope == 'owner_portal'`): subdomain -> `{TENANT_BASE_DOMAIN}/auth/handoff#code=...`
    """
    cfg = settings_obj or get_settings()
    if target_scope not in {"tenant", "owner_portal"}:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid handoff target scope.",
        )

    if target_scope == "tenant":
        if tenant.status == "pending":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Complete clinic setup in Owner Portal before opening the clinic dashboard.",
            )
        if tenant.status != "active":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Clinic workspace is currently suspended or inactive.",
            )

    raw_code = secrets.token_urlsafe(32)
    payload = {
        "owner_id": str(doctor.id),
        "tenant_id": str(tenant.id),
        "token_version": int(doctor.token_version or 1),
        "user_agent_hash": compute_user_agent_hash(request),
        "target_scope": target_scope,
    }
    _store_payload(_code_storage_key(raw_code), json.dumps(payload), ttl_seconds, cfg)

    if target_scope == "tenant":
        redirect_url = f"{cfg.tenant_base_url(tenant.slug)}/auth/handoff#code={raw_code}"
    else:
        redirect_url = f"{apex_base_url(cfg)}/auth/handoff#code={raw_code}"

    return raw_code, redirect_url


def consume_handoff_code(
    raw_code: str,
    host_ctx: HostContext,
    request: Request,
    db: Session,
    settings_obj: Optional[Settings] = None,
) -> Tuple[Doctor, Tenant, str]:
    """
    Atomically consume (`GETDEL`) a single-use handoff code and verify:
    1. Code exists and has not expired (60s TTL).
    2. Target host matches `target_scope` and `tenant_id`.
    3. `sha256(User-Agent)` matches the issuing browser.
    4. Owner account is active and `doctor.token_version` matches.
    """
    cfg = settings_obj or get_settings()
    invalid_exc = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Your sign-in link expired or is no longer valid.",
    )

    cleaned_code = (raw_code or "").strip()
    if not cleaned_code:
        raise invalid_exc

    raw_payload = _atomic_getdel_payload(_code_storage_key(cleaned_code), cfg)
    if not raw_payload:
        raise invalid_exc

    try:
        data = json.loads(raw_payload)
        owner_id = uuid.UUID(str(data["owner_id"]))
        tenant_id = uuid.UUID(str(data["tenant_id"]))
        expected_version = int(data["token_version"])
        expected_ua_hash = str(data["user_agent_hash"])
        target_scope = str(data["target_scope"])
    except (ValueError, KeyError, TypeError):
        raise invalid_exc

    # Verify User-Agent binding in constant time
    actual_ua_hash = compute_user_agent_hash(request)
    if not hmac.compare_digest(actual_ua_hash, expected_ua_hash):
        raise invalid_exc

    # Verify host matches target_scope and tenant_id
    if target_scope == "tenant":
        if (
            not host_ctx.is_subdomain
            or host_ctx.tenant is None
            or host_ctx.tenant.id != tenant_id
            or host_ctx.tenant.status != "active"
        ):
            raise invalid_exc
    elif target_scope == "owner_portal":
        if host_ctx.is_proxied and not host_ctx.is_apex:
            raise invalid_exc
    else:
        raise invalid_exc

    doctor = (
        db.query(Doctor)
        .options(joinedload(Doctor.tenant))
        .filter(Doctor.id == owner_id)
        .first()
    )
    if (
        doctor is None
        or not doctor.is_active
        or int(doctor.token_version or 1) != expected_version
        or doctor.tenant is None
        or doctor.tenant.id != tenant_id
    ):
        raise invalid_exc

    if target_scope == "tenant" and doctor.tenant.status != "active":
        raise invalid_exc

    return doctor, doctor.tenant, target_scope
