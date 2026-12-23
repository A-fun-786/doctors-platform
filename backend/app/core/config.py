from functools import lru_cache
from pathlib import Path
from typing import List, Optional, Union
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def is_local_hostname(host: str) -> bool:
    """Return True only for localhost, 127.0.0.1, *.localhost, or *.nip.io (ignoring :port)."""
    hostname = (host or "").strip().lower().split(":", 1)[0].rstrip(".")
    if not hostname:
        return False
    return (
        hostname in {"localhost", "127.0.0.1"}
        or hostname.endswith(".localhost")
        or hostname.endswith(".nip.io")
    )


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "backend/.env"),
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # Brand Configuration (Single Source of Truth)
    BRAND_NAME: str = "GoSmartClinic"

    @property
    def BRAND_SLUG(self) -> str:
        import re
        return re.sub(r"[^a-z0-9]", "", self.BRAND_NAME.lower())

    @property
    def BRAND_PACKAGE_PREFIX(self) -> str:
        return f"com.{self.BRAND_SLUG}"

    APP_NAME: str = "GoSmartClinic API"
    ENVIRONMENT: str = "development"
    CLINIC_TIMEZONE: str = "Asia/Kolkata"
    DATABASE_URL: str = (
        "postgresql+psycopg://postgres:postgres@localhost:5432/doctor_platform"
    )
    MIGRATION_DATABASE_URL: Optional[str] = None
    RUN_MIGRATIONS_ON_STARTUP: bool = False
    ALLOW_BYPASSRLS_RUNTIME_ROLE: bool = False
    DB_POOL_SIZE: int = 3
    DB_MAX_OVERFLOW: int = 5
    DB_POOL_TIMEOUT: int = 10
    DB_CONNECT_TIMEOUT: int = 5
    CORS_ORIGINS: Union[List[str], str] = "http://localhost:3000"

    # Authentication & Security
    ALLOW_MOCK_AUTH: bool = False
    GOOGLE_CLIENT_ID: str = ""
    # Preserving default key prevents invalidating existing user sessions on deployments lacking an explicit .env override.
    # In production, ALWAYS override JWT_SECRET_KEY via your .env file.
    # Never commit a real secret here — generate with: openssl rand -hex 32
    JWT_SECRET_KEY: str = "docspace-super-secret-jwt-key-minimum-32-chars-for-hs256"
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 1440
    COOKIE_ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7
    ACCESS_COOKIE_NAME: str = "access_token"
    REFRESH_COOKIE_NAME: str = "refresh_token"
    COOKIE_SECURE: Optional[bool] = None
    COOKIE_SAMESITE: str = "lax"
    COOKIE_DOMAIN: Optional[str] = None
    BCRYPT_ROUNDS: int = 12

    # Rate Limiting & Proxy Trust (SlowAPI)
    RATE_LIMIT_GLOBAL: str = "100/minute"
    RATE_LIMIT_AUTH: str = "5/minute"
    RATE_LIMIT_AUTH_GOOGLE: str = "10/minute"
    RATE_LIMIT_AUTH_REFRESH: str = "30/minute"
    RATE_LIMIT_SCHEDULE: str = "30/minute"
    RATE_LIMIT_APPOINTMENT: str = "20/minute"
    RATE_LIMIT_STAFF_RESET: str = "5/minute"
    TRUSTED_PROXY_COUNT: int = 0
    REDIS_URL: str = ""

    # Staff Password Reset Codes & Login Lockout
    STAFF_RESET_CODE_STEP_SECONDS: int = 300
    STAFF_RESET_MAX_FAILS: str = "5/15 minutes"
    STAFF_LOGIN_MAX_FAILS: str = "5/15 minutes"

    # Idempotency
    IDEMPOTENCY_TTL_SECONDS: int = 86400

    # Observability & Monitoring (Sentry & Structlog)
    SENTRY_DSN: str = ""
    SENTRY_TRACES_SAMPLE_RATE: float = 0.1
    SENTRY_PROFILES_SAMPLE_RATE: float = 0.1
    LOG_LEVEL: str = "INFO"
    LOG_FORMAT: str = "json"  # "json" for structured production logs, "console" for dev

    # Cloud Storage (Cloudflare R2 / S3-compatible / Local fallback)
    STORAGE_BACKEND: str = "local"  # "local" or "s3"
    STORAGE_LOCAL_DIR: str = "uploads"
    S3_BUCKET_NAME: str = ""
    S3_ENDPOINT_URL: str = ""  # e.g. https://<account_id>.r2.cloudflarestorage.com
    S3_ACCESS_KEY_ID: str = ""
    S3_SECRET_ACCESS_KEY: str = ""
    S3_REGION_NAME: str = "auto"
    S3_PUBLIC_CUSTOM_DOMAIN: str = ""  # e.g. https://uploads.yourdomain.com

    # Isolated Private EMR Storage (never served via /uploads or S3_PUBLIC_CUSTOM_DOMAIN)
    PRIVATE_STORAGE_BACKEND: str = ""  # "" inherits STORAGE_BACKEND; when set must be "local" or "s3"
    PRIVATE_STORAGE_LOCAL_DIR: str = "private_emr_storage"
    EMR_S3_BUCKET: str = ""
    EMR_PRESIGNED_URL_TTL_SECONDS: int = 300

    # Email Delivery Service
    EMAIL_BACKEND: str = "console"  # "console", "memory", "smtp", "resend", "ses"
    SMTP_HOST: str = "localhost"
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_TLS: bool = True
    SMTP_SSL: bool = False
    RESEND_API_KEY: str = ""
    AWS_SES_REGION: str = "us-east-1"
    EMAIL_FROM: str = "noreply@gosmartclinic.com"
    EMAIL_FROM_NAME: str = "GoSmartClinic"
    EMAIL_VERIFICATION_EXPIRE_MINUTES: int = 15
    PASSWORD_RESET_EXPIRE_MINUTES: int = 30
    REQUIRE_EMAIL_VERIFICATION: bool = False
    RATE_LIMIT_RESEND_VERIFICATION: str = "3/minute"
    RATE_LIMIT_PASSWORD_RESET: str = "3/minute"
    FRONTEND_URL: str = "http://localhost:3000"
    FRONTEND_REVALIDATE_URL: str = ""
    REVALIDATE_URL: str = ""
    REVALIDATE_SECRET: str = ""

    # Multi-Tenant Subdomain & Edge Proxy Configuration
    TENANT_BASE_DOMAIN: str = ""
    PROXY_SHARED_SECRET: str = ""
    INTERNAL_MAINTENANCE_SECRET: str = ""

    # Feature Flags (Safe Production Boundaries)
    ENABLE_EXPERIMENTAL_CLINICAL_SERVICES: bool = False
    ENABLE_ANDROID_APK_BUILDS: bool = False
    MAX_CONCURRENT_APK_BUILDS: int = 1
    APK_BUILD_MODE: str = "local"  # "local", "webhook", or "disabled"
    APK_BUILD_WEBHOOK_URL: str = ""
    APK_BUILD_WEBHOOK_SECRET: str = ""

    @property
    def is_cookie_secure(self) -> bool:
        if self.COOKIE_SECURE is not None:
            return bool(self.COOKIE_SECURE)
        return (self.ENVIRONMENT or "").strip().lower() in {"production", "staging"}

    @property
    def access_cookie_name(self) -> str:
        base = (self.ACCESS_COOKIE_NAME or "access_token").strip()
        bare = base[len("__Host-"):] if base.startswith("__Host-") else base
        return f"__Host-{bare}" if self.is_cookie_secure else bare

    @property
    def refresh_cookie_name(self) -> str:
        base = (self.REFRESH_COOKIE_NAME or "refresh_token").strip()
        bare = base[len("__Host-"):] if base.startswith("__Host-") else base
        return f"__Host-{bare}" if self.is_cookie_secure else bare

    @property
    def effective_revalidate_url(self) -> str:
        explicit = (self.REVALIDATE_URL or self.FRONTEND_REVALIDATE_URL or "").strip()
        if explicit:
            return explicit
        base = (self.FRONTEND_URL or "").strip().rstrip("/")
        return f"{base}/api/revalidate" if base else ""

    def tenant_hostname(self, slug: str) -> str:
        clean_slug = (slug or "").strip().lower()
        base_dom = (self.TENANT_BASE_DOMAIN or "localhost:3000").strip().lower()
        return f"{clean_slug}.{base_dom}"

    def tenant_base_url(self, slug: str) -> str:
        host = self.tenant_hostname(slug)
        base_dom = (self.TENANT_BASE_DOMAIN or "localhost:3000").strip().lower()
        scheme = "http" if (is_local_hostname(base_dom) and not self.is_cookie_secure) else "https"
        return f"{scheme}://{host}"

    @field_validator("COOKIE_SAMESITE", mode="after")
    @classmethod
    def validate_cookie_samesite(cls, v: str) -> str:
        val = (v or "lax").lower().strip()
        if val not in {"lax", "strict", "none"}:
            raise ValueError("COOKIE_SAMESITE must be one of 'lax', 'strict', or 'none'.")
        return val

    @field_validator("MAX_CONCURRENT_APK_BUILDS", mode="after")
    @classmethod
    def validate_max_concurrent_apk_builds(cls, v: int) -> int:
        if int(v) < 1:
            raise ValueError("MAX_CONCURRENT_APK_BUILDS must be at least 1.")
        return int(v)

    @field_validator("APK_BUILD_MODE", mode="after")
    @classmethod
    def validate_apk_build_mode(cls, v: str) -> str:
        mode = (v or "").lower().strip()
        allowed = {"local", "webhook", "disabled"}
        if mode not in allowed:
            raise ValueError(
                f"Invalid APK_BUILD_MODE '{v}'. Supported modes are: {', '.join(sorted(allowed))}."
            )
        return mode

    @field_validator("CLINIC_TIMEZONE", mode="after")
    @classmethod
    def validate_clinic_timezone(cls, v: str) -> str:
        tz_name = (v or "").strip()
        try:
            ZoneInfo(tz_name)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ValueError(f"Invalid CLINIC_TIMEZONE '{v}'. Must be a valid IANA timezone.") from exc
        return tz_name

    @field_validator("SENTRY_TRACES_SAMPLE_RATE", "SENTRY_PROFILES_SAMPLE_RATE", mode="after")
    @classmethod
    def validate_sentry_sample_rate(cls, v: float) -> float:
        if not (0.0 <= float(v) <= 1.0):
            raise ValueError("Sentry sample rates must be between 0.0 and 1.0.")
        return float(v)

    @field_validator("CORS_ORIGINS", mode="after")
    @classmethod
    def assemble_cors_origins(cls, v: Union[str, List[str]]) -> List[str]:
        if isinstance(v, str):
            return [origin.strip() for origin in v.split(",") if origin.strip()]
        return v

    @model_validator(mode="after")
    def validate_production_settings(self) -> "Settings":
        env_lower = (self.ENVIRONMENT or "").strip().lower()
        email_backend = self.EMAIL_BACKEND.lower().strip()
        all_backends = {"console", "memory", "smtp", "resend", "ses"}
        if email_backend not in all_backends:
            raise ValueError(
                f"Unknown EMAIL_BACKEND '{self.EMAIL_BACKEND}'. "
                f"Supported backends are: {', '.join(sorted(all_backends))}."
            )
        if email_backend == "resend" and (not self.RESEND_API_KEY or not self.RESEND_API_KEY.strip()):
            raise ValueError("RESEND_API_KEY must be set when EMAIL_BACKEND is 'resend'.")

        if env_lower == "production":
            if self.ALLOW_MOCK_AUTH:
                raise ValueError("ALLOW_MOCK_AUTH must be False in production.")
            insecure_keys = {
                "",
                "docspace-super-secret-jwt-key-minimum-32-chars-for-hs256",
                "gosmartclinic-super-secret-jwt-key-minimum-32-chars-for-hs256",
                "replace-with-secure-secret-minimum-32-chars-long",
            }
            if not self.JWT_SECRET_KEY or self.JWT_SECRET_KEY in insecure_keys or len(self.JWT_SECRET_KEY) < 32:
                raise ValueError("A secure JWT_SECRET_KEY (>= 32 chars) must be set in production.")
            if not self.GOOGLE_CLIENT_ID or not self.GOOGLE_CLIENT_ID.strip():
                raise ValueError("GOOGLE_CLIENT_ID must be set in production.")

        migration_db_url = (self.MIGRATION_DATABASE_URL or "").strip()
        self.MIGRATION_DATABASE_URL = migration_db_url or None

        if env_lower in {"production", "staging"}:
            from app.core.db_roles import extract_db_username, validate_postgres_url

            self.DATABASE_URL = validate_postgres_url(
                self.DATABASE_URL, field_name="DATABASE_URL"
            )
            if migration_db_url:
                migration_db_url = validate_postgres_url(
                    migration_db_url, field_name="MIGRATION_DATABASE_URL"
                )
                self.MIGRATION_DATABASE_URL = migration_db_url
            if self.RUN_MIGRATIONS_ON_STARTUP:
                if not migration_db_url:
                    raise ValueError(
                        "MIGRATION_DATABASE_URL must be set when RUN_MIGRATIONS_ON_STARTUP is True in production or staging."
                    )
                runtime_user = extract_db_username(self.DATABASE_URL)
                migration_user = extract_db_username(migration_db_url)
                if not runtime_user or not migration_user:
                    raise ValueError(
                        "DATABASE_URL and MIGRATION_DATABASE_URL must include explicit database usernames "
                        "when RUN_MIGRATIONS_ON_STARTUP is True in production or staging."
                    )
                if runtime_user == migration_user:
                    raise ValueError(
                        "MIGRATION_DATABASE_URL must use a distinct migration/owner database role from "
                        "runtime DATABASE_URL when RUN_MIGRATIONS_ON_STARTUP is True in production or staging."
                    )

        if env_lower == "production":
            if not self.CORS_ORIGINS:
                raise ValueError("CORS_ORIGINS must not be empty in production.")
            if "*" in self.CORS_ORIGINS:
                raise ValueError("CORS_ORIGINS cannot contain wildcard '*' in production.")
            for origin in self.CORS_ORIGINS:
                if not (origin.startswith("http://") or origin.startswith("https://")):
                    raise ValueError(f"Invalid CORS origin '{origin}'. Origins must start with http:// or https://")

            if email_backend in {"console", "memory"}:
                raise ValueError(
                    f"EMAIL_BACKEND '{self.EMAIL_BACKEND}' is not permitted in production. "
                    "A live delivery provider ('resend', 'smtp', or 'ses') must be configured."
                )
            if email_backend == "resend" and (not self.RESEND_API_KEY or not self.RESEND_API_KEY.strip()):
                raise ValueError("RESEND_API_KEY must be set when EMAIL_BACKEND is 'resend' in production.")
            if email_backend == "smtp" and (
                not self.SMTP_HOST or self.SMTP_HOST.strip().lower() in {"", "localhost", "127.0.0.1"}
            ):
                raise ValueError("A non-local SMTP_HOST must be configured when EMAIL_BACKEND is 'smtp' in production.")

            frontend_url = (self.FRONTEND_URL or "").strip()
            if not frontend_url.startswith(("https://", "http://")):
                raise ValueError("FRONTEND_URL must start with https:// or http:// in production.")
            if "FRONTEND_URL" in self.model_fields_set and (
                "localhost" in frontend_url.lower() or "127.0.0.1" in frontend_url.lower()
            ):
                raise ValueError("FRONTEND_URL cannot point to localhost or 127.0.0.1 in production.")
            if "FRONTEND_URL" not in self.model_fields_set and (
                "localhost" in frontend_url.lower() or "127.0.0.1" in frontend_url.lower()
            ):
                non_local_origins = [
                    o for o in self.CORS_ORIGINS
                    if "localhost" not in o.lower() and "127.0.0.1" not in o.lower()
                ]
                if non_local_origins:
                    self.FRONTEND_URL = non_local_origins[0]

            if "REQUIRE_EMAIL_VERIFICATION" not in self.model_fields_set:
                self.REQUIRE_EMAIL_VERIFICATION = True

            sender = self.EMAIL_FROM.strip() if self.EMAIL_FROM else ""
            from email.utils import parseaddr
            _, parsed_addr = parseaddr(sender)
            addr_to_check = parsed_addr or sender
            if (
                not addr_to_check
                or "@" not in addr_to_check
                or addr_to_check.startswith("@")
                or addr_to_check.endswith("@")
                or "." not in addr_to_check.split("@")[-1]
            ):
                raise ValueError(
                    f"Invalid or missing sender address EMAIL_FROM '{self.EMAIL_FROM}' for provider '{email_backend}' in production."
                )

        if self.STORAGE_BACKEND.lower() == "s3":
            if not self.S3_BUCKET_NAME or not self.S3_BUCKET_NAME.strip():
                raise ValueError("S3_BUCKET_NAME must be set when STORAGE_BACKEND is 's3'.")
            if not self.S3_ACCESS_KEY_ID or not self.S3_SECRET_ACCESS_KEY:
                raise ValueError("S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY must be set when STORAGE_BACKEND is 's3'.")

        private_backend = (self.PRIVATE_STORAGE_BACKEND or "").strip().lower()
        if private_backend and private_backend not in {"local", "s3"}:
            raise ValueError(
                f"PRIVATE_STORAGE_BACKEND must be 'local' or 's3' when set, got '{self.PRIVATE_STORAGE_BACKEND}'."
            )
        self.PRIVATE_STORAGE_BACKEND = private_backend

        if not (30 <= self.EMR_PRESIGNED_URL_TTL_SECONDS <= 300):
            raise ValueError(
                "EMR_PRESIGNED_URL_TTL_SECONDS must be between 30 and 300 seconds."
            )

        effective_private_backend = private_backend or self.STORAGE_BACKEND.lower()
        private_local_raw = (self.PRIVATE_STORAGE_LOCAL_DIR or "").strip()
        public_local_raw = (self.STORAGE_LOCAL_DIR or "").strip()

        if effective_private_backend == "local" and not private_local_raw:
            raise ValueError(
                "PRIVATE_STORAGE_LOCAL_DIR must not be blank when private storage backend is 'local'."
            )

        if private_local_raw and public_local_raw:
            public_dir = Path(public_local_raw).resolve()
            private_dir = Path(private_local_raw).resolve()
            if (
                private_dir == public_dir
                or private_dir.is_relative_to(public_dir)
                or public_dir.is_relative_to(private_dir)
            ):
                raise ValueError(
                    "PRIVATE_STORAGE_LOCAL_DIR must not equal, nest inside, or contain STORAGE_LOCAL_DIR."
                )

        emr_bucket = (self.EMR_S3_BUCKET or "").strip()
        public_bucket = (self.S3_BUCKET_NAME or "").strip()
        if emr_bucket and public_bucket and emr_bucket == public_bucket:
            raise ValueError("EMR_S3_BUCKET must not equal S3_BUCKET_NAME.")

        if private_backend == "s3":
            if not emr_bucket:
                raise ValueError("EMR_S3_BUCKET must be set when PRIVATE_STORAGE_BACKEND is 's3'.")
            if not self.S3_ACCESS_KEY_ID or not self.S3_SECRET_ACCESS_KEY:
                raise ValueError(
                    "S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY must be set when PRIVATE_STORAGE_BACKEND is 's3'."
                )

        if self.APK_BUILD_WEBHOOK_URL and not self.APK_BUILD_WEBHOOK_URL.strip().startswith(("http://", "https://")):
            raise ValueError("APK_BUILD_WEBHOOK_URL must start with http:// or https://.")

        if env_lower == "production" and self.ENABLE_ANDROID_APK_BUILDS:
            if self.APK_BUILD_MODE != "webhook":
                raise ValueError(
                    "When ENABLE_ANDROID_APK_BUILDS is True in production, APK_BUILD_MODE must be 'webhook' "
                    "(local in-process Gradle builds are not permitted in production)."
                )
            if not self.APK_BUILD_WEBHOOK_URL or not self.APK_BUILD_WEBHOOK_URL.strip():
                raise ValueError(
                    "APK_BUILD_WEBHOOK_URL must be set when ENABLE_ANDROID_APK_BUILDS is True "
                    "and APK_BUILD_MODE is 'webhook' in production."
                )
            if not self.APK_BUILD_WEBHOOK_SECRET or not self.APK_BUILD_WEBHOOK_SECRET.strip():
                raise ValueError(
                    "APK_BUILD_WEBHOOK_SECRET must be set when ENABLE_ANDROID_APK_BUILDS is True "
                    "and APK_BUILD_MODE is 'webhook' in production."
                )

        if not (self.TENANT_BASE_DOMAIN or "").strip():
            if env_lower == "production":
                self.TENANT_BASE_DOMAIN = "gosmartclinic.com"
            elif env_lower == "staging":
                self.TENANT_BASE_DOMAIN = "staging.gosmartclinic.com"
            else:
                self.TENANT_BASE_DOMAIN = "localhost:3000"
        else:
            self.TENANT_BASE_DOMAIN = self.TENANT_BASE_DOMAIN.strip().lower()

        if env_lower in {"production", "staging"}:
            if (self.COOKIE_DOMAIN or "").strip():
                raise ValueError(
                    "COOKIE_DOMAIN must be empty in production and staging (cookies must remain host-only)."
                )
            if not (self.REDIS_URL or "").strip():
                raise ValueError("REDIS_URL must be set in production and staging.")
            if not (self.PROXY_SHARED_SECRET or "").strip():
                raise ValueError("PROXY_SHARED_SECRET must be set in production and staging.")
            if "TRUSTED_PROXY_COUNT" not in self.model_fields_set and self.TRUSTED_PROXY_COUNT == 0:
                self.TRUSTED_PROXY_COUNT = 2

        if self.COOKIE_SAMESITE == "none" and not self.is_cookie_secure:
            raise ValueError("COOKIE_SECURE must be True when COOKIE_SAMESITE is 'none'.")

        return self



@lru_cache
def get_settings() -> Settings:
    return Settings()


def tenant_base_url(slug: str, settings_obj: Optional[Settings] = None) -> str:
    """Return the canonical scheme + subdomain origin for a clinic slug."""
    cfg = settings_obj or get_settings()
    return cfg.tenant_base_url(slug)
