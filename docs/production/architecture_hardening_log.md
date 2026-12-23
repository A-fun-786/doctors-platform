# Architecture Milestone Hardening Log (`archicture-issue`)

**Date:** December 9, 2026  
**Branch:** `archicture-issue` (branched from `develop` at `149c3d9`)  
**Issues Covered:** `#87` (S2, S3), `#88` (R1), `#90` (R3), `#91` (R4), `#93` (R6), `#94` (R7), `#95` (R8), `#101` (R9)  
**Scope:** Calendar & Auth Query Scalability, Rate Limiter Security, Concurrency & Lockout Atomicity, Database Session Lifecycle, APK Workspace Cleanup, Container/CI Hardening, and Frontend `apiFetch` Resilience

---

## 1. Summary of Architecture Hardening Changes

| Issue | Scope | Summary |
|---|---|---|
| `#87` | Calendar N+1 & Tenant Eager-Loading | Pre-fetch clinic `Doctor`, target `StaffMember`, active staff doctors, schedules, and appointments once per calendar request; eager-load `Doctor.tenant` in `get_current_doctor()`. |
| `#101` | Rate Limiter & Proxy Spoofing Guard | Switch SlowAPI `Limiter` to `strategy="moving-window"` and ignore `X-Forwarded-For` / `X-Real-IP` unless `TRUSTED_PROXY_COUNT > 0`. |
| `#91` | Scheduling TOCTOU & Atomic Lockout | Serialize booking/rescheduling and schedule/working-hours mutations per clinic on PostgreSQL via `lock_doctor_for_scheduling()`; increment `Doctor.failed_login_attempts` atomically in SQL. |
| `#90` | Database Session Lifecycle | Remove the misleading `@retry` decorator from `create_session_with_retry()` (which only returned lazy `SessionLocal()`) and rely on `pool_pre_ping=True`. |
| `#94` | APK Build Workspace Cleanup | Always delete ephemeral Gradle workspaces in `finally` blocks across `run_gradle_build()`, `prepare_project_workspace()`, and thread startup, while keeping build logs in `LOGS_DIR`. |
| `#88`, `#93` | Docker Healthcheck, Workers & CI | Probe `/api/v1/health/database` with `timeout=4` in Docker `HEALTHCHECK`, parameterize `--workers ${UVICORN_WORKERS:-1}`, and trigger CI on `production` alongside `main` and `develop`. |
| `#95` | Frontend `apiFetch` Timeouts & Retries | Add `AbortController` request timeouts (`10s` `GET`/`HEAD`, `20s` mutations), bounded `GET`-only retries on `502`/`503`/`504` and transient network/timeout errors, and abort-aware exponential backoff with jitter. |

---

## 2. Detailed Changes & Gap-Fill Refinements

### 2.1 Eliminate Calendar N+1 Queries & Eager-Load `Doctor.tenant` (`#87`)
- **Files:**
  - [`backend/app/services/schedule_service.py`](../../backend/app/services/schedule_service.py)
  - [`backend/app/services/calendar_service.py`](../../backend/app/services/calendar_service.py)
  - [`backend/app/api/routes/calendar.py`](../../backend/app/api/routes/calendar.py)
  - [`backend/app/api/deps.py`](../../backend/app/api/deps.py)
- **Implementation:**
  - Extended `generate_available_slots()` with optional `preloaded_schedules`, `preloaded_appointments`, `preloaded_doctor`, `preloaded_active_staff_doctors`, and `preloaded_target_staff` parameters (all defaulting to `None` for full backward compatibility with direct callers).
  - Enforced `preloaded_target_staff.doctor_id == doctor_id` tenant scoping and filtered `preloaded_appointments` to `status in ("BOOKED", "COMPLETED")` inside `generate_available_slots()` so direct callers passing preloaded lists cannot leak cross-tenant staff or `CANCELLED` bookings.
  - Updated `get_doctor_calendar()` in `calendar.py` and `calendar_service.py` to pass the already-loaded `current_doctor` (`preloaded_doctor=doctor`) and pre-fetch `target_staff` or active staff doctors once before iterating over `active_dates`.
  - Updated `get_current_doctor()` in `deps.py` to eager-load `StaffMember.doctor -> Doctor.tenant` and `Doctor.tenant` via `joinedload()`.
- **Tests:** `test_calendar_31_day_avoids_n_plus_one_queries` in [`backend/tests/test_scalability_and_best_practices.py`](../../backend/tests/test_scalability_and_best_practices.py) uses future dates (`date.today() + 1`..`+31`) and asserts `query_count <= 8` plus exact slot lists for both clinic-wide (`staff_id=None`) and practitioner-filtered (`staff_id=...`) requests.

### 2.2 Moving-Window Rate Limiter & Trusted Proxy Guard (`#101`)
- **Files:**
  - [`backend/app/core/rate_limit.py`](../../backend/app/core/rate_limit.py)
