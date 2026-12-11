# Execution Plan: Remaining Architecture Milestone Issues (`#38`, `#87`, `#88`, `#89`, `#90`, `#92`, `#93`, `#94`, `#95`, `#101`)

**Feature Slug:** `check-other-pendin-issues-from-archi`  
**Baseline Branch:** `archicture-issue` (HEAD `ab81655`)  
**Scope:** Close every remaining code, schema, test, CI/CD, and operational gap across the 11 open issues in the `architecture` GitHub milestone (`#38`, `#87`, `#88`, `#89`, `#90`, `#91`, `#92`, `#93`, `#94`, `#95`, `#101`).

> **Already Completed on Baseline (`archicture-issue` `ab81655`):**
> - `#87` (S2/S3): Calendar 31-day N+1 preload (`calendar_service.py`, `schedule_service.py`) and `Doctor.tenant` eager loading (`deps.py`).
> - `#88` (Docker/Worker flags): `/api/v1/health/database` `HEALTHCHECK` and `--workers ${UVICORN_WORKERS:-1}` in `backend/Dockerfile`.
> - `#89` (interim lock & durable idempotency): `_slot_cache_lock` + Redis backend in `cache.py`; `idempotency_records` table + `idempotency_service.py` (Migration `019`).
> - `#90` (no-op retry removal): Removed misleading `@retry` from `create_session_with_retry()` in `database.py`.
> - `#91`: `uq_staff_doctor_no_overlap` GiST exclusion / SQLite overlap triggers, `lock_doctor_for_scheduling()`, and atomic `_increment_doctor_failed_attempts()` (100% code-complete; Postgres migration verification covered in Phase 3 under `#38`).
> - `#93` (CI triggers): `.github/workflows/ci.yml` updated for `[main, develop, production]`.
> - `#94` (workspace cleanup): `finally:` cleanup in `app_build_service.py`.
> - `#95` (`apiFetch` timeouts & retries): `AbortController` timeouts + bounded `GET` retries in `lib/api.ts` + `scripts/test_api_fetch_resilience.mjs`.
> - `#101`: `moving-window` SlowAPI `Limiter` + `TRUSTED_PROXY_COUNT` proxy header guard in `rate_limit.py`.

---

## Phase 1: Async Email Dispatch & Pooled External I/O (`#92` / R5)

### Goal & Architectural Choices
- **Goal:** Prevent slow or degraded external email providers (SMTP/Resend/SES) and Google OAuth JWKS fetches from pinning SQLAlchemy `QueuePool` connections (`pool_size=3, max_overflow=5`) or threadpool workers.
- **Architectural Choices:**
  1. **Commit-Before-Dispatch & `BackgroundTasks`:** In `backend/app/api/routes/auth.py` and `backend/app/services/auth_service.py`, inject FastAPI `BackgroundTasks` into `email_register`, `resend_verification`, and `forgot_password`. Commit all DB state and let the request's `Depends(get_db)` session exit **before** email network I/O runs.
  2. **Post-Send Short-Lived Session for `sent_at` / Token Superseding:** Background task helper `_dispatch_verification_email_task` / `_dispatch_password_reset_email_task` performs external I/O outside any DB session, then opens a brief `SessionLocal()` session solely to stamp `sent_at` (and mark prior unused tokens `used_at` on resend/reset) if delivery succeeds. If delivery fails, prior usable tokens remain intact and errors are logged structurally.
  3. **API Contract & Existing Test Alignment:** Because `register`, `resend-verification`, and `forgot-password` enqueue delivery asynchronously, `register` returns `verification_email_sent: bool` (reflecting immediate queue/legacy inline mode or updated queued semantics) and `resend-verification` returns `202 Accepted` / `200 OK` immediately without blocking on SMTP/Resend timeouts; `AuthService` retains a helper or `BackgroundTasks` integration so `TestClient` executes background tasks synchronously in tests while production Uvicorn runs them after response flush.
  4. **Pooled HTTP Clients with Explicit Timeouts:**
     - `backend/app/core/security.py` (`verify_google_token`): Replace per-call `google_requests.Request()` with a module-level thread-safe pooled `requests.Session` (`HTTPAdapter(pool_connections=10, pool_maxsize=20)`), enforce a `5.0s` request timeout, and attach a TTL-cached cert fetcher (`TTLCache(maxsize=4, ttl=300)` + `RLock`) so Google JWKS certs are not re-fetched on every login.
     - `backend/app/services/email_service.py` (`ResendEmailBackend`): Replace per-send `with httpx.Client(timeout=10.0)` with a shared `httpx.Client(timeout=httpx.Timeout(5.0, connect=3.0, read=5.0))` protected by lifecycle cleanup on app shutdown.

