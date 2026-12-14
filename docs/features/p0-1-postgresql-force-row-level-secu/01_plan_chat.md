# Exploration & Planning Log: P0-1 PostgreSQL FORCE ROW LEVEL SECURITY Post-Transaction Context Re-Binding

**Feature Slug:** `p0-1-postgresql-force-row-level-secu`  
**Role:** Chat 0 (Technical Architect & Planner)  
**Baseline Commit:** `0a75fd5` on `feat/p0-1-postgresql-force-row-level-secu-branched-1`

---

## 1. Codebase Exploration Summary

### Files & Symbols Inspected
1. **RLS Policy & Database Context Foundation:**
   - `backend/alembic/versions/030_enable_postgres_rls.py`: Confirmed the exact 5 tables with `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` (`RLS_TENANT_TABLES`):
     - `staff_members`, `appointments`, `schedules`, `idempotency_records`, `audit_events`
     - Policy: `USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)` + identical `WITH CHECK`.
     - Non-RLS auth/bootstrap tables: `tenants`, `tenant_domains`, `doctors`, `refresh_tokens`, `email_verification_tokens`.
   - `backend/alembic/versions/031_rls_cross_tenant_helpers.py`: Verified `SECURITY DEFINER` helpers (`rls_staff_login_email_exists`, `rls_conflicting_staff_usernames`) and `SUPERUSER`/`BYPASSRLS` owner validation.
   - `backend/app/core/database.py`: Inspected `SessionLocal` (default `expire_on_commit=True`), `get_db()`, `transactional()`, and `set_db_tenant_context(db, tenant_id)` (executes `SELECT set_config('app.tenant_id', :tid, true)` — transaction-local `is_local=true`, no-op on SQLite or `tenant_id is None`).
   - `backend/app/api/deps.py`: Inspected `resolve_host_tenant()` (L39) and `get_current_doctor()` (L138, L177, L238, L314, L408) confirming initial request-entry binding of `app.tenant_id`.