- **Implementation:**
  - Configured `Limiter(..., strategy="moving-window")` to eliminate fixed-window boundary burst exploits.
  - Updated `get_client_ip(request)` so `X-Forwarded-For` and `X-Real-IP` are inspected **only** when `TRUSTED_PROXY_COUNT > 0` (selecting `hops[max(0, len(hops) - trusted_count)]`). When `TRUSTED_PROXY_COUNT <= 0`, proxy headers are ignored and `request.client.host` (or `"127.0.0.1"`) is used.
- **Tests:**
  - Split [`backend/tests/core/test_proxy_and_security_headers.py`](../../backend/tests/core/test_proxy_and_security_headers.py) into `test_get_client_ip_resolution`, `test_get_client_ip_ignores_spoofed_headers_when_untrusted` (verifying `0` and `-1`), and `test_limiter_uses_moving_window_strategy`.
  - Updated multi-IP `X-Forwarded-For` tests in [`backend/tests/test_staff_auth.py`](../../backend/tests/test_staff_auth.py) and [`backend/tests/test_staff_reset_code.py`](../../backend/tests/test_staff_reset_code.py) to configure `TRUSTED_PROXY_COUNT=1`.

### 2.3 Schedule-vs-Booking TOCTOU Lock & Atomic Lockout Counter (`#91`)
- **Files:**
  - [`backend/app/services/schedule_service.py`](../../backend/app/services/schedule_service.py)
  - [`backend/app/services/appointment_service.py`](../../backend/app/services/appointment_service.py)
  - [`backend/app/api/routes/schedule.py`](../../backend/app/api/routes/schedule.py)
  - [`backend/app/services/auth_service.py`](../../backend/app/services/auth_service.py)
- **Implementation:**
  - Added `lock_doctor_for_scheduling(db, doctor_id)` to execute `SELECT id FROM doctors WHERE id = :doctor_id FOR UPDATE` when the SQLAlchemy bind dialect is `postgresql` (no-op on SQLite).
  - Invoked `lock_doctor_for_scheduling` once at the start of `_stage_appointment()` (covering `create_appointment` and `create_appointment_with_idempotency`), before `_validate_slot_against_schedule()` in `reschedule_appointment()`, at the start of `create_schedule_entries()` and `delete_schedule_entry()`, and at the start of `update_doctor_working_hours()`.
  - Added `_increment_doctor_failed_attempts(db, doctor)` using an atomic SQL `UPDATE` (`func.coalesce(Doctor.failed_login_attempts, 0) + 1` with `synchronize_session="fetch"`, `db.flush()`, and `db.refresh(doctor, attribute_names=["failed_login_attempts"])`) across `login_email()`, `verify_email()`, and `reset_password()`.
- **Tests:**
  - Added `test_lock_doctor_for_scheduling_uses_for_update_on_postgres` and `test_lock_doctor_for_scheduling_noop_on_sqlite_and_called_once_per_booking` in [`backend/tests/test_appointment_overlap.py`](../../backend/tests/test_appointment_overlap.py).
  - Added `test_increment_doctor_failed_attempts_is_atomic` in [`backend/tests/auth/test_password_reset.py`](../../backend/tests/auth/test_password_reset.py), verifying stale in-memory counters still advance atomically and lock the account at attempt 5 via `AuthService.login_email`.

### 2.4 Remove Misleading No-Op DB Retry Wrapper (`#90`)
- **Files:**
  - [`backend/app/core/database.py`](../../backend/app/core/database.py)
- **Implementation:**
  - Removed the `@retry(...)` decorator (and unused `OperationalError` / `tenacity` imports) from `create_session_with_retry()`, because `SessionLocal()` is lazy and never opens a DB connection at construction time. Connection liveness continues to be verified on pool checkout via `pool_pre_ping=True`.
- **Tests:** Updated `test_database_pool_pre_ping_and_session_creation` in [`backend/tests/core/test_productionization.py`](../../backend/tests/core/test_productionization.py).

### 2.5 Fix Unbounded APK Build Workspace Disk Leak (`#94`)
- **Files:**
  - [`backend/app/services/app_build_service.py`](../../backend/app/services/app_build_service.py)
- **Implementation:**
  - Added a `finally:` block in `run_gradle_build()` to remove `workspace_path` via `shutil.rmtree(workspace_path, ignore_errors=True)` on success, failure, timeout, and unexpected exceptions, while preserving log files in `LOGS_DIR` and omitting stale `workspace_path` from failed task records.
  - Wrapped `prepare_project_workspace()` post-copy template injection and `thread.start()` in `trigger_app_build()` with cleanup guards so failures before `run_gradle_build()` starts cannot leak directories either.
- **Tests:** Added `test_run_gradle_build_cleans_workspace_on_success_and_failure` in [`backend/tests/app_build/test_app_build.py`](../../backend/tests/app_build/test_app_build.py) covering success, Gradle exit code `1`, and `subprocess.TimeoutExpired`, with `_BUILD_TASKS` cleanup in `finally`.

### 2.6 Container DB Healthcheck, Workers & CI Branch Coverage (`#88`, `#93`)
- **Files:**
  - [`backend/Dockerfile`](../../backend/Dockerfile)
  - [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)
