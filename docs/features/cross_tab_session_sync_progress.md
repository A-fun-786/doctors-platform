# Feature Progress: Cross-Tab Session Sync, 403 Stale-Role Guard, & Backend Actor Traceability

## 1. Summary
Implemented cross-tab authentication session synchronization and stale-role protection on the frontend along with authenticated actor traceability in backend HTTP request logs. When another browser tab logs in as a different role (such as a Staff Doctor overwriting an open Clinic Admin session in `localStorage`), the active dashboard tab now detects the token change via `storage` events, `visibilitychange` checks, and `403 Forbidden` responses, re-syncs `/api/v1/auth/me`, clears stale owner/tab state, remounts the active tab view cleanly, and displays a notification toast. On the backend, `get_current_doctor` now records non-PII actor context (`actor_type`, `actor_id`, `actor_role`, `tenant_doctor_id`) on `request.state` and `structlog.contextvars` so `request_lifecycle_middleware` includes the caller identity on every authenticated HTTP log entry, including 403 responses.

## 2. Plan Reference
- **Plan:** Approved in-session plan (`cross-tab sync` + `stale-role 403 guard` + `backend actor traceability`)
- **Branch:** `merge/staff-management-to-develop`
- **Base Commit SHA:** `f6ed7d486892fa9e587106feb41fc11daeb088db`

## 3. Changes
- `lib/api.ts`: Added `AUTH_FORBIDDEN_EVENT`, `isAuthStorageKey`, `subscribeToAuthSessionChanges`, `subscribeToForbiddenResponses`, and 403 event dispatch in `apiFetch`.
- `app/dashboard/page.tsx`: Added deduplicated cross-tab session sync (`storage`, `visibilitychange`, `403` guard), actor-change detection resetting `profile`/`activeTab`, info `<Toast />` notice, and actor-scoped `<ErrorBoundary>` key while keeping the `must_change_password` gate intact.
- `backend/app/api/deps.py`: Attached `actor_type`, `actor_id`, `actor_role`, and `tenant_doctor_id` to `request.state` and `structlog.contextvars` inside `get_current_doctor`.
- `backend/app/main.py`: Included `request.state` actor metadata in `request_lifecycle_middleware` `log_data` for HTTP request logs.
- `backend/tests/core/test_rate_limit_and_logging.py`: Added `test_request_logs_include_actor_context_and_clear_after_request` verifying 403 staff logs, 200 owner logs, context clearing, and zero leakage onto anonymous requests.
- `scripts/test_cross_tab_session_sync.mjs`: Added frontend unit/contract verification suite for cross-tab auth storage helpers, listener cleanup, 403 guard, and dashboard state reset.
- `package.json`: Registered `test:session-sync` and wired it into `npm test`.
- `docs/features/cross_tab_session_sync_progress.md`: Recorded execution summary, decisions, verification results, and rollback details.

## 4. Decisions
1. **Cross-tab `localStorage` sync via `storage` + token-diff `visibilitychange` + 403 guard (instead of `sessionStorage` or focus polling):**
   - *Reasoning:* Preserves standard SaaS single-session-across-tabs UX, avoids extra `/auth/me` requests on normal tab switching (`visibilitychange` compares against `activeTokenRef` locally first), and catches suspended-tab or race-condition `403`s.
   - *Alternatives rejected:* Switching to `sessionStorage` (breaks new-tab dashboard links); unconditional window-focus `/auth/me` polling (adds unnecessary API traffic).
   - *Consequences:* Multi-role testing in one browser should still use separate browser profiles/incognito if concurrent independent sessions are desired; otherwise all tabs stay synchronized to the latest login.
2. **Actor-scoped `<ErrorBoundary>` key (`${activeTab}:${doctor.user_type || "doctor"}:${doctor.id}`) and state reset on actor change:**
   - *Reasoning:* Guarantees open modals (such as appointment booking), cached calendar events, and practitioner filters from a prior user are immediately unmounted when the active user changes.
   - *Alternatives rejected:* Adding manual reset hooks to every dashboard tab and modal component.
   - *Consequences:* Normal same-user usage keeps the key identical; switching users across tabs cleanly resets to the `overview` tab.
