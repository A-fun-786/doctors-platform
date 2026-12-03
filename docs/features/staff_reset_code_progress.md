# Feature Execution Progress: Issue #97 Staff Self-Service Reset Code (Phases 0–2)

## 1. Summary
Executed Phase 0 (branch setup and baseline verification), Phase 1 (stateless HMAC-SHA256 6-digit reset code generator), and Phase 2 (removal of owner-set staff passwords) from the Issue #97 implementation plan. In Phase 2, removed `password` and `must_change_password` inputs from `StaffMemberCreate` and `StaffMemberUpdate` with `extra="forbid"`, deleted `StaffPasswordResetRequest`, `StaffService.reset_staff_password`, and `POST /api/v1/staff/{staff_id}/reset-password`, initialized new login-enabled staff with `hashed_password=None` and `must_change_password=False`, incremented `token_version` when `can_login` transitions from on to off, and exposed `has_password: bool` on `StaffMemberResponse`. Updated affected backend tests and verified all automated checks plus a live HTTP server check.

## 2. Plan Reference
- **Plan path:** `/Users/mdaffanahmed/.gemini/antigravity/brain/a8e8f37f-156d-4ee6-beb4-02d0534b9a7f/implementation_plan.md` (Phases 0, 1, and 2 executed; Phases 3–6 pending)
- **Base commit SHA:** `139055a0eec29f98a7a85be951509225b8a59093` (`feat/staff-management`); Phase 2 base HEAD: `096108d9a5ec6df62a68a1047472ffd3464d214a`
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
| `docs/features/staff_reset_code_progress.md` | Modified | Updated execution record through Phase 2. |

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

## 5. Deviations from Plan
- **Test helper mechanism in Phase 2 (`backend/tests/test_staff.py`, `backend/tests/test_staff_auth.py`):** The Phase 2 watch-out note mentions updating test fixtures to set up passwords with the new code flow. Because the code-reset endpoints are in Phase 3 (not yet executed), Phase 2 tests temporarily provision `hashed_password` via `_set_staff_password_in_db` in `db_session`; Phase 3/6 will swap this helper to the HTTP code flow.
- **Model property in `backend/app/models/staff.py`:** Added `@property def has_password` on `StaffMember` (in addition to the three files listed in Phase 2) so FastAPI ORM serialization populates `StaffMemberResponse.has_password` uniformly without DB changes.

## 6. Assumptions
- `JWT_SECRET_KEY` on `app.core.security.settings` remains the single secret source for both JWT signing and staff reset HMAC derivation, matching existing `create_access_token` / `decode_access_token` behavior.
- Dedicated code-endpoint tests in `backend/tests/test_staff_reset_code.py` and frontend UI updates (`lib/api.ts`, `StaffTab.tsx`) remain scoped to Phases 3–6.
- `StaffSelfPasswordChangeRequest` in `backend/app/schemas/staff.py` was left intact since only `StaffPasswordResetRequest` was specified for deletion.

## 7. Verification Results
### Baseline (unmodified `fix/issue-97-staff-reset-code` @ `096108d` before Phase 2 edits)
| Step | Type | Command | Result | Evidence |
|---|---|---|---|---|
| Backend tests | Automated | `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests` | PASS | Exit 0; `294 passed, 30 warnings in 85.93s` |
| Frontend tests, typecheck & lint | Automated | `npm test && npx tsc --noEmit && npm run lint` | PASS | Exit 0; all suites passed, no TS/ESLint errors |

### Post-Edit (Phase 2 on `fix/issue-97-staff-reset-code`)
| Step | Type | Command | Result | Evidence |
|---|---|---|---|---|
| Backend tests | Automated | `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests` | PASS | Exit 0; `295 passed, 32 warnings in 82.52s`; 0 regressions vs baseline (+1 new Phase 2 test) |
| Frontend tests, typecheck & lint | Automated | `npm test && npx tsc --noEmit && npm run lint` | PASS | Exit 0; all 20 script suites passed, `tsc` clean, `No ESLint warnings or errors` |
| Production build | Automated | `npm run build` | PASS | Exit 0; `Compiled successfully`, 8 static/dynamic routes built |
| Live HTTP API flow | AGENT_EXECUTABLE | Temp `uvicorn` on `127.0.0.1:18997` + `/tmp/issue97_phase2_check.db` | PASS | Exit 0; `LIVE_HTTP_PHASE2_CHECKS_PASSED` (verified `POST /staff` with `password` -> 422, without `password` -> 201 `has_password=false`/`must_change_password=false`, unset login -> 401 generic error, `PUT /staff/{id}` with `password` -> 422, legacy `POST /staff/{id}/reset-password` -> 404, `can_login=false` -> `token_version=2`) |

## 8. Manual Steps Pending
None for Phases 0–2 (end-to-end UI/API manual walkthrough applies after Phases 3–6 are implemented).

## 9. Known Issues and Follow-ups
- Frontend `StaffTab.tsx` and `lib/api.ts` still reference owner-set password inputs and `POST /staff/{id}/reset-password` until Phases 4–5 are executed.
- Phases 3–6 of `implementation_plan.md` remain to be executed:
  - Phase 3: Add `GET /api/v1/staff/{staff_id}/reset-code` and `POST /api/v1/auth/staff/reset-password` with per-IP and per-User-ID failure rate limiting.
  - Phase 4: Frontend API helpers, login link, and `/staff/reset-password` page.
  - Phase 5: `StaffTab.tsx` redesign (owner code card, remove password inputs/drawers).
  - Phase 6: Dedicated `backend/tests/test_staff_reset_code.py`, switch `_set_staff_password_in_db` helpers to code flow, frontend tests, docs updates, and final checks.
- Untracked `.worktrees/` directory exists in workspace and must remain excluded from staging.

## 10. Rollback
- Revert the commit on `fix/issue-97-staff-reset-code` with `git revert <commit>`, or switch back to `feat/staff-management` and delete the branch (`git checkout feat/staff-management && git branch -D fix/issue-97-staff-reset-code`).
- No database migrations were created or applied; no data implications.
