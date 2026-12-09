# Productionization Progress & Architecture Log

## Objective

The objective of productionizing the Doctors Platform is to transform the application from a local development prototype into a secure, robust, scalable, and observable multi-tenant healthcare SaaS ready for live clinical deployment. This requires:
1. **Zero-Trust Security & Hardened Configuration:** Eliminating hardcoded secrets, backdoors, and permissive defaults.
2. **Reliable Infrastructure & Data Persistence:** Migrating from local SQLite to high-availability managed PostgreSQL with deterministic Alembic schema migrations.
3. **Containerization & Deployment Automation:** Establishing Dockerized builds and CI/CD pipelines for automated testing, linting, and zero-downtime releases.
4. **Production Observability & Resilience:** Implementing structured logging, rate limiting, error tracking (Sentry), and secure cloud file storage.

---

## Progress Tracker

| Stage | Focus Area | Status | Reference |
| :--- | :--- | :--- | :--- |
| **Phase 1** | Security & Configuration Hardening | ✅ Completed | Items 1, 4, 5, 6 |
| **Phase 2** | Database & Migration Architecture | ✅ Completed | Items 2, 3, 13 |
| **Phase 3** | Rate Limiting, Logging & Monitoring | ✅ Completed | Items 8, 9 |
| **Phase 4** | Containerization & Cloud Storage | ✅ Completed | Items 10, 11 |
| **Phase 5** | Production Routing & TLS / Reverse Proxy | ✅ Completed | Items 5, 7, 16 |
| **Phase 6** | Password Hashing Migration & CI/CD Pipeline | ✅ Completed | Items 12, 15 |
| **Phase 7** | Live OAuth Provisioning & Production Sync | ✅ Completed | Google Cloud, Railway, Vercel |
| **Phase 8** | Post-Deployment Bug Fixes & Operational Hardening | ✅ Completed | CSP, OAuth GSI, Rewrites, Avatar API |
| **Phase 9** | Clinic-Centric Settings, Storage Hardening & Media CSP | ✅ Completed | Migration 017, Clinic Logo API, Buffered Upload |
| **Phase 10** | Database Pooling, Auth/Staff Hardening & Edge-Case Validation | ✅ Completed | `database.py`, `deps.py`, `staff_service.py`, `test_edge_cases.py` |
| **Phase 11** | Backend Architecture, Reliability & Phone Validation Hardening | ✅ Completed | Exceptions, Repositories, Transactions, Migration 018, Phone/Input Validation |


---

## Detailed Log of Completed Changes

### Phase 1: Security & Configuration Hardening

