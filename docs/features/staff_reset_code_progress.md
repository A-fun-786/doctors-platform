# Feature Execution Progress: Issue #97 Staff Self-Service Reset Code (Phases 0–6)

## 1. Summary
Executed Phase 0 (branch setup and baseline verification), Phase 1 (stateless HMAC-SHA256 6-digit reset code generator), Phase 2 (removal of owner-set staff passwords), Phase 3 (reset code generation and self-service code-reset endpoints), Phase 4 (frontend API helpers, Staff login reset link/banner, shared password strength checklist, and `/staff/reset-password` page), and Phase 5 (`StaffTab` owner-side redesign). In Phase 5, removed all owner-set password inputs, Generate buttons, `recentPasswords` cache/drawer, `resetPasswordStaff` modal, and `@deprecated` `resetStaffPassword` / `password` payload fields in `lib/api.ts`; converted `credentialsModal` into a `"Login enabled"` confirmation with a `"Show setup code"` action; added the `"Set up pending"` badge on staff rows where `can_login && !has_password`; and added `components/dashboard/StaffResetCodeCard.tsx` (`data-testid="staff-reset-code-card"`) for clinic owners (`doctor.user_type !== "staff"`) showing `"Password set"` / `"Not set up yet"`, large mono digits (`123 456`), SVG countdown ring with auto-refresh at 0 while open, copy/share actions, and full state/timer cleanup on close or staff switch.