### Files
- Modify: `backend/app/api/routes/auth.py`
- Modify: `backend/app/services/auth_service.py`
- Modify: `backend/app/schemas/auth.py` (add optional `verification_email_queued` / keep `verification_email_sent` backward-compatible)
- Modify: `backend/app/core/security.py`
- Modify: `backend/app/services/email_service.py`
- Modify: `backend/app/main.py` (close pooled HTTP clients cleanly in `lifespan` shutdown)
- Modify: `backend/tests/auth/test_auth_verification.py` (align delivery failure assertions with non-blocking `BackgroundTasks` + verify DB session is closed prior to I/O)
- Create: `backend/tests/auth/test_async_io_and_pooling.py`

### Edge Cases
- Email provider hangs for 30s (`SMTPEmailBackend` with `@retry` or stalled Resend API): request returns immediately (`< 100ms`), `Depends(get_db)` connection returns to pool immediately, and concurrent health/calendar requests never hit `QueuePool` `TimeoutError`.
- Background task fails after `resend_verification`: previously issued valid verification token is NOT marked `used_at`, allowing the user to still verify with the prior email or retry.
- `SessionLocal()` inside background task encounters transient exception: wrapped in `try ... finally: bg_db.close()` so connections never leak.
- Google cert rotation (`kid` miss in cached JWKS): force-refresh cache once before rejecting token, while still capping network wait at `5.0s`.

### Planned Test Cases & Methods
| Test Case | Description | Method |
|---|---|---|
| `test_register_closes_request_db_before_email_io` | Assert `db.close()` / session release occurs before `email_service.send_verification_email` executes when `BackgroundTasks` runs | `integration` |
| `test_resend_and_forgot_password_do_not_hold_db_pool_on_slow_smtp` | Simulate 5s sleep in `email_service` with `pool_size=1, max_overflow=0`; verify concurrent `GET /api/v1/health/database` succeeds without pool starvation | `integration` |
| `test_resend_background_failure_preserves_prior_token` | When background email send fails/returns `False`, prior unused OTP remains valid and `sent_at` on new token stays `None` | `integration` |
| `test_verify_google_token_reuses_pooled_session_and_timeout` | Verify `google_requests.Request` reuses shared `requests.Session` with explicit `timeout=5.0` and caches cert responses across calls | `mock` |
| `test_resend_email_backend_reuses_httpx_client_with_timeout` | Verify `ResendEmailBackend` reuses a shared `httpx.Client` with `5.0s` timeout across multiple dispatches | `mock` |

---

## Phase 2: O(1) Versioned Slot Cache, Slug-Cache Lookup & Next.js ISR (`#87` S1/S3/S4, `#89`)

