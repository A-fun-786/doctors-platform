# Execution Plan: P0-1 PostgreSQL FORCE ROW LEVEL SECURITY Post-Transaction Context Re-Binding

**Feature Slug:** `p0-1-postgresql-force-row-level-secu`  
**Baseline Branch:** `feat/p0-1-postgresql-force-row-level-secu-branched-1` (`0a75fd5`)  
**Root Cause:** `backend/app/core/database.py:set_db_tenant_context()` binds `app.tenant_id` via `set_config('app.tenant_id', :tid, true)` (`is_local = true`) so pooled connections never leak tenant state across requests. Because PostgreSQL clears transaction-local GUCs on `COMMIT` and `ROLLBACK`, any subsequent `db.refresh()`, lazy attribute reload on an expired RLS-protected ORM instance (`expire_on_commit=True`), or query/delete against the 5 `FORCE ROW LEVEL SECURITY` tables (`staff_members`, `appointments`, `schedules`, `idempotency_records`, `audit_events` from `030_enable_postgres_rls.py`) under a `NOBYPASSRLS` role (`app_user`) evaluates `USING` to `false` (0 rows), raising `InvalidRequestError` / `ObjectDeletedError` (HTTP 500) or silently returning `None` / 0 rows (false HTTP 409 or skipped cleanup).

> **Already Compliant on Baseline (`0a75fd5`):**
> - `backend/app/services/staff_service.py`: Re-binds `set_db_tenant_context` after `commit()` and before retry after `rollback()` (`create_staff`, `update_staff`).
> - `backend/app/services/audit_service.py`: Calls `set_db_tenant_context(db, tenant_id)` before insert and immediately after `db.commit()` when `commit=True`.
> - `backend/app/api/routes/auth.py`: Staff avatar upload/removal capture `staff_tenant_id` prior to `db.commit()` and re-bind before `db.refresh(staff)`.
> - `backend/app/services/auth_service.py`: `change_password` (L2386), `_build_staff_auth_response` (L249), and `refresh_session` (L2814 + delegate to `_build_staff_auth_response`) already re-bind tenant context.
> - `backend/app/api/routes/internal.py`: Maintenance cleanup iterates per-tenant calling `set_db_tenant_context(db, tid)` before deleting expired `audit_events`.
> - `backend/app/services/owner_portal_service.py`, `backend/app/services/tenant_service.py`, `backend/app/api/routes/doctor.py`, `backend/app/api/routes/app_build.py`: Only call `db.refresh(tenant)` or `db.refresh(current_doctor)` on non-RLS tables (`tenants`, `doctors`).

---

## Phase 1: Appointment & Idempotency Post-Transaction RLS Re-Binding

