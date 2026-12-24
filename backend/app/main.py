import uuid
from contextlib import asynccontextmanager
from pathlib import Path
import time
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles
from slowapi.errors import RateLimitExceeded
from slowapi.middleware import SlowAPIMiddleware
import structlog

try:
    import sentry_sdk
except ImportError:
    sentry_sdk = None


from app.api.router import api_router
from app.core.config import get_settings
from app.core.exceptions import register_exception_handlers
from app.core.logging import setup_logging, get_logger
from app.core.rate_limit import (
    limiter,
    rate_limit_exceeded_handler,
    get_client_ip,
    parse_xff_hops,
)
from app.core.sentry import init_sentry

# Initialize structured logging and Sentry prior to app bootstrap
setup_logging()
init_sentry()

logger = get_logger("http")
_MODULE_SETTINGS = get_settings()
settings = _MODULE_SETTINGS

is_production = (settings.ENVIRONMENT or "").strip().lower() == "production"


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Lifespan context manager for startup and graceful shutdown."""
    active_settings = settings if settings is not _MODULE_SETTINGS else get_settings()
    env_lower = (active_settings.ENVIRONMENT or "").lower().strip()
    if env_lower in {"production", "staging"}:
        from app.core.database import engine
        from app.core.db_roles import verify_runtime_rls_role

        verify_runtime_rls_role(
            engine,
            allow_bypass=bool(getattr(active_settings, "ALLOW_BYPASSRLS_RUNTIME_ROLE", False)),
        )

    if env_lower == "production":
        if active_settings.STORAGE_BACKEND.lower() == "local":
            logger.warning(
                "production_local_storage_active",
                message="STORAGE_BACKEND is 'local' in production; uploaded files will not persist across ephemeral container restarts.",
            )
        if not active_settings.REDIS_URL or not active_settings.REDIS_URL.strip():
            logger.warning(
                "production_in_memory_cache_active",
                message="REDIS_URL is not configured; rate limiting and slot cache are isolated per worker process.",
            )
        if not active_settings.SENTRY_DSN or not active_settings.SENTRY_DSN.strip():
            logger.warning(
                "production_sentry_disabled",
                message="SENTRY_DSN is not configured in production; centralized error tracking is disabled.",
            )
    if env_lower in {"production", "staging"}:
        trusted_proxy_count = int(getattr(active_settings, "TRUSTED_PROXY_COUNT", 0) or 0)
        if trusted_proxy_count < 2:
            logger.warning(
                "production_low_trusted_proxy_count",
                trusted_proxy_count=trusted_proxy_count,
                environment=env_lower,
                message=(
                    "TRUSTED_PROXY_COUNT is below 2; in Browser -> Vercel Edge -> Railway deployments "
                    "multiple end users behind the same Edge PoP may share one rate-limit bucket."
                ),
            )
        if not (getattr(active_settings, "INTERNAL_MAINTENANCE_SECRET", "") or "").strip():
            logger.warning(
                "production_maintenance_secret_missing",
                environment=env_lower,
                message=(
                    "INTERNAL_MAINTENANCE_SECRET is not configured; scheduled internal maintenance "
                    "cleanup endpoints will reject requests."
                ),
            )
    try:
        from app.services.app_build_service import BUILDS_DIR, prune_old_build_artifacts
        if BUILDS_DIR.exists():
            prune_old_build_artifacts()
    except Exception as e:
        logger.warning("startup_apk_artifact_prune_failed", error=str(e))
    yield
    # Graceful shutdown: drain DB engine pool, close pooled HTTP clients, and flush Sentry telemetry
    logger.info("server_shutdown_starting", message="Draining database connection pool and flushing telemetry")
    try:
        from app.services.email_service import close_resend_http_client
        close_resend_http_client()
    except Exception as e:
        logger.warning("resend_http_client_close_failed", error=str(e))
    try:
        from app.core.security import close_google_http_session
        close_google_http_session()
    except Exception as e:
        logger.warning("google_http_session_close_failed", error=str(e))
    try:
        from app.core.database import engine
        engine.dispose()
    except Exception as e:
        logger.warning("db_engine_dispose_failed", error=str(e))
    try:
        if sentry_sdk and hasattr(sentry_sdk, "flush"):
            sentry_sdk.flush(timeout=2.0)
    except Exception:
        pass
    logger.info("server_shutdown_complete")


app = FastAPI(
    title=settings.APP_NAME,
    description="Backend API foundation for the Multi-Tenant Doctor Platform",
    version="0.1.0",
    docs_url=None if is_production else "/docs",
    redoc_url=None if is_production else "/redoc",
    openapi_url=None if is_production else "/openapi.json",
    lifespan=lifespan,
)

# Attach SlowAPI Limiter state, centralized exception handlers, and middleware
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, rate_limit_exceeded_handler)
register_exception_handlers(app)
app.add_middleware(SlowAPIMiddleware)
app.add_middleware(GZipMiddleware, minimum_size=500)

# CORS middleware configuration
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] if is_production else ["*"],
    allow_headers=["*"],
    expose_headers=["X-Total-Count", "X-Request-Id", "Content-Disposition"],
)


@app.middleware("http")
async def request_lifecycle_middleware(request: Request, call_next):
    """
    HTTP middleware managing:
    1. Request-ID correlation propagation (X-Request-Id header, structlog contextvars, Sentry tagging).
    2. Request logging with duration, status, and client IP.
    3. Security headers injection (X-Content-Type-Options, X-Frame-Options, HSTS, etc.).
    """
    request_id = request.headers.get("X-Request-Id") or uuid.uuid4().hex
    request.state.request_id = request_id
    structlog.contextvars.bind_contextvars(request_id=request_id)
    if sentry_sdk and hasattr(sentry_sdk, "set_tag"):
        sentry_sdk.set_tag("request_id", request_id)

    start_time = time.perf_counter()
    try:
        response = await call_next(request)
        duration_ms = round((time.perf_counter() - start_time) * 1000, 2)
        client_ip = get_client_ip(request)
        xff_hop_count = len(parse_xff_hops(request))

        log_data = {
            "request_id": request_id,
            "method": request.method,
            "path": request.url.path,
            "status_code": response.status_code,
            "duration_ms": duration_ms,
            "client_ip": client_ip,
            "xff_hop_count": xff_hop_count,
        }
        if hasattr(request.state, "actor_type"):
            log_data["actor_type"] = request.state.actor_type
            log_data["actor_id"] = request.state.actor_id
            log_data["actor_role"] = request.state.actor_role
            log_data["tenant_doctor_id"] = request.state.tenant_doctor_id

        if response.status_code >= 500:
            logger.error("http_request_server_error", **log_data)
        elif response.status_code >= 400:
            logger.warning("http_request_client_error", **log_data)
        else:
            logger.info("http_request_success", **log_data)

        # Standard production security and correlation headers
        response.headers["X-Request-Id"] = request_id
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["X-XSS-Protection"] = "1; mode=block"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        if is_production or request.url.scheme == "https":
            response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"

        return response
    except Exception as exc:
        duration_ms = round((time.perf_counter() - start_time) * 1000, 2)
        client_ip = get_client_ip(request)
        xff_hop_count = len(parse_xff_hops(request))
        logger.error(
            "http_request_unhandled_exception",
            request_id=request_id,
            method=request.method,
            path=request.url.path,
            duration_ms=duration_ms,
            client_ip=client_ip,
            xff_hop_count=xff_hop_count,
            error=str(exc),
            exc_info=True,
        )
        raise exc
    finally:
        structlog.contextvars.clear_contextvars()



@app.get("/health", tags=["Health"], summary="Root Health Check")
def root_health():
    """Root health check endpoint."""
    return {"status": "healthy"}


# Mount versioned API routes
app.include_router(api_router)

# Mount local uploads directory for file serving
uploads_path = Path(settings.STORAGE_LOCAL_DIR).resolve()
uploads_path.mkdir(parents=True, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=str(uploads_path)), name="uploads")