### Goal & Architectural Choices
- **Goal:** Eliminate DB queries on warm public slot cache hits, close the `?staff_id=...` cache-busting vector, replace $O(K)$ Redis `SCAN`+`DEL` invalidation with $O(1)$ versioned keys, and move `app/[slug]/page.tsx` from pure CSR to Next.js Edge ISR with on-demand revalidation.
- **Architectural Choices:**
  1. **$O(1)$ Versioned Slot Cache (`backend/app/core/cache.py`):**
     - Store a per-doctor monotonic version counter (`slot_ver:{doctor_id}` via Redis `INCR` and `_doctor_versions` dict under `threading.RLock()` in memory).
     - Key slot entries as `{doctor_id}:v{ver}:{staff_key}:{date.isoformat()}` where `staff_key = str(staff_uuid)` or `"all"`.
     - `invalidate_slot_cache(doctor_id)` simply increments `slot_ver:{doctor_id}` (or clears/increments global epoch when `doctor_id is None`) in $O(1)$ time with zero `SCAN` race conditions.
  2. **Slug-to-Tenant Cache & Pre-DB Validation (`backend/app/core/cache.py`, `backend/app/api/routes/schedule.py`):**
     - Cache `slug -> {"doctor_id": str, "is_active": bool}` in `cache.py` (60s TTL, invalidated when doctor/tenant status or slug updates).
     - In `get_public_available_slots`, validate `staff_id` UUID syntax **first** (400 Bad Request on malformed strings), look up `slug` in cache, and read/write `get_cached_slots(doctor_id, date, staff_id=parsed_uuid)` **before** querying PostgreSQL (`get_active_tenant_by_slug` runs only on slug cache miss).
     - Only cache valid `200 OK` slot lists; never cache `404`/`400` errors so nonexistent practitioner IDs cannot pollute cache memory.
  3. **Next.js ISR for `app/[slug]/page.tsx` (`#87` S4):**
     - Refactor `app/[slug]/page.tsx` into a Server Component (`export const revalidate = 60;`) that fetches initial `PublicDoctorProfileResponse` and `Practitioner[]` server-side using `fetch(..., { next: { revalidate: 60, tags: [`clinic-${slug}`] } })` and renders a dedicated client component `components/public-booking/PublicClinicPortal.tsx` holding the interactive booking/tab state.
     - Add `app/api/revalidate/route.ts` accepting `POST` with `x-revalidate-secret` header (`REVALIDATE_SECRET`) to call `revalidateTag(\`clinic-${slug}\`)` and `revalidatePath(\`/${slug}\`)`, triggered best-effort (non-blocking) from backend `doctor.py` / `staff.py` mutations when `FRONTEND_REVALIDATE_URL` and `REVALIDATE_SECRET` are configured.

### Files
- Modify: `backend/app/core/cache.py`
- Modify: `backend/app/core/config.py` (add `FRONTEND_REVALIDATE_URL`, `REVALIDATE_SECRET` optional settings)
- Modify: `backend/app/api/routes/schedule.py`
- Modify: `backend/app/api/routes/doctor.py` (invalidate slug/ISR tag on profile/clinic-settings/avatar updates)
- Modify: `backend/app/api/routes/staff.py` (trigger ISR tag revalidation on practitioner roster changes)
- Create: `components/public-booking/PublicClinicPortal.tsx`
- Modify: `app/[slug]/page.tsx` (Server Component with `revalidate = 60` + `generateMetadata` SEO tags)
- Create: `app/api/revalidate/route.ts`
- Modify: `backend/tests/core/test_productionization.py`
- Modify: `backend/tests/test_scalability_and_best_practices.py`
- Create: `scripts/test_public_isr_revalidation.mjs` (or integrate into `npm test`)

### Edge Cases
- Malformed `?staff_id=not-a-uuid` or arbitrary cache-busting query `?staff_id=foo`: immediately rejected with `400 Bad Request` before touching Redis or PostgreSQL.
- Unknown valid-UUID `?staff_id=<random-uuid>`: calls `generate_available_slots` -> `404 Not Found`; error is NOT cached (`set_cached_slots` skipped).
- Doctor updates clinic profile or books/cancels slot on Worker A: `slot_ver:{doctor_id}` increments atomically in Redis, immediately invalidating both `"all"` and every practitioner-specific cached slot key across all workers.
- `app/[slug]/page.tsx` backend API unreachable during build/ISR: graceful fallback error state or `notFound()` only on explicit `404`, avoiding caching 5xx error pages via `throw` so Next.js serves stale-while-revalidate.

### Planned Test Cases & Methods
| Test Case | Description | Method |
|---|---|---|
| `test_public_slot_cache_hits_zero_db_queries_for_clinic_and_staff` | Warm `GET /public/tenants/{slug}/available-slots` (both clinic-wide and `?staff_id=<uuid>`) executes 0 SQL queries on second request | `integration` |
| `test_public_slot_cache_rejects_malformed_staff_id_without_db_or_cache` | Passing `?staff_id=bad-id` returns `400` with 0 DB queries and 0 cache writes | `integration` |
| `test_versioned_slot_cache_invalidation_o1_across_staff_and_clinic` | Verify `invalidate_slot_cache(doctor_id)` bumps version counter and invalidates both clinic-wide and practitioner-specific keys without `SCAN` | `unit` |
| `test_slug_cache_invalidated_on_clinic_settings_update` | Verify updating clinic/tenant status or profile refreshes slug cache entry | `integration` |
| `test_public_clinic_page_isr_and_revalidate_route` | Verify `app/[slug]/page.tsx` exports `revalidate = 60` without top-level `"use client"`, and `app/api/revalidate/route.ts` rejects missing/invalid secret (`401`) and revalidates valid tags (`200`) | `unit` |

