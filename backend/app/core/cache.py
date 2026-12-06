"""
Caching layer for public slot queries.
Uses Redis when REDIS_URL is configured and available, with an in-memory
TTLCache fallback for single-worker or local environments.
"""
import json
import threading
import uuid
from datetime import date
from typing import Any, Dict, List, Optional
from cachetools import TTLCache

from app.core.config import get_settings
from app.core.logging import get_logger

logger = get_logger("cache")

SLOT_CACHE_TTL_SECONDS = 60
_REDIS_PREFIX = "slot_cache"

# In-memory fallback cache for public slot availability: 60 seconds TTL, up to 2048 doctor-date combinations
_slot_cache: TTLCache = TTLCache(maxsize=2048, ttl=SLOT_CACHE_TTL_SECONDS)
_slot_cache_lock = threading.Lock()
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


def get_cached_slots(doctor_id: uuid.UUID, query_date: date) -> Optional[List[Dict[str, str]]]:
    """Retrieve cached public slots if present."""
    key = f"{doctor_id}:{query_date.isoformat()}"
    client = _get_redis_client()
    if client is not None:
        try:
            raw = client.get(f"{_REDIS_PREFIX}:{key}")
            if raw is not None:
                return json.loads(raw)
            return None
        except Exception as exc:
            logger.warning("redis_cache_get_failed", error=str(exc))

    with _slot_cache_lock:
        return _slot_cache.get(key)


def set_cached_slots(doctor_id: uuid.UUID, query_date: date, slots: List[Dict[str, str]]) -> None:
    """Store generated slots in the cache."""
    key = f"{doctor_id}:{query_date.isoformat()}"
    client = _get_redis_client()
    if client is not None:
        try:
            client.setex(f"{_REDIS_PREFIX}:{key}", SLOT_CACHE_TTL_SECONDS, json.dumps(slots))
            return
        except Exception as exc:
            logger.warning("redis_cache_set_failed", error=str(exc))

    with _slot_cache_lock:
        _slot_cache[key] = slots


def invalidate_slot_cache(doctor_id: Optional[uuid.UUID] = None) -> None:
    """
    Invalidate slot cache.
    If doctor_id is specified, removes all keys matching that doctor_id.
    Otherwise clears the entire slot cache.
    """
    client = _get_redis_client()
    if client is not None:
        try:
            pattern = f"{_REDIS_PREFIX}:{doctor_id}:*" if doctor_id is not None else f"{_REDIS_PREFIX}:*"
            keys = list(client.scan_iter(match=pattern, count=100))
            if keys:
                client.delete(*keys)
        except Exception as exc:
            logger.warning("redis_cache_invalidate_failed", error=str(exc))

    with _slot_cache_lock:
        if doctor_id is None:
            _slot_cache.clear()
            return

        prefix = f"{doctor_id}:"
        keys_to_delete = [k for k in _slot_cache.keys() if k.startswith(prefix)]
        for k in keys_to_delete:
            _slot_cache.pop(k, None)


def clear_all_caches() -> None:
    """Clear all in-memory caches and reset lazy Redis handle (useful for test resets)."""
    global _redis_client, _redis_client_url
    _redis_client = None
    _redis_client_url = None
    with _slot_cache_lock:
        _slot_cache.clear()
