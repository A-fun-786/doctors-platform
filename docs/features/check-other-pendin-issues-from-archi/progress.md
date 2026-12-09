# Feature Progress: check other pendin issues from architecture m...

Approved plan: `docs/features/check-other-pendin-issues-from-archi/00_execution_plan.md`

## Phase 1: Async Email Dispatch & Pooled External I/O (`#92` / R5)
- **Status:** Complete (`422 passed` in `backend/tests`, including 10 tests in `backend/tests/auth/test_async_io_and_pooling.py`; `npx tsc --noEmit` and `npm run lint` passed).
- **Async Email Dispatch Contracts (`backend/app/api/routes/auth.py`, `backend/app/services/auth_service.py`, `backend/app/schemas/auth.py`, `lib/api.ts`, `components/auth/EmailAuthForm.tsx`):**
  - `POST /api/v1/auth/register`, `POST /api/v1/auth/resend-verification`, and `POST /api/v1/auth/forgot-password` inject FastAPI `BackgroundTasks` and call `db.close()` before returning so request DB connections return to `QueuePool` before email I/O runs.
  - `AuthResponse` (backend + `lib/api.ts`) exposes `verification_email_queued: Optional[bool] = None` alongside `verification_email_sent: Optional[bool] = None` (`True` when queued via `BackgroundTasks`; exact send bool when `AuthService.register_email` is invoked directly with `background_tasks=None`). `EmailAuthForm` leaves client resend cooldown at `0` when `verification_email_queued` is `true` and syncs any backend `429` remaining seconds on retry.
  - `resend_verification` and `forgot_password` capture all scalar parameters before `db.commit()`, trigger zero post-commit lazy `SELECT`s, and leave `db.in_transaction() == False` across all return paths.
  - `_dispatch_verification_email_task(...)` and `_dispatch_password_reset_email_task(...)` run external email I/O outside any DB session, then call `_record_post_dispatch_token_state(...)` in a short-lived `Session` (`_open_background_session`) using per-doctor row locking and `token_created_at` ordering so out-of-order concurrent dispatches never invalidate newer delivered tokens.
- **Pooled External HTTP Clients & Shutdown (`backend/app/core/security.py`, `backend/app/services/email_service.py`, `backend/app/main.py`):**
  - `verify_google_token()` uses `_PooledGoogleRequest` over a shared `requests.Session` (`HTTPAdapter(pool_connections=10, pool_maxsize=20)`), `5.0s` timeout, and `TTLCache(maxsize=4, ttl=300)` under `threading.RLock()` with single-retry cache invalidation on `kid` rotation.
  - `ResendEmailBackend` shares `get_resend_http_client()` (`httpx.Client(timeout=httpx.Timeout(5.0, connect=3.0, read=5.0))`).
  - `app.main.lifespan` shutdown calls `close_resend_http_client()` and `close_google_http_session()` before `engine.dispose()`.