### Goal & Architectural Choices
- **Goal:** Eliminate all HTTP 500 (`InvalidRequestError`) crashes, false HTTP 409 idempotency conflicts, and silent expired-record purge failures across all appointment mutation paths in `backend/app/services/appointment_service.py` under PostgreSQL `FORCE ROW LEVEL SECURITY` (`app_user`).
- **Architectural Choices:**
  1. **Capture `tenant_id` Before Ending Transactions:** SQLAlchemy's default `expire_on_commit=True` expires every attribute on ORM instances upon `db.commit()` and `db.rollback()`. Always capture `tenant_id = appointment.tenant_id` into a local variable *before* `db.commit()` so we never trigger an unauthenticated lazy SELECT on `appointments` while attempting to read `appointment.tenant_id`.
  2. **Explicit Transaction-Local Re-Binding (`set_db_tenant_context`):** Follow the established repository convention (`staff_service.py`, `audit_service.py`, `_build_staff_auth_response`) by calling `set_db_tenant_context(db, tenant_id)` explicitly immediately after every `db.commit()` / `db.rollback()` that precedes a `db.refresh()` or RLS-table query/delete. Do **not** attach a sticky SQLAlchemy session event listener, which would weaken the fail-closed `is_local=true` guarantee across multi-tenant loops or pooled sessions.
  3. **Targeted Re-Bind Sites in `backend/app/services/appointment_service.py`:**
     - `create_appointment()` (L291–L306): Capture `tenant_id = appointment.tenant_id` before `db.commit()`; call `set_db_tenant_context(db, tenant_id)` immediately after `db.commit()` and before `db.refresh(appointment)` (which also reloads joined `Appointment.staff_member` from RLS-protected `staff_members`).
     - `create_appointment_with_idempotency()` (L309–L417):
       - Flush-collision `IntegrityError` (L360–L375): Call `set_db_tenant_context(db, tenant_id)` immediately after `db.rollback()` and before `idempotency_service.lookup_idempotency_record(...)`.
       - Staging/commit-collision `IntegrityError` (L393–L408): Call `set_db_tenant_context(db, tenant_id)` immediately after `db.rollback()` and before `idempotency_service.lookup_idempotency_record(...)`.
       - Post-commit expiry purge (L389, L410–L416): Call `set_db_tenant_context(db, tenant_id)` immediately after L389 `db.commit()` so `maybe_purge_expired_idempotency_records()` executes `SELECT`/`DELETE` on `idempotency_records` with active tenant context; also re-bind after L412 `db.commit()` / L414 `db.rollback()` so the session stays cleanly bound for downstream route work.
     - `cancel_appointment()` (L457–L460): Capture `tenant_id = appointment.tenant_id` before `db.commit()`; re-bind before `db.refresh(appointment)`.
     - `complete_appointment()` (L500–L503): Capture `tenant_id = appointment.tenant_id` before `db.commit()`; re-bind before `db.refresh(appointment)`.
     - `reschedule_appointment()` (L599–L608): Capture `tenant_id = appointment.tenant_id` before `db.commit()`; re-bind before `db.refresh(appointment)`.
  4. **Deterministic Simulated-RLS Unit Harness:** Because local developer runs default to SQLite (where `set_db_tenant_context` is a no-op), add a reusable test harness in `backend/tests/test_rls_post_transaction_rebind.py` that tracks `commit`/`rollback` clearing a simulated `app.tenant_id` state and verifies both exact call ordering (`commit`/`rollback` -> `set_db_tenant_context(db, tenant_id)` -> `refresh`/RLS query) and failure when context is unset.

### Files
- Modify: `backend/app/services/appointment_service.py`
- Create: `backend/tests/test_rls_post_transaction_rebind.py`

### Edge Cases
- **Dashboard & Non-Idempotent Public Bookings:** Dashboard UI (`lib/api.ts`) does not send `Idempotency-Key`, routing through `create_appointment()` (`db.commit()` -> `db.refresh(appointment)`). Refreshing `Appointment` also loads the joined `staff_member` relationship (`lazy="joined"`), so both `appointments` and `staff_members` require active `app.tenant_id` before `db.refresh()`.
- **Concurrent Idempotency Flush vs. Commit Collisions:** A race can raise `IntegrityError` either on `db.flush()` when claiming the idempotency row (L359) or on `db.commit()` when inserting the appointment (L389). Both paths call `db.rollback()` and must re-bind `app.tenant_id` before calling `lookup_idempotency_record()`; otherwise `lookup_idempotency_record()` returns `None` and raises a false HTTP 409 instead of replaying the winning 201 response.
- **Expired Idempotency Record Purge Failure Isolation:** If `maybe_purge_expired_idempotency_records()` throws inside L410–L415, `db.rollback()` must not crash the already-committed booking response, and re-binding `tenant_id` afterward keeps the session consistent.
- **`tenant_id` is `None` in Legacy/Synthetic Unit Fixtures:** `set_db_tenant_context(db, None)` is already a safe no-op (`database.py:88-89`), preventing regressions in isolated SQLite unit tests.
- **Preservation of Scheduling Locks & Reschedule Notes:** Do not alter `lock_doctor_for_scheduling`, partial unique indexes (`uq_staff_doctor_active_slot`), or Issue #32 `reason`/`notes` persistence in `reschedule_appointment`.

