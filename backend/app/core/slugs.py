"""Canonical clinic subdomain slug validation, reservation checks, and auto-suggestion (FR-1, FR-2, FR-13)."""
import re
import unicodedata
import uuid
from datetime import datetime, timezone
from typing import List, Optional, Set, Tuple

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.models.tenant import Tenant
from app.models.tenant_domain import TenantDomain

SLUG_MIN_LEN = 3
SLUG_MAX_LEN = 40
SLUG_ALLOWED_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")

RESERVED_SLUGS: Set[str] = {
    "www",
    "api",
    "app",
    "admin",
    "auth",
    "login",
    "logout",
    "signup",
    "register",
    "dashboard",
    "portal",
    "insights",
    "onboarding",
    "billing",
    "staging",
    "dev",
    "test",
    "mail",
    "email",
    "smtp",
    "imap",
    "pop",
    "static",
    "cdn",
    "assets",
    "media",
    "uploads",
    "help",
    "support",
    "status",
    "health",
    "blog",
    "docs",
    "pay",
    "payment",
    "payments",
    "secure",
    "security",
    "account",
    "accounts",
    "gosmartclinic",
    "staff",
    "owner",
    "internal",
    "public",
    "verify-email",
    "reset-password",
    "forgot-password",
    "pending",
    "deleted",
    "localhost",
    "privacy",
    "terms",
    "legal",
}

BLOCKED_BRAND_AND_ABUSE_SLUGS: Set[str] = {
    "google",
    "apple",
    "microsoft",
    "amazon",
    "aws",
    "meta",
    "facebook",
    "whatsapp",
    "instagram",
    "vercel",
    "cloudflare",
    "stripe",
    "razorpay",
    "paytm",
    "phishing",
    "scam",
    "fraud",
    "official",
    "gov",
    "government",
    "root",
    "sysadmin",
    "superuser",
    "fuck",
    "shit",
    "bitch",
    "asshole",
    "porn",
    "xxx",
}

BLOCKED_SUBSTRINGS: Tuple[str, ...] = (
    "gosmartclinic",
    "phish",
)


def _utc_now(now: Optional[datetime] = None) -> datetime:
    if now is None:
        return datetime.now(timezone.utc)
    if now.tzinfo is None:
        return now.replace(tzinfo=timezone.utc)
    return now


def slugify_label(raw: Optional[str], max_len: int = SLUG_MAX_LEN) -> str:
    """Convert free-form clinic name or city text into a clean lowercase ASCII slug token."""
    if not raw:
        return ""
    ascii_str = (
        unicodedata.normalize("NFKD", raw)
        .encode("ascii", "ignore")
        .decode("ascii")
        .lower()
    )
    cleaned = re.sub(r"[^a-z0-9]+", "-", ascii_str).strip("-")
    cleaned = re.sub(r"-{2,}", "-", cleaned)
    if len(cleaned) > max_len:
        cleaned = cleaned[:max_len].rstrip("-")
    return cleaned


def validate_slug_format(raw_slug: Optional[str]) -> Tuple[bool, str, Optional[str]]:
    """
    Validate a candidate clinic subdomain slug against format, reserved, and abuse rules.
    Returns `(is_valid, normalized_slug, error_reason)`.
    """
    if raw_slug is None:
        return False, "", "Subdomain address is required."

    raw_trimmed = raw_slug.strip()
    if not raw_trimmed:
        return False, "", "Subdomain address is required."

    # Reject non-ASCII or uppercase if caller passed raw input? Normalize lowercase ASCII check:
    try:
        raw_trimmed.encode("ascii")
    except UnicodeEncodeError:
        return False, raw_trimmed.lower(), "Subdomain must contain only lowercase English letters, numbers, and single hyphens."

    norm = raw_trimmed.lower()

    if len(norm) < SLUG_MIN_LEN or len(norm) > SLUG_MAX_LEN:
        return (
            False,
            norm,
            f"Subdomain must be between {SLUG_MIN_LEN} and {SLUG_MAX_LEN} characters.",
        )

    if norm.startswith("-") or norm.endswith("-"):
        return False, norm, "Subdomain cannot start or end with a hyphen."

    if "--" in norm:
        return False, norm, "Subdomain cannot contain consecutive hyphens ('--')."

    if not re.fullmatch(r"[a-z0-9-]+", norm) or not SLUG_ALLOWED_RE.fullmatch(norm):
        return (
            False,
            norm,
            "Subdomain can only contain lowercase letters (a-z), numbers (0-9), and hyphens (-).",
        )

    if norm.startswith(("pending-", "deleted-")):
        return False, norm, "This subdomain prefix is reserved by the system."

    if norm in RESERVED_SLUGS:
        return False, norm, "This address is reserved and cannot be used for a clinic."

    if norm in BLOCKED_BRAND_AND_ABUSE_SLUGS or any(sub in norm for sub in BLOCKED_SUBSTRINGS):
        return False, norm, "This address is restricted and unavailable."

    return True, norm, None