- **Implementation:**
  - Updated Docker `HEALTHCHECK` to probe `/api/v1/health/database` with `timeout=4` so a hung socket cannot exceed the container's 5-second healthcheck timeout.
  - Added `--workers ${UVICORN_WORKERS:-1}` to `uvicorn` in `CMD` (defaulting safely to `1` until managed Redis is attached).
  - Updated CI `push` and `pull_request` branch filters from `[main, develop]` to `[main, develop, production]`.

### 2.7 Frontend Request Timeouts & Bounded `GET` Retries (`#95`)
- **Files:**
  - [`lib/api.ts`](../../lib/api.ts)
  - [`package.json`](../../package.json)
  - [`scripts/test_api_fetch_resilience.mjs`](../../scripts/test_api_fetch_resilience.mjs)
- **Implementation:**
  - Extended `ApiFetchOptions` with `timeoutMs?: number`, `retries?: number`, and `retryDelayMs?: number`.
  - Implemented `fetchWithTimeout()` using `AbortController`, forwarding any caller `AbortSignal`, distinguishing timeout aborts (`"Request timed out. Please check your connection and try again."`) from caller cancellations, and clearing timers/listeners in `finally`.
  - Defaulted timeouts to `10_000` ms (`GET`/`HEAD`) and `20_000` ms (mutations), clamped `retries` (`Math.max(0, retries ?? 2)` for `GET`, `0` for non-`GET`), and restricted retries strictly to `GET` on `{502, 503, 504}` or transient network/timeout rejections.
  - Added abort-aware exponential backoff with bounded jitter, cancelled unconsumed retry response bodies (`void response.body?.cancel().catch(() => {})`), and emitted `logger.warn` diagnostics on retry attempts.
- **Tests:** Created [`scripts/test_api_fetch_resilience.mjs`](../../scripts/test_api_fetch_resilience.mjs) and wired `npm run test:api-resilience` into `npm test` (`7/7` checks covering `GET` 503 retry, `POST` non-retry, timeout error, caller abort propagation, network error retry, retry exhaustion, and abort during backoff).

---

## 3. Verification Results

| Check | Command | Outcome |
|---|---|---|
| Backend Tests | `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests -q` | **412 passed** |
| Frontend Tests | `npm test` | **Passed** (all suites, including `7/7` `test:api-resilience`) |
| TypeScript Check | `npx tsc --noEmit` | **Passed** (`0` errors) |
| ESLint | `npm run lint` | **Passed** (`No ESLint warnings or errors`) |
| Production Build | `npm run build` | **Passed** (`next build` compiled all 13 routes) |

---

## 4. Post-Milestone Hardening Refinements (December 2026)

- **Strict Local Hostname Classification (`backend/app/core/config.py`, `csrf.py`, `handoff_service.py`):** Added `is_local_hostname(host)` (matching only `localhost`, `127.0.0.1`, `*.localhost`, or `*.nip.io`, ignoring `:port`) to replace naive substring checks in `tenant_base_url()`, `validate_cookie_csrf()`, and `apex_base_url()`.
- **Full Appointment Mutation Locking (`backend/app/services/appointment_service.py`):** Extended `lock_doctor_for_scheduling(db, doctor_id)` to `cancel_appointment()` and `complete_appointment()`, and moved the lock to the start of `reschedule_appointment()` before reading the appointment row.
- **SES Client Timeouts & Retries (`backend/app/services/email_service.py`):** Configured `SESEmailBackend` with `botocore.config.Config(connect_timeout=5, read_timeout=10, retries={"max_attempts": 2, "mode": "standard"})`.
- **`apiFetch` Empty-Body & Storage Guards (`lib/api.ts`):** Updated `apiFetch()` to parse `response.text()` safely (returning `undefined` on empty bodies) and guarded `BRAND_CONFIG?.storage` reads in `clearLegacyAuthStorage()`.

---

## 5. Follow-Up Roadmap (Next Phases)
- **Chat 2 — Async I/O & Public Caching (`#92` R5, `#87` S4/S5):** Background email dispatch, pooled HTTP client with timeout for Google token verification, Next.js ISR on `app/[slug]/page.tsx`, public slot cache key restructure, keyset pagination, and expired token cleanup.
- **Chat 3 — Cookie Auth & Postgres Migration Tests (`#95` R8, `#38`):** Move JWT storage from `localStorage` to `HttpOnly; Secure; SameSite=Lax` cookies with refresh rotation, and run populated PostgreSQL Alembic upgrade/downgrade verification in CI.
- **Infra / GitOps Cutover (`#88`, `#90`, `#93`, `#94`, `#101`):** Provision managed Redis (`REDIS_URL`), enable R2/S3 storage (`STORAGE_BACKEND=s3`), use Neon `-pooler`, scale `UVICORN_WORKERS=2` and multi-replica Railway deployment, reconcile branches (`main`/`develop`/`production`), and automate `pg_dump` backups.
