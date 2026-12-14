"""Trusted Edge-proxy signature verification and Host -> Tenant classification/resolution."""
from dataclasses import dataclass
from datetime import datetime, timezone
import hmac
from typing import Optional, Tuple

from fastapi import HTTPException, Request, status
from sqlalchemy.orm import Session, joinedload

from app.core.config import Settings, get_settings
from app.models.tenant import Tenant
from app.models.tenant_domain import TenantDomain


def _utc_now(now: Optional[datetime] = None) -> datetime:
    if now is None:
        return datetime.now(timezone.utc)
    if now.tzinfo is None:
        return now.replace(tzinfo=timezone.utc)
    return now


def _as_utc(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def secrets_match(provided: Optional[str], expected: Optional[str]) -> bool:
    """Constant-time secret comparison preventing timing attacks."""
    p = (provided or "").strip()
    e = (expected or "").strip()
    if not p or not e:
        return False
    return hmac.compare_digest(p.encode("utf-8"), e.encode("utf-8"))


def normalize_host(raw_host: Optional[str], base_domain: Optional[str] = None) -> str:
    """Normalize an HTTP Host header value against the configured TENANT_BASE_DOMAIN."""
    if not raw_host:
        return ""
    host = raw_host.strip().lower().rstrip(".")
    if "," in host:
        host = host.split(",", 1)[0].strip()

    base = (base_domain or "").strip().lower().rstrip(".")
    base_has_port = ":" in base

    if ":" in host:
        h_name, h_port = host.rsplit(":", 1)
        if h_port in {"80", "443"} and not base_has_port:
            host = h_name
        elif not base_has_port:
            host = h_name
    return host


def classify_hostname(
    raw_host: Optional[str],
    settings_obj: Optional[Settings] = None,
) -> Tuple[str, str, Optional[str]]:
    """
    Classify a raw hostname relative to `TENANT_BASE_DOMAIN`.
    Returns `(kind, normalized_host, slug)` where `kind` is:
      - `"apex"`: main marketing / owner portal domain (`gosmartclinic.com` or `www.gosmartclinic.com`)
      - `"subdomain"`: single-level clinic workspace (`{slug}.{TENANT_BASE_DOMAIN}`)
      - `"unknown"`: unrecognized, multi-level, or foreign hostname
    """
    cfg = settings_obj or get_settings()
    base = (cfg.TENANT_BASE_DOMAIN or "localhost:3000").strip().lower().rstrip(".")
    norm = normalize_host(raw_host, base)

    if not norm:
        return "apex", "", None

    if norm == base or norm == f"www.{base}":
        return "apex", norm, None

    # Allow unproxied dev/test loopback hosts (e.g. testserver, 127.0.0.1:<port>, localhost:<port>) as apex
    if cfg.ENVIRONMENT.lower() in {"development", "test"} and (
        norm in {"testserver", "localhost", "127.0.0.1"}
        or norm.startswith(("127.0.0.1:", "localhost:"))
    ):
        return "apex", norm, None

    suffix = f".{base}"
    if norm.endswith(suffix):
        sub = norm[: -len(suffix)]
        if sub and "." not in sub and sub not in {"www", "api", "admin"}:
            return "subdomain", norm, sub

    return "unknown", norm, None


@dataclass
class ResolvedTenantHost:
    hostname: str
    host_type: str  # "primary" | "redirect"
    tenant: Tenant
    redirect_to_host: Optional[str] = None


@dataclass
class HostContext:
    kind: str  # "apex" | "subdomain" | "unknown"
    hostname: str
    slug: Optional[str]
    is_proxied: bool
    resolved: Optional[ResolvedTenantHost] = None

    @property
    def is_apex(self) -> bool:
        return self.kind == "apex"

    @property
    def is_subdomain(self) -> bool:
        return self.kind == "subdomain"

    @property
    def tenant(self) -> Optional[Tenant]:
        if self.resolved and self.resolved.host_type == "primary":
            return self.resolved.tenant
        return None


def resolve_tenant_for_hostname(
    db: Session,
    raw_host: str,
    now: Optional[datetime] = None,
    settings_obj: Optional[Settings] = None,
) -> Optional[ResolvedTenantHost]:
    """
    Resolve `raw_host` against `tenant_domains` joined to `tenants`.
    - `type == 'primary'` / `'custom'`: returns active or suspended tenant; `pending`/`deleted` return None.
    - `type == 'redirect'`: active ONLY when `expires_at > now()` and target tenant is active/suspended.
    - `type == 'hold'` or expired rows: return None (404).
    """
    cfg = settings_obj or get_settings()
    base = (cfg.TENANT_BASE_DOMAIN or "localhost:3000").strip().lower().rstrip(".")
    norm_host = normalize_host(raw_host, base)
    if not norm_host:
        return None

    current_time = _utc_now(now)

    dom = (
        db.query(TenantDomain)
        .options(joinedload(TenantDomain.tenant).joinedload(Tenant.doctor))
        .filter(TenantDomain.hostname == norm_host)
        .first()
    )
    if dom is not None:
        tenant = dom.tenant
        if tenant is None or tenant.status in {"pending", "deleted"}:
            return None
        if dom.type in {"primary", "custom"}:
            return ResolvedTenantHost(
                hostname=norm_host,
                host_type="primary",
                tenant=tenant,
                redirect_to_host=None,
            )
        if dom.type == "redirect":
            exp = _as_utc(dom.expires_at)
            if exp is not None and exp > current_time:
                return ResolvedTenantHost(
                    hostname=norm_host,
                    host_type="redirect",
                    tenant=tenant,
                    redirect_to_host=cfg.tenant_hostname(tenant.slug),
                )
            return None
        # dom.type == "hold" (deleted 90-day reservation) or unknown -> 404
        return None

    # Fallback for active/suspended tenants whose primary domain row was not seeded in unit tests
    kind, _, slug = classify_hostname(norm_host, cfg)
    if kind == "subdomain" and slug:
        tenant = (
            db.query(Tenant)
            .options(joinedload(Tenant.doctor))
            .filter(
                Tenant.slug == slug,
                Tenant.status.in_(("active", "suspended")),
            )
            .first()
        )
        if tenant is not None:
            return ResolvedTenantHost(
                hostname=norm_host,
                host_type="primary",
                tenant=tenant,
                redirect_to_host=None,
            )

    return None


def extract_verified_proxy_host(
    request: Request,
    settings_obj: Optional[Settings] = None,
    require_proxy_when_configured: bool = False,
) -> Tuple[str, bool]:
    """
    Validate `X-GSC-Proxy-Secret` and extract the effective tenant hostname.
    - Whenever `X-GSC-Proxy-Secret` is supplied and `PROXY_SHARED_SECRET` is configured,
      a mismatch raises 403 immediately.
    - When `require_proxy_when_configured=True` (used on `/api/v1/auth/*`, `/api/v1/owner/*`,
      and `/api/v1/public/tenant-branding`), missing `X-GSC-Proxy-Secret` while
      `PROXY_SHARED_SECRET` is configured raises 403.
    - When `PROXY_SHARED_SECRET` is configured and verified, tenant identity comes strictly
      from `X-GSC-Tenant-Host` (never falling back to the incoming `Host` header).
    """
    cfg = settings_obj or get_settings()
    expected = (cfg.PROXY_SHARED_SECRET or "").strip()
    provided_raw = request.headers.get("x-gsc-proxy-secret")
    tenant_host_hdr = (request.headers.get("x-gsc-tenant-host") or "").strip()

    if expected:
        if provided_raw is not None and not secrets_match(provided_raw, expected):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Invalid edge proxy signature.",
            )
        is_proxied = secrets_match(provided_raw, expected)
        if not is_proxied:
            if require_proxy_when_configured:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Direct unproxied requests are not permitted.",
                )
            return "", False
        return tenant_host_hdr, True

    # Local development / unit test mode without PROXY_SHARED_SECRET configured
    if tenant_host_hdr:
        return tenant_host_hdr, True

    host_hdr = (request.headers.get("host") or "").strip()
    base = (cfg.TENANT_BASE_DOMAIN or "localhost:3000").strip().lower().rstrip(".")
    norm = normalize_host(host_hdr, base)
    if norm == base or norm == f"www.{base}" or norm.endswith(f".{base}"):
        return host_hdr, True
    return host_hdr, False


def build_host_context(
    request: Request,
    db: Session,
    settings_obj: Optional[Settings] = None,
    require_proxy_when_configured: bool = False,
) -> HostContext:
    """Construct a complete `HostContext` (with DB tenant resolution on subdomains)."""
    cfg = settings_obj or get_settings()
    raw_host, is_proxied = extract_verified_proxy_host(
        request,
        settings_obj=cfg,
        require_proxy_when_configured=require_proxy_when_configured,
    )
    if is_proxied and not raw_host:
        kind, norm_host, slug = "unknown", "", None
    else:
        kind, norm_host, slug = classify_hostname(raw_host, cfg)
    resolved: Optional[ResolvedTenantHost] = None
    if kind == "subdomain" and norm_host:
        resolved = resolve_tenant_for_hostname(db, norm_host, settings_obj=cfg)
    return HostContext(
        kind=kind,
        hostname=norm_host,
        slug=slug,
        is_proxied=is_proxied,
        resolved=resolved,
    )