def is_slug_available(
    db: Session,
    raw_slug: str,
    exclude_tenant_id: Optional[uuid.UUID] = None,
    now: Optional[datetime] = None,
    settings_obj: Optional[Settings] = None,
) -> Tuple[bool, str, Optional[str]]:
    """
    Check format validity and database availability of `raw_slug`.
    Blocks active/suspended/pending `tenants.slug` and unexpired `tenant_domains`
    (`type IN ('primary', 'redirect', 'hold', 'custom')` where `expires_at IS NULL OR expires_at > now()`).
    Returns `(available, normalized_slug, reason)`.
    """
    valid, norm, err = validate_slug_format(raw_slug)
    if not valid:
        return False, norm, err

    cfg = settings_obj or get_settings()
    current_time = _utc_now(now)
    target_host = cfg.tenant_hostname(norm)

    # 1. Check tenants.slug (excluding deleted rows whose slug was archived)
    tenant_stmt = select(Tenant.id).where(
        Tenant.slug == norm,
        Tenant.status != "deleted",
    )
    if exclude_tenant_id is not None:
        tenant_stmt = tenant_stmt.where(Tenant.id != exclude_tenant_id)
    if db.scalar(tenant_stmt) is not None:
        return False, norm, "This clinic address is already taken."

    # 2. Check tenant_domains (primary, custom, or unexpired redirect/hold)
    domain_stmt = select(TenantDomain.id, TenantDomain.tenant_id, TenantDomain.type).where(
        TenantDomain.hostname == target_host,
        or_(
            TenantDomain.type.in_(("primary", "custom")),
            and_(
                TenantDomain.type.in_(("redirect", "hold")),
                TenantDomain.expires_at.isnot(None),
                TenantDomain.expires_at > current_time,
            ),
        ),
    )
    existing_dom = db.execute(domain_stmt).first()
    if existing_dom is not None:
        dom_id, dom_tenant_id, dom_type = existing_dom
        if (
            exclude_tenant_id is not None
            and dom_tenant_id == exclude_tenant_id
            and dom_type in ("primary", "redirect")
        ):
            return True, norm, None
        return False, norm, "This clinic address is currently reserved or in use."

    return True, norm, None


def purge_expired_domain_reservations_for_host(
    db: Session,
    hostname: str,
    now: Optional[datetime] = None,
) -> int:
    """
    Delete any expired `redirect` or `hold` rows in `tenant_domains` for `hostname`
    inside the caller's transaction right before claiming `hostname`.
    """
    current_time = _utc_now(now)
    norm_host = (hostname or "").strip().lower()
    rows = (
        db.query(TenantDomain)
        .filter(
            TenantDomain.hostname == norm_host,
            TenantDomain.type.in_(("redirect", "hold")),
            TenantDomain.expires_at.isnot(None),
            TenantDomain.expires_at <= current_time,
        )
        .all()
    )
    count = len(rows)
    for row in rows:
        db.delete(row)
    if count:
        db.flush()
    return count


def _extract_city_slug(location: Optional[str]) -> str:
    """Extract a clean primary city slug from a clinic location string (e.g. 'Pune, Maharashtra' -> 'pune')."""
    if not location:
        return ""
    parts = [slugify_label(part, max_len=16) for part in re.split(r"[,;/|]+", location)]
    parts = [p for p in parts if p]
    if not parts:
        return ""
    non_country = [p for p in parts if p not in {"india", "in", "bharat"}]
    return non_country[0] if non_country else parts[0]


def _compose_candidate(base: str, suffix: str = "") -> str:
    if not suffix:
        return base[:SLUG_MAX_LEN].rstrip("-")
    sep_suffix = f"-{suffix}"
    trimmed_base = base[: max(1, SLUG_MAX_LEN - len(sep_suffix))].rstrip("-")
    return f"{trimmed_base}{sep_suffix}"


def suggest_available_slugs(
    db: Session,
    clinic_name: Optional[str],
    location: Optional[str] = None,
    exclude_tenant_id: Optional[uuid.UUID] = None,
    count: int = 3,
    now: Optional[datetime] = None,
    settings_obj: Optional[Settings] = None,
) -> List[str]:
    """
    Auto-suggest up to `count` available slugs following D3 / AC #7:
      1. `clinic-name`
      2. `clinic-name-city` (when city present)
      3. `clinic-name-city-2`, `clinic-name-city-3`, ... (or `clinic-name-2`, `-3` if no city)
    """
    base = slugify_label(clinic_name, max_len=32)
    if len(base) < SLUG_MIN_LEN:
        base = slugify_label(f"{base or 'clinic'}-care", max_len=32)

    city = _extract_city_slug(location)

    candidates: List[str] = [base]
    if city and not base.endswith(f"-{city}") and base != city:
        city_base = _compose_candidate(base, city)
        candidates.append(city_base)
        for idx in range(2, 50):
            candidates.append(_compose_candidate(city_base, str(idx)))
    else:
        for idx in range(2, 50):
            candidates.append(_compose_candidate(base, str(idx)))

    available_list: List[str] = []
    seen: Set[str] = set()
    for cand in candidates:
        if cand in seen:
            continue
        seen.add(cand)
        ok, norm, _ = is_slug_available(
            db,
            cand,
            exclude_tenant_id=exclude_tenant_id,
            now=now,
            settings_obj=settings_obj,
        )
        if ok:
            available_list.append(norm)
            if len(available_list) >= count:
                break

    while len(available_list) < count:
        fallback = _compose_candidate(base or "clinic", uuid.uuid4().hex[:6])
        ok, norm, _ = is_slug_available(
            db,
            fallback,
            exclude_tenant_id=exclude_tenant_id,
            now=now,
            settings_obj=settings_obj,
        )
        if ok and norm not in available_list:
            available_list.append(norm)

    return available_list


def generate_provisional_pending_slug(email_or_name: Optional[str] = None) -> str:
    """
    Generate a unique provisional slug (`pending-...`) for newly registered un-onboarded owners.
    Preserves a readable hint from the owner's email/name while keeping the `pending-` prefix
    non-routable on subdomains until Clinic Setup activates the workspace.
    """
    local_hint = ""
    if email_or_name:
        raw = email_or_name.split("@", 1)[0]
        local_hint = slugify_label(raw, max_len=18)
    suffix = uuid.uuid4().hex[:8]
    if local_hint:
        return f"pending-{local_hint}-{suffix}"
    return f"pending-{suffix}"
