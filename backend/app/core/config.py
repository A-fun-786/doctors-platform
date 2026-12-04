from functools import lru_cache
from typing import List, Union
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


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

    # Rate Limiting (SlowAPI)
    RATE_LIMIT_GLOBAL: str = "100/minute"
    RATE_LIMIT_AUTH: str = "5/minute"
    RATE_LIMIT_AUTH_GOOGLE: str = "10/minute"
    RATE_LIMIT_SCHEDULE: str = "30/minute"
    RATE_LIMIT_APPOINTMENT: str = "20/minute"
    RATE_LIMIT_STAFF_RESET: str = "5/minute"

    # Staff Password Reset Codes
    STAFF_RESET_CODE_STEP_SECONDS: int = 300
    STAFF_RESET_MAX_FAILS: str = "5/15 minutes"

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

    @field_validator("CLINIC_TIMEZONE", mode="after")
    @classmethod
    def validate_clinic_timezone(cls, v: str) -> str:
        try:
            ZoneInfo(v)
        except ZoneInfoNotFoundError as exc:
            raise ValueError(f"Invalid CLINIC_TIMEZONE '{v}'") from exc
        return v

    @field_validator("CORS_ORIGINS", mode="after")
    @classmethod
    def assemble_cors_origins(cls, v: Union[str, List[str]]) -> List[str]:
        if isinstance(v, str):
            return [origin.strip() for origin in v.split(",") if origin.strip()]
        return v

    @model_validator(mode="after")
    def validate_production_settings(self) -> "Settings":
        if self.ENVIRONMENT.lower() == "production":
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
            if self.DATABASE_URL.startswith("sqlite"):
                raise ValueError("SQLite is not supported in production. Use PostgreSQL DATABASE_URL.")
            if not self.CORS_ORIGINS:
                raise ValueError("CORS_ORIGINS must not be empty in production.")
            if "*" in self.CORS_ORIGINS:
                raise ValueError("CORS_ORIGINS cannot contain wildcard '*' in production.")
            for origin in self.CORS_ORIGINS:
                if not (origin.startswith("http://") or origin.startswith("https://")):
                    raise ValueError(f"Invalid CORS origin '{origin}'. Origins must start with http:// or https://")

        if self.STORAGE_BACKEND.lower() == "s3":
            if not self.S3_BUCKET_NAME or not self.S3_BUCKET_NAME.strip():
                raise ValueError("S3_BUCKET_NAME must be set when STORAGE_BACKEND is 's3'.")
            if not self.S3_ACCESS_KEY_ID or not self.S3_SECRET_ACCESS_KEY:
                raise ValueError("S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY must be set when STORAGE_BACKEND is 's3'.")

        return self



@lru_cache
def get_settings() -> Settings:
    return Settings()
