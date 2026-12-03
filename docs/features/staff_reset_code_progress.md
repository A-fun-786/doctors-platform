# Feature Execution Progress: Issue #97 Staff Self-Service Reset Code (Phases 0–3)

## 1. Summary
Executed Phase 0 (branch setup and baseline verification), Phase 1 (stateless HMAC-SHA256 6-digit reset code generator), Phase 2 (removal of owner-set staff passwords), and Phase 3 (reset code generation and self-service code-reset endpoints) from the Issue #97 implementation plan. In Phase 3, added `GET /api/v1/staff/{staff_id}/reset-code` (clinic-owner-only via `require_doctor_owner`, tenant-isolated, eligibility-checked, `Cache-Control: no-store`) and the public rate-limited `POST /api/v1/auth/staff/reset-password` endpoint (`@limiter.limit(RATE_LIMIT_STAFF_RESET)`). Implemented `AuthService.reset_staff_password_with_code` with strict `@` rejection, per-User-ID failure lockout (`staff-reset-fail:{lower(username)}` via `STAFF_RESET_MAX_FAILS`), uniform constant-time HMAC verification using a dummy staff stub for missing/ineligible accounts, generic `400 "Invalid User ID or code"` errors, strong password validation (`400`), password-reuse prevention, `token_version` increment with timestamp update, and structured logging without codes or passwords. Added `backend/tests/test_staff_reset_code.py` and verified all automated checks and a live HTTP server check.

## 2. Plan Reference
- **Plan path:** `/Users/mdaffanahmed/.gemini/antigravity/brain/a8e8f37f-156d-4ee6-beb4-02d0534b9a7f/implementation_plan.md` (Phases 0–3 executed; Phases 4–6 pending)
- **Base commit SHA:** `139055a0eec29f98a7a85be951509225b8a59093` (`feat/staff-management`); Phase 2 base HEAD: `096108d9a5ec6df62a68a1047472ffd3464d214a`; Phase 3 base HEAD: `49674525608f75dec4c956314aaefdab3eee2fd6`
- **Working branch:** `fix/issue-97-staff-reset-code`

## 3. Changes
| File | Change | Purpose |
|---|---|---|
| `backend/app/core/config.py` | Modified (Phase 1) | Added `RATE_LIMIT_STAFF_RESET = "5/minute"`, `STAFF_RESET_CODE_STEP_SECONDS = 300`, and `STAFF_RESET_MAX_FAILS = "5/15 minutes"`. |
| `backend/app/core/security.py` | Modified (Phase 1) | Added `_now()`, `generate_staff_reset_code()`, `current_reset_code()`, and `verify_staff_reset_code()`. |
| `backend/app/models/staff.py` | Modified (Phase 2) | Added `@property def has_password(self) -> bool` (`self.hashed_password is not None`) with no DB schema change. |
| `backend/app/schemas/staff.py` | Modified (Phase 2) | Set `ConfigDict(extra="forbid")` on `StaffMemberCreate`/`StaffMemberUpdate`, removed `password` and `must_change_password` inputs, deleted `StaffPasswordResetRequest`, and added `has_password: bool = False` on `StaffMemberResponse`. |
| `backend/app/services/staff_service.py` | Modified (Phase 2) | Removed password checks/branches in `create_staff` and `update_staff`, set `hashed_password=None` and `must_change_password=False` on create, incremented `token_version` when `can_login` transitions from `True` to `False`, and deleted `reset_staff_password`. |
| `backend/app/api/routes/staff.py` | Modified (Phase 2) | Removed `StaffPasswordResetRequest` import and deleted `POST /api/v1/staff/{staff_id}/reset-password`. |
| `backend/tests/test_auth.py` | Modified (Phase 2) | Removed obsolete `"password"` field from staff creation payloads in Issue #36 email-shadowing tests. |
| `backend/tests/test_staff.py` | Modified (Phase 2) | Updated staff fixtures/tests for passwordless creation, `has_password`, `extra="forbid"`, and `can_login=False` `token_version` bump using a temporary DB password helper. |
| `backend/tests/test_staff_auth.py` | Modified (Phase 2) | Updated staff auth tests for Phase 2 behavior, verified legacy `must_change_password=True` compatibility, verified legacy reset endpoint removal, and added `test_can_login_toggle_without_password_and_code_invalidation`. |
| `backend/app/schemas/staff.py` | Modified (Phase 3) | Added `StaffResetCodeResponse` (`code`, `expires_at`, `step_seconds`). |
| `backend/app/schemas/auth.py` | Modified (Phase 3) | Added `StaffCodeResetRequest` and `StaffCodeResetResponse`. |
| `backend/app/api/routes/staff.py` | Modified (Phase 3) | Added `GET /api/v1/staff/{staff_id}/reset-code` with `require_doctor_owner`, tenant isolation, eligibility checks, and `Cache-Control: no-store`. |
| `backend/app/services/auth_service.py` | Modified (Phase 3) | Added `AuthService.reset_staff_password_with_code` with `@` rejection, per-User-ID failure lockout, constant-time dummy verification, password strength & reuse checks, `token_version` increment, and safe logging. |
| `backend/app/api/routes/auth.py` | Modified (Phase 3) | Added public rate-limited `POST /api/v1/auth/staff/reset-password` route (`@limiter.limit(settings.RATE_LIMIT_STAFF_RESET)`). |
| `backend/tests/test_staff_reset_code.py` | Added (Phase 3) | Added 8 automated tests covering per-person codes, cross-clinic 404, role 403, eligibility 400, happy path, session/code revocation, time-window expiry, generic 400 errors, weak password 400, per-IP & per-User-ID 429 limits, and log redaction. |
| `docs/features/staff_reset_code_progress.md` | Modified | Updated execution record through Phase 3. |