2. **Full Repository Audit of Every `db.commit()` / `db.rollback()` Site:**
   Ran `grep -rn "set_db_tenant_context\|\.commit(\|\.rollback(" backend/app/` and inspected every hit across services and routes:
   - **`backend/app/services/appointment_service.py` (BROKEN — 5 affected functions / 7 transaction boundaries):**
     - `create_appointment()` (L291–L306): `db.commit()` -> `db.refresh(appointment)` without re-binding `app.tenant_id`. Hit by every dashboard booking (no `Idempotency-Key` sent by `lib/api.ts`) and non-idempotent public bookings. Note `Appointment.staff_member` uses joined loading, touching both `appointments` and `staff_members`.
     - `create_appointment_with_idempotency()` (L309–L417):
       - Flush `IntegrityError` (L360–L375): `db.rollback()` -> `idempotency_service.lookup_idempotency_record()` without re-binding -> returns `None` -> raises false 409 `"Concurrent request conflict for Idempotency-Key; please retry"`.
       - Commit `IntegrityError` (L393–L408): `db.rollback()` -> `idempotency_service.lookup_idempotency_record()` without re-binding -> returns `None` -> raises false 409 `"Slot already booked for this doctor"`.
       - Post-commit expiry purge (L389, L410–L415): `db.commit()` -> `maybe_purge_expired_idempotency_records()` without re-binding -> `SELECT`/`DELETE` on `idempotency_records` sees 0 rows and silently fails to purge expired records.
     - `cancel_appointment()` (L457–L460): `db.commit()` -> `db.refresh(appointment)` without re-binding -> `InvalidRequestError` (HTTP 500).
     - `complete_appointment()` (L500–L503): `db.commit()` -> `db.refresh(appointment)` without re-binding -> `InvalidRequestError` (HTTP 500).
     - `reschedule_appointment()` (L599–L608): `db.commit()` -> `db.refresh(appointment)` without re-binding -> `InvalidRequestError` (HTTP 500).
   - **`backend/app/services/schedule_service.py` (BROKEN — 1 critical crash, 1 defensive improvement):**
     - `create_schedule_entries()` (L91–L110): `db.commit()` -> `for record in created_records: db.refresh(record)` without re-binding `app.tenant_id` -> `InvalidRequestError` (HTTP 500) on single or bulk schedule/leave/holiday creation.
     - `delete_schedule_entry()` (L140–L164): `db.delete(record)` -> `db.commit()` (no post-commit refresh today; defensively re-binding keeps future callers safe).
   - **`backend/app/services/auth_service.py` (BROKEN — 2 crash paths in `reset_staff_password_with_code`, 1 defensive guard in `login_email`):**
     - `reset_staff_password_with_code()` optimistic-lock failure path (L2589–L2600): `db.rollback()` expires `staff`, then `logger.warning(..., staff_id=str(staff.id))` triggers a lazy reload on `staff_members` with cleared `app.tenant_id` -> `ObjectDeletedError` (HTTP 500) instead of HTTP 400.
     - **Additional Bug Discovered During Audit — `reset_staff_password_with_code()` success path (L2611–L2622):** `db.commit()` followed by explicit `db.expire(staff)` and then `logger.info("staff_reset_password_succeeded", staff_id=str(staff.id), ...)` at L2619 ALSO triggers a lazy reload on `staff_members` with cleared `app.tenant_id`, crashing even successful staff password resets!
     - `login_email()` subdomain staff tab (L1336): Queries `StaffMember` relying solely on FastAPI's `resolve_host_tenant`; adding explicit `db_module.set_db_tenant_context(db, host_tenant.id)` matches `reset_staff_password_with_code` (L2480) for direct service call safety.
   - **Verified Already Compliant (No Changes Needed):**
     - `backend/app/services/staff_service.py` (`create_staff`, `update_staff`, `delete_staff`): Already re-binds `set_db_tenant_context` after `commit()` and before retry after `rollback()`.
     - `backend/app/services/audit_service.py` (`record_audit_event`, `list_audit_events`): Already binds before insert/query and after `commit()`.
     - `backend/app/api/routes/auth.py` (`save_user_avatar`, `remove_my_avatar`): Already captures `staff_tenant_id` pre-commit and re-binds before `db.refresh(staff)`.
     - `backend/app/services/auth_service.py` (`change_password`, `_build_staff_auth_response`, `refresh_session`, `logout_session`): Already re-binds where `StaffMember` is accessed post-commit.
     - `backend/app/api/routes/internal.py`: Already re-binds per-tenant in maintenance loop.
     - `backend/app/services/owner_portal_service.py`, `backend/app/services/tenant_service.py`, `backend/app/api/routes/doctor.py`, `backend/app/api/routes/schedule.py` (`update_doctor_working_hours`), `backend/app/api/routes/app_build.py`: Only refresh non-RLS tables (`tenants`, `doctors`) after `db.commit()`.
     - `backend/app/api/routes/appointment.py`, `backend/app/api/routes/public.py`, `backend/app/api/routes/staff.py`: Verified route post-service serialization and cache invalidation behavior.

3. **Test Suite & CI Pipeline Inspection:**
   - `backend/tests/conftest.py`: Defaults to SQLite `:memory:` locally; in CI runs against `TEST_DATABASE_URL` (`postgres` superuser, which bypasses `FORCE ROW LEVEL SECURITY`).
   - `backend/tests/test_rls_cross_tenant_helpers.py`: Uses monkeypatch event-order spies on `set_db_tenant_context` vs `db_session.query` — ideal pattern for deterministic SQLite-compatible unit verification.
   - `backend/tests/test_rls_postgres.py`: Currently tests raw SQL RLS fail-closed behavior, `get_current_doctor`, `refresh_session`, and SECURITY DEFINER helpers against `RLS_APP_DATABASE_URL` (`app_user`), but has **zero** HTTP API mutation lifecycle tests (book, cancel, complete, reschedule, schedule create, staff reset).
   - `.github/workflows/ci.yml`: Provisions `app_user` (`NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`) and passes `RLS_APP_DATABASE_URL` to pytest, but does not guard against silent skips of `test_rls_postgres.py`.

---

## 2. Architectural Tradeoffs & Phase Breakdown Rationale

