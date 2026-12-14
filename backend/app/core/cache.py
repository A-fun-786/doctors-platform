"""
Caching layer for public slot queries, slug-to-tenant lookups, and on-demand ISR revalidation.
Uses Redis when REDIS_URL is configured and available, with an in-memory
TTLCache fallback for single-worker or local environments.

Slot cache uses O(1) per-doctor monotonic version counters instead of O(K) Redis SCAN/DEL.
"""
import json
import threading
import uuid
from datetime import date
from typing import Any, Dict, List, Optional, Tuple
import httpx
from cachetools import TTLCache

from app.core.config import get_settings
from app.core.logging import get_logger

logger = get_logger("cache")

SLOT_CACHE_TTL_SECONDS = 60
SLUG_CACHE_TTL_SECONDS = 60
_REDIS_PREFIX = "slot_cache"
_SLOT_VER_PREFIX = "slot_ver"
_GLOBAL_VER_KEY = "slot_ver:global"
_SLUG_REDIS_PREFIX = "slug_cache"
_SLUG_GLOBAL_VER_KEY = "slug_ver:global"

# In-memory fallback caches protected by an RLock
_slot_cache: TTLCache = TTLCache(maxsize=2048, ttl=SLOT_CACHE_TTL_SECONDS)
_slug_cache: TTLCache = TTLCache(maxsize=1024, ttl=SLUG_CACHE_TTL_SECONDS)
_doctor_versions: Dict[uuid.UUID, int] = {}
_global_epoch: int = 0
_slug_epoch: int = 0
_slot_cache_lock = threading.RLock()
_redis_client: Optional[Any] = None
_redis_client_url: Optional[str] = None


def _get_redis_client() -> Optional[Any]:
    """Lazily build and return a Redis client if REDIS_URL is configured and redis is installed."""
    global _redis_client, _redis_client_url
    redis_url = (get_settings().REDIS_URL or "").strip()
    if not redis_url:
        return None
    if _redis_client is not None and _redis_client_url == redis_url:
        return _redis_client
    try:
        import redis
        _redis_client = redis.Redis.from_url(
            redis_url,
            decode_responses=True,
            socket_connect_timeout=1.0,
            socket_timeout=1.0,
        )
        _redis_client_url = redis_url
        return _redis_client
    except Exception as exc:
        logger.warning("redis_cache_unavailable", error=str(exc))
        return None


def _format_slot_key(
    doctor_id: uuid.UUID,
    epoch: int,
    doc_ver: int,
    staff_key: str,
    query_date: date,
) -> str:
    ver_token = f"v{doc_ver}" if epoch == 0 else f"v{epoch}_{doc_ver}"
    return f"{doctor_id}:{ver_token}:{staff_key}:{query_date.isoformat()}"


def _get_redis_versions(client: Any, doctor_id: uuid.UUID) -> Tuple[int, int]:
    """Fetch (global_epoch, doctor_version) from Redis in a single round-trip when mget is available."""
    ver_key = f"{_SLOT_VER_PREFIX}:{doctor_id}"
    if hasattr(client, "mget"):
        vals = client.mget([_GLOBAL_VER_KEY, ver_key])
    else:
        vals = [client.get(_GLOBAL_VER_KEY), client.get(ver_key)]
    epoch = int(vals[0]) if vals and vals[0] is not None else 0
    doc_ver = int(vals[1]) if vals and len(vals) > 1 and vals[1] is not None else 0
    return epoch, doc_ver


def get_slot_cache_version(doctor_id: uuid.UUID) -> Tuple[int, int]:
    """Return the current (global_epoch, doctor_version) tuple for a doctor."""
    client = _get_redis_client()
    if client is not None:
        try:
            return _get_redis_versions(client, doctor_id)
        except Exception as exc:
            logger.warning("redis_cache_version_get_failed", error=str(exc))
    with _slot_cache_lock:
        return _global_epoch, _doctor_versions.get(doctor_id, 0)