---

## Phase 3: Database Scaling, Keyset Pagination, Token Purge & Populated Migration Coverage (`#38`, `#87` S5, `#90`)

### Goal & Architectural Choices
- **Goal:** Eliminate linear $O(N)$ degradation on `appointments` pagination and `email_verification_tokens` growth, tune pool configuration for Neon `-pooler` + multi-worker deployments, and close `#38` with populated SQLite + PostgreSQL Alembic migration tests and `alembic check` in CI.
- **Architectural Choices:**
  1. **Verification Token Indexing & Batched Purge (`#87` S5):**
     - Add Alembic migration `027_architecture_indexes_and_cleanup` creating `ix_email_verification_tokens_expires_at` on `email_verification_tokens(expires_at)` and `ix_evt_doctor_purpose_expires` on `(doctor_id, purpose, expires_at)`.
     - Add `purge_expired_verification_tokens(db, now, batch_size=500)` and throttled `maybe_purge_expired_verification_tokens()` (invoked safely during verification/reset flows and exposed for scheduled cron/worker jobs).
  2. **Keyset (Cursor) Pagination on Appointments (`#87` S5):**
     - Add optional `cursor: Optional[str]` (base64url-encoded `(date, start_time, id)`) to `GET /api/v1/doctor/appointments`, `appointment_service.list_appointments`, and `AppointmentRepository.list_for_doctor`, ordering deterministically by `(Appointment.date.asc(), Appointment.start_time.asc(), Appointment.id.asc())`.
     - Return `next_cursor: Optional[str]` and `has_more: bool` in `AppointmentListResponse` (`backend/app/schemas/appointment.py`), keeping `page`/`page_size`/`total` intact so all existing dashboard/overview/test callers remain 100% backward-compatible. When `cursor` is provided, skip `OFFSET` scan and use keyset tuple comparison.
  3. **DB Pool & Timeout Tuning (`#90` / `#87` S3):**
     - Keep `DB_POOL_SIZE` / `DB_MAX_OVERFLOW` env-configurable in `config.py` and add `DB_POOL_TIMEOUT: int = 10` + PostgreSQL `connect_timeout=5` in `database.py` `connect_args` so stalled Neon endpoints fail fast instead of hanging indefinitely.
     - Document `DB_POOL_SIZE=10`, `DB_MAX_OVERFLOW=10` recommendation for Neon `-pooler` in `.env.example` / `docs/production/`.
  4. **Populated SQLite & PostgreSQL Migration Coverage (`#38`, `#93`):**
     - Create `backend/tests/test_migrations_populated.py`:
       - **SQLite Populated Test:** Upgrade to `016_staff_authentication`, seed doctors, tenants, staff members, and legacy appointments, upgrade through `017_multi_doctor_appointments` -> `023_remove_primary_doctor` -> `head`, verify indexes/triggers reject overlapping bookings and allow `CANCELLED` slots, then downgrade & re-upgrade cleanly.
       - **PostgreSQL Populated Test:** When `TEST_DATABASE_URL` uses `postgresql` (as in CI), create an isolated temporary PostgreSQL database/schema, run the same pre-`017` -> seed -> `head` upgrade, verify `btree_gist`, `uq_staff_doctor_no_overlap` (`ExclusionViolation`/`IntegrityError` on overlapping `[10:00, 10:30)` vs `[10:15, 10:45)`), `uq_staff_doctor_active_slot`, `uq_idempotency_doctor_endpoint_key`, and clean downgrade/re-upgrade.
     - Add `alembic check` step to `.github/workflows/ci.yml` after `alembic upgrade head` so model-vs-migration drift fails CI automatically.