### Planned Test Cases & Methods
| Test Case | Description | Method |
|---|---|---|
| `test_create_appointment_rebinds_rls_after_commit_before_refresh` | Verify `create_appointment` (non-idempotent) calls `set_db_tenant_context(db, tenant_id)` strictly after `db.commit()` and before `db.refresh(appointment)` | `unit` |
| `test_cancel_appointment_rebinds_rls_after_commit_before_refresh` | Verify `cancel_appointment` captures `tenant_id` pre-commit and calls `set_db_tenant_context(db, tenant_id)` after `db.commit()` and before `db.refresh(appointment)` | `unit` |
| `test_complete_appointment_rebinds_rls_after_commit_before_refresh` | Verify `complete_appointment` captures `tenant_id` pre-commit and calls `set_db_tenant_context(db, tenant_id)` after `db.commit()` and before `db.refresh(appointment)` | `unit` |
| `test_reschedule_appointment_rebinds_rls_after_commit_before_refresh` | Verify `reschedule_appointment` preserves `reason`/`notes` edits, captures `tenant_id` pre-commit, and re-binds after `db.commit()` before `db.refresh(appointment)` | `unit` |
| `test_idempotency_flush_integrity_error_rebinds_rls_before_lookup` | Simulate `IntegrityError` on `db.flush()` when claiming idempotency record; verify `db.rollback()` -> `set_db_tenant_context(db, tenant_id)` -> `lookup_idempotency_record()` replays winning response instead of false 409 | `mock` |
| `test_idempotency_commit_integrity_error_rebinds_rls_before_lookup` | Simulate `IntegrityError` on `db.commit()` during appointment insert; verify `db.rollback()` -> `set_db_tenant_context(db, tenant_id)` -> `lookup_idempotency_record()` replays winning response instead of false 409 | `mock` |
| `test_idempotency_post_commit_purge_rebinds_rls_before_deleting_expired` | Verify `create_appointment_with_idempotency` re-binds `set_db_tenant_context(db, tenant_id)` after `db.commit()` and before `maybe_purge_expired_idempotency_records()` executes | `unit` |
| `test_existing_appointment_and_idempotency_suites_unbroken` | Run `backend/tests/appointments/`, `backend/tests/core/test_productionization.py`, and `backend/tests/profile/test_profile_and_public.py` to confirm zero regressions | `integration` |

---

## Phase 2: Schedule Creation & Staff Password Reset Post-Transaction RLS Re-Binding