def get_cached_slots(
    doctor_id: uuid.UUID,
    query_date: date,
    staff_id: Optional[uuid.UUID] = None,
) -> Optional[List[Dict[str, str]]]:
    """Retrieve cached public slots for a clinic or specific practitioner if present."""
    staff_key = str(staff_id) if staff_id is not None else "all"
    client = _get_redis_client()
    if client is not None:
        try:
            epoch, doc_ver = _get_redis_versions(client, doctor_id)
            key = _format_slot_key(doctor_id, epoch, doc_ver, staff_key, query_date)
            raw = client.get(f"{_REDIS_PREFIX}:{key}")
            if raw is not None:
                return json.loads(raw)
            return None
        except Exception as exc:
            logger.warning("redis_cache_get_failed", error=str(exc))

    with _slot_cache_lock:
        key = _format_slot_key(
            doctor_id,
            _global_epoch,
            _doctor_versions.get(doctor_id, 0),
            staff_key,
            query_date,
        )
        return _slot_cache.get(key)


def set_cached_slots(
    doctor_id: uuid.UUID,
    query_date: date,
    slots: List[Dict[str, str]],
    staff_id: Optional[uuid.UUID] = None,
    expected_version: Optional[Tuple[int, int]] = None,
) -> bool:
    """
    Store generated slots in the versioned cache for a clinic or specific practitioner.
    When expected_version is provided, skips caching if a concurrent invalidation bumped
    (global_epoch, doctor_version) while DB slot generation was in flight.
    Returns True if stored, False if skipped due to version mismatch.
    """
    staff_key = str(staff_id) if staff_id is not None else "all"
    client = _get_redis_client()
    if client is not None:
        try:
            epoch, doc_ver = _get_redis_versions(client, doctor_id)
            if expected_version is not None and (epoch, doc_ver) != expected_version:
                return False
            key = _format_slot_key(doctor_id, epoch, doc_ver, staff_key, query_date)
            client.setex(f"{_REDIS_PREFIX}:{key}", SLOT_CACHE_TTL_SECONDS, json.dumps(slots))
            return True
        except Exception as exc:
            logger.warning("redis_cache_set_failed", error=str(exc))

    with _slot_cache_lock:
        current_version = (_global_epoch, _doctor_versions.get(doctor_id, 0))
        if expected_version is not None and current_version != expected_version:
            return False
        key = _format_slot_key(
            doctor_id,
            current_version[0],
            current_version[1],
            staff_key,
            query_date,
        )
        _slot_cache[key] = slots
        return True


def invalidate_slot_cache(doctor_id: Optional[uuid.UUID] = None) -> None:
    """
    Invalidate slot cache in O(1) time via monotonic version increment.
    If doctor_id is specified, increments only that doctor's slot version.
    Otherwise increments the global epoch so all doctor slot keys miss immediately.
    """
    global _global_epoch
    with _slot_cache_lock:
        if doctor_id is None:
            _global_epoch += 1
            _doctor_versions.clear()
            _slot_cache.clear()
        else:
            _doctor_versions[doctor_id] = _doctor_versions.get(doctor_id, 0) + 1

    client = _get_redis_client()
    if client is not None:
        try:
            if doctor_id is None:
                client.incr(_GLOBAL_VER_KEY)
            else:
                client.incr(f"{_SLOT_VER_PREFIX}:{doctor_id}")
        except Exception as exc:
            logger.warning("redis_cache_invalidate_failed", error=str(exc))


def _get_redis_slug_epoch(client: Any) -> int:
    raw = client.get(_SLUG_GLOBAL_VER_KEY)
    return int(raw) if raw is not None else 0


def _format_slug_key(slug_epoch: int, normalized_slug: str) -> str:
    return f"v{slug_epoch}:{normalized_slug}"


def get_cached_tenant_slug(slug: str) -> Optional[Dict[str, Any]]:
    """Retrieve cached slug -> {doctor_id, is_active} mapping if present."""
    normalized = (slug or "").strip().lower()
    if not normalized:
        return None
    client = _get_redis_client()
    if client is not None:
        try:
            slug_epoch = _get_redis_slug_epoch(client)
            key = _format_slug_key(slug_epoch, normalized)
            raw = client.get(f"{_SLUG_REDIS_PREFIX}:{key}")
            if raw is not None:
                return json.loads(raw)
            return None
        except Exception as exc:
            logger.warning("redis_slug_cache_get_failed", error=str(exc))

    with _slot_cache_lock:
        return _slug_cache.get(_format_slug_key(_slug_epoch, normalized))