### Files
- Create: `backend/alembic/versions/027_architecture_indexes_and_cleanup.py`
- Modify: `backend/app/models/verification_token.py`
- Modify: `backend/app/services/auth_service.py` (add `purge_expired_verification_tokens` / `maybe_purge_expired_verification_tokens`)
- Modify: `backend/app/core/config.py`
- Modify: `backend/app/core/database.py`
- Modify: `backend/app/repositories/appointment_repository.py`
- Modify: `backend/app/services/appointment_service.py`
- Modify: `backend/app/api/routes/appointment.py`
- Modify: `backend/app/schemas/appointment.py`
- Modify: `.github/workflows/ci.yml` (add `alembic check`)
- Create: `backend/tests/test_migrations_populated.py`
- Modify: `backend/tests/test_scalability_and_best_practices.py`

### Edge Cases
- Malformed or tampered `cursor` parameter on `GET /api/v1/doctor/appointments`: reject with `400 Bad Request` rather than `500`.
- Two appointments sharing identical `(date, start_time)` across different staff doctors in the same clinic: tie-breaker `Appointment.id.asc()` in cursor tuple `(date, start_time, id)` guarantees zero skipped or duplicated rows across pages.
- PostgreSQL migration test in CI shares server with `doctor_platform_ci`: must use an isolated temporary database (`CREATE DATABASE ...`) and drop it in `finally`, never mutating `doctor_platform_ci`.
- `purge_expired_verification_tokens` only deletes tokens where `expires_at < now - grace_period` (never active tokens).

### Planned Test Cases & Methods
| Test Case | Description | Method |
|---|---|---|
| `test_populated_sqlite_migration_017_through_head_and_overlap_triggers` | Seed data pre-`017`, upgrade to `head`, verify triggers reject overlapping active appointments while allowing `CANCELLED`, test downgrade/re-upgrade | `integration` |
| `test_populated_postgres_migration_chain_and_gist_constraint` | Runs against PostgreSQL in CI (`TEST_DATABASE_URL`); seeds pre-`017` data, upgrades to `head`, verifies `uq_staff_doctor_no_overlap` GiST exclusion & unique indexes | `integration` |
| `test_keyset_cursor_pagination_no_duplicates_or_skips` | Paginate across appointments sharing identical `(date, start_time)` across staff doctors using `next_cursor` and verify exact parity with full list | `integration` |
| `test_invalid_appointment_cursor_returns_400` | Malformed base64/JSON cursor returns `400 Bad Request` | `integration` |
| `test_purge_expired_verification_tokens_batch_and_active_safety` | Verify expired tokens are deleted up to `batch_size` while unexpired tokens are preserved | `integration` |

---

## Phase 4: APK Build Isolation, Concurrency Bounds & Artifact Retention (`#94` / `#87` S6)

### Goal & Architectural Choices
- **Goal:** Prevent OOM kills and disk exhaustion when `ENABLE_ANDROID_APK_BUILDS=True`, store built APKs durably in R2/S3 when `STORAGE_BACKEND=s3`, and provide a clean offloaded build runner abstraction so production API pods never execute Gradle locally.
- **Architectural Choices:**
  1. **Bounded Concurrency Semaphore (`backend/app/services/app_build_service.py`):**
     - Add `MAX_CONCURRENT_APK_BUILDS: int = 1` in `config.py`. Enforce a non-blocking `threading.Semaphore` check in `trigger_app_build()` (raising HTTP `429 Too Many Requests` / `503` when build slots are saturated) and guarantee `semaphore.release()` in `run_gradle_build()`'s `finally` block.
  2. **Artifact Retention & Orphan Pruning:**
     - Add `prune_old_build_artifacts(max_age_seconds=86400, max_apks=50)` removing stale `APKS_DIR/*.apk`, `LOGS_DIR/*.log`, and any orphaned `WORKSPACES_DIR/*` directories older than threshold; run on startup (best-effort) and after build completion.
  3. **Cloud Storage (R2/S3) Upload & Download (`#94`):**
     - On successful Gradle build, upload the `.apk` to `get_storage().save_file(..., destination_path=f"apks/{final_apk_name}", content_type="application/vnd.android.package-archive")`.
     - When `STORAGE_BACKEND == "s3"`, remove local APK copy after upload and redirect/serve `/doctor/app/download/{task_id}` via `get_storage().get_url(storage_key)` (or stream from storage), keeping `get_build_status` / `get_latest_doctor_apk` resilient across replicas.
  4. **Build Offload Dispatcher (`APK_BUILD_MODE`):**
     - Add `APK_BUILD_MODE: str = "local"` (`local | webhook | disabled`) + `APK_BUILD_WEBHOOK_URL` / `APK_BUILD_WEBHOOK_SECRET` in `config.py` (enforcing in `validate_production_settings` that `ENABLE_ANDROID_APK_BUILDS=True` in `production` requires `APK_BUILD_MODE=webhook` rather than `local` in-process Gradle!).