## 2. Plan Reference
- **Plan path:** `/Users/mdaffanahmed/.gemini/antigravity/brain/a8e8f37f-156d-4ee6-beb4-02d0534b9a7f/implementation_plan.md` (Phases 0–6 executed)
- **Base commit SHA:** `139055a0eec29f98a7a85be951509225b8a59093` (`feat/staff-management`); Phase 2 base HEAD: `096108d9a5ec6df62a68a1047472ffd3464d214a`; Phase 3 base HEAD: `49674525608f75dec4c956314aaefdab3eee2fd6`; Phase 4 base HEAD: `a9db7a741cc07e9ce9def53b141d4621785ed4d1`; Phase 5 base HEAD: `8f7d54038169d74344ff1d8cc2e820ba229545cb`; Phase 6 base HEAD: `f806b96d0d05c73fbc283e999604373d04fa8bda`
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
| `lib/api.ts` | Modified (Phase 4) | Added `ApiError` with HTTP `status`, `getStaffResetCode`, `resetStaffPasswordWithCode`, `StaffResetCodeResponse`/`StaffCodeResetRequest`/`StaffCodeResetResponse`, and `has_password` on `StaffMember`; removed `must_change_password` from `StaffMemberUpdatePayload`; marked `resetStaffPassword` & payload `password` `@deprecated` until Phase 5 updates `StaffTab.tsx`. |
| `components/auth/PasswordStrengthChecklist.tsx` | Added (Phase 4) | Shared `evaluatePasswordStrength`, `PasswordStrengthMeter`, and `PasswordStrengthChecklist` extracted from `MandatoryChangePasswordModal`. |
| `components/auth/MandatoryChangePasswordModal.tsx` | Modified (Phase 4) | Switched to shared `evaluatePasswordStrength`, `PasswordStrengthMeter`, and `PasswordStrengthChecklist` components. |
| `components/auth/EmailAuthForm.tsx` | Modified (Phase 4) | Added Staff-only `"Forgot / set up password?"` link forwarding `?u=<User ID>` and `Suspense`-wrapped `?reset=1` observer showing `"Password set. Log in with your new password."` and defaulting to the Staff tab. |
| `components/auth/StaffResetPasswordForm.tsx` | Added (Phase 4) | Implemented 3-step self-service password reset form (User ID with `?u=` prefill & `@` rejection, 6 numeric digit boxes with paste/backspace/`one-time-code`, strong password & confirm with live checklist, 429 friendly error, and safe logging). |
| `app/staff/reset-password/page.tsx` | Added (Phase 4) | Dedicated static route wrapping `StaffResetPasswordForm` in `Suspense` (isolated from dashboard bundle). |
| `components/dashboard/StaffResetCodeCard.tsx` | Added (Phase 5) | Owner-only setup/reset code card (`data-testid="staff-reset-code-card"`) with `"Password set"` / `"Not set up yet"` status, `123 456` mono display, SVG countdown ring, auto-refresh at 0 while open, copy/share actions, and cleanup on close or staff switch. |
| `components/dashboard/StaffTab.tsx` | Modified (Phase 5) | Removed password inputs/Generate buttons in create & edit forms, removed `resetPasswordStaff` modal and `recentPasswords` drawer, updated `credentialsModal` to `"Login enabled"` confirmation with `"Show setup code"`, added `"Set up pending"` row badge, and mounted `StaffResetCodeCard` for clinic owners. |
| `lib/api.ts` | Modified (Phase 5) | Removed `@deprecated` `resetStaffPassword` function and `password?: string` from `StaffMemberCreatePayload` and `StaffMemberUpdatePayload`. |
| `backend/tests/test_staff_reset_code.py` | Modified (Phase 6) | Added `test_create_and_update_with_password_rejected_422` verifying `extra="forbid"` rejects `password` and `must_change_password` with 422. |
| `backend/tests/test_staff.py` | Modified (Phase 6) | Replaced `_set_staff_password_in_db` with `_provision_staff_password_via_code` using `GET /staff/{id}/reset-code` + `POST /auth/staff/reset-password`. |
| `backend/tests/test_staff_auth.py` | Modified (Phase 6) | Replaced `_set_staff_password_in_db` with `_provision_staff_password_via_code` across all staff auth tests (retaining only explicit legacy `must_change_password=True` DB flag in Issue #37 test). |
| `scripts/test_issue97_staff_reset_phase6.mjs` | Added (Phase 6) | Added frontend verification suite for `StaffResetCodeCard` (`formatCountdown`, `formatCodeWithSpace`, state/timer cleanup, auto-refresh, owner-only guard) and `StaffTab` legacy cleanup. |
| `package.json` | Modified (Phase 6) | Added `test:issue97:phase6` and appended `scripts/test_issue97_staff_reset_phase6.mjs` to `npm test`. |
| `AGENTS.md` | Modified (Phase 6) | Added Issue #97 Do/Don't rule: owners never set or view staff passwords; passwords are set only via `/staff/reset-password`. |
| `docs/STAFF_MANAGEMENT_ARCHITECTURE.md` | Modified (Phase 6) | Updated code map, `token_version` revocation notes, and documented Issue #97 one-time 6-digit setup/reset code architecture. |
| `docs/features/staff_reset_code_progress.md` | Modified | Updated execution record through Phase 6. |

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
14. **Temporarily retain `@deprecated` `resetStaffPassword` and `password?: string` in `lib/api.ts` (Phase 4):**
    - *Reasoning:* `components/dashboard/StaffTab.tsx` (scoped to Phase 5) still imports `resetStaffPassword` and passes `password` in create/update payloads; deleting them in Phase 4 would break `npx tsc --noEmit` and `npm run build`.
    - *Alternatives:* Modifying `StaffTab.tsx` in Phase 4 (violates phase scope) or leaving `tsc`/`build` broken between phases.
    - *Consequences:* All Phase 4 typechecks and builds pass cleanly; Phase 5 will delete the `@deprecated` function and fields when updating `StaffTab.tsx`.
15. **Add `ApiError` carrying `response.status` in `lib/api.ts` (Phase 4):**
    - *Reasoning:* `apiFetch` previously threw `new Error(errorDetail)` without an HTTP status code, preventing callers from distinguishing 429 rate-limit responses from 400 errors cleanly.
    - *Alternatives:* String-matching backend 429 detail text or duplicating `fetch` inside `resetStaffPasswordWithCode`. Rejected as brittle or duplicative.
    - *Consequences:* `ApiError extends Error` preserves full `err instanceof Error` compatibility while enabling reliable `err.status === 429` handling.
16. **Wrap `useSearchParams()` observers in `<Suspense>` on `/login` and `/staff/reset-password` (Phase 4):**
    - *Reasoning:* Next.js 14 requires `useSearchParams()` to sit inside a `<Suspense>` boundary during static generation; putting `StaffResetPasswordForm` and `ResetQueryObserver` inside `<Suspense>` keeps `/login` and `/staff/reset-password` cleanly static (`○`) without adding `/staff/reset-password` to `/dashboard`.
    - *Alternatives:* Reading `window.location.search` directly or forcing dynamic rendering via server `searchParams`. Rejected to stay idiomatic in Next.js App Router while supporting client-side `router.push("/login?reset=1")` transitions.
    - *Consequences:* Static prerendering succeeds and `?u=` / `?reset=1` work on both initial load and client navigation.
17. **Adopt pre-existing untracked `components/auth/PasswordStrengthChecklist.tsx` (Phase 4):**
    - *Reasoning:* `components/auth/PasswordStrengthChecklist.tsx` was already present untracked in the workspace matching the Phase 4 extraction from `MandatoryChangePasswordModal.tsx` and aligned with `backend/app/schemas/auth.py` `validate_strong_password`.
    - *Alternatives:* Rewriting it from scratch. Rejected because it already implements `evaluatePasswordStrength`, `PasswordStrengthMeter`, and `PasswordStrengthChecklist` cleanly.
    - *Consequences:* Shared component included in Phase 4 commit and wired into both `MandatoryChangePasswordModal.tsx` and `StaffResetPasswordForm.tsx`.
18. **Extract `StaffResetCodeCard` into `components/dashboard/StaffResetCodeCard.tsx` (Phase 5):**
    - *Reasoning:* `StaffTab.tsx` is ~2,565 lines; extracting a dedicated `StaffResetCodeCard` component keyed by `selectedStaff.id` with explicit `useEffect` cleanup ensures timers stop and ephemeral code state clears when switching staff or closing the card, and makes Phase 6 unit testing straightforward.
    - *Alternatives:* Inlining all code-card state and SVG countdown ring inside `StaffTab.tsx`. Rejected to avoid bloating `StaffTab.tsx` and risking stale state leaks across staff selections.
    - *Consequences:* Clean separation of concerns; `StaffTab.tsx` renders `<StaffResetCodeCard key={selectedStaff.id} ... />` only when `doctor.user_type !== "staff"`.
19. **Delete `@deprecated` `resetStaffPassword` and `password?: string` payload fields in `lib/api.ts` (Phase 5):**
    - *Reasoning:* `StaffTab.tsx` was the sole remaining caller; removing them in Phase 5 completes the Phase 4 API cleanup and prevents any future caller from sending `password` to the strict `extra="forbid"` backend schemas.
    - *Alternatives:* Leaving `@deprecated` fields in `lib/api.ts` until Phase 6. Rejected to keep `tsc --noEmit` strict immediately after updating `StaffTab.tsx`.
    - *Consequences:* Zero remaining frontend references to owner-set staff passwords.
20. **Show `"Login enabled"` confirmation modal on both create and edit `can_login` enablement (Phase 5):**
    - *Reasoning:* Replacing `credentialsModal` with `{ staff: StaffMember }` lets owners immediately click `"Show setup code"` after creating a login-enabled staff member or turning `can_login` on for an existing staff member.
    - *Alternatives:* Showing `"Login enabled"` only on create. Rejected for inconsistent UX when enabling login via Edit.
    - *Consequences:* Owners have a one-click path to the setup code in both workflows.

## 5. Deviations from Plan
- **Test helper mechanism in Phase 2 (`backend/tests/test_staff.py`, `backend/tests/test_staff_auth.py`):** The Phase 2 watch-out note mentions updating test fixtures to set up passwords with the new code flow. Because the code-reset endpoints were implemented in Phase 3, Phase 2 tests temporarily provision `hashed_password` via `_set_staff_password_in_db`; Phase 6 will swap those helpers to the HTTP code flow.
- **Model property in `backend/app/models/staff.py` (Phase 2):** Added `@property def has_password` on `StaffMember` so FastAPI ORM serialization populates `StaffMemberResponse.has_password` uniformly without DB changes.
- **Schema placement & early test file in Phase 3 (`backend/app/schemas/staff.py`, `backend/tests/test_staff_reset_code.py`):** Added `StaffResetCodeResponse` in `schemas/staff.py` (instead of `schemas/auth.py`) and created `backend/tests/test_staff_reset_code.py` during Phase 3 (instead of waiting until Phase 6) so all Phase 3 endpoint behaviors are verified by `pytest` immediately.
- **Deferred deletion of `resetStaffPassword` & `password` payload fields in `lib/api.ts` (Phase 4):** Marked `resetStaffPassword` and `password?: string` on `StaffMemberCreatePayload`/`StaffMemberUpdatePayload` as `@deprecated` instead of deleting them in Phase 4 because `StaffTab.tsx` (Phase 5) still references them and deleting them now breaks `tsc --noEmit` and `npm run build`. (`must_change_password` was removed from `StaffMemberUpdatePayload` as it had no callers.)

## 6. Assumptions
- `JWT_SECRET_KEY` on `app.core.security.settings` remains the single secret source for both JWT signing and staff reset HMAC derivation, matching existing `create_access_token` / `decode_access_token` behavior.
- No global public-route allowlist exists in FastAPI middleware (`backend/app/api/deps.py` `allowed_paths` applies only to authenticated staff with legacy `must_change_password=True`); making `POST /api/v1/auth/staff/reset-password` omit `get_current_doctor` makes it public.
- `StaffSelfPasswordChangeRequest` in `backend/app/schemas/staff.py` was left intact since only `StaffPasswordResetRequest` was specified for deletion.
- `EmailAuthForm.tsx` on `/login?reset=1` defaults to the Staff tab alongside showing `"Password set. Log in with your new password."` so staff returning from `/staff/reset-password` can sign in immediately.
- `StaffTab.tsx` redesign, removing `@deprecated` password API helpers in `lib/api.ts`, frontend unit tests for digit boxes/code card, docs updates (`AGENTS.md`, `STAFF_MANAGEMENT_ARCHITECTURE.md`), and swapping `_set_staff_password_in_db` in older test files remain scoped to Phases 5–6.

## 7. Verification Results
### Baseline (unmodified `fix/issue-97-staff-reset-code` @ `a9db7a7` before Phase 4 edits)
| Step | Type | Command | Result | Evidence |
|---|---|---|---|---|
| Backend tests | Automated | `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests` | PASS | Exit 0; `305 passed, 33 warnings in 114.61s` |
| Frontend tests | Automated | `npm test` | PASS | Exit 0; all 20 script suites passed |
| Type check | Automated | `npx tsc --noEmit` | PASS | Exit 0 |
| Linting | Automated | `npm run lint` | PASS | Exit 0; `No ESLint warnings or errors` |
| Production build | Automated | `npm run build` | PASS | Exit 0; `Compiled successfully`, 8 routes (`/dashboard` 13.8 kB / 126 kB) |

### Post-Edit (Phase 4 on `fix/issue-97-staff-reset-code`)
| Step | Type | Command | Result | Evidence |
|---|---|---|---|---|
| Frontend tests | Automated | `npm test` | PASS | Exit 0; all 20 script suites passed; 0 regressions vs baseline |
| Type check | Automated | `npx tsc --noEmit` | PASS | Exit 0 |
| Linting | Automated | `npm run lint` | PASS | Exit 0; `No ESLint warnings or errors` |
| Production build | Automated | `npm run build` | PASS | Exit 0; `Compiled successfully`, 9 routes (`/staff/reset-password` 4.95 kB / 115 kB; `/dashboard` unchanged at 13.8 kB / 127 kB) |
| Live browser E2E flow | AGENT_EXECUTABLE | Temp `uvicorn` (`127.0.0.1:18999`) + `/tmp/issue97_phase4_check.db` + temp `next dev` (`127.0.0.1:3097`) + headless Chrome CDP (`verify_phase4_e2e.py`) | PASS | Exit 0; `PART_2_HAPPY_PATH_LOGIN_PASSED`, `PART_1_UI_AND_429_PASSED`, `ALL_PHASE4_BROWSER_E2E_PASSED` (verified Admin vs Staff link visibility, `?u=` prefill, `autocomplete="one-time-code"`, digits-only input, paste `"123 456"`, Backspace navigation/clearing, `@` client rejection, backend 400 `"Invalid User ID or code"`, 429 friendly lockout message, happy-path code setup -> `/login?reset=1` banner -> staff login -> `/dashboard`) |

### Post-Edit (Phase 5 on `fix/issue-97-staff-reset-code`)
| Step | Type | Command | Result | Evidence |
|---|---|---|---|---|
| Type check | Automated | `npx tsc --noEmit` | PASS | Exit 0 |
| Linting | Automated | `npm run lint` | PASS | Exit 0; `No ESLint warnings or errors` |
| Frontend tests | Automated | `npm test` | PASS | Exit 0; all 21 script suites passed; 0 regressions vs baseline |
| Production build | Automated | `npm run build` | PASS | Exit 0; `Compiled successfully`, 9 routes (`/dashboard` 13.8 kB / 126 kB) |
| Backend tests (baseline) | Automated | `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests` | PASS | Exit 0; `305 passed, 33 warnings in 113.45s` (no backend files modified in Phase 5) |

### Post-Edit (Phase 6 on `fix/issue-97-staff-reset-code`)
| Step | Type | Command | Result | Evidence |
|---|---|---|---|---|
| Backend tests | Automated | `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests -q` | PASS | Exit 0; `306 passed, 34 warnings in 92.97s` (0 regressions vs 305-test baseline; +1 new 422 test) |
| Type check | Automated | `npx tsc --noEmit` | PASS | Exit 0 |
| Linting | Automated | `npm run lint` | PASS | Exit 0; `No ESLint warnings or errors` |
| Frontend tests | Automated | `npm test` | PASS | Exit 0; all 22 script suites passed (including `test_issue97_staff_reset_phase4.mjs` 16/16 and `test_issue97_staff_reset_phase6.mjs` 8/8) |
| Production build | Automated | `npm run build` | PASS | Exit 0; `Compiled successfully`, 9 routes (`/staff/reset-password` 5.27 kB / 115 kB; `/dashboard` 13.8 kB / 126 kB) |
| Live HTTP runtime flow | AGENT_EXECUTABLE | Temp `uvicorn` (`127.0.0.1:18001`) + temp SQLite DB | PASS | Exit 0; `RUNTIME_HTTP_FLOW_PASS riya.desk d2b8f56f-b87b-4e33-bc7d-01f9a5f95a3e` (register owner -> create staff -> show code -> set password -> log in -> show code again -> reset password -> verify old password/JWT 401 and new password 200) |

## 8. Manual Steps Pending
- None. (All Phase 6 automated checks and the end-to-end runtime flow passed; optional visual UI inspection in a live browser remains available to the user.)

## 9. Known Issues and Follow-ups
- Untracked `.worktrees/` directory exists in workspace and must remain excluded from staging.
- Issue #81 is partly addressed (`token_version` increments when `can_login` is turned off).

## 10. Rollback
- Revert the commit on `fix/issue-97-staff-reset-code` with `git revert <commit>`, or switch back to `feat/staff-management` and delete the branch (`git checkout feat/staff-management && git branch -D fix/issue-97-staff-reset-code`).
- No database migrations were created or applied; no data implications.
