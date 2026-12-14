import hashlib
import hmac
import re
import secrets
import threading
import time
import uuid
from datetime import datetime, timezone, timedelta
from typing import Optional, Dict, Any, Tuple, Union, NamedTuple
import jwt
import requests
from cachetools import TTLCache
from google.oauth2 import id_token
from google.auth.transport import requests as google_requests
from passlib.context import CryptContext
from requests.adapters import HTTPAdapter
from app.core.config import get_settings

settings = get_settings()

_GOOGLE_HTTP_TIMEOUT_SECONDS = 5.0
_google_certs_cache: TTLCache = TTLCache(maxsize=4, ttl=300)
_google_certs_lock = threading.RLock()
_google_session_lock = threading.Lock()
_google_session: Optional[requests.Session] = None
_google_request: Optional["_PooledGoogleRequest"] = None


class _CachedGoogleResponse:
    """Lightweight cached HTTP response compatible with google.auth.transport.Response."""

    def __init__(self, status_code: int, headers: Dict[str, str], data: bytes) -> None:
        self.status = status_code
        self.headers = headers
        self.data = data


class _PooledGoogleRequest(google_requests.Request):
    """Thread-safe pooled google.auth Request enforcing bounded timeouts and TTL cert caching."""

    def __call__(
        self,
        url: str,
        method: str = "GET",
        body: Optional[bytes] = None,
        headers: Optional[Dict[str, str]] = None,
        timeout: Optional[float] = _GOOGLE_HTTP_TIMEOUT_SECONDS,
        **kwargs: Any,
    ) -> Any:
        effective_timeout = (
            float(timeout)
            if isinstance(timeout, (int, float)) and 0 < timeout <= _GOOGLE_HTTP_TIMEOUT_SECONDS
            else _GOOGLE_HTTP_TIMEOUT_SECONDS
        )

        is_cacheable_get = method.upper() == "GET" and body is None
        if is_cacheable_get:
            with _google_certs_lock:
                cached = _google_certs_cache.get(url)
            if cached is not None:
                status_code, cached_headers, data = cached
                return _CachedGoogleResponse(status_code, dict(cached_headers), data)

        response = super().__call__(
            url,
            method=method,
            body=body,
            headers=headers,
            timeout=effective_timeout,
            **kwargs,
        )

        if is_cacheable_get and getattr(response, "status", None) == 200:
            with _google_certs_lock:
                _google_certs_cache[url] = (
                    response.status,
                    dict(getattr(response, "headers", {}) or {}),
                    response.data,
                )

        return response


def _build_pooled_google_session() -> requests.Session:
    session = requests.Session()
    adapter = HTTPAdapter(pool_connections=10, pool_maxsize=20)
    session.mount("https://", adapter)
    session.mount("http://", adapter)
    return session


def _get_google_session() -> requests.Session:
    """Return the module-level thread-safe pooled requests.Session for Google OAuth."""
    global _google_session
    with _google_session_lock:
        if _google_session is None:
            _google_session = _build_pooled_google_session()
        return _google_session


def _get_google_request() -> _PooledGoogleRequest:
    """Return the shared _PooledGoogleRequest backed by the pooled requests.Session."""
    global _google_session, _google_request
    with _google_session_lock:
        session = _google_session
        if session is None:
            session = _build_pooled_google_session()
            _google_session = session
        if _google_request is None or _google_request.session is not session:
            _google_request = _PooledGoogleRequest(session=session)
        return _google_request


def clear_google_certs_cache() -> None:
    """Invalidate cached Google JWKS/x509 certificates (e.g., on key rotation)."""
    with _google_certs_lock:
        _google_certs_cache.clear()


def close_google_http_session() -> None:
    """Close the pooled Google OAuth requests.Session and clear cached certs on shutdown."""
    global _google_session, _google_request
    with _google_session_lock:
        if _google_session is not None:
            try:
                _google_session.close()
            finally:
                _google_session = None
                _google_request = None
    clear_google_certs_cache()

# Bcrypt context for all new password hashing
pwd_context = CryptContext(
    schemes=["bcrypt"],
    deprecated="auto",
    bcrypt__rounds=settings.BCRYPT_ROUNDS,
)

# Pre-computed bcrypt hash on startup for constant-time comparison when email is not found
DUMMY_BCRYPT_HASH: str = pwd_context.hash("dummy_constant_time_timing_mitigation_secret")


def hash_password(password: str) -> str:
    """Hash a plaintext password using bcrypt."""
    return pwd_context.hash(password)


def _verify_legacy_pbkdf2(plain_password: str, hashed_password: str) -> bool:
    """Verify a password against a legacy PBKDF2-HMAC-SHA256 hash (format: <hex_salt>$<hex_hash>)."""
    try:
        salt, stored_hash = hashed_password.split("$", 1)
        key = hashlib.pbkdf2_hmac(
            "sha256",
            plain_password.encode("utf-8"),
            bytes.fromhex(salt),
            100000,
        )
        return secrets.compare_digest(key.hex(), stored_hash)
    except Exception:
        return False