### Files
- Modify: `backend/app/core/config.py`
- Modify: `backend/app/services/app_build_service.py`
- Modify: `backend/app/api/routes/app_build.py`
- Modify: `backend/app/main.py` (best-effort orphan workspace/artifact prune on startup when builds dir exists)
- Modify: `backend/tests/app_build/test_app_build.py`

### Edge Cases
- Concurrent build burst (`MAX_CONCURRENT_APK_BUILDS=1` with 2 simultaneous `POST /doctor/app/build` requests): 1st runs, 2nd fails fast with `429`/`503` without spawning a second 1.5 GB Gradle JVM.
- `run_gradle_build()` throws or times out before Gradle completes: semaphore is ALWAYS released and `workspace_path` is ALWAYS deleted.
- `APK_BUILD_MODE=local` + `ENABLE_ANDROID_APK_BUILDS=True` + `ENVIRONMENT=production`: blocked at startup by `Settings.validate_production_settings()` so API pods cannot accidentally run Gradle in production.

### Planned Test Cases & Methods
| Test Case | Description | Method |
|---|---|---|
| `test_apk_build_concurrency_semaphore_rejects_excess_concurrent_builds` | With `MAX_CONCURRENT_APK_BUILDS=1` and 1 build active, second `POST /doctor/app/build` returns `429`/`503` and semaphore releases after completion/failure | `integration` |
| `test_prune_old_build_artifacts_removes_stale_workspaces_logs_and_apks` | Seed expired/excess files in `WORKSPACES_DIR`, `APKS_DIR`, `LOGS_DIR` and verify stale items are pruned while recent ones remain | `unit` |
| `test_successful_apk_build_uploads_to_storage_backend` | Mock `get_storage()` (`S3Storage`-like) and verify APK is saved under `apks/...` and download resolves via storage | `mock` |
| `test_production_settings_rejects_local_apk_builds_when_enabled` | Verify `ENVIRONMENT=production`, `ENABLE_ANDROID_APK_BUILDS=True`, `APK_BUILD_MODE=local` raises `ValueError` | `unit` |

---

## Phase 5: HttpOnly Cookie Auth, Refresh Token Rotation & Cross-Tab Sync (`#95` R8)

### Goal & Architectural Choices
- **Goal:** Eliminate XSS exposure of 24-hour JWTs in `localStorage` by issuing `HttpOnly; Secure; SameSite=Lax` cookies with short-lived access tokens (`15m`) and rotating refresh tokens, while keeping `Authorization: Bearer` functional for mobile/Android and automated API clients.
- **Architectural Choices:**
  1. **Refresh Token Persistence & Family Rotation:**
     - Create `backend/app/models/refresh_token.py` + Alembic migration `028_add_refresh_tokens` (`id`, `user_id`, `user_type` (`doctor|staff`), `token_hash`, `family_id`, `expires_at`, `revoked_at`, `replaced_by_id`, `created_at`).
     - Access token cookie TTL: `COOKIE_ACCESS_TOKEN_EXPIRE_MINUTES = 15`; refresh token cookie TTL: `REFRESH_TOKEN_EXPIRE_DAYS = 7` (stored hashed via SHA-256).
     - `POST /api/v1/auth/refresh`: validates refresh cookie, rotates token in DB (`revoked_at=now`, issues child token in same `family_id`), checks `token_version`, and sets fresh `access_token` + `refresh_token` `HttpOnly` cookies. If an already-revoked refresh token is replayed (theft detection), revokes the entire `family_id` immediately and returns `401`.
     - `POST /api/v1/auth/logout`: revokes active refresh token family and clears `access_token` + `refresh_token` cookies.
  2. **Cookie + Bearer Dual Extraction (`backend/app/api/deps.py`):**
     - Change `security_scheme = HTTPBearer(auto_error=False)`. `get_current_doctor` checks `Authorization: Bearer <token>` first (preserving Android app & existing Bearer-header test suite compatibility), falling back to `request.cookies.get(ACCESS_COOKIE_NAME)`.
     - Set cookie attributes dynamically via `COOKIE_SECURE` (`True` when `ENVIRONMENT == "production"`), `httponly=True`, `samesite="lax"` (or configurable `COOKIE_SAMESITE` for cross-site API origins; note same-origin `/api/*` rewrite on Next.js keeps `SameSite=Lax` compatible!).
  3. **Frontend Cookie Migration & Silent Refresh (`lib/api.ts`, `app/dashboard/page.tsx`):**
     - Remove `localStorage` JWT reads/writes (`getAuthToken`, `setAuthToken`). Configure `apiFetch` with `credentials: "include"`.
     - Add single-flight `refreshSession()` mutex in `lib/api.ts`: on `401` for non-auth endpoints, call `POST /api/v1/auth/refresh` once and replay the original request; if refresh fails, clear client state and redirect to `/login`.
     - Replace `localStorage` `storage` event listener in `lib/api.ts` with `BroadcastChannel("clinic_auth_session")` (plus `visibilitychange` `/auth/me` verification) so login, logout, and cross-tab account switches sync cleanly without exposing tokens to JS.