3. **Propagate actor metadata via `request.state` in `get_current_doctor` + `request_lifecycle_middleware` (alongside `structlog.contextvars`):**
   - *Reasoning:* `get_current_doctor` is a synchronous dependency executed in AnyIO's threadpool, where `contextvars` mutations do not propagate back to the parent async middleware coroutine. `request.state` bridges sync dependencies and async middleware reliably without duplicating JWT parsing or logging PII.
   - *Alternatives rejected:* Relying solely on `structlog.contextvars.bind_contextvars` (observed missing in `http_request_client_error` during pytest); decoding JWTs a second time in middleware (duplicates auth logic and misses DB-verified `staff.role`).
   - *Consequences:* Every HTTP request log after `get_current_doctor` succeeds (including route-level 403s) contains `actor_type`, `actor_id`, `actor_role`, and `tenant_doctor_id`.

## 5. Deviations from Plan
- **Middleware actor propagation mechanism (`request.state`):** The initial plan proposed `structlog.contextvars.bind_contextvars` alone in `deps.py`; verification caught that FastAPI executes synchronous `def get_current_doctor` in a worker threadpool whose `contextvars` copy does not propagate back to `async def request_lifecycle_middleware`. Added `request.state` propagation in `backend/app/api/deps.py` and `backend/app/main.py` to fix this.

## 6. Assumptions
- Clinic admins and staff share a single active browser session per browser profile (`localStorage`); concurrent multi-role sessions use separate browser profiles or incognito windows.
- `get_current_doctor` remains the single authentication dependency for protected doctor/staff routes.

## 7. Verification Results

| Step | Type | Command | Result | Evidence |
| --- | --- | --- | --- | --- |
| Backend unit & integration suite | Automated | `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests -q` | PASS | Exit 0; `398 passed, 53 warnings in 37.09s` (baseline: `397 passed`, +1 new logging test; 0 regressions) |
| Frontend test suite (incl. `test:session-sync`) | Automated | `npm test` | PASS | Exit 0; all suites passed including `test:session-sync` (`5/5 checks passed`) |
| TypeScript check | Automated | `npx tsc --noEmit` | PASS | Exit 0; zero type errors |
| ESLint check | Automated | `npm run lint` | PASS | Exit 0; 2 pre-existing `react-hooks/exhaustive-deps` warnings in `AddAppointmentModal.tsx` and `SlotActionModal.tsx` |
| Production Next.js build | Automated | `npm run build` | PASS | Exit 0; compiled and generated 13/13 static pages |
| Live backend & frontend HTTP health | Agent Runtime | `curl -sS -i http://127.0.0.1:8000/api/v1/health` & `curl ... http://127.0.0.1:3000/dashboard` | PASS | Backend `200 OK` (`{"status":"healthy",...}`); Next.js `/dashboard` and `/login` `200 OK` |
| Interactive multi-tab browser switch | Manual (`HUMAN_REQUIRED`) | See Section 8 | PENDING | Chrome DevTools MCP unavailable in session; automated checks cover listeners and 403 flow |

## 8. Manual Steps Pending
1. **Multi-tab Clinic Admin -> Staff Doctor sync in browser:**
   - Open Tab 1 on `http://127.0.0.1:3000/dashboard` logged in as Clinic Admin (confirm `+ Book Appointment` is visible in Calendar).
   - Open Tab 2 on `http://127.0.0.1:3000/login` and log in as a Staff Doctor.
   - Switch back to Tab 1.
   - **Pass criteria:** Tab 1 automatically displays the toast `"Session updated in another tab. Dashboard synced to your active account."`, switches to the Staff Doctor's identity/permissions, and hides booking controls without throwing a `403` booking error.

## 9. Known Issues and Follow-Ups
- **HttpOnly Cookie Migration (Follow-up):** JWTs are currently stored in `localStorage`. Migrating to `HttpOnly; SameSite=Lax` cookies (paired with `BroadcastChannel` UI sync) remains a future security hardening improvement.
- **Pre-existing Lint Warnings:** `components/dashboard/calendar/modals/AddAppointmentModal.tsx:88` and `SlotActionModal.tsx:119` have pre-existing `react-hooks/exhaustive-deps` warnings (unchanged).

## 10. Rollback
- **Code rollback:** `git revert <commit-sha>`
- **Database migrations:** None (no schema or Alembic changes).
- **Data implications:** None.
