"""CSRF protection helpers for cookie-authenticated requests."""
from urllib.parse import urlparse
from fastapi import HTTPException, Request, status

from app.core.config import get_settings


def _extract_origin(raw_url: str) -> str:
    parsed = urlparse((raw_url or "").strip())
    if not parsed.scheme or not parsed.netloc:
        return ""
    return f"{parsed.scheme.lower()}://{parsed.netloc.lower()}"


def validate_cookie_csrf(request: Request) -> None:
    """
    Validate Origin/Referer/Sec-Fetch-Site and custom-header CSRF protections
    for cookie-authenticated state-changing requests.
    """
    cfg = get_settings()
    allowed_origins = {
        o for o in (_extract_origin(val) for val in [*cfg.CORS_ORIGINS, cfg.FRONTEND_URL]) if o
    }
    host = (request.headers.get("host") or "").strip().lower()
    if host:
        allowed_origins.add(f"{request.url.scheme.lower()}://{host}")
    if request.url.netloc:
        allowed_origins.add(f"{request.url.scheme.lower()}://{request.url.netloc.lower()}")

    has_custom_header = bool(
        request.headers.get("x-requested-with")
        or request.headers.get("x-request-id")
        or request.headers.get("x-session-id")
    )
    sec_fetch_site = (request.headers.get("sec-fetch-site") or "").strip().lower()
    raw_origin = request.headers.get("origin")
    raw_referer = request.headers.get("referer")

    if sec_fetch_site == "cross-site":
        origin_norm = _extract_origin(raw_origin or "")
        if not (origin_norm and origin_norm in allowed_origins and has_custom_header):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Cross-site request blocked by CSRF protection.",
            )

    if raw_origin is not None:
        origin_norm = _extract_origin(raw_origin)
        if not origin_norm or origin_norm not in allowed_origins:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Invalid request origin.",
            )
    elif raw_referer is not None:
        referer_norm = _extract_origin(raw_referer)
        if not referer_norm or referer_norm not in allowed_origins:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Invalid request referer.",
            )
    elif cfg.COOKIE_SAMESITE == "none" and not has_custom_header:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Missing Origin or CSRF custom header for SameSite=None cookie request.",
        )