### Goal & Architectural Choices
- **Goal:** Fix remaining post-`commit()` / post-`rollback()` RLS context drops in `backend/app/services/schedule_service.py` (schedule/leave/holiday creation and deletion) and `backend/app/services/auth_service.py` (`reset_staff_password_with_code` optimistic-lock failure path AND post-commit `db.expire(staff)` success path, plus defensive tenant binding before subdomain staff login lookup).
- **Architectural Choices:**
  1. **`backend/app/services/schedule_service.py`:**
     - Import `set_db_tenant_context` from `app.core.database`.
     - In `create_schedule_entries()` (L91–L110): `tenant_id` is already fetched from `tenants` at L91. Call `set_db_tenant_context(db, tenant_id)` defensively before persisting (safe for direct service calls) and **immediately after `db.commit()` (L106)** before iterating `for record in created_records: db.refresh(record)`.
     - In `delete_schedule_entry()` (L140–L164): Capture `tenant_id = record.tenant_id` before `db.delete(record)` and re-bind `set_db_tenant_context(db, tenant_id)` after `db.commit()` so the session remains valid if callers inspect RLS tables post-delete.
  2. **`backend/app/services/auth_service.py`:**
     - In `reset_staff_password_with_code()` (L2568–L2622): Capture `staff_id = staff.id`, `staff_id_str = str(staff.id)`, and `staff_tenant_id = staff.tenant_id` *before* executing the optimistic-lock `UPDATE`.
     - **Optimistic-lock failure path (`updated_rows != 1`, L2589–L2600):** Immediately after `db.rollback()`, call `db_module.set_db_tenant_context(db, staff_tenant_id)` AND pass `staff_id=staff_id_str` to `logger.warning("staff_reset_password_failed", ...)`. This eliminates the lazy reload on expired `staff.id` against `staff_members` AND leaves RLS context cleanly bound.
     - **Success path (`updated_rows == 1`, L2611–L2622):** Audit uncovered an identical hidden crash on success — L2611 `db.commit()` + L2612 `db.expire(staff)` is followed by L2619 `logger.info("staff_reset_password_succeeded", staff_id=str(staff.id), ...)`, which triggers a lazy SELECT on `staff_members` after `app.tenant_id` was cleared. Re-bind `db_module.set_db_tenant_context(db, staff_tenant_id)` right after `db.commit()` AND pass `staff_id=staff_id_str` to `logger.info(...)`.
     - **Subdomain staff login (`login_email`, L1336):** Defensively call `db_module.set_db_tenant_context(db, host_tenant.id)` immediately before querying `StaffMember` (matching `reset_staff_password_with_code` L2480 so direct service calls without FastAPI's `resolve_host_tenant` dependency also satisfy RLS).

### Files
- Modify: `backend/app/services/schedule_service.py`
- Modify: `backend/app/services/auth_service.py`
- Modify: `backend/tests/test_rls_post_transaction_rebind.py`

### Edge Cases
- **Bulk Schedule Creation (`ScheduleBulkCreateRequest` / list payload):** Multiple `Schedule` ORM instances (`AVAILABLE`, `LEAVE`, `BLOCKED`, `HOLIDAY`) are refreshed sequentially in a loop after a single `db.commit()`. Binding `set_db_tenant_context(db, tenant_id)` once immediately after `db.commit()` covers every `db.refresh(record)` in the loop within the new transaction.
- **Optimistic-Lock Race During Staff Password Reset:** When two concurrent requests submit the same 6-digit reset code, the loser sees `updated_rows == 0`, calls `db.rollback()`, increments rate-limit failure counter, logs `staff_reset_password_failed`, and must return HTTP 400 `"Invalid User ID or code"` — never HTTP 500 `ObjectDeletedError`.
- **Post-Commit `db.expire(staff)` on Staff Reset Success:** `db.expire(staff)` intentionally forces SQLAlchemy to discard cached attributes on `staff`; using pre-captured `staff_id_str` avoids an unnecessary extra round-trip SELECT while post-commit `set_db_tenant_context(db, staff_tenant_id)` guarantees any subsequent session read under `app_user` succeeds.
- **No Sensitive Secrets / `.env` Leakage in Tests:** Unit tests isolate `get_settings()` and reset `limiter` so local `backend/.env` values (`REQUIRE_EMAIL_VERIFICATION`, `RATE_LIMIT_AUTH`, etc.) cannot interfere.

### Planned Test Cases & Methods
| Test Case | Description | Method |
|---|---|---|
| `test_create_schedule_entries_single_and_bulk_rebinds_rls_before_refresh` | Verify `create_schedule_entries` (single `AVAILABLE` and bulk `LEAVE`/`HOLIDAY`) calls `set_db_tenant_context(db, tenant_id)` strictly after `db.commit()` and before any `db.refresh(record)` | `unit` |
| `test_delete_schedule_entry_rebinds_rls_after_commit` | Verify `delete_schedule_entry` captures `tenant_id` pre-delete and re-binds `set_db_tenant_context(db, tenant_id)` after `db.commit()` | `unit` |
| `test_reset_staff_password_optimistic_lock_failure_rebinds_rls_without_lazy_reload` | Force `updated_rows == 0` in `reset_staff_password_with_code`; verify `db.rollback()` -> `set_db_tenant_context(db, staff_tenant_id)`, zero post-rollback SELECTs on `staff_members`, and clean HTTP 400 `"Invalid User ID or code"` | `mock` |
| `test_reset_staff_password_success_rebinds_rls_and_avoids_expired_reload` | Run full `reset_staff_password_with_code` success path; verify `db.commit()` -> `set_db_tenant_context(db, staff_tenant_id)` and zero lazy SELECT crashes on `staff.id` after `db.expire(staff)` | `unit` |
| `test_login_email_subdomain_staff_sets_rls_context_before_query` | Verify `AuthService.login_email` on a subdomain staff tab invokes `set_db_tenant_context(db, host_tenant.id)` before querying `StaffMember` | `unit` |
| `test_existing_schedule_and_staff_auth_suites_unbroken` | Run `backend/tests/test_schedule.py`, `backend/tests/test_staff_auth.py`, and `backend/tests/test_rls_cross_tenant_helpers.py` | `integration` |

---

## Phase 3: PostgreSQL `app_user` (`NOBYPASSRLS`) Full API Lifecycle Tests & CI Gate

### Goal & Architectural Choices
- **Goal:** Close the CI coverage gap that allowed P0-1 to ship: expand `backend/tests/test_rls_postgres.py` to run the full HTTP API and service mutation lifecycle through FastAPI `TestClient(app)` connected as the `NOBYPASSRLS` `app_user` role against PostgreSQL 16 with `030_enable_postgres_rls.py` + `031_rls_cross_tenant_helpers.py` active, and enforce non-skippable execution in `.github/workflows/ci.yml`.
- **Architectural Choices:**
  1. **Production-Parity FastAPI `TestClient` Override in `backend/tests/test_rls_postgres.py`:**
     - Override `app.dependency_overrides[get_db]` with a generator that creates a fresh `AppSession()` (bound to `RLS_APP_DATABASE_URL` as `app_user`) per HTTP request, rolling back on exception and closing in `finally` — identical to `app.core.database.get_db`.
     - Restore `app.dependency_overrides` and dispose engines cleanly in `finally`, and delete all seeded test tenants/doctors via `AdminSession` (`TEST_DATABASE_URL`) so repeated runs are idempotent.
     - Isolate config and caches (`monkeypatch` `PROXY_SHARED_SECRET=""`, `REQUIRE_EMAIL_VERIFICATION="false"`, `get_settings.cache_clear()`, `limiter.reset()`, `invalidate_slot_cache(doc_id)`) so local `.env` or prior tests never pollute results.
  2. **Full Mutation Coverage Under Real `FORCE ROW LEVEL SECURITY`:**
     - Exercise every broken path reported in P0-1 plus adjacent RLS mutations end-to-end against real PostgreSQL `app_user`:
       - `POST /api/v1/doctor/schedule` (single `AVAILABLE` + bulk `LEAVE`/`HOLIDAY`), `GET /api/v1/doctor/schedule`, `DELETE /api/v1/doctor/schedule/{id}`.
       - `POST /api/v1/doctor/appointments` **without** `Idempotency-Key` (dashboard path -> `create_appointment`).
       - `POST /api/v1/public/tenants/{slug}/appointments` **without** `Idempotency-Key`, **with** `Idempotency-Key`, idempotent replay, expired idempotency record purge (verifying expired row is actually deleted from `idempotency_records` under `app_user`), and simulated flush/commit `IntegrityError` rollback -> replay recovery.
       - `PATCH /api/v1/doctor/appointments/{id}` (reschedule with updated time, `reason`, and `notes`).
       - `POST /api/v1/doctor/appointments/{id}/complete` (as assigned staff doctor).
       - `POST /api/v1/doctor/appointments/{id}/cancel` (as clinic owner/receptionist).
       - `POST /api/v1/auth/staff/reset-password` (both success path and optimistic-lock conflict returning HTTP 400 under `app_user`).
       - Cross-tenant API isolation check: Tenant B attempting to cancel/reschedule/complete Tenant A's appointment under `app_user` receives HTTP 404.
  3. **Fail-Closed CI Gate in `.github/workflows/ci.yml`:**
     - Add an explicit CI step `Run PostgreSQL RLS Lifecycle Suite (app_user)` that sets `REQUIRE_POSTGRES_RLS_TESTS: "true"` and runs `python -m pytest tests/test_rls_postgres.py -v -rs`.
     - In `backend/tests/test_rls_postgres.py`, when `os.environ.get("REQUIRE_POSTGRES_RLS_TESTS", "").lower() == "true"` and `RLS_APP_DATABASE_URL` is missing/non-PostgreSQL, fail loudly (`pytest.fail(...)`) instead of silently skipping. Local SQLite runs without `REQUIRE_POSTGRES_RLS_TESTS` keep their clean `skipif` behavior.

### Files
- Modify: `backend/tests/test_rls_postgres.py`
- Modify: `.github/workflows/ci.yml`

### Edge Cases
- **FastAPI `dependency_overrides` Leakage:** Always restore previous `app.dependency_overrides` in a `finally` block so subsequent tests in the same pytest process still receive the standard `conftest.py` SQLite/admin override.
- **Host Header & Tenant Scope Enforcement:** Subdomain/tenant-scoped endpoints (`require_tenant_scope`, `reset_staff_password_with_code`) expect valid `Host` / `X-GSC-Tenant-Host` headers matching `{slug}.{TENANT_BASE_DOMAIN}` (with `PROXY_SHARED_SECRET=""` in test isolation); tests must send matching host headers rather than bypassing tenant validation.
- **Rate Limiter & Slot Cache State:** Reset `limiter` and call `invalidate_slot_cache(doc_a_id)` between schedule and booking steps to avoid stale cached slots or 429 rate-limit hits.
- **Future Slot Dates:** Use a deterministic future weekday (e.g., `clinic_now().date() + timedelta(days=3)`) rather than a hardcoded calendar date so the suite never rots as wall-clock time advances.
- **CI Role Privileges:** Verify `app_user` in `.github/workflows/ci.yml` has `NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS` and retains only `USAGE`, table DML, and function `EXECUTE` grants on `public`.

### Planned Test Cases & Methods
| Test Case | Description | Method |
|---|---|---|
| `test_postgres_rls_api_schedule_and_appointment_lifecycle_under_app_user` | Full HTTP `TestClient` lifecycle against PostgreSQL `app_user` (`NOBYPASSRLS`): create single & bulk schedules (`AVAILABLE`, `LEAVE`, `HOLIDAY`), delete schedule, dashboard book (no `Idempotency-Key`), reschedule (time + `reason`/`notes`), complete (staff doctor JWT), cancel (owner JWT), and cross-tenant 404 isolation | `e2e` |
| `test_postgres_rls_public_booking_idempotency_and_purge_under_app_user` | Public booking via `POST /api/v1/public/tenants/{slug}/appointments` under `app_user`: non-idempotent book, idempotent book + replay, expired `idempotency_records` row actually purged post-commit, and flush/commit `IntegrityError` rollback -> re-bind -> replay recovery without false 409 | `integration` |
| `test_postgres_rls_staff_reset_password_success_and_optimistic_lock_under_app_user` | Exercise `POST /api/v1/auth/staff/reset-password` under `app_user` for both success path (surviving post-commit `db.expire(staff)`) and optimistic-lock conflict (`token_version` mutated concurrently -> HTTP 400, no 500 `ObjectDeletedError`) | `integration` |
| `test_postgres_rls_fail_closed_guard_when_required_env_missing` | Verify `REQUIRE_POSTGRES_RLS_TESTS=true` prevents silent skipping if `RLS_APP_DATABASE_URL` is absent/invalid | `unit` |
| `test_ci_workflow_runs_postgres_rls_suite_without_skip` | Inspect/validate `.github/workflows/ci.yml` YAML syntax and verify the dedicated `app_user` pytest step sets `REQUIRE_POSTGRES_RLS_TESTS=true` alongside full backend pytest + Ruff lint | `integration` |