#### 1. Strict Startup Validation in `Settings`
- **File:** [`backend/app/core/config.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/core/config.py)
- **Detail:** Added a Pydantic `@model_validator(mode="after")` that runs during application initialization. When `ENVIRONMENT == "production"`:
  - Validates `JWT_SECRET_KEY` is not empty, not the default development string, and contains at least 32 characters.
  - Enforces `GOOGLE_CLIENT_ID` is set and non-empty.
  - Forbids `ALLOW_MOCK_AUTH=True`.
  - Disallows SQLite connection strings (`sqlite:///...`).
- **Reasoning:** Fail-fast architecture. It is impossible to boot the backend in a production environment with default credentials, missing OAuth configurations, or development databases.

#### 2. Decoupled Mock Auth Backdoor
- **Files:** [`backend/app/core/security.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/core/security.py), [`backend/app/core/config.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/core/config.py)
- **Detail:** Introduced explicit flag `ALLOW_MOCK_AUTH: bool = False`. Updated `verify_google_token()` to check `settings.ALLOW_MOCK_AUTH` rather than inferring safety from `ENVIRONMENT == "development"`.
- **Reasoning:** Relying on environment name strings for authorization logic creates catastrophic vulnerability if an environment variable is omitted or misconfigured in production. An explicit flag that defaults to `False` and is prohibited in production prevents unauthorized identity impersonation.

#### 3. API Surface Lockdown (Docs & CORS)
- **File:** [`backend/app/main.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/main.py)
- **Detail:**
  - Evaluated `is_production` on app initialization.
  - Set `docs_url`, `redoc_url`, and `openapi_url` to `None` when running in production.
  - Replaced wildcard CORS `allow_methods=["*"]` and `allow_headers=["*"]` with explicit allowed HTTP methods (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`) and required headers (`Authorization`, `Content-Type`, `Accept`, `Origin`, `X-Requested-With`).
- **Reasoning:** Prevents exposing API schemas and internal documentation to unauthenticated scrapers/attackers, and hardens the application against cross-origin abuse.

#### 4. Automated Verification & Environment Documentation
- **Files:** [`backend/.env.example`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/.env.example), [`backend/tests/test_health_and_models.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/tests/test_health_and_models.py)
- **Detail:**
  - Documented `ALLOW_MOCK_AUTH` flag with clear warnings in `.env.example`.
  - Added unit test suite `test_production_settings_validation` verifying all validation failures (empty/insecure JWT key, mock auth enabled, empty Google Client ID, SQLite in prod) and ensuring valid production configs pass without error.
- **Reasoning:** Prevents regressions and provides clear setup documentation for operations teams.

---

### Phase 2: Database & Migration Architecture

#### 1. Removal of Manual Migration Hacks & DDL at Module Import
- **File:** [`backend/app/core/database.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/core/database.py)
- **Detail:**
  - Deleted the entire block of raw `ALTER TABLE` statements wrapped in `except Exception: pass` that ran on import.
  - Eliminated implicit `Base.metadata.create_all()` calls during module import, replacing them with a dedicated, explicit `init_db()` helper function for local development scripting.
- **Reasoning:** Executing DDL operations and swallowing errors at import time violates fail-fast architecture, hides migration failures, risks locking SQLite databases across concurrent workers, and prevents deterministic deployment tracking. Migrations must be handled solely through versioned schema migration tools.

#### 2. Alembic Migration Synchronization & Type Drift Resolution
- **Files:** [`backend/alembic/versions/005_alter_avatar_url_to_text.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/alembic/versions/005_alter_avatar_url_to_text.py), [`backend/alembic/env.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/alembic/env.py)
- **Detail:**
  - Audited migration history against SQLAlchemy models using `alembic check`. Detected type drift on `doctors.avatar_url` (model specified `Text`, whereas migration `002` created `VARCHAR(500)`).
  - Created migration `005_alter_avatar_url_to_text.py` using `op.batch_alter_table` for SQLite compatibility and clean PostgreSQL `ALTER COLUMN` emission.
  - Configured `render_as_batch=True` in both online and offline migration modes within `env.py`.
  - Verified `alembic upgrade head` and `alembic check` cleanly report zero drift. Verified static PostgreSQL DDL generation (`--sql`) produces valid, transactional DDL.
- **Reasoning:** Deterministic and synchronized database migrations prevent runtime schema divergence between development, staging, and production PostgreSQL databases.

#### 3. Raw SQL Injection Audit & Surface Hardening
- **File:** [`backend/app/core/database.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/core/database.py)
- **Detail:** Audited all raw SQL usage across the backend. Removed unnecessary `inspect` and `text` imports from `database.py`. Confirmed that application queries utilize SQLAlchemy ORM with bound parameters, and the single remaining raw query (`SELECT 1` in `/health`) is a static string with no parameter interpolation.
- **Reasoning:** Eliminating raw dynamic SQL and relying on parameterized ORM abstractions protects the platform against SQL injection attacks.

#### 4. PostgreSQL Connection Standardization & Documentation
- **Files:** [`backend/.env`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/.env), [`backend/.env.example`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/.env.example), [`backend/app/core/config.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/core/config.py)
- **Detail:**
  - Updated default `DATABASE_URL` in `.env` and `.env.example` to use PostgreSQL connection URI format (`postgresql+psycopg://postgres:postgres@localhost:5432/doctor_platform`).
  - Added comprehensive documentation in `.env.example` covering driver (`psycopg` v3), production managed database services (Supabase, Neon, RDS), migration execution instructions (`alembic upgrade head`), and optional local SQLite overrides.
  - Updated `SettingsConfigDict` in `config.py` to support `env_file=(".env", "backend/.env")` so test runs and tooling resolve configurations consistently regardless of execution working directory.
- **Reasoning:** Establishes PostgreSQL as the primary production-grade database standard across the codebase, while keeping configuration paths resilient.

---

### Phase 3: Rate Limiting, Logging & Monitoring

#### 1. Brute-Force Rate Limiting Architecture (SlowAPI)
- **Files:** [`backend/app/core/rate_limit.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/core/rate_limit.py), [`backend/app/api/routes/auth.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/api/routes/auth.py), [`backend/app/main.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/main.py)
- **Detail:**
  - Configured `slowapi.Limiter` keyed on client IP address with a global baseline rate limit (`RATE_LIMIT_GLOBAL=100/minute`).
  - Added strict, targeted limits to sensitive authentication endpoints:
    - `POST /api/v1/auth/login`: `5/minute`
    - `POST /api/v1/auth/register`: `5/minute`
    - `POST /api/v1/auth/google`: `10/minute`
  - Integrated `SlowAPIMiddleware` and custom `rate_limit_exceeded_handler` that injects rate limit headers (`Retry-After`) and emits security warning logs with client IP, path, and method upon breach.
- **Reasoning:** Protects tenant credentials and user accounts against automated credential stuffing, password guessing, and denial-of-service (DoS) attacks.

#### 2. Structured JSON Logging & Appropriate Level Separation
- **Files:** [`backend/app/core/logging.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/core/logging.py), [`backend/app/main.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/main.py)
- **Detail:**
  - Implemented `structlog` configuration with ISO 8601 timestamps, log level, caller, stack trace, and JSON rendering for production (`LOG_FORMAT=json`), plus colored console rendering for local development.
  - Attached standard library logging processor formatter to intercept and format logs from `uvicorn`, `fastapi`, and third-party libraries uniformly.
  - Added request lifecycle middleware that tracks request duration in milliseconds and logs with clear level separation:
    - **`INFO`**: Successful HTTP 2xx/3xx requests and application lifecycle events.
    - **`WARNING`**: Client errors (HTTP 4xx), failed authentication attempts, rate limit violations, or missing non-critical configs.
    - **`ERROR`**: Server errors (HTTP 5xx), unhandled exceptions with full stack traces, and database connectivity failures.
- **Reasoning:** Production environments require structured, parseable log streams compatible with log aggregation systems (Datadog, Loki, CloudWatch) without noisy unstructured stdout dumps.

#### 3. Sentry Crash Reporting & APM Integration
- **Files:** [`backend/app/core/sentry.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/core/sentry.py), [`backend/app/main.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/main.py)
- **Detail:**
  - Implemented fail-safe `init_sentry()` that initializes Sentry with FastAPI and SQLAlchemy integrations when `SENTRY_DSN` is provided. If omitted, cleanly logs an informational notice without crashing startup.
  - Configured HIPAA-conscious security defaults (`send_default_pii=False`) to avoid capturing personal health information (PHI) or sensitive headers.
- **Reasoning:** Enables real-time exception alerts, stack trace capture, and latency profiling in production without exposing sensitive healthcare data.

#### 4. Enhanced Health Check with Observability Status
- **File:** [`backend/app/api/routes/health.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/api/routes/health.py)
- **Detail:**
  - Updated `/api/v1/health` endpoint to return service metadata, active environment, `sentry_enabled` status, and `rate_limiting_enabled` flag.
  - Added structured error logging to the database health check endpoint (`/api/v1/health/database`).
- **Reasoning:** Provides container orchestrators (Kubernetes, ECS, Cloud Run) and external monitoring probes with immediate visibility into application health and observability subsystems.

#### 5. Dependency Management & Configuration Extension
- **Files:** [`backend/requirements.txt`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/requirements.txt), [`backend/app/core/config.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/core/config.py), [`backend/.env.example`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/.env.example), [`backend/.env`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/.env)
- **Detail:**
  - Added pinned production dependencies: `slowapi>=0.1.9,<1.0.0`, `sentry-sdk[fastapi]>=2.0.0,<3.0.0`, and `structlog>=24.1.0,<25.0.0`.
  - Extended Pydantic `Settings` model with environment-configurable fields:
    - `RATE_LIMIT_GLOBAL` (default: `"100/minute"`)
    - `RATE_LIMIT_AUTH` (default: `"5/minute"`)
    - `RATE_LIMIT_AUTH_GOOGLE` (default: `"10/minute"`)
    - `SENTRY_DSN` (default: `""`, disables Sentry when empty)
    - `SENTRY_TRACES_SAMPLE_RATE` (default: `0.1`)
    - `SENTRY_PROFILES_SAMPLE_RATE` (default: `0.1`)
    - `LOG_LEVEL` (default: `"INFO"`)
    - `LOG_FORMAT` (default: `"json"`)
  - Documented all new configuration variables with security recommendations in `.env.example` and set local development defaults in `.env`.
- **Reasoning:** 12-factor application design ensuring all rate limiting and observability behaviors are declaratively configurable per deployment environment without code modifications.

#### 6. Automated Verification & Test Suite Expansion
- **Files:** [`backend/tests/test_rate_limit_and_logging.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/tests/test_rate_limit_and_logging.py), [`backend/tests/test_health_and_models.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/tests/test_health_and_models.py)
- **Detail:**
  - Added dedicated test suite (`test_rate_limit_and_logging.py`) covering:
    - Multi-request brute-force triggering HTTP 429 response on 6th attempt with `Rate limit exceeded` payload.
    - Observability metadata payload validation on `/api/v1/health`.
    - Resilient Sentry bootstrap with empty DSN returning clean `False` status.
    - Bound structlog logging and level handling without stdout corruption.
  - Synchronized existing `test_health_and_models.py` to validate new health check payload structure.
  - Ran full test suite verifying **28 of 28 tests passing** with 0 regressions.
  - Conducted live agentic verification confirming structured JSON logs emission (`duration_ms`, `client_ip`, `status_code`, appropriate level mapping).
- **Reasoning:** Prevents regressions, validates rate limiting enforcement, and ensures production log aggregation compatibility.

---

### Phase 4: Containerization & Cloud Storage

#### 1. Storage Abstraction Layer (Cloudflare R2 / S3 / Local Fallback)
- **File:** [`backend/app/core/storage.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/core/storage.py)
- **Detail:**
  - Implemented abstract `BaseStorage` interface with `save_file`, `get_file`, `delete_file`, and `get_url`.
  - Built `LocalStorage` with path traversal protections (`ValueError` on `../`), auto directory creation, and mime-type detection.
  - Built `S3Storage` compatible with Cloudflare R2 (zero egress fees), AWS S3, and MinIO via `boto3`. Supports both presigned URLs and custom public CDN domains.
  - Implemented singleton factory `get_storage()` switching dynamically based on `STORAGE_BACKEND` setting.
- **Reasoning:** Eliminates reliance on container-ephemeral local filesystems for clinical assets while maintaining local developer ergonomics.

#### 2. Route & Service Integration
- **Files:** [`backend/app/api/routes/app_build.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/api/routes/app_build.py), [`backend/app/services/app_build_service.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/services/app_build_service.py), [`backend/app/main.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/main.py)
- **Detail:**
  - Refactored `upload_app_icon` endpoint to persist assets using `get_storage()`.
  - Updated Android build workspace preparation to seamlessly resolve custom app icons from either local paths, relative `/uploads/` URLs, or storage keys.
  - Mounted `/uploads` static files handler in `main.py` for serving files during local development.
- **Reasoning:** Decouples file persistence from local disk structure and avoids hardcoded local path assumptions.

#### 3. Containerization (Backend & Frontend)
- **Files:** [`backend/Dockerfile`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/Dockerfile), [`backend/.dockerignore`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/.dockerignore), [`Dockerfile.frontend`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/Dockerfile.frontend), [`.dockerignore`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/.dockerignore), [`next.config.mjs`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/next.config.mjs)
- **Detail:**
  - Created multi-stage `backend/Dockerfile` with non-root `appuser`, isolated virtualenv, health checks, and lean runtime layer.
  - Created multi-stage `Dockerfile.frontend` using Next.js standalone output mode with non-root user `nextjs`.
  - Configured dynamic `API_URL` rewrites in `next.config.mjs` for internal container-to-container routing and static assets.
- **Reasoning:** Delivers repeatable, self-contained, and security-hardened container images ready for Railway, Render, Cloud Run, or Kubernetes deployments.

#### 4. Full Stack Docker Compose Orchestration
- **File:** [`docker-compose.yml`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/docker-compose.yml)
- **Detail:**
  - Expanded compose spec to orchestrate `postgres` (with healthcheck), `backend` (FastAPI), and `frontend` (Next.js standalone).
  - Configured shared networks and persistent named volumes (`postgres_data`, `backend_uploads`).
- **Reasoning:** Allows single-command local full-stack replication (`docker compose up`).

#### 5. Configuration & Automated Verification
- **Files:** [`backend/requirements.txt`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/requirements.txt), [`backend/app/core/config.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/core/config.py), [`backend/.env.example`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/.env.example), [`backend/.env`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/.env), [`backend/tests/test_storage_and_containers.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/tests/test_storage_and_containers.py)
- **Detail:**
  - Added `boto3` to dependencies.
  - Added storage configurations and validation in `Settings`.
  - Created comprehensive test suite verifying CRUD operations, path traversal protections, mocked S3/R2 upload and presigned URL generation, custom CDN domains, and static uploads serving.
  - Verified **35 of 35 tests passing** (100% pass rate).

---

### Phase 5: Production Routing, TLS & Reverse Proxy

#### 1. Production Reverse Proxy Infrastructure (Nginx & Caddy)
- **Files:** [`nginx/nginx.conf`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/nginx/nginx.conf), [`nginx/conf.d/default.conf`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/nginx/conf.d/default.conf), [`nginx/conf.d/dev-proxy.conf.example`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/nginx/conf.d/dev-proxy.conf.example), [`nginx/certs/generate-dev-certs.sh`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/nginx/certs/generate-dev-certs.sh), [`proxy/Caddyfile`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/proxy/Caddyfile)
- **Detail:**
  - Configured high-performance Nginx reverse proxy with gzip compression, buffer tuning, and 50MB `client_max_body_size` for large doctor file/APK uploads.
  - Established HTTP-to-HTTPS permanent redirection (Port 80 to 443) with ACME challenge support for automated Let's Encrypt / Certbot renewals.
  - Enforced modern Mozilla TLS cipher suites and TLSv1.2/TLSv1.3 protocols.
  - Implemented immutable caching for Next.js static chunks (`/_next/static/`) with `Cache-Control: public, max-age=31536000, immutable`.
  - Configured reverse proxying for `/api/` and `/uploads/` to FastAPI and `/` to Next.js with WebSocket upgrade support.
  - Provided automated dev certificate generation script and drop-in Caddyfile alternative.
- **Reasoning:** Offloads TLS encryption and static file serving from application runtimes, prevents slow client DOS attacks, and provides a unified single-domain entrypoint.

#### 2. Defense-in-Depth Security Headers
- **Files:** [`nginx/conf.d/default.conf`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/nginx/conf.d/default.conf), [`next.config.mjs`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/next.config.mjs), [`proxy/Caddyfile`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/proxy/Caddyfile)
- **Detail:**
  - Enforced `Strict-Transport-Security` (HSTS: 2 years with subdomains and preload).
  - Configured `X-Content-Type-Options: nosniff` and `X-Frame-Options: DENY` (anti-clickjacking).
  - Configured `Referrer-Policy: strict-origin-when-cross-origin` and restrictive `Permissions-Policy`.
  - Built comprehensive Content Security Policy (CSP) tailored for Google Identity Services (`accounts.google.com`), Sentry reporting, and external doctor profile image CDNs.
- **Reasoning:** Defense-in-depth ensures protection at both the edge reverse proxy and within Next.js runtime headers.

#### 3. Backend Trusted Proxy Forwarding & Production CORS Lockdown
- **Files:** [`backend/Dockerfile`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/Dockerfile), [`backend/app/core/config.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/core/config.py), [`backend/app/core/rate_limit.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/core/rate_limit.py), [`backend/app/main.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/main.py)
- **Detail:**
  - Enabled `--proxy-headers` and `--forwarded-allow-ips=*` in Uvicorn container command.
  - Implemented `get_client_ip()` extracting client IPs from `X-Forwarded-For` and `X-Real-IP` chains.
  - Connected `get_client_ip` to SlowAPI rate limiter and HTTP structured request logging.
  - Added strict production validation on `CORS_ORIGINS` in `Settings` (rejecting wildcards `*` and invalid URL schemes).
- **Reasoning:** Solves reverse proxy client IP masking so that rate limiting and security logs track individual clients rather than blocking the reverse proxy container IP for all users.

#### 4. Container Orchestration & Port Hardening
- **File:** [`docker-compose.yml`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/docker-compose.yml)
- **Detail:**
  - Added `proxy` service running `nginx:1.27-alpine` listening on external ports `80` and `443` with container health check.
  - Restricted `backend` (8000), `frontend` (3000), and `postgres` (5432) to loopback `127.0.0.1` bindings to eliminate accidental external exposure.
- **Reasoning:** Enforces least-privilege edge networking where only the reverse proxy is directly accessible from the public internet.

#### 5. Automated Verification Suite
- **File:** [`backend/tests/test_proxy_and_security_headers.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/tests/test_proxy_and_security_headers.py)
- **Detail:**
  - Added tests for production CORS origin validation, wildcard rejection, and domain parsing.
  - Added tests for multi-hop proxy IP resolution, real IP fallbacks, and loopback defaults.
  - Added tests for CORS preflight options headers and unauthorized origin isolation.
  - Added tests for proxy configuration files, certificates, and Nginx directive validation.
  - Verified **39 of 39 tests passing** across the entire project test suite.

#### 6. Manual Verification & Live Testing
- **Detail:**
  - **Next.js Production Build (`npm run build`):** Verified successful standalone compilation across all 8 routes with 0 errors.
  - **Compiled Header Manifest:** Inspected `.next/routes-manifest.json` and validated that all 7 security headers (`HSTS`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Content-Security-Policy`, `X-DNS-Prefetch-Control`) match `/:path*`.
  - **Live Frontend Header Probe (`curl -I http://127.0.0.1:3001`):** Verified real Next.js production server serves all security headers directly on port 3001.
  - **Reverse Proxy Header Forwarding:** Tested live FastAPI server with `X-Forwarded-For: 203.0.113.195`; confirmed server log recorded `client_ip=203.0.113.195` instead of proxy loopback.
  - **CORS Preflight Isolation:** Verified `http://localhost:3000` is granted `200 OK` with credentials and allowed headers, while unauthorized origin `https://evil.com` is rejected with `400 Bad Request` (`Disallowed CORS origin`).

### Phase 6: Password Hashing Migration & CI/CD Pipeline

#### 1. Industry-Standard Password Hashing Migration (Item 12)
- **Files:**
  - [`backend/requirements.txt`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/requirements.txt)
  - [`backend/app/core/security.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/core/security.py)
  - [`backend/app/services/auth_service.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/services/auth_service.py)
- **Detail:**
  - Replaced custom `hashlib.pbkdf2_hmac` hashing logic with `passlib[bcrypt]` and `bcrypt` (`CryptContext(schemes=["bcrypt"], deprecated="auto")`).
  - Implemented `_is_bcrypt_hash()` detection supporting `$2b$` and `$2a$` prefixes.
  - Implemented `_verify_legacy_pbkdf2()` backward compatibility helper to verify existing passwords stored under the `<hex_salt>$<hex_key>` format.
  - Implemented `needs_rehash()` detector.
  - Integrated transparent zero-downtime auto-rehash into `auth_service.py`: when a legacy user signs in with their existing password, their hash is seamlessly upgraded in-place to bcrypt without requiring database maintenance scripts or downtime.
- **Reasoning:** PBKDF2 with custom HMAC had no automatic cost upgrades or standard timing defense. Bcrypt via Passlib provides community-vetted key derivation and automatic future-proofing.

#### 2. Code Quality & Fast Linting Infrastructure (Ruff)
- **Files:**
  - [`backend/requirements-dev.txt`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/requirements-dev.txt)
  - [`backend/pyproject.toml`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/pyproject.toml)
  - [`package.json`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/package.json)
- **Detail:**
  - Added dedicated `backend/requirements-dev.txt` for development and CI dependencies (`ruff>=0.5.0,<1.0.0`).
  - Added `backend/pyproject.toml` with standard Ruff configurations (Python 3.12 target, 120 char line length, `["E", "F", "W"]` rules, ignoring cosmetic whitespace `W291`/`W293` and line length `E501`).
  - Cleaned up 21 lint errors across the backend codebase (eliminated unused imports `uuid`, `io`, `os`, resolved duplicate route definitions in `router.py`, preserved `app.models` registration in `database.py` with `# noqa: F401`).
  - Added `"lint": "next lint"` to root `package.json` for frontend ESLint parity in local development and automated workflows.
- **Reasoning:** Ensures fast, deterministic static analysis that catches runtime regressions, syntax errors, and orphaned imports before tests run.

#### 3. Production CI/CD Pipeline & GHCR Packaging (Item 15)
- **File:** [`.github/workflows/ci.yml`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/.github/workflows/ci.yml)
- **Detail:**
  - Implemented a unified GitHub Actions pipeline triggered on all pulls and merges against `main` with concurrency group cancellation (`cancel-in-progress: true`).
  - **Job 1 (`backend-checks`):** Runs on `ubuntu-latest` with Python 3.12, pip dependency caching, `ruff check backend/`, and full pytest execution against a clean test environment.
  - **Job 2 (`frontend-checks`):** Runs on `ubuntu-latest` with Node.js 20, npm caching, `npm run lint` (ESLint), and full production `next build` validation.
  - **Job 3 (`docker-build-push`):** Runs on `ubuntu-latest`, gated on successful completion of both backend and frontend jobs. Sets up Docker Buildx, authenticates to GitHub Container Registry (`ghcr.io`) using `GITHUB_TOKEN`, normalizes repository owner/name to lowercase for standard Docker tags, tags images (`sha-<commit>` and `latest` on `main`), and utilizes GitHub Actions layer cache (`type=gha,mode=max`) for accelerated multi-stage Docker builds. Pushes to GHCR only on merges to `main`.
- **Reasoning:** Replaces manual deployment checks with automated, reproducible build verification and container image artifact generation.

#### 4. Automated Verification Suite Expansion
- **File:** [`backend/tests/test_auth.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/tests/test_auth.py)
- **Detail:**
  - Added `test_bcrypt_hashing_and_verification`: asserts bcrypt prefix `$2b$`, verifies plaintext vs. hashed password, and tests negative match rejection.
  - Added `test_legacy_pbkdf2_compatibility_and_transparent_rehash`: synthesizes legacy `<hex_salt>$<hex_key>` user account, verifies login succeeds, confirms in-place DB hash update to `$2b$`, and verifies subsequent logins work with new bcrypt hash.
  - Executed full test suite: **41 of 41 tests passing** (expanded from 39).
  - Executed `npm run lint`: **0 warnings, 0 errors**.
  - Executed `npm run build`: verified clean compilation and static generation for all 8 Next.js routes.

---

### Phase 7: Live OAuth Provisioning & Production Deployment Sync

#### 1. Google OAuth 2.0 Client Configuration
- **Credentials:** Provisioned Web Application OAuth client in Google Cloud Console.
- **Authorized JavaScript Origins:**
  - `https://doctors-platform-eight.vercel.app`
  - `http://localhost:3000`
- **Authorized Redirect URIs:**
  - `https://doctors-platform-eight.vercel.app`

#### 2. Environment Synchronization & Secret Injection
- **Backend (Railway):**
  - Injected live `GOOGLE_CLIENT_ID` (`644948532553-g01hlshcmkoaft84l6b06oc9nklm9j1u.apps.googleusercontent.com`) into backend container variables, replacing the placeholder.
  - Redeployed backend and verified strict production startup validation in [`Settings`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/core/config.py#L71) passes.
- **Frontend (Vercel):**
  - Injected `NEXT_PUBLIC_GOOGLE_CLIENT_ID` into production environment variables for [`GoogleAuthForm.tsx`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/components/auth/GoogleAuthForm.tsx#L34).
  - Redeployed frontend via `vercel --prod`.

#### 3. Verification & Live Status
- Validated live backend health endpoint (`/api/v1/health` returning `200 OK`).
- Verified Google Identity Services integration in production frontend.

---

### Phase 8: Post-Deployment Bug Fixes & Operational Hardening

#### 1. Content Security Policy (CSP) Cross-Origin Unblocking ("Failed to Fetch")
- **Files:** [`next.config.mjs`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/next.config.mjs), [`nginx/conf.d/default.conf`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/nginx/conf.d/default.conf)
- **Symptom:** Authentication requests (registration and login) in the browser threw `TypeError: Failed to fetch`.
- **Root Cause & Reason:** Phase 5 defense-in-depth headers strictly whitelisted `'self'`, Google, and Sentry under `connect-src`. Because the frontend is deployed to Vercel (`doctors-platform-eight.vercel.app`) while the backend container runs on Railway (`backend-production-b26c.up.railway.app`), the browser classified API calls as unauthorized cross-origin requests and blocked outgoing fetch promises.
- **Measures Taken:**
  - Expanded `connect-src` in both Next.js and Nginx configs to include `https://backend-production-b26c.up.railway.app`, `https://*.railway.app`, and local development ports (`http://127.0.0.1:8000`, `http://localhost:8000`).
  - Added `https://apis.google.com` to `script-src` and `https://*.googleusercontent.com` to `img-src`.
- **Verification:** Verified CORS preflight returns `200 OK` with valid `Access-Control-Allow-Origin`, and confirmed successful account creation on the live deployment.

#### 2. Live Google Identity Services (GSI) Integration on Primary Auth Forms
- **Files:** [`components/auth/EmailAuthForm.tsx`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/components/auth/EmailAuthForm.tsx), [`next.config.mjs`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/next.config.mjs)
- **Symptom:** Primary `/login` and `/register` views displayed a disabled placeholder button labeled `Google Sign-In (Inactive)`.
- **Root Cause & Reason:** Early scaffolding separated Google auth into an unused `GoogleAuthForm.tsx` component while rendering `EmailAuthForm.tsx` on public auth routes with a disabled placeholder. Provisioning credentials in Phase 7 did not activate the button on user-facing routes.
- **Measures Taken:**
  - Embedded Google Identity Services (`window.google.accounts.id`) directly into `EmailAuthForm.tsx`.
  - Replaced the disabled button with the live Google One-Tap/Sign-In container (`googleButtonRef`).
  - Connected the credential callback to `authenticateWithGoogle()` in [`lib/api.ts`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/lib/api.ts), seamlessly exchanging JWT credentials with `@router.post("/google")` and routing to onboarding or dashboard.
- **Verification:** Live frontend verified rendering the active Google OAuth button and completing token exchange.

#### 3. Edge Asset Rewrite Proxy Resolution (`/uploads/*`)
- **Files:** [`next.config.mjs`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/next.config.mjs), Vercel Production Environment
- **Symptom:** Uploaded custom clinic launcher icons and doctor avatars returned `404 Not Found` when accessed via `https://doctors-platform-eight.vercel.app/uploads/...`.
- **Root Cause & Reason:** Next.js rewrites in `next.config.mjs` resolved `apiUrl` via `process.env.API_URL || "http://127.0.0.1:8000"`. On Vercel, only `NEXT_PUBLIC_API_URL` was defined, causing edge proxy rewrites to fall back to `127.0.0.1:8000` (which does not exist on Vercel's serverless edge).
- **Measures Taken:**
  - Updated `apiUrl` resolution in `next.config.mjs` to prioritize `process.env.NEXT_PUBLIC_API_URL || process.env.API_URL || "http://127.0.0.1:8000"`.
  - Explicitly injected `API_URL=https://backend-production-b26c.up.railway.app` into Vercel production environment variables.
- **Verification:** Verified live proxy rewrite (`curl https://doctors-platform-eight.vercel.app/uploads/...` returning `200 OK`).

#### 4. Dedicated Avatar Upload Endpoint & Database Payload Bloat Mitigation
- **Files:** [`backend/app/api/routes/doctor.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/api/routes/doctor.py), [`lib/api.ts`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/lib/api.ts), [`app/dashboard/page.tsx`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/app/dashboard/page.tsx), [`app/onboarding/page.tsx`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/app/onboarding/page.tsx)
- **Symptom:** Doctor profile records stored large base64 data URIs (up to 2MB) directly in the PostgreSQL `doctors.avatar_url` column.
- **Root Cause & Reason:** The backend lacked a dedicated avatar upload endpoint. `dashboard/page.tsx` and `onboarding/page.tsx` converted file inputs via `FileReader.readAsDataURL()` and submitted raw base64 payloads to `PUT /api/v1/doctor/profile`.
- **Measures Taken:**
  - Implemented `@router.post("/avatar")` in `backend/app/api/routes/doctor.py` using the configured [`get_storage()`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/core/storage.py) provider.
  - Added `uploadDoctorAvatar(file: File)` client helper to multipart-upload avatar images.
  - Updated `dashboard/page.tsx` and `onboarding/page.tsx` to upload image files to storage upon selection and persist only clean storage URLs (`/uploads/avatars/...`).
- **Verification:** Executed live multipart upload to Railway origin returning clean `/uploads/avatars/...` URL, and verified retrieval through Vercel edge proxy.

---
### Phase 11: Backend Architecture, Reliability & Phone Validation Hardening

#### 1. Centralized Exception Handling & Structured Error Responses
- **Files:** `backend/app/core/exceptions.py`, `backend/app/main.py`
- **Measures Taken:**
  - Introduced a domain exception hierarchy (`AppException`, `BadRequestException`, `UnauthorizedException`, `ForbiddenException`, `NotFoundException`, `ConflictException`).
  - Registered centralized FastAPI handlers via `register_exception_handlers(app)` for `AppException`, `RequestValidationError` (422), `IntegrityError` (409), and `SQLAlchemyError` (500).
  - Standardized JSON error payloads (`detail`, `error_code`, `request_id`) and propagated the `X-Request-Id` response header for request tracing.

#### 2. Database Session Rollback Safety & Atomic Transactions
- **File:** `backend/app/core/database.py`
- **Measures Taken:**
  - Updated `get_db()` to automatically call `db.rollback()` on unhandled exceptions before closing the session.
  - Added the `transactional(db)` context manager for explicit atomic commit/rollback boundaries.

#### 3. Repository Layer, Safe Search Escaping & Pagination
- **Files:** `backend/app/repositories/base.py`, `backend/app/repositories/staff_repository.py`, `backend/app/repositories/appointment_repository.py`, `backend/app/services/staff_service.py`, `backend/app/api/routes/staff.py`
- **Measures Taken:**
  - Added `BaseRepository[ModelType]` and `escape_ilike()` to escape SQL `LIKE`/`ILIKE` wildcards (`%`, `_`, `\`) in user search terms.
  - Implemented `StaffRepository` and `AppointmentRepository` for tenant-isolated queries, eager loading (`joinedload`), and offset/limit pagination.
  - Refactored `StaffService` to delegate queries to `StaffRepository` (with optional dependency injection) and added optional `page`/`page_size` query parameters plus the `X-Total-Count` response header to `GET /api/v1/staff`.

#### 4. Query Performance, Validation & Default Location Hardening
- **Files:** `backend/app/models/appointment.py`, `backend/app/api/routes/appointment.py`, `backend/app/schemas/appointment.py`, `backend/app/schemas/staff.py`, `backend/app/models/tenant.py`, `app/onboarding/page.tsx`, `components/dashboard/ProfileTab.tsx`, `lib/phone.ts`, `components/ui/CountryPhoneInput.tsx`, `components/dashboard/StaffTab.tsx`
- **Measures Taken:**
  - Added composite index `ix_appointments_doctor_date_status` on `(doctor_id, date, status)` in `Appointment`.
  - Validated `from_date <= to_date` on `GET /api/v1/appointments` (returning `400 Bad Request` when inverted) and non-blank `patient_name` on `AppointmentCreateRequest`.
  - Standardized default clinic `location` to `"India"` in `Tenant`, `app/onboarding/page.tsx`, and `ProfileTab.tsx`.
  - Hardened staff phone validation (Issue #75): `validate_staff_phone` enforces 10-digit Indian mobile numbers (`^[6-9]\d{9}$`) and rejects repeated local digits across 1–4 digit international country codes; `parsePhoneWithCountry` respects explicit dial-code whitespace boundaries; `CountryPhoneInput` tracks `lastEmittedValueRef`; and `StaffTab` resets `staffFormTouched` on modal open/submit.

#### 5. Automated Verification
- **Files:** `backend/tests/test_professional_practices_edge_cases.py`, `backend/tests/test_scalability_and_best_practices.py`, `scripts/test_issue75_staff_phone_validation.mjs`, `package.json`
- **Measures Taken:**
  - Added backend test suites covering centralized exception handlers, transaction rollback, repository isolation/escaping, pagination, date-range validation, and query-count/index scalability.
  - Added `test:issue75` (`scripts/test_issue75_staff_phone_validation.mjs`) to `npm test`.

### Phase 9: Clinic-Centric Settings, Storage Hardening & Media CSP

#### 1. Tenant-Level Clinic Settings Schema & Migration
- **Files:** [`backend/alembic/versions/017_add_clinic_settings_to_tenants.py`](../backend/alembic/versions/017_add_clinic_settings_to_tenants.py), [`backend/app/models/tenant.py`](../backend/app/models/tenant.py), [`backend/app/schemas/profile.py`](../backend/app/schemas/profile.py), [`backend/app/schemas/auth.py`](../backend/app/schemas/auth.py)
- **Detail:**
  - Added `clinic_phone`, `clinic_email`, `clinic_bio`, and `clinic_logo_url` columns to `tenants` via Alembic migration `017_add_clinic_settings_to_tenants`.
  - Added `ClinicSettingsResponse` and `ClinicSettingsUpdateRequest` with explicit-clear (`""`) vs. owner-fallback (`None`) semantics for `clinic_phone` and `clinic_email`, plus URL/key validation for `clinic_logo_url`.
  - Updated `TenantResponse` in `auth.py` to resolve `clinic_logo_url` through `resolve_storage_url`.

#### 2. Hardened Clinic Logo Upload & Storage Key Lifecycle
- **Files:** [`backend/app/api/routes/doctor.py`](../backend/app/api/routes/doctor.py), [`backend/app/core/storage.py`](../backend/app/core/storage.py)
- **Detail:**
  - Added `GET /api/v1/doctor/clinic-settings` (accessible to clinic owners and staff) and owner-only `PUT /api/v1/doctor/clinic-settings` + `POST /api/v1/doctor/clinic-logo` (`require_doctor_owner`).
  - Enforced 2MB max file size, empty-file rejection, strict raster MIME whitelist (`image/png`, `image/jpeg`, `image/webp`), magic-byte header verification (`_has_valid_image_signature`), and MIME-derived file extensions.
  - Added `normalize_storage_key` and `resolve_storage_url` in `storage.py` so `tenants.clinic_logo_url` stores normalized storage keys and deletes superseded `clinic_logos/` files on replacement or removal.

#### 3. Buffered Frontend Upload & Media CSP Configuration
- **Files:** [`hooks/useBufferedImageUpload.ts`](../hooks/useBufferedImageUpload.ts), [`components/ui/ImageUploader.tsx`](../components/ui/ImageUploader.tsx), [`components/dashboard/SettingsTab.tsx`](../components/dashboard/SettingsTab.tsx), [`next.config.mjs`](../next.config.mjs)
- **Detail:**
  - Created `useBufferedImageUpload` and `ImageUploader` to preview selected logos locally via `URL.createObjectURL` and defer `POST /api/v1/doctor/clinic-logo` until explicit form submission, preventing orphaned uploads on cancel.
  - Expanded `img-src` in `next.config.mjs` CSP to include `blob:`, `https://*.amazonaws.com`, `https://*.r2.cloudflarestorage.com`, and dynamic `mediaOrigin` derived from `NEXT_PUBLIC_S3_PUBLIC_DOMAIN` / `S3_PUBLIC_CUSTOM_DOMAIN`.
- **Verification:** Added [`backend/tests/test_clinic_settings.py`](../backend/tests/test_clinic_settings.py) covering owner/staff RBAC, logo validation, storage key normalization, old-logo cleanup, and contact override semantics.

---

### Phase 10: Database Pooling, Auth/Staff Hardening & Edge-Case Validation

#### 1. Connection Pooling & Resilient Session Lifecycle
- **File:** [`backend/app/core/database.py`](../backend/app/core/database.py)
- **Detail:**
  - Configured SQLAlchemy `create_engine` with `pool_pre_ping=True`, `pool_size=3`, `max_overflow=5`, and `pool_recycle=300` so stale connections are transparently recycled without issuing an extra `SELECT 1` per request.
  - Added `create_session_with_retry()` decorated with `tenacity` (`stop_after_attempt(3)`, exponential backoff on `OperationalError`), and ensured `get_db()` rolls back on exceptions and always closes the session in `finally`.

#### 2. Strict JWT Claims & Mandatory Password Change Enforcement
- **File:** [`backend/app/api/deps.py`](../backend/app/api/deps.py)
- **Detail:**
  - Restricted `user_type` strictly to `"doctor"` or `"staff"` and rejected missing, boolean, or non-integer `token_version` claims on staff JWTs (`401 Unauthorized`).
  - Enforced `must_change_password` in `get_current_doctor`: staff with pending password changes are blocked with `403 Forbidden` on all routes except `/api/v1/auth/change-password` and `/api/v1/auth/me`.

#### 3. Input Validation & SQL Wildcard Escaping
- **Files:** [`backend/app/schemas/staff.py`](../backend/app/schemas/staff.py), [`backend/app/services/staff_service.py`](../backend/app/services/staff_service.py), [`backend/app/schemas/appointment.py`](../backend/app/schemas/appointment.py)
- **Detail:**
  - Added `validate_non_blank_text` on `StaffMemberCreate` / `StaffMemberUpdate` (`full_name`, `role`, `department`) and strict `validate_staff_username` rejecting `@` and invalid characters.
  - Added `_escape_like()` with `escape="\\"` in `StaffService.list_staff` to prevent `%`, `_`, and `\` from acting as unintended SQL `ILIKE` wildcards in `department`, `role`, and `search` filters.
  - Hardened `AppointmentCreateRequest` and `AppointmentRescheduleRequest` validation to reject whitespace-only `patient_name`, enforce `patient_age` (`0..130`), `patient_gender` (`Male`/`Female`/`Other`), `reason` (`<=1000`), `notes` (`<=5000`), and `end_time > start_time`.
- **Verification:** Added edge-case tests in [`backend/tests/test_edge_cases.py`](../backend/tests/test_edge_cases.py), [`backend/tests/test_appointment_overlap.py`](../backend/tests/test_appointment_overlap.py), and [`backend/tests/test_clinic_settings.py`](../backend/tests/test_clinic_settings.py).

---

### Phase 11: Architecture Milestone Hardening (`#87`, `#88`, `#90`, `#91`, `#93`, `#94`, `#95`, `#101`)

Full details and verification records are maintained in [`architecture_hardening_log.md`](./architecture_hardening_log.md).

#### 1. Calendar Query Scalability & Eager-Loaded Auth Context (`#87`)
- **Files:** [`backend/app/services/schedule_service.py`](../../backend/app/services/schedule_service.py), [`backend/app/services/calendar_service.py`](../../backend/app/services/calendar_service.py), [`backend/app/api/routes/calendar.py`](../../backend/app/api/routes/calendar.py), [`backend/app/api/deps.py`](../../backend/app/api/deps.py)
- **Detail:** Preloaded `Doctor`, `StaffMember`, active staff doctors, `Schedule`, and `Appointment` collections in `get_doctor_calendar()` and forwarded them to `generate_available_slots()` with tenant and active-status guards, reducing a 31-day calendar request to `<= 8` SQL queries (`O(1)`). Eager-loaded `Doctor.tenant` in `get_current_doctor()`.

#### 2. Concurrency Locks, Atomic Lockouts & Session Lifecycle (`#90`, `#91`)
- **Files:** [`backend/app/services/schedule_service.py`](../../backend/app/services/schedule_service.py), [`backend/app/services/appointment_service.py`](../../backend/app/services/appointment_service.py), [`backend/app/api/routes/schedule.py`](../../backend/app/api/routes/schedule.py), [`backend/app/services/auth_service.py`](../../backend/app/services/auth_service.py), [`backend/app/core/database.py`](../../backend/app/core/database.py)
- **Detail:** Added `lock_doctor_for_scheduling()` (`SELECT ... FOR UPDATE` on PostgreSQL) across booking, rescheduling, schedule create/delete, and working-hours updates to close schedule-vs-booking TOCTOU races. Replaced read-modify-write `failed_login_attempts` updates with atomic SQL `_increment_doctor_failed_attempts()`. Removed the misleading `@retry` decorator from lazy `create_session_with_retry()` in `database.py` in favor of `pool_pre_ping=True`.

#### 3. Rate Limiter, APK Workspace Cleanup, Docker/CI & `apiFetch` Resilience (`#88`, `#93`, `#94`, `#95`, `#101`)
- **Files:** [`backend/app/core/rate_limit.py`](../../backend/app/core/rate_limit.py), [`backend/app/services/app_build_service.py`](../../backend/app/services/app_build_service.py), [`backend/Dockerfile`](../../backend/Dockerfile), [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml), [`lib/api.ts`](../../lib/api.ts), [`scripts/test_api_fetch_resilience.mjs`](../../scripts/test_api_fetch_resilience.mjs)
- **Detail:** Switched SlowAPI to `moving-window` and restricted `X-Forwarded-For` / `X-Real-IP` trust to `TRUSTED_PROXY_COUNT > 0`. Added `finally` cleanup in `run_gradle_build()` and pre-thread error cleanup in `app_build_service.py`. Updated Docker `HEALTHCHECK` to `/api/v1/health/database` (`timeout=4`), added `--workers ${UVICORN_WORKERS:-1}`, and added `production` branch triggers in `ci.yml`. Hardened `apiFetch()` with `AbortController` timeouts and bounded abort-aware `GET`-only retries.

