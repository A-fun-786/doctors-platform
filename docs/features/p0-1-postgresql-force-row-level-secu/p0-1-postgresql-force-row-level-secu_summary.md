# P0-1. PostgreSQL FORCE ROW LEVEL SECURITY Cra...

Approved plan: `docs/features/p0-1-postgresql-force-row-level-secu/00_execution_plan.md`

## Phase 1: Appointment & Idempotency Post-Transaction RLS Re-Binding
- **Service Contract (`backend/app/services/appointment_service.py`):**
  - Imports `set_db_tenant_context` from `app.core.database` (`from app.core.database import set_db_tenant_context`).
  - All appointment mutations (`create_appointment`, `cancel_appointment`, `complete_appointment`, `reschedule_appointment`) capture `tenant_id = appointment.tenant_id` pre-commit and invoke `set_db_tenant_context(db, tenant_id)` immediately after `db.commit()` before `db.refresh(appointment)` (and after `db.rollback()` on `IntegrityError`).
  - `create_appointment_with_idempotency()` re-binds `set_db_tenant_context(db, tenant_id)` after `db.rollback()` on both flush-collision and commit-collision `IntegrityError` before calling `idempotency_service.lookup_idempotency_record(...)`, after `db.rollback()` on `HTTPException`, after the booking `db.commit()` before `idempotency_service.maybe_purge_expired_idempotency_records(...)`, and after the purge `db.commit()` / best-effort `db.rollback()`.
- **Reusable Test Harness (`backend/tests/test_rls_post_transaction_rebind.py`):**
  - Exports `SimulatedRLSHarness(db, expected_tenant_id, initial_tenant_id=None, enforce=True)` and `SimulatedRLSViolation`.
  - Call `.install(monkeypatch, service_modules=(...))` with Phase 2 modules (`schedule_service`, `auth_service`, etc.) to intercept `db.commit()`, `db.rollback()`, `db.refresh()`, `db.query()`, SQLAlchemy 2.0 `db.execute(select/update/delete/text)` (both ORM and Core `Table` statements) & lazy attribute/relationship reloads after `db.expire()` (via `do_orm_execute`), `app.core.database.set_db_tenant_context`, and module-level `set_db_tenant_context` bindings. Also supports `.uninstall()` and `with` context-manager cleanup (and `test_rls_post_transaction_rebind.py` overrides `db_session` to uninstall before `conftest.py` table-delete teardown; external modules should use `with SimulatedRLSHarness(...).install(monkeypatch):`).
  - Note for `auth_service.py` (which uses `db_module.set_db_tenant_context`): `SimulatedRLSHarness.install()` already patches `app.core.database.set_db_tenant_context` directly, and patches `mod.set_db_tenant_context` for any module in `service_modules` that imports the symbol directly (such as `schedule_service`).
