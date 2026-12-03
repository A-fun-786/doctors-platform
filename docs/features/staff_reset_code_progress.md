# Feature Execution Progress: Issue #97 Staff Self-Service Reset Code (Phases 0–1)

## 1. Summary
Executed Phase 0 (branch setup and baseline verification) and Phase 1 (stateless HMAC-SHA256 6-digit reset code generator) from the Issue #97 implementation plan. Created branch `fix/issue-97-staff-reset-code` from `feat/staff-management` (`139055a0eec29f98a7a85be951509225b8a59093`) after confirming all five `AGENTS.md` baseline checks pass. Added reset-code timing and rate-limit configuration settings in `backend/app/core/config.py` and implemented `_now`, `generate_staff_reset_code`, `current_reset_code`, and `verify_staff_reset_code` in `backend/app/core/security.py` with no database schema changes.

## 2. Plan Reference
- **Plan path:** `/Users/mdaffanahmed/.gemini/antigravity/brain/a8e8f37f-156d-4ee6-beb4-02d0534b9a7f/implementation_plan.md` (Phases 0 and 1 executed; Phases 2–6 pending)
- **Base commit SHA:** `139055a0eec29f98a7a85be951509225b8a59093` (`feat/staff-management`)
- **Working branch:** `fix/issue-97-staff-reset-code`

## 3. Changes
| File | Change | Purpose |
|---|---|---|
| `backend/app/core/config.py` | Modified | Added `RATE_LIMIT_STAFF_RESET = "5/minute"`, `STAFF_RESET_CODE_STEP_SECONDS = 300`, and `STAFF_RESET_MAX_FAILS = "5/15 minutes"`. |
| `backend/app/core/security.py` | Modified | Added `_now()`, `generate_staff_reset_code()`, `current_reset_code()`, and `verify_staff_reset_code()`. |
| `docs/features/staff_reset_code_progress.md` | Added | Execution record for Phases 0 and 1. |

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

## 5. Deviations from Plan
None for Phases 0 and 1. (Phases 2–6 were not executed per user request.)

## 6. Assumptions
- `JWT_SECRET_KEY` on `app.core.security.settings` remains the single secret source for both JWT signing and staff reset HMAC derivation, matching existing `create_access_token` / `decode_access_token` behavior.
- Unit tests in `backend/tests/test_staff_reset_code.py` will be added in Phase 6 as specified in the plan; Phase 1 was verified via an ephemeral Python verification script and the existing test suites.

## 7. Verification Results
### Baseline (unmodified `feat/staff-management` @ `139055a`)
| Step | Type | Command | Result | Evidence |
|---|---|---|---|---|
| Backend tests | Automated | `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests` | PASS | Exit 0; `294 passed, 30 warnings in 85.25s` |
| Frontend tests | Automated | `npm test` | PASS | Exit 0; all suites passed |
| Type check | Automated | `npx tsc --noEmit` | PASS | Exit 0; no errors |
| Lint | Automated | `npm run lint` | PASS | Exit 0; `No ESLint warnings or errors` |
| Production build | Automated | `npm run build` | PASS | Exit 0; static/dynamic build completed |

### Post-Edit (Phase 1 on `fix/issue-97-staff-reset-code`)
| Step | Type | Command | Result | Evidence |
|---|---|---|---|---|
| Codegen & config invariants | AGENT_EXECUTABLE | `PYTHONPATH=backend ./backend/.venv/bin/python -c '...'` | PASS | Exit 0; `ALL_PHASE_1_CODEGEN_CHECKS_PASSED` (HMAC formula, per-staff isolation, leading zeros, `window` & `window-1` acceptance, `window-2` & future rejection, `token_version` invalidation, malformed input rejection) |
| Backend tests | Automated | `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests` | PASS | Exit 0; `294 passed, 30 warnings in 80.32s`; 0 regressions vs baseline |
| Frontend tests | Automated | `npm test` | PASS | Exit 0; all suites passed |
| Type check | Automated | `npx tsc --noEmit` | PASS | Exit 0 |
| Lint | Automated | `npm run lint` | PASS | Exit 0; `No ESLint warnings or errors` |

## 8. Manual Steps Pending
None for Phases 0–1 (end-to-end UI/API manual walkthrough applies after Phases 2–6 are implemented).

## 9. Known Issues and Follow-ups
- Phases 2–6 of `implementation_plan.md` remain to be executed:
  - Phase 2: Remove owner-set passwords (`schemas/staff.py`, `staff_service.py`, `routes/staff.py`).
  - Phase 3: Add `GET /api/v1/staff/{staff_id}/reset-code` and `POST /api/v1/auth/staff/reset-password` with per-IP and per-User-ID failure rate limiting.
  - Phase 4: Frontend API helpers, login link, and `/staff/reset-password` page.
  - Phase 5: `StaffTab.tsx` redesign (owner code card, remove password inputs/drawers).
  - Phase 6: Dedicated `backend/tests/test_staff_reset_code.py`, frontend tests, docs updates, and final checks.
- Untracked `.worktrees/` directory exists in workspace and must remain excluded from staging.

## 10. Rollback
- Revert the commit on `fix/issue-97-staff-reset-code` with `git revert <commit>`, or switch back to `feat/staff-management` and delete the branch (`git checkout feat/staff-management && git branch -D fix/issue-97-staff-reset-code`).
- No database migrations were created or applied; no data implications.