### Key Tradeoffs Considered
1. **Explicit `set_db_tenant_context(db, tenant_id)` after `commit()`/`rollback()` vs. SQLAlchemy Session Event Hook (`after_commit`/`after_rollback`):**
   - *Chosen:* Explicit `set_db_tenant_context(db, tenant_id)` with pre-commit local variable capture (`tenant_id = obj.tenant_id`).
   - *Why:* An automatic session-level sticky `tenant_id` hook undermines PostgreSQL's `is_local=true` fail-closed design and risks cross-tenant leakage in multi-tenant loops (e.g., `routes/internal.py` maintenance cleanup) or reused sessions. Explicit re-binding is already the repository's canonical pattern (`staff_service.py`, `audit_service.py`, `routes/auth.py`, `auth_service.py`) and is trivially auditable.
2. **Pre-capturing scalar attributes (`staff_id_str`, `staff_tenant_id`) vs. only re-binding RLS context:**
   - *Chosen:* Do **both** in `auth_service.py:reset_staff_password_with_code()`.
   - *Why:* Re-binding guarantees session consistency under `app_user`, while pre-capturing `staff_id_str` avoids an unnecessary post-commit/post-rollback round-trip `SELECT` against `staff_members` just to emit a log line.
3. **Simulated-RLS SQLite Unit Tests vs. PostgreSQL `app_user` Integration Tests:**
   - *Chosen:* Build **both** (Phases 1 & 2 add SQLite-compatible ordering + simulated-RLS unit tests; Phase 3 adds real PostgreSQL 16 `app_user` `TestClient` lifecycle integration/E2E tests + non-skippable CI step).
   - *Why:* Developers locally (including this worktree without local `psql`) run SQLite tests, so Phases 1–2 need fast, deterministic regression checks that run everywhere, while CI (with PostgreSQL 16 service container) must run real `NOBYPASSRLS` end-to-end API tests that cannot silently skip.

### Why This 3-Phase Breakdown
- **Phase 1 (Appointments & Idempotency):** Isolates the highest-blast-radius clinical mutation service (`appointment_service.py`) and establishes the reusable post-transaction RLS test harness (`test_rls_post_transaction_rebind.py`).
- **Phase 2 (Schedules & Staff Auth Reset):** Fixes the remaining two services (`schedule_service.py` and `auth_service.py`), including the newly discovered post-commit `db.expire(staff)` crash on the reset success path, and extends the unit test harness.
- **Phase 3 (PostgreSQL `app_user` E2E Lifecycle & CI Gate):** Wires full FastAPI `TestClient` HTTP lifecycle verification against real PostgreSQL `app_user` in `test_rls_postgres.py` and adds a fail-closed CI step in `.github/workflows/ci.yml`.

---

## 3. Verification Strategy

1. **After Phase 1:**
   - Run `pytest backend/tests/test_rls_post_transaction_rebind.py backend/tests/test_appointments.py backend/tests/test_idempotency.py -v`
2. **After Phase 2:**
   - Run `pytest backend/tests/test_rls_post_transaction_rebind.py backend/tests/test_schedule.py backend/tests/test_staff_auth.py backend/tests/test_rls_cross_tenant_helpers.py -v`
3. **After Phase 3 (Final Gate):**
   - Run full backend test suite (`ALLOW_MOCK_AUTH=true pytest backend/tests`) and Ruff lint (`ruff check backend/`).
   - Validate `.github/workflows/ci.yml` YAML structure and run `test_rls_postgres.py` against a live PostgreSQL 16 `app_user` database in CI (and locally if `RLS_APP_DATABASE_URL` is provided), verifying zero skipped RLS tests when `REQUIRE_POSTGRES_RLS_TESTS=true`.
   - Note on local test isolation: all new tests must isolate `REQUIRE_EMAIL_VERIFICATION`, `PROXY_SHARED_SECRET`, `TENANT_BASE_DOMAIN`, `limiter`, and `get_settings` cache so local `backend/.env` values never affect test outcomes.

---

## Run Telemetry & Verification (`plan_draft`)

- **Model:** `gemini-4-neon-high`
- **Conversation ID:** `96bb1f09-d897-455a-9ea7-ae27b092649e`
- **Status:** `success`
- **Duration:** `334.38s`
- **Tokens:** input=132546, output=27555, thinking=13334, cache_read=1966965

### Tool Call Timeline