### Files
- Create: `backend/app/models/refresh_token.py`
- Modify: `backend/app/models/__init__.py`
- Create: `backend/alembic/versions/028_add_refresh_tokens.py`
- Modify: `backend/app/core/config.py`
- Modify: `backend/app/core/security.py` (refresh token generation/cookie helpers)
- Modify: `backend/app/api/deps.py` (Bearer OR `HttpOnly` cookie extraction)
- Modify: `backend/app/api/routes/auth.py` (set cookies on login/register/google/verify-email/reset-password/change-password; add `/refresh` and `/logout`)
- Modify: `backend/app/services/auth_service.py` (refresh token issuance, rotation, reuse revocation, logout revocation)
- Modify: `lib/api.ts` (`credentials: "include"`, silent refresh single-flight, `BroadcastChannel` sync, remove `localStorage` JWT persistence)
- Modify: `app/dashboard/page.tsx` (use `getCurrentDoctor()` session bootstrap + `logoutSession()` + `BroadcastChannel` instead of `getAuthToken()`)
- Modify: `components/auth/*` (verify login/register/onboarding rely on cookie session response rather than `localStorage` token checks)
- Create: `backend/tests/auth/test_cookie_refresh_auth.py`
- Modify: `scripts/test_cross_tab_session_sync.mjs` & `scripts/test_api_fetch_resilience.mjs`

### Edge Cases
- **Refresh Token Replay Attack:** Reusing an already-rotated refresh token immediately revokes all tokens in that `family_id` and returns `401`, forcing re-authentication.
- **Password Change / Reset (`token_version` bump):** Refresh rotation verifies current `Doctor.token_version` / `StaffMember.token_version` and revokes old refresh families on password change/reset.
- **Concurrent 401s on Dashboard Load:** Multiple simultaneous tab API calls receiving `401` share one in-flight `refreshSession()` promise so only a single `/auth/refresh` rotation request fires (avoiding false replay detection).
- **CSRF Protection:** `SameSite=Lax` cookies + strict `CORS_ORIGINS` (`allow_credentials=True`, no wildcard `*`) + JSON `Content-Type` requirement block cross-site form/CSRF mutations.
- **Android / API Bearer Clients:** Existing `Authorization: Bearer` path continues working untouched alongside cookie auth.

### Planned Test Cases & Methods
| Test Case | Description | Method |
|---|---|---|
| `test_login_sets_httponly_access_and_refresh_cookies` | Verify `POST /auth/login` sets `HttpOnly`, `SameSite=Lax` cookies and authenticates subsequent `GET /auth/me` without `Authorization` header | `integration` |
| `test_refresh_rotates_token_and_detects_replay` | Verify `POST /auth/refresh` issues a new refresh token, invalidates old one, and revokes entire family on replay (`401`) | `integration` |
| `test_logout_revokes_refresh_family_and_clears_cookies` | Verify `POST /auth/logout` clears cookies and rejects subsequent `/auth/refresh` | `integration` |
| `test_password_change_revokes_existing_refresh_tokens` | Verify changing/resetting password blocks refresh using pre-change refresh tokens | `integration` |
| `test_bearer_header_still_authenticates_alongside_cookie_mode` | Verify mobile/test `Authorization: Bearer` header remains valid when no cookie is sent | `integration` |
| `test_api_fetch_single_flight_refresh_on_401` | Node test verifying concurrent `401` responses trigger exactly 1 `POST /auth/refresh` and retry original requests | `mock` |
| `test_cross_tab_broadcast_channel_session_sync` | Updated `test_cross_tab_session_sync.mjs` verifying `BroadcastChannel` logout/switch events without `localStorage` JWTs | `unit` |