## 4. Decisions
1. **Use `time.time()` returning `float` in `_now()`:**
   - *Reasoning:* Allows `int(_now() // step)` window calculation while keeping sub-second precision for tests monkeypatching `security._now`.
   - *Alternatives:* Returning `int(time.time())`. Rejected because truncating before division adds unnecessary rounding asymmetry when mocking boundary timestamps.
   - *Consequences:* Callers mocking `security._now` can return either `int` or `float`.
2. **Validate 6-digit codes using `re.compile(r"[0-9]{6}").fullmatch(code)`:**
   - *Reasoning:* `str.isdigit()` accepts non-ASCII Unicode digits (e.g., `'²'`) and `re.match(r"^[0-9]{6}$")` allows trailing newlines. `fullmatch` with `[0-9]{6}` enforces strict 6 ASCII digits.
   - *Alternatives:* `len(code) == 6 and code.isdigit()`. Rejected due to Unicode digit acceptance.
   - *Consequences:* Only `"000000"`–`"999999"` strings are evaluated against HMAC digests.
3. **Convert HMAC-SHA256 digest via `int.from_bytes(digest, "big") % 1_000_000`:**
   - *Reasoning:* Mathematically equivalent to `int(hexdigest, 16) % 1_000_000` without allocating an intermediate hex string.
   - *Alternatives:* `int(hmac_obj.hexdigest(), 16) % 1_000_000`. Rejected as unnecessary intermediate string allocation.
   - *Consequences:* Deterministic 6-digit zero-padded output (`zfill(6)`).
4. **Duck-type `staff: Any` in `current_reset_code` and `verify_staff_reset_code`:**
   - *Reasoning:* Only `staff.id` and `staff.token_version` are needed; keeping `app.core.security` free of `app.models` imports avoids circular dependencies.
   - *Alternatives:* Importing `StaffMember` under `TYPE_CHECKING`. Rejected for simplicity and testability with lightweight stub objects.
   - *Consequences:* Both ORM `StaffMember` instances and test stubs work seamlessly.
5. **Compute both `hmac.compare_digest` checks before `or` in `verify_staff_reset_code`:**
   - *Reasoning:* Prevents short-circuiting from skipping the second `compare_digest` call when the current window matches.
   - *Alternatives:* `hmac.compare_digest(...) or hmac.compare_digest(...)`. Rejected to keep timing uniform across both windows.
   - *Consequences:* Negligible extra HMAC comparison on valid current-window submissions.
6. **Expose `has_password` as a `@property` on `StaffMember` (`backend/app/models/staff.py`) (Phase 2):**
   - *Reasoning:* `create_staff` and `update_staff_member` return ORM `StaffMember` objects serialized by FastAPI via `StaffMemberResponse`, while list/get routes call `StaffMemberResponse.model_validate(staff)`. A read-only model property (`self.hashed_password is not None`) mirrors `is_doctor` and guarantees consistent `has_password` serialization everywhere with no DB schema change.
   - *Alternatives:* Custom `@model_validator(mode="before")` converting ORM instances to dicts in `schemas/staff.py`, or wrapping return values in `routes/staff.py`. Rejected to avoid duplicate serialization code.
   - *Consequences:* `models/staff.py` has a 5-line property addition; zero migration needed.
7. **Increment `token_version` only on `True -> False` transitions of `can_login` (`backend/app/services/staff_service.py`) (Phase 2):**
   - *Reasoning:* Capture `was_can_login = bool(staff.can_login)` prior to applying updates; increment `token_version` when `was_can_login and update_dict.get("can_login") is False`.
   - *Alternatives:* Incrementing `token_version` whenever `can_login: False` is sent even if already `False`. Rejected because the plan specifies incrementing when `can_login` goes from on to off.
   - *Consequences:* Active staff JWTs and outstanding reset codes are revoked immediately when login access is turned off without noisy version bumps on unrelated updates.