def _is_bcrypt_hash(hashed_password: str) -> bool:
    """Check if a hash is a bcrypt hash (starts with $2b$ or $2a$)."""
    return hashed_password.startswith(("$2b$", "$2a$"))


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify a plaintext password against its stored hash (bcrypt or legacy PBKDF2)."""
    if not hashed_password:
        return False
    if _is_bcrypt_hash(hashed_password):
        return pwd_context.verify(plain_password, hashed_password)
    # Fall back to legacy PBKDF2 for pre-migration hashes
    if "$" in hashed_password:
        return _verify_legacy_pbkdf2(plain_password, hashed_password)
    return False


def needs_rehash(hashed_password: str) -> bool:
    """Return True if the stored hash should be re-hashed to bcrypt (i.e. it's a legacy PBKDF2 hash)."""
    if not hashed_password:
        return False
    if not _is_bcrypt_hash(hashed_password):
        return True
    return pwd_context.needs_update(hashed_password)


def verify_google_token(credential: str) -> Dict[str, Any]:
    """
    Verify a Google ID Token (credential) and return user payload.
    Supports mock tokens only when ALLOW_MOCK_AUTH is enabled.
    """
    # Mock token support strictly controlled by explicit flag
    if settings.ALLOW_MOCK_AUTH and credential.startswith("mock-google-token:"):
        # Format: mock-google-token:email:name:provider_id:avatar_url
        parts = credential.split(":", 4)
        email = parts[1] if len(parts) > 1 else "doctor@example.com"
        name = parts[2] if len(parts) > 2 else "Dr. Test Doctor"
        sub = parts[3] if len(parts) > 3 else "mock-google-sub-12345"
        picture = parts[4] if len(parts) > 4 else None
        return {
            "email": email,
            "name": name,
            "sub": sub,
            "picture": picture,
            "email_verified": True,
        }

    # Official Google ID Token verification using pooled session and TTL-cached JWKS certs
    request = _get_google_request()
    audience = settings.GOOGLE_CLIENT_ID if settings.GOOGLE_CLIENT_ID else None

    try:
        id_info = id_token.verify_oauth2_token(credential, request, audience=audience)
    except Exception as exc:
        err_msg = str(exc).lower()
        if any(
            marker in err_msg
            for marker in ("signing key", "key id", "could not find certificate")
        ):
            # Force-refresh cached certs once in case Google rotated JWKS keys
            clear_google_certs_cache()
            id_info = id_token.verify_oauth2_token(credential, request, audience=audience)
        else:
            raise

    if id_info.get("iss") not in ["accounts.google.com", "https://accounts.google.com"]:
        raise ValueError("Invalid token issuer")

    return id_info


class VerificationTokenPair(NamedTuple):
    otp: str
    token: str


def generate_verification_token() -> VerificationTokenPair:
    """
    Generate a cryptographically secure 6-digit OTP and a high-entropy URL-safe token.
    Returns a VerificationTokenPair(otp, token).
    """
    otp = f"{secrets.randbelow(1_000_000):06d}"
    token = secrets.token_urlsafe(32)
    return VerificationTokenPair(otp=otp, token=token)


def hash_token(raw_token: str) -> str:
    """
    Compute SHA-256 hex digest of a raw token or OTP for secure database storage.
    Plaintext tokens and OTPs must never be stored in the database.
    """
    if not isinstance(raw_token, str):
        raise ValueError("Token must be a string")
    return hashlib.sha256(raw_token.strip().encode("utf-8")).hexdigest()


def verify_token_hash(raw_token: str, stored_hash: str) -> bool:
    """
    Verify a raw token or OTP against its stored SHA-256 hash using constant-time comparison.
    """
    if not raw_token or not stored_hash:
        return False
    computed_hash = hash_token(raw_token)
    return secrets.compare_digest(computed_hash, stored_hash)


def create_access_token(
    subject: str,
    expires_delta: Optional[timedelta] = None,
    token_version: Optional[int] = None,
    tenant_id: Optional[Union[uuid.UUID, str]] = None,
    scope: Optional[str] = None,
    claims: Optional[Dict[str, Any]] = None,
) -> str:
    """Create a signed JWT access token for a doctor or staff member."""
    if expires_delta:
        expire = datetime.now(timezone.utc) + expires_delta
    else:
        expire = datetime.now(timezone.utc) + timedelta(
            minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES
        )

    to_encode: Dict[str, Any] = {
        "sub": str(subject),
        "exp": expire,
        "iat": datetime.now(timezone.utc),
        "jti": str(uuid.uuid4()),
        "type": "access",
    }

    if token_version is not None:
        to_encode["token_version"] = int(token_version)
    elif not (claims and "staff_id" in claims):
        to_encode["token_version"] = 1

    if tenant_id is not None:
        to_encode["tenant_id"] = str(tenant_id)

    if scope is not None:
        to_encode["scope"] = str(scope)

    if claims:
        to_encode.update(claims)

    encoded_jwt = jwt.encode(
        to_encode,
        settings.JWT_SECRET_KEY,
        algorithm=settings.JWT_ALGORITHM,
    )
    return encoded_jwt


def decode_access_token(token: str) -> Dict[str, Any]:
    """Decode and validate a platform JWT access token."""
    payload = jwt.decode(
        token,
        settings.JWT_SECRET_KEY,
        algorithms=[settings.JWT_ALGORITHM],
    )
    return payload


def generate_refresh_token() -> str:
    """Generate a high-entropy opaque refresh token for HttpOnly cookie storage."""
    return secrets.token_urlsafe(48)


def hash_refresh_token(raw_token: str) -> str:
    """Return the SHA-256 hex digest of an opaque refresh token."""
    return hash_token(raw_token)


def set_auth_cookies(
    response: Any,
    access_token: str,
    refresh_token: Optional[str] = None,
    settings_obj: Optional[Any] = None,
) -> None:
    """
    Set host-only HttpOnly access and optional refresh cookies on a FastAPI/Starlette response.
    Applies `__Host-` prefix when `is_cookie_secure` is True (requiring `Path=/` and no `Domain`).
    """
    cfg = settings_obj or get_settings()
    raw_domain = (cfg.COOKIE_DOMAIN or "").strip() or None
    secure = cfg.is_cookie_secure
    access_key = cfg.access_cookie_name
    refresh_key = cfg.refresh_cookie_name
    # RFC 6265bis __Host- cookies MUST NOT include a Domain attribute and MUST use Path=/
    cookie_domain = None if access_key.startswith("__Host-") else raw_domain
    samesite = cfg.COOKIE_SAMESITE

    response.set_cookie(
        key=access_key,
        value=access_token,
        max_age=int(cfg.COOKIE_ACCESS_TOKEN_EXPIRE_MINUTES) * 60,
        path="/",
        domain=cookie_domain,
        secure=secure,
        httponly=True,
        samesite=samesite,
    )
    if refresh_token:
        response.set_cookie(
            key=refresh_key,
            value=refresh_token,
            max_age=int(cfg.REFRESH_TOKEN_EXPIRE_DAYS) * 86400,
            path="/",
            domain=cookie_domain,
            secure=secure,
            httponly=True,
            samesite=samesite,
        )


def clear_auth_cookies(
    response: Any,
    settings_obj: Optional[Any] = None,
) -> None:
    """Clear host-only HttpOnly access and refresh cookies on logout or invalidation."""
    cfg = settings_obj or get_settings()
    raw_domain = (cfg.COOKIE_DOMAIN or "").strip() or None
    secure = cfg.is_cookie_secure
    access_key = cfg.access_cookie_name
    refresh_key = cfg.refresh_cookie_name
    cookie_domain = None if access_key.startswith("__Host-") else raw_domain
    samesite = cfg.COOKIE_SAMESITE

    response.delete_cookie(
        key=access_key,
        path="/",
        domain=cookie_domain,
        secure=secure,
        httponly=True,
        samesite=samesite,
    )
    response.delete_cookie(
        key=refresh_key,
        path="/",
        domain=cookie_domain,
        secure=secure,
        httponly=True,
        samesite=samesite,
    )


_SIX_DIGIT_CODE_RE = re.compile(r"[0-9]{6}")


def _now() -> float:
    """Return current Unix epoch seconds (isolated for deterministic testing)."""
    return time.time()


def generate_staff_reset_code(
    staff_id: Union[uuid.UUID, str],
    token_version: int,
    window: int,
) -> str:
    """Compute a deterministic 6-digit HMAC-SHA256 code scoped to staff, version, and time window."""
    key = settings.JWT_SECRET_KEY.encode("utf-8")
    message = f"staff-reset:{staff_id}:{token_version}:{window}".encode("utf-8")
    digest = hmac.new(key, message, hashlib.sha256).digest()
    return str(int.from_bytes(digest, "big") % 1_000_000).zfill(6)


def current_reset_code(staff: Any) -> Tuple[str, int]:
    """Return the active 6-digit reset code and its Unix epoch expiry timestamp."""
    step = settings.STAFF_RESET_CODE_STEP_SECONDS
    window = int(_now() // step)
    expires_at = (window + 1) * step
    code = generate_staff_reset_code(staff.id, staff.token_version, window)
    return code, expires_at


def verify_staff_reset_code(staff: Any, code: str) -> bool:
    """Verify a 6-digit reset code in constant time against the current and previous windows."""
    if not isinstance(code, str) or not _SIX_DIGIT_CODE_RE.fullmatch(code):
        return False
    step = settings.STAFF_RESET_CODE_STEP_SECONDS
    window = int(_now() // step)
    expected_current = generate_staff_reset_code(staff.id, staff.token_version, window)
    expected_prev = generate_staff_reset_code(staff.id, staff.token_version, window - 1)
    matches_current = hmac.compare_digest(code, expected_current)
    matches_prev = hmac.compare_digest(code, expected_prev)
    return matches_current or matches_prev