---

## Phase 6: Multi-Scenario Load Testing, DR Automation & Production Cutover Runbook (`#87`, `#88`, `#93`, `#94`, `#101`)

### Goal & Architectural Choices
- **Goal:** Eliminate blind spots in `scripts/load-test.js` (`#87` S5), automate logical PostgreSQL backups + restore verification (`#93` R6), and provide a repeatable operator runbook for final Railway/Vercel/Neon/Redis/R2 infrastructure cutover (`#88`, `#90`, `#93`, `#94`, `#101`).
- **Architectural Choices:**
  1. **Multi-Scenario k6 Load Test Suite (`scripts/load-test.js`):**
     - Replace the 2-endpoint script with named k6 scenarios (`public_profile_and_slots`, `authenticated_calendar_month`, `concurrent_booking_contention`, `auth_login_storm`) with configurable thresholds (`p(95) < 300ms` for cached reads, `< 800ms` for 31-day calendar, `0` HTTP 500s on booking contention — only `201` or expected `409`).
  2. **Automated Nightly Backup & Restore Verification (`#93` R6):**
     - Add `.github/workflows/dr-backup.yml` (nightly `cron` + `workflow_dispatch`) running `pg_dump --format=custom --no-owner` against `DATABASE_URL` secret, uploading encrypted/compressed dump to Cloudflare R2/S3 (with 30-day retention), and running a periodic restore verification into an ephemeral Postgres container to validate RTO < 15m.
     - Add `scripts/verify_dr_restore.sh` for local/CI verification of dump integrity (`pg_restore` + `alembic current` + row count sanity checks).
  3. **Production Cutover & Branch Governance Runbook (`docs/production/dr_and_cutover_runbook.md`):**
     - Document exact steps for: Neon `-pooler` URL cutover + PITR verification, managed Redis (`REDIS_URL`) attachment, Cloudflare R2 (`STORAGE_BACKEND=s3`) activation + custom domain, scaling `UVICORN_WORKERS=2` and Railway replicas `>= 2`, Vercel `REVALIDATE_SECRET` + `FRONTEND_REVALIDATE_URL` wiring, and `main` / `develop` / `production` branch reconciliation.

### Files
- Modify: `scripts/load-test.js`
- Create: `.github/workflows/dr-backup.yml`
- Create: `scripts/verify_dr_restore.sh`
- Create: `docs/production/dr_and_cutover_runbook.md`

### Edge Cases
- Missing secrets in forks/CI for `dr-backup.yml`: job exits early gracefully with an explicit configuration notice on forks while failing loudly if triggered on production branch without `DATABASE_URL` / R2 secrets.
- `concurrent_booking_contention` k6 scenario targeting same slot: expects `201` for 1 winner and `409` for losers; treats `500` or `503` as threshold failure.
- `verify_dr_restore.sh` cleans up temporary DBs/files in `trap ... EXIT` so disk space is never leaked.

### Planned Test Cases & Methods
| Test Case | Description | Method |
|---|---|---|
| `k6_multi_scenario_smoke_run` | Run `scripts/load-test.js` with `1` iteration/VU against local stack (or syntax/scenario validation via `k6 inspect` / Node parser check) verifying zero `5xx` errors | `e2e` |
| `verify_dr_restore_script_dry_check` | Validate `scripts/verify_dr_restore.sh` against a local/CI PostgreSQL dump & restore cycle (`pg_dump` -> `pg_restore` -> `alembic current`) | `integration` |
| `ci_workflow_yaml_validation` | Validate `.github/workflows/ci.yml` and `.github/workflows/dr-backup.yml` YAML syntax and required steps | `unit` |