8. **Use a temporary DB password-provisioning helper in `test_staff.py` and `test_staff_auth.py` during Phase 2:**
   - *Reasoning:* Phase 3 (`GET /staff/{id}/reset-code` and `POST /auth/staff/reset-password`) is not yet implemented while executing Phase 2 in isolation, so tests requiring a staff login use `_set_staff_password_in_db` instead of HTTP code setup.
   - *Alternatives:* Implementing Phase 3 routes out of scope or leaving tests failing. Rejected per hard rules.
   - *Consequences:* All tests run and pass in Phase 2; Phase 3/6 will replace `_set_staff_password_in_db` calls with the HTTP code-reset helper.
9. **Keep `test_must_change_password_enforcement_and_clearance` active via legacy DB state (Phase 2):**
   - *Reasoning:* `must_change_password` remains in `StaffMember` and `deps.py` for legacy data, and `scripts/test_issue37_must_change_password.mjs` checks that this test function and its assertions remain in `test_staff_auth.py`.
   - *Alternatives:* Deleting the test. Rejected because it would drop legacy Issue #37 regression coverage and break frontend verification scripts.
   - *Consequences:* Both new-staff provisioning (`must_change_password=False`, `has_password=False`) and legacy forced-password-change enforcement remain verified.
10. **Validate `@`, `^\d{6}$`, and `validate_strong_password` inside `AuthService.reset_staff_password_with_code` rather than Pydantic field validators (Phase 3):**
    - *Reasoning:* FastAPI's `RequestValidationError` handler converts Pydantic `ValueError`s into HTTP 422 `VALIDATION_ERROR` responses, whereas the plan requires User IDs with `@`, non-matching codes, unknown IDs, and weak passwords to return HTTP 400 (and identical `400 "Invalid User ID or code"` for identifier/code failures).
    - *Alternatives:* Pydantic `@field_validator` on `StaffCodeResetRequest`. Rejected because it would return 422 and break generic error parity.
    - *Consequences:* `StaffCodeResetRequest` validates field types while `AuthService` returns uniform `400` responses.
11. **Track per-User-ID failures via `limiter._limiter` (`test` / `hit` / `clear`) with `limits.parse(settings.STAFF_RESET_MAX_FAILS)` (Phase 3):**
    - *Reasoning:* Reuses SlowAPI's configured `MemoryStorage`/Redis backend and `STAFF_RESET_MAX_FAILS` expiry semantics (`5/15 minutes`), automatically resets when tests call `limiter.reset()`, and clears cleanly on successful reset. After 5 failed attempts (`test()` returns `False`), the next attempt returns `429`.
    - *Alternatives:* Hand-rolling a separate in-memory dict or bypassing `limits` expiry parsing. Rejected to avoid storage divergence and memory leaks in production.
    - *Consequences:* Per-User-ID lockouts enforce across rotated `X-Forwarded-For` IPs and integrate with existing test fixtures.
12. **Verify `staff.hashed_password` reuse only after reset code verification succeeds, and use `_DUMMY_STAFF` for ineligible/missing accounts (Phase 3):**
    - *Reasoning:* Checking password reuse before verifying the 6-digit code would allow an unauthenticated password-oracle attack; calling `verify_staff_reset_code(_DUMMY_STAFF, code)` keeps missing/disabled/inactive user paths timing-consistent with wrong-code paths.
    - *Alternatives:* Short-circuiting on `staff is None` or checking reuse before code verification. Rejected for timing and password-oracle security reasons.
    - *Consequences:* Response timing and error payloads remain uniform across invalid identifiers, disabled login, inactive accounts, and wrong codes.
13. **Place `StaffResetCodeResponse` in `backend/app/schemas/staff.py` (Phase 3):**
    - *Reasoning:* Keeps all `/api/v1/staff/*` response models together alongside `StaffMemberResponse` and `StaffSummaryMetricsResponse`.
    - *Alternatives:* Defining it in `schemas/auth.py`. Rejected to maintain module cohesion.
    - *Consequences:* Minor addition to `schemas/staff.py`.

