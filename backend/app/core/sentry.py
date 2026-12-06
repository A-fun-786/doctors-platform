from typing import Any, Dict
import sentry_sdk
from sentry_sdk.integrations.fastapi import FastApiIntegration
from sentry_sdk.integrations.sqlalchemy import SqlalchemyIntegration

from app.core.config import get_settings
from app.core.logging import get_logger

settings = get_settings()
logger = get_logger("sentry")

_SENSITIVE_FIELDS = frozenset({
    "password",
    "current_password",
    "new_password",
    "credential",
    "token",
    "access_token",
    "refresh_token",
    "authorization",
    "cookie",
    "secret",
    "api_key",
    "apikey",
    "otp",
    "code",
    "email",
    "phone",
    "patient_name",
    "patient_contact",
    "patient_phone",
    "patient_email",
    "patient_address",
    "emergency_contact",
    "full_name",
})


def _scrub_value(value: Any, depth: int = 0) -> Any:
    """Recursively redact sensitive credentials and clinical PHI from Sentry payloads."""
    if depth > 6 or value is None:
        return value
    if isinstance(value, dict):
        return {
            k: "[REDACTED]" if str(k).lower() in _SENSITIVE_FIELDS else _scrub_value(v, depth + 1)
            for k, v in value.items()
        }
    if isinstance(value, list):
        return [_scrub_value(item, depth + 1) for item in value]
    return value


def _scrub_event(event: Dict[str, Any], hint: Dict[str, Any]) -> Dict[str, Any]:
    """Sentry before_send hook stripping user PII, sensitive request data, and PHI keys."""
    event.pop("user", None)
    for section in ("extra", "contexts"):
        if section in event and isinstance(event[section], dict):
            event[section] = _scrub_value(event[section])
    req = event.get("request")
    if isinstance(req, dict):
        if "headers" in req and isinstance(req["headers"], dict):
            req["headers"] = _scrub_value(req["headers"])
        if "data" in req:
            req["data"] = _scrub_value(req["data"])
    crumbs = event.get("breadcrumbs")
    if isinstance(crumbs, dict) and isinstance(crumbs.get("values"), list):
        crumbs["values"] = [_scrub_breadcrumb(c, {}) for c in crumbs["values"]]
    return event


def _scrub_breadcrumb(crumb: Dict[str, Any], hint: Dict[str, Any]) -> Dict[str, Any]:
    """Sentry before_breadcrumb hook redacting sensitive keys from breadcrumb metadata."""
    if isinstance(crumb, dict) and isinstance(crumb.get("data"), dict):
        crumb["data"] = _scrub_value(crumb["data"])
    return crumb


def init_sentry() -> bool:
    """
    Initializes Sentry SDK for centralized error tracking, crash reporting, and APM.
    Safe to execute in any environment: if SENTRY_DSN is absent, it logs information
    and exits cleanly without crashing startup.

    HIPAA-conscious posture:
    - send_default_pii=False prevents automatic capture of headers, user IP, or cookies in Sentry events.
    - before_send / before_breadcrumb scrub credentials and PHI keys from event payloads.
    """
    if not settings.SENTRY_DSN or not settings.SENTRY_DSN.strip():
        logger.info(
            "sentry_disabled",
            message="SENTRY_DSN not configured; central error tracking is disabled.",
        )
        return False

    try:
        sentry_sdk.init(
            dsn=settings.SENTRY_DSN,
            environment=settings.ENVIRONMENT,
            traces_sample_rate=settings.SENTRY_TRACES_SAMPLE_RATE,
            profiles_sample_rate=settings.SENTRY_PROFILES_SAMPLE_RATE,
            send_default_pii=False,
            before_send=_scrub_event,
            before_breadcrumb=_scrub_breadcrumb,
            integrations=[
                FastApiIntegration(),
                SqlalchemyIntegration(),
            ],
        )
        logger.info(
            "sentry_initialized",
            environment=settings.ENVIRONMENT,
            traces_sample_rate=settings.SENTRY_TRACES_SAMPLE_RATE,
            profiles_sample_rate=settings.SENTRY_PROFILES_SAMPLE_RATE,
        )
        return True
    except Exception as exc:
        logger.error(
            "sentry_initialization_failed",
            error=str(exc),
            exc_info=True,
        )
        return False

