"""CSRF protection helpers for cookie-authenticated requests."""
from urllib.parse import urlparse
from fastapi import HTTPException, Request, status

from app.core.config import get_settings
from app.core.host_context import classify_hostname, secrets_match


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

    # Trust X-GSC-Tenant-Host ONLY when X-GSC-Proxy-Secret passes constant-time verification
    # (or in local dev/test when PROXY_SHARED_SECRET is unset) and matches TENANT_BASE_DOMAIN.
    expected_secret = (cfg.PROXY_SHARED_SECRET or "").strip()
    provided_secret = request.headers.get("x-gsc-proxy-secret")
    raw_tenant_host = (request.headers.get("x-gsc-tenant-host") or "").strip()

    if expected_secret:
        if provided_secret is not None and not secrets_match(provided_secret, expected_secret):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Invalid edge proxy signature.",
            )
        proxy_trusted = secrets_match(provided_secret, expected_secret)
    else:
        proxy_trusted = cfg.ENVIRONMENT.lower() in {"development", "test"}

    if proxy_trusted and raw_tenant_host:
        kind, norm_host, _ = classify_hostname(raw_tenant_host, cfg)
        if kind in {"apex", "subdomain"} and norm_host:
            is_local = norm_host.startswith(("localhost", "127.0.0.1")) or ".localhost" in norm_host
            scheme = "http" if (is_local and not cfg.is_cookie_secure) else "https"
            allowed_origins.add(f"{scheme}://{norm_host}")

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