## 5. Deviations from Plan
- **Test helper mechanism in Phase 2 (`backend/tests/test_staff.py`, `backend/tests/test_staff_auth.py`):** The Phase 2 watch-out note mentions updating test fixtures to set up passwords with the new code flow. Because the code-reset endpoints were implemented in Phase 3, Phase 2 tests temporarily provision `hashed_password` via `_set_staff_password_in_db`; Phase 6 will swap those helpers to the HTTP code flow.
- **Model property in `backend/app/models/staff.py` (Phase 2):** Added `@property def has_password` on `StaffMember` so FastAPI ORM serialization populates `StaffMemberResponse.has_password` uniformly without DB changes.
- **Schema placement & early test file in Phase 3 (`backend/app/schemas/staff.py`, `backend/tests/test_staff_reset_code.py`):** Added `StaffResetCodeResponse` in `schemas/staff.py` (instead of `schemas/auth.py`) and created `backend/tests/test_staff_reset_code.py` during Phase 3 (instead of waiting until Phase 6) so all Phase 3 endpoint behaviors are verified by `pytest` immediately.

## 6. Assumptions
- `JWT_SECRET_KEY` on `app.core.security.settings` remains the single secret source for both JWT signing and staff reset HMAC derivation, matching existing `create_access_token` / `decode_access_token` behavior.
- No global public-route allowlist exists in FastAPI middleware (`backend/app/api/deps.py` `allowed_paths` applies only to authenticated staff with legacy `must_change_password=True`); making `POST /api/v1/auth/staff/reset-password` omit `get_current_doctor` makes it public.
- `StaffSelfPasswordChangeRequest` in `backend/app/schemas/staff.py` was left intact since only `StaffPasswordResetRequest` was specified for deletion.
- Frontend API helpers, login link, `/staff/reset-password` page, `StaffTab.tsx` redesign, docs updates (`AGENTS.md`, `STAFF_MANAGEMENT_ARCHITECTURE.md`), and swapping `_set_staff_password_in_db` in older test files remain scoped to Phases 4–6.

## 7. Verification Results
### Baseline (unmodified `fix/issue-97-staff-reset-code` @ `4967452` before Phase 3 edits)
| Step | Type | Command | Result | Evidence |
|---|---|---|---|---|
| Backend tests | Automated | `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests` | PASS | Exit 0; `295 passed, 32 warnings in 72.97s` |

### Post-Edit (Phase 3 on `fix/issue-97-staff-reset-code`)
| Step | Type | Command | Result | Evidence |
|---|---|---|---|---|
| Phase 3 reset-code tests | Automated | `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests/test_staff_reset_code.py -v` | PASS | Exit 0; `7 passed` (initial suite before adding log-redaction test) |
| Full backend tests | Automated | `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests` | PASS | Exit 0; `303 passed, 32 warnings in 88.78s`; 0 regressions vs baseline (+8 new Phase 3 tests) |
| Frontend tests, typecheck & lint | Automated | `npm test && npx tsc --noEmit && npm run lint` | PASS | Exit 0; all 20 script suites passed, `tsc` clean, `No ESLint warnings or errors` |
| Production build | Automated | `npm run build` | PASS | Exit 0; `Compiled successfully`, 8 static/dynamic routes built |
| Live HTTP API flow | AGENT_EXECUTABLE | Temp `uvicorn` on `127.0.0.1:18998` + `/tmp/issue97_phase3_check.db` | PASS | Exit 0; `LIVE_HTTP_PHASE3_CHECKS_PASSED` (verified `GET /staff/{id}/reset-code` 200 + `Cache-Control: no-store`, 400 on `can_login=False`, 403 for staff caller, `POST /auth/staff/reset-password` 400 on `@`/weak password/code reuse, 200 setup + reset without token, old JWT 401 on `/auth/me`, and 429 after 5 failed attempts across rotated `X-Forwarded-For` IPs) |

## 8. Manual Steps Pending
None for Phases 0–3 (end-to-end UI/API manual walkthrough applies after Phases 4–6 are implemented).

## 9. Known Issues and Follow-ups
- Frontend `StaffTab.tsx` and `lib/api.ts` still reference owner-set password inputs and `POST /staff/{id}/reset-password` until Phases 4–5 are executed.
- Phases 4–6 of `implementation_plan.md` remain to be executed:
  - Phase 4: Frontend API helpers, login link, and `/staff/reset-password` page.
  - Phase 5: `StaffTab.tsx` redesign (owner code card, remove password inputs/drawers).
  - Phase 6: Switch `_set_staff_password_in_db` helpers in `test_staff.py`/`test_staff_auth.py` to code flow, frontend tests, docs updates (`AGENTS.md`, `STAFF_MANAGEMENT_ARCHITECTURE.md`), and final checks.
- Untracked `.worktrees/` directory exists in workspace and must remain excluded from staging.

## 10. Rollback
- Revert the commit on `fix/issue-97-staff-reset-code` with `git revert <commit>`, or switch back to `feat/staff-management` and delete the branch (`git checkout feat/staff-management && git branch -D fix/issue-97-staff-reset-code`).
- No database migrations were created or applied; no data implications.