def set_cached_tenant_slug(
    slug: str,
    doctor_id: uuid.UUID,
    is_active: bool = True,
) -> None:
    """Store slug -> {doctor_id, is_active} mapping in cache with 60s TTL."""
    normalized = (slug or "").strip().lower()
    if not normalized:
        return
    payload = {"doctor_id": str(doctor_id), "is_active": bool(is_active)}
    client = _get_redis_client()
    if client is not None:
        try:
            slug_epoch = _get_redis_slug_epoch(client)
            key = _format_slug_key(slug_epoch, normalized)
            client.setex(
                f"{_SLUG_REDIS_PREFIX}:{key}",
                SLUG_CACHE_TTL_SECONDS,
                json.dumps(payload),
            )
            return
        except Exception as exc:
            logger.warning("redis_slug_cache_set_failed", error=str(exc))

    with _slot_cache_lock:
        _slug_cache[_format_slug_key(_slug_epoch, normalized)] = payload


def invalidate_slug_cache(slug: Optional[str] = None) -> None:
    """
    Invalidate a cached slug mapping in O(1).
    When slug is None, bumps the global slug epoch in both memory and Redis (O(1), no SCAN).
    """
    global _slug_epoch
    if slug is None:
        with _slot_cache_lock:
            _slug_epoch += 1
            _slug_cache.clear()
        client = _get_redis_client()
        if client is not None:
            try:
                client.incr(_SLUG_GLOBAL_VER_KEY)
            except Exception as exc:
                logger.warning("redis_slug_cache_invalidate_failed", error=str(exc))
        return

    normalized = slug.strip().lower()
    if not normalized:
        return

    with _slot_cache_lock:
        _slug_cache.pop(_format_slug_key(_slug_epoch, normalized), None)

    client = _get_redis_client()
    if client is not None:
        try:
            slug_epoch = _get_redis_slug_epoch(client)
            client.delete(f"{_SLUG_REDIS_PREFIX}:{_format_slug_key(slug_epoch, normalized)}")
        except Exception as exc:
            logger.warning("redis_slug_cache_invalidate_failed", error=str(exc))


def trigger_public_clinic_revalidation(
    slug: Optional[str],
    old_slug: Optional[str] = None,
    hosts: Optional[List[str]] = None,
) -> None:
    """
    Best-effort, non-fatal trigger for Next.js on-demand ISR & Edge cache purge (`POST /api/revalidate`).
    Returns immediately when REVALIDATE_URL / FRONTEND_REVALIDATE_URL or REVALIDATE_SECRET is not configured.
    """
    clean_slug = (slug or "").strip().lower()
    if not clean_slug:
        return
    settings = get_settings()
    base_url = (
        getattr(settings, "REVALIDATE_URL", "")
        or getattr(settings, "FRONTEND_REVALIDATE_URL", "")
        or ""
    ).strip().rstrip("/")
    secret = (getattr(settings, "REVALIDATE_SECRET", "") or "").strip()
    if not base_url or not secret:
        return

    target_url = base_url if base_url.endswith("/api/revalidate") else f"{base_url}/api/revalidate"
    payload: Dict[str, Any] = {"slug": clean_slug}
    if old_slug and old_slug.strip():
        payload["old_slug"] = old_slug.strip().lower()
    if hosts:
        payload["hosts"] = [h.strip().lower() for h in hosts if h and h.strip()]

    try:
        with httpx.Client(timeout=httpx.Timeout(2.0, connect=1.0, read=2.0)) as client:
            resp = client.post(
                target_url,
                json=payload,
                headers={"x-revalidate-secret": secret},
            )
            if resp.status_code >= 400:
                logger.warning(
                    "isr_revalidate_http_error",
                    slug=clean_slug,
                    status_code=resp.status_code,
                )
    except Exception as exc:
        logger.warning("isr_revalidate_failed", slug=clean_slug, error=str(exc))


def clear_all_caches() -> None:
    """Clear all in-memory caches and reset lazy Redis handle (useful for test resets)."""
    global _redis_client, _redis_client_url, _global_epoch, _slug_epoch
    _redis_client = None
    _redis_client_url = None
    with _slot_cache_lock:
        _global_epoch = 0
        _slug_epoch = 0
        _doctor_versions.clear()
        _slot_cache.clear()
        _slug_cache.clear()