1. `run_command` (1.01s) — `grep -rn "set_db_tenant_context\|\.commit(\|\.rollback(" backend/app/ backend/alembic/versions/030_enable_postgres_rls.py`
2. `read_file` (0.91s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/alembic/versions/030_enable_postgres_rls.py`
3. `read_file` (0.58s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/core/database.py`
4. `run_command` (0.37s) — `ls -la backend/alembic/versions/ backend/tests/*rls* .github/workflows/ 2>&1`
5. `read_file` (0.01s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/services/appointment_service.py`
6. `read_file` (0.96s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/services/schedule_service.py`
7. `read_file` (0.65s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/api/routes/schedule.py`
8. `read_file` (0.64s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/api/routes/schedule.py`
9. `read_file` (0.31s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/api/routes/appointment.py`
10. `read_file` (0.05s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/api/routes/appointment.py`
11. `read_file` (0.05s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/services/idempotency_service.py`
12. `run_command` (0.16s) — `grep -n "def \|StaffMember\|AuditEvent\|set_db_tenant_context\|\.commit(\|\.rollback(\|\.refresh(" backend/app/services/auth_service.py`
13. `read_file` (1.72s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/services/auth_service.py`
14. `read_file` (1.36s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/services/auth_service.py`
15. `read_file` (0.92s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/services/auth_service.py`
16. `read_file` (1.47s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/services/auth_service.py`
17. `read_file` (1.03s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/services/auth_service.py`
18. `read_file` (0.70s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/services/auth_service.py`
19. `read_file` (1.35s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/services/staff_service.py`
20. `read_file` (1.04s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/services/staff_service.py`
21. `read_file` (0.70s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/services/owner_portal_service.py`
22. `read_file` (1.97s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/services/owner_portal_service.py`
23. `read_file` (1.28s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/services/tenant_service.py`
24. `read_file` (1.28s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/services/audit_service.py`
25. `read_file` (1.66s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/services/owner_portal_service.py`
26. `read_file` (1.15s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/api/routes/public.py`
27. `read_file` (1.57s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/api/routes/public.py`
28. `read_file` (1.34s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/services/owner_portal_service.py`
29. `read_file` (1.01s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/api/routes/internal.py`
30. `read_file` (1.54s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/api/routes/auth.py`
31. `read_file` (1.24s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/tests/test_rls_postgres.py`
32. `read_file` (0.98s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/.github/workflows/ci.yml`
33. `read_file` (1.47s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/tests/conftest.py`
34. `read_file` (1.30s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/tests/test_rls_cross_tenant_helpers.py`
35. `read_file` (1.45s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/api/routes/doctor.py`
36. `read_file` (1.00s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/api/routes/doctor.py`
37. `read_file` (0.66s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/api/routes/app_build.py`
38. `read_file` (0.99s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/api/deps.py`
39. `read_file` (0.64s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/api/routes/doctor.py`
40. `read_file` (0.97s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/services/appointment_service.py`
41. `read_file` (0.61s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/services/auth_service.py`
42. `run_command` (0.06s) — `grep -n "commit\|rollback\|refresh\|staff_service\.\|audit" backend/app/api/routes/staff.py`
43. `read_file` (0.94s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/app/api/routes/staff.py`
44. `run_command` (0.70s) — `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests/test_rls_cross_tenant_helpers.py -v`
45. `run_command` (0.38s) — `ls -la docs/features/ 2>&1; which pytest python3 psql 2>&1`
46. `read_file` (0.27s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/docs/features/make-plan-to-move-subdomain-ui-into/00_execution_plan.md`
47. `run_command` (0.33s) — `grep -n "relationship\|tenant_id" backend/app/models/appointment.py backend/app/models/schedule.py backend/app/models/staff.py backend/app/models/idempotency.py`
48. `run_command` (0.46s) — `git status -sb && git log -3 --oneline`
49. `read_file` (0.75s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/backend/alembic/versions/031_rls_cross_tenant_helpers.py`
50. `write_file` (16.79s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/docs/features/p0-1-postgresql-force-row-level-secu/00_execution_plan.md`
51. `write_file` (1.29s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-1-postgresql-force-row-level-secu/docs/features/p0-1-postgresql-force-row-level-secu/01_plan_chat.md`
52. `run_command` (0.33s) — `git status -s`

### Test Execution Table

_No test runner events recorded._

### Git Diff Stat

```text
(no changes)
```
