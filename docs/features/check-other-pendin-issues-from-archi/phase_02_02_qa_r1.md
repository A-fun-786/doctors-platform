# Phase 2 QA Review Report (`#87` S1/S3/S4, `#89`)

**Feature Slug:** `check-other-pendin-issues-from-archi`  
**Phase:** Phase 2 — O(1) Versioned Slot Cache, Slug-Cache Lookup & Next.js ISR  
**Baseline Commit Reviewed Against:** `a49174df136b437499a79b82005dec410211952c`  
**Verdict:** `PASS`

---

## 1. Scope & Files Inspected

Reviewed against `docs/features/check-other-pendin-issues-from-archi/00_execution_plan.md` and `docs/features/check-other-pendin-issues-from-archi/progress.md`:

- **Backend Cache & Configuration:**
  - `backend/app/core/cache.py`
  - `backend/app/core/config.py`
- **Backend Routes & Services:**
  - `backend/app/api/routes/schedule.py`
  - `backend/app/api/routes/doctor.py`
  - `backend/app/api/routes/staff.py`
  - `backend/app/api/routes/auth.py`
  - `backend/app/api/deps.py`, `backend/app/services/schedule_service.py`, `backend/app/api/routes/public.py` (boundary & caller verification)
- **Frontend ISR & On-Demand Revalidation:**
  - `app/[slug]/page.tsx`
  - `app/dr/[slug]/page.tsx`
  - `app/api/revalidate/route.ts`
  - `components/public-booking/PublicClinicPortal.tsx`
  - `components/public-booking/AppointmentBookingForm.tsx`, `next.config.mjs`, `package.json`
- **Test Suites:**
  - `backend/tests/core/test_productionization.py`
  - `backend/tests/test_scalability_and_best_practices.py`
  - `scripts/test_public_isr_revalidation.mjs`

---

## 2. Testing Methods & Verification Matrix

| Check / Command | Method | Scope & Purpose | Observed Outcome |
|---|---|---|---|
| `ALLOW_MOCK_AUTH=true pytest backend/tests/core/test_productionization.py backend/tests/test_scalability_and_best_practices.py -v` | `unit`, `integration`, `mock` | Targeted Phase 2 & scalability/productionization suites | **26 passed** (`0.61s`) |
| `ALLOW_MOCK_AUTH=true pytest backend/tests -q` | `unit`, `integration`, `mock` | Full backend regression suite | **426 passed** (`10.81s`) |
| `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- npm run test:public-isr` | `unit`, `mock` | `scripts/test_public_isr_revalidation.mjs` (ISR exports/tags & `/api/revalidate` auth/validation) | **3 passed, 0 failed** (`exit 0`) |
| `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- npm test` | `unit`, `mock` | Full frontend Node test pipeline | **Failed** (`exit 1`) at pre-existing `scripts/test_issue75_staff_phone_validation.mjs` (`Missing flag-icons SVG for AF` because `node_modules` resides in parent repo, not git worktree) |
| `npx tsc --noEmit` | `CLI check` | TypeScript strict type checking across app & components | **Passed** (`exit 0`) |
| `npm run lint` | `CLI check` | ESLint / `next lint` static checks | **Passed** (`0` warnings/errors) |
| `npm run build` | `CLI check` | Next.js 15.5.29 production build, route bundling & ISR route generation (`/[slug]`, `/dr/[slug]`, `/api/revalidate`) | **Passed** (`14/14` static pages, `exit 0`) |

---

## 3. Planned Phase 2 Test Cases Executed

| Test Case / Check | File | Method | Purpose & Observed Result |
|---|---|---|---|
| `test_public_slot_cache_hits_zero_db_queries_for_clinic_and_staff` | `backend/tests/test_scalability_and_best_practices.py` | `integration` | Verifies warm `GET /api/v1/public/tenants/{slug}/available-slots` executes `0` SQL queries via SQLAlchemy `before_cursor_execute` listener for both clinic-wide (`staff_id=None`) and practitioner-specific (`?staff_id=<uuid>`) queries, and verifies unknown valid UUIDs return `404` without populating `get_cached_slots`. **PASSED** |
| `test_public_slot_cache_rejects_malformed_staff_id_without_db_or_cache` | `backend/tests/test_scalability_and_best_practices.py` | `integration` | Verifies `?staff_id=bad-id` returns `400 Bad Request` with `0` SQL queries and `0` slug/slot cache reads or writes. **PASSED** |
| `test_versioned_slot_cache_invalidation_o1_across_staff_and_clinic` | `backend/tests/test_scalability_and_best_practices.py` | `unit` / `mock` | Verifies `invalidate_slot_cache(doctor_id)` uses Redis `INCR` (`slot_ver:{doctor_id}`) without `SCAN` or `DEL`, invalidates both clinic-wide and staff-specific keys for `doc_a` while isolating `doc_b`, and verifies `invalidate_slot_cache(None)` bumps global epoch `(1, 0)` to miss `doc_b`. **PASSED** |
| `test_slug_cache_invalidated_on_clinic_settings_update` | `backend/tests/test_scalability_and_best_practices.py` | `integration` / `mock` | Verifies warm slug cache is populated on public slot fetch, cleared on `PUT /api/v1/doctor/clinic-settings`, and triggers `POST /api/revalidate` with `x-revalidate-secret` on both clinic settings and `POST /api/v1/staff` mutations. **PASSED** |
| `test_slot_cache_uses_redis_when_configured_and_falls_back` | `backend/tests/core/test_productionization.py` | `unit` / `mock` | Verifies `INCR`-based O(1) invalidation across clinic + staff keys in `FakeRedis`, asserts `scan_iter` is never called, and verifies graceful fallback to in-memory `TTLCache` when Redis raises. **PASSED** |
| `app/[slug]/page.tsx and app/dr/[slug]/page.tsx are ISR Server Components` | `scripts/test_public_isr_revalidation.mjs` | `unit` | Verifies Server Component structure (`revalidate = 60`, `generateMetadata`, `tags: [\`clinic-${slug}\`]`, `notFound()` on 404, `throw` on 5xx, and `"use client"` isolation in `PublicClinicPortal.tsx`). **PASSED** |
| `POST /api/revalidate rejects missing or invalid secret with 401` | `scripts/test_public_isr_revalidation.mjs` | `unit` / `mock` | Verifies missing, mismatched, and unset `REVALIDATE_SECRET` all return `401` with zero `revalidateTag`/`revalidatePath` calls. **PASSED** |
| `POST /api/revalidate validates slug and revalidates tag and paths with 200` | `scripts/test_public_isr_revalidation.mjs` | `unit` / `mock` | Verifies path-traversal slug (`../etc/passwd`) returns `400`, while `Dr-Jane-Doe` normalizes to `dr-jane-doe`, returns `200`, and invokes `revalidateTag("clinic-dr-jane-doe")`, `revalidatePath("/dr-jane-doe")`, and `revalidatePath("/dr/dr-jane-doe")`. **PASSED** |

---

## 4. Security, Concurrency & Boundary Findings

### Blocker / Critical / High
- None identified.
  - Malformed `?staff_id=...` values (including `?staff_id=primary` or arbitrary strings) are rejected with `400` before touching slug/slot caches or PostgreSQL.
  - Nonexistent valid UUID `?staff_id=<uuid>` returns `404` and is never cached.
  - `POST /api/revalidate` uses `crypto.timingSafeEqual` on `x-revalidate-secret` (returning `401` when secret is unset or mismatched) and enforces strict slug regex `/^[a-z0-9][a-z0-9-]*$/`.
  - `trigger_public_clinic_revalidation` runs in FastAPI `BackgroundTasks` after DB commit/session scope with bounded `httpx.Timeout(2.0, connect=1.0, read=2.0)` and non-fatal warning logs.

### Medium

1. **Read-after-write stale slot cache window during concurrent miss + mutation (`backend/app/core/cache.py`, `backend/app/api/routes/schedule.py`)**
   - **Details:** In `get_public_available_slots` (`backend/app/api/routes/schedule.py`), `get_cached_slots()` reads `(epoch, doc_ver)` on miss, `schedule_service.generate_available_slots()` queries DB, and `set_cached_slots()` re-reads the *current* `(epoch, doc_ver)` in `backend/app/core/cache.py` (`set_cached_slots`, lines 134–153) before writing. If a concurrent booking/cancellation/schedule mutation commits and increments `slot_ver:{doctor_id}` while `generate_available_slots()` is in flight, `set_cached_slots()` will store the pre-mutation slot list under the *new* version for up to `SLOT_CACHE_TTL_SECONDS` (`60` seconds).
   - **Impact:** Booking correctness remains protected by `lock_doctor_for_scheduling` and DB partial unique/exclusion constraints, so double-booking cannot occur, but public slot UIs can display stale availability for up to 60s under concurrent cache-miss + booking races.
   - **Suggested Fix:** Capture `expected_version = get_slot_cache_version(doctor_id)` before `generate_available_slots()` and pass `expected_version` into `set_cached_slots()`, skipping the cache write if the version changed in the interim.

### Low

1. **`invalidate_slug_cache(None)` skips Redis slug keys (`backend/app/core/cache.py`, lines 226–231)**
   - **Details:** When `slug is None`, `invalidate_slug_cache` clears in-memory `_slug_cache.clear()` and returns immediately without clearing `slug_cache:*` keys in Redis. All current production callers pass an explicit `tenant.slug`, so this is currently dormant, but calling `invalidate_slug_cache()` without arguments in Redis mode would leave Redis slug mappings intact until their 60s TTL expires.
   - **Suggested Fix:** Document that `invalidate_slug_cache(None)` is memory-only, or introduce a slug version/epoch prefix if global slug invalidation in Redis is ever needed.

2. **Frontend ISR test relies on static inspection and mocked `next/cache` (`scripts/test_public_isr_revalidation.mjs`)**
   - **Details:** `test_public_isr_revalidation.mjs` validates `app/[slug]/page.tsx` and `app/dr/[slug]/page.tsx` via source-string assertions and runs `app/api/revalidate/route.ts` via `ts.transpileModule` with mocked `next/cache`/`next/server`, rather than exercising `PatientDoctorPage` / `generateMetadata` against a running Next.js server (`next start`). `npm run build` verified full App Router compilation and route generation.
   - **Suggested Fix:** Optionally add a runtime integration/smoke check against `next start` during Phase 6 E2E verification.

---

## 5. Summary

All Phase 2 deliverables (`#87` S1/S3/S4, `#89`) meet specification requirements: `O(1)` versioned slot cache invalidation (`slot_ver:{doctor_id}` / `slot_ver:global`), pre-DB UUID validation and slug caching on `GET /api/v1/public/tenants/{slug}/available-slots` with `0` SQL queries on warm hits, Next.js ISR (`revalidate = 60`, `clinic-${slug}` tags) on `app/[slug]/page.tsx` and `app/dr/[slug]/page.tsx`, client portal isolation in `PublicClinicPortal.tsx`, and authenticated `POST /api/revalidate` triggered via non-blocking backend `BackgroundTasks`. Backend tests (`426 passed`), targeted Phase 2 checks (`26 passed` backend, `3 passed` ISR unit checks), TypeScript (`tsc --noEmit`), ESLint (`next lint`), and Next.js production build (`npm run build`) all succeeded cleanly.

---

## Run Telemetry & Verification (`p2_qa_r1`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `df7cfe65-f9f0-4ed4-be94-3d31e6a34e6a`
- **Status:** `success`
- **Duration:** `277.29s`
- **Tokens:** input=165999, output=23277, thinking=14973, cache_read=2889728

### Tool Call Timeline

1. `run_command` (0.32s) — `git status && git diff --stat a49174df136b437499a79b82005dec410211952c && wc -l docs/features/check-other-pendin-issues-from-archi/00_execution_plan.md docs/features/check-other-pendin-issues-from-archi/progress.md`
2. `read_file` (0.61s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/docs/features/check-other-pendin-issues-from-archi/00_execution_plan.md`
3. `read_file` (0.61s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/docs/features/check-other-pendin-issues-from-archi/progress.md`
4. `run_command` (0.37s) — `git diff a49174df136b437499a79b82005dec410211952c -- backend/app/`
5. `read_file` (0.29s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/app/core/cache.py`
6. `run_command` (0.31s) — `git diff a49174df136b437499a79b82005dec410211952c -- backend/app/api/routes/schedule.py backend/app/api/routes/staff.py backend/app/api/routes/doctor.py backend/app/api/routes/auth.py`
7. `read_file` (0.69s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/app/api/routes/schedule.py`
8. `read_file` (0.54s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/app/api/routes/doctor.py`
9. `read_file` (0.25s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/app/api/routes/schedule.py`
10. `run_command` (0.73s) — `rg -n "invalidate_slot_cache|invalidate_slug_cache|trigger_public_clinic_revalidation|generate_available_slots|get_active_tenant_by_slug" backend/app/`
11. `run_command` (0.37s) — `grep -rnE "invalidate_slot_cache|invalidate_slug_cache|trigger_public_clinic_revalidation|generate_available_slots|get_active_tenant_by_slug" backend/app/`
12. `read_file` (1.16s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/app/services/schedule_service.py`
13. `read_file` (0.97s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/app/api/routes/public.py`
14. `run_command` (0.28s) — `wc -l app/[slug]/page.tsx app/dr/[slug]/page.tsx app/api/revalidate/route.ts components/public-booking/PublicClinicPortal.tsx scripts/test_public_isr_revalidation.mjs`
15. `run_command` (0.28s) — `wc -l "app/[slug]/page.tsx" "app/dr/[slug]/page.tsx" "app/api/revalidate/route.ts" "components/public-booking/PublicClinicPortal.tsx" "scripts/test_public_isr_revalidation.mjs"`
16. `read_file` (0.59s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/app/[slug]/page.tsx`
17. `read_file` (0.60s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/app/dr/[slug]/page.tsx`
18. `read_file` (0.51s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/app/api/revalidate/route.ts`
19. `read_file` (0.31s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/scripts/test_public_isr_revalidation.mjs`
20. `run_command` (0.66s) — `git diff a49174df136b437499a79b82005dec410211952c -- package.json backend/tests/`
21. `read_file` (0.39s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/components/public-booking/PublicClinicPortal.tsx`
22. `read_file` (0.33s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/components/public-booking/PublicClinicPortal.tsx`
23. `run_command` (0.34s) — `echo "AGY_OBSERVABLE_TEST_SCRIPT=$AGY_OBSERVABLE_TEST_SCRIPT" && ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests/core/test_productionization.py backend/tests/test_scalability_and_best_practices.py -v`
24. `run_command` (0.24s) — `ls -la backend/ && ls -la ../../backend/.venv/bin/pytest 2>/dev/null || which pytest`
25. `run_command` (0.87s) — `PYTHONPATH=backend ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_productionization.py backend/tests/test_scalability_and_best_practices.py -v`
26. `run_command` (0.30s) — `which pytest && env | grep -E "PYTEST|PYTHON|AGY"`
27. `run_command` (3.12s) — `ALLOW_MOCK_AUTH=true pytest backend/tests/core/test_productionization.py backend/tests/test_scalability_and_best_practices.py -v`
28. `run_command` (13.54s) — `ALLOW_MOCK_AUTH=true pytest backend/tests -q`
29. `run_command` (11.49s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- npm test`
30. `run_command` (0.35s) — `ls -ld node_modules && ls node_modules/flag-icons/flags/4x3/af.svg 2>&1 || true`
31. `run_command` (1.37s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- npm run test:public-isr`
32. `run_command` (8.84s) — `npx tsc --noEmit && npm run lint`
33. `run_command` (21.23s) — `npm run build`
34. `read_file` (0.89s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/tests/test_scalability_and_best_practices.py`
35. `read_file` (0.24s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/app/api/deps.py`
36. `run_command` (0.29s) — `grep -rnE "\.slug|Tenant\(" backend/app/`
37. `read_file` (0.41s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/app/api/routes/doctor.py`
38. `run_command` (0.30s) — `grep -rn "onboarding" backend/app/api/routes/`
39. `run_command` (0.37s) — `grep -n -C 5 "slug" backend/app/services/auth_service.py | head -n 45`
40. `run_command` (0.34s) — `grep -n -C 5 "practitioners" components/public-booking/PublicClinicPortal.tsx`
41. `read_file` (1.30s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/app/services/auth_service.py`
42. `read_file` (1.15s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/app/api/routes/auth.py`
43. `read_file` (0.96s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/components/public-booking/AppointmentBookingForm.tsx`
44. `read_file` (0.56s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/app/api/routes/auth.py`
45. `run_command` (0.98s) — `git show a49174df136b437499a79b82005dec410211952c:"app/dr/[slug]/page.tsx" && echo "---" && git show a49174df136b437499a79b82005dec410211952c:"app/[slug]/page.tsx" | head -n 95`
46. `read_file` (0.25s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/next.config.mjs`
47. `read_file` (0.20s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/lib/api.ts`
48. `run_command` (0.20s) — `grep -rn "Missing flag-icons SVG" scripts/`
49. `read_file` (1.55s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/scripts/test_issue75_staff_phone_validation.mjs`
50. `read_file` (0.50s) — `/Users/mdaffanahmed/.gemini/antigravity-cli/brain/df7cfe65-f9f0-4ed4-be94-3d31e6a34e6a/.system_generated/tasks/task-51.log`
51. `write_file` (0.82s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/docs/features/check-other-pendin-issues-from-archi/phase_02_02_qa_r1.md`
52. `run_command` (1.77s) — `git status --short`

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `tests/core/test_productionization.py::test_security_headers_present_on_response` | Verify that all production security headers are injected. | `pytest` | `passed` | 0.041 | - |
| `tests/core/test_productionization.py::test_request_id_correlation` | Verify that X-Request-Id header is propagated or auto-generated. | `pytest` | `passed` | 0.006 | - |
| `tests/core/test_productionization.py::test_idempotency_key_appointment_creation` | Verify that posting with identical Idempotency-Key returns cached response without duplicate conflicts. | `pytest` | `passed` | 0.041 | - |
| `tests/core/test_productionization.py::test_idempotency_key_rejects_mismatched_payload` | Reusing an Idempotency-Key with a different payload must be rejected with 422. | `pytest` | `passed` | 0.012 | - |
| `tests/core/test_productionization.py::test_idempotency_key_validation_errors` | Blank or oversized Idempotency-Key headers must be rejected with 400. | `pytest` | `passed` | 0.01 | - |
| `tests/core/test_productionization.py::test_idempotency_key_expired_record_allows_reuse` | Once an idempotency record expires, the key may be reused safely. | `pytest` | `passed` | 0.016 | - |
| `tests/core/test_productionization.py::test_idempotency_key_tenant_isolation_and_failed_validation_not_poisoned` | Different doctors may use the same Idempotency-Key; failed validation does not lock the key. | `pytest` | `passed` | 0.019 | - |
| `tests/core/test_productionization.py::test_idempotency_key_concurrent_requests_safe` | Concurrent submissions with the same Idempotency-Key create only one appointment and replay cleanly. | `pytest` | `passed` | 0.04 | - |
| `tests/core/test_productionization.py::test_idempotency_race_integrity_error_recovery` | Simulate a concurrent insert winning between initial lookup and flush. | `pytest` | `passed` | 0.007 | - |
| `tests/core/test_productionization.py::test_public_slot_caching_and_invalidation` | Verify that public available slots query uses TTL cache and invalidates on schedule change. | `pytest` | `passed` | 0.02 | - |
| `tests/core/test_productionization.py::test_database_pool_pre_ping_and_session_creation` | Verify database engine uses pool_pre_ping=True and create_session_with_retry creates a clean session. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_productionization.py::test_jwt_uses_token_version_claim_and_uploads_sanitize_images` | Verify doctor JWT uses integer 'token_version' (no 'tv') and avatar/logo uploads use Pillow sanitization. | `pytest` | `passed` | 0.066 | - |
| `tests/core/test_productionization.py::test_purge_expired_idempotency_records_respects_batch_size_and_active_rows` | Verify expired idempotency rows are deleted in bounded batches while active rows survive. | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_productionization.py::test_slot_cache_uses_redis_when_configured_and_falls_back` | Verify O(1) versioned slot cache uses Redis INCR when available and falls back to memory on error. | `pytest` | `passed` | 0.002 | - |
| `tests/test_scalability_and_best_practices.py::test_o1_kpi_pagination_and_date_bounds` | Verify page_size=1 KPI queries return exact totals and invalid bounds are rejected. | `pytest` | `passed` | 0.036 | - |
| `tests/test_scalability_and_best_practices.py::test_appointments_list_avoids_n_plus_one_queries` | Ensure listing appointments eager-loads doctor/staff without N+1 queries. | `pytest` | `passed` | 0.017 | - |
| `tests/test_scalability_and_best_practices.py::test_public_slot_cache_populates_and_invalidates_on_booking` | Verify public slot availability caches reads and invalidates immediately on mutation. | `pytest` | `passed` | 0.03 | - |
| `tests/test_scalability_and_best_practices.py::test_staff_list_avoids_n_plus_one_and_enforces_pagination_bounds` | Ensure staff roster listing stays query-bounded at scale and validates pagination bounds. | `pytest` | `passed` | 0.027 | - |
| `tests/test_scalability_and_best_practices.py::test_staff_summary_and_sensitive_field_masking_rbac` | Verify staff summary query bounds, HR field masking for non-owners, and owner-only mutations. | `pytest` | `passed` | 0.033 | - |
| `tests/test_scalability_and_best_practices.py::test_staff_reset_password_edge_cases` | Verify reset-code endpoint rejects non-login staff and cross-tenant/nonexistent IDs. | `pytest` | `passed` | 0.015 | - |
| `tests/test_scalability_and_best_practices.py::test_slot_cache_thread_safety_under_concurrent_rw_and_invalidation` | Verify concurrent reads, writes, and doctor-scoped invalidations do not raise RuntimeError. | `pytest` | `passed` | 0.006 | - |
| `tests/test_scalability_and_best_practices.py::test_calendar_31_day_avoids_n_plus_one_queries` | Ensure a 31-day future calendar request executes O(1) SQL queries and computes accurate slots. | `pytest` | `passed` | 0.028 | - |
| `tests/test_scalability_and_best_practices.py::test_public_slot_cache_hits_zero_db_queries_for_clinic_and_staff` | Warm GET /public/tenants/{slug}/available-slots executes 0 SQL queries on cache hit (clinic & staff). | `pytest` | `passed` | 0.019 | - |
| `tests/test_scalability_and_best_practices.py::test_public_slot_cache_rejects_malformed_staff_id_without_db_or_cache` | Malformed ?staff_id=bad-id returns 400 with 0 DB queries and 0 cache reads/writes. | `pytest` | `passed` | 0.008 | - |
| `tests/test_scalability_and_best_practices.py::test_versioned_slot_cache_invalidation_o1_across_staff_and_clinic` | invalidate_slot_cache bumps version counter in O(1) without SCAN and invalidates clinic + staff keys. | `pytest` | `passed` | 0.001 | - |
| `tests/test_scalability_and_best_practices.py::test_slug_cache_invalidated_on_clinic_settings_update` | Clinic settings update invalidates slug cache and triggers best-effort ISR revalidation. | `pytest` | `passed` | 0.022 | - |
| `tests/app_build/test_app_build.py::test_sanitize_package_segment` |  | `pytest` | `passed` | 0.005 | - |
| `tests/app_build/test_app_build.py::test_compute_app_identity` |  | `pytest` | `passed` | 0.008 | - |
| `tests/app_build/test_app_build.py::test_prepare_project_workspace` |  | `pytest` | `passed` | 0.018 | - |
| `tests/app_build/test_app_build.py::test_app_build_routes` |  | `pytest` | `passed` | 0.068 | - |
| `tests/app_build/test_app_build.py::test_run_gradle_build_cleans_workspace_on_success_and_failure` | Verify run_gradle_build always removes workspace_path in finally (success, failure, timeout). | `pytest` | `passed` | 0.005 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_1_create_appointment_valid_slot` |  | `pytest` | `passed` | 0.022 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_2_create_with_optional_fields` |  | `pytest` | `passed` | 0.01 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_3_create_outside_available_window` |  | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_4_create_during_leave_period` |  | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_5_create_during_holiday` |  | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_6_create_during_blocked_period` |  | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_7_create_with_no_schedule` |  | `pytest` | `passed` | 0.01 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_8_missing_patient_name` |  | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_9_duplicate_slot_same_doctor` |  | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_10_same_slot_different_doctor` |  | `pytest` | `passed` | 0.01 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_11_slot_freed_after_cancellation` |  | `pytest` | `passed` | 0.014 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_12_cancel_booked_appointment` |  | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_13_cancel_already_cancelled` |  | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_14_cancel_completed_appointment` |  | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_15_complete_booked_appointment` |  | `pytest` | `passed` | 0.013 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_16_complete_already_completed` |  | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_17_complete_cancelled_appointment` |  | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_18_reschedule_to_valid_new_slot` |  | `pytest` | `passed` | 0.015 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_reschedule_persists_reason_and_notes` | Asserts that reschedule requests persist edits to reason and notes (Issue #32). | `pytest` | `passed` | 0.021 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_19_reschedule_to_occupied_slot` |  | `pytest` | `passed` | 0.048 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_20_reschedule_to_different_date` |  | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_21_reschedule_cancelled_appointment` |  | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_22_reschedule_to_leave_period` |  | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_23_to_3_25_list_and_filters` |  | `pytest` | `passed` | 0.032 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_26_pagination_page_2` |  | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_27_get_single_appointment` |  | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_28_get_nonexistent_appointment` |  | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_29_get_another_doctors_appointment` |  | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_30_public_appointment_booking_persists` |  | `pytest` | `passed` | 0.015 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_31_medicine_order_stub_gated_by_default` |  | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_32_report_upload_stub_gated_by_default` |  | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_33_create_appointment_with_patient_details` | Test creating an appointment with all dedicated patient columns. | `pytest` | `passed` | 0.015 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_34_create_appointment_invalid_gender` | Test validation reject for invalid gender value. | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_appointment_models.py::test_models_and_relationships` | Verify Schedule and Appointment models, relationships with Doctor/StaffMember, and TimestampMixin. | `pytest` | `passed` | 0.006 | - |
| `tests/appointments/test_appointment_models.py::test_appointment_unique_slot_constraint` | Verify uq_staff_doctor_active_slot prevents double booking the same slot. | `pytest` | `passed` | 0.004 | - |
| `tests/appointments/test_appointment_models.py::test_schedule_and_appointment_schemas` | Verify validation rules in Schedule and Appointment Pydantic schemas. | `pytest` | `passed` | 0.001 | - |
| `tests/appointments/test_appointment_models.py::test_database_pool_settings` | Verify Neon connection pool hardening parameters. | `pytest` | `passed` | 0.001 | - |
| `tests/appointments/test_appointment_models.py::test_migration_006_upgrade_downgrade` | Verify migration 006 applies and rolls back cleanly. | `pytest` | `passed` | 0.333 | - |
| `tests/appointments/test_appointment_past_guard.py::test_create_rejects_past_date_even_with_available_schedule` |  | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_appointment_past_guard.py::test_create_rejects_elapsed_same_day_slot_and_boundary` |  | `pytest` | `passed` | 0.013 | - |
| `tests/appointments/test_appointment_past_guard.py::test_reschedule_rejects_past_date_and_elapsed_time` |  | `pytest` | `passed` | 0.016 | - |
| `tests/appointments/test_appointment_past_guard.py::test_clinic_timezone_consistency_between_slots_and_mutations` |  | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_appointment_past_guard.py::test_clinic_timezone_utc_midnight_rollover_consistency` | Verify slot generation and mutation guard share CLINIC_TIMEZONE around UTC midnight. | `pytest` | `passed` | 0.068 | - |
| `tests/appointments/test_appointment_past_guard.py::test_invalid_clinic_timezone_rejected` |  | `pytest` | `passed` | 0.003 | - |
| `tests/appointments/test_calendar.py::test_4_1_calendar_mixed_event_types` | Test 4.1: Calendar with mixed event types. | `pytest` | `passed` | 0.01 | - |
| `tests/appointments/test_calendar.py::test_4_2_calendar_multiple_days` | Test 4.2: Calendar — multiple days. | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_calendar.py::test_4_3_cancelled_appointment_in_calendar` | Test 4.3: CANCELLED appointment in calendar. | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_calendar.py::test_4_4_completed_appointment_in_calendar` | Test 4.4: COMPLETED appointment in calendar. | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_calendar.py::test_4_5_empty_date_range` | Test 4.5: Empty date range. | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_calendar.py::test_4_6_max_31_day_range` | Test 4.6: Max 31-day range. | `pytest` | `passed` | 0.006 | - |
| `tests/appointments/test_calendar.py::test_4_7_invalid_date_format` | Test 4.7: Invalid date format. | `pytest` | `passed` | 0.006 | - |
| `tests/appointments/test_calendar.py::test_4_8_calendar_event_ordering` | Test 4.8: Calendar event ordering. | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_calendar.py::test_4_9_multiple_availability_windows` | Test 4.9: Multiple availability windows. | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_calendar.py::test_4_10_cross_doctor_isolation` | Test 4.10: Cross-doctor isolation. | `pytest` | `passed` | 0.011 | - |
| `tests/appointments/test_calendar.py::test_4_11_unauthenticated_calendar` | Test 4.11: Unauthenticated calendar request returns HTTP 401. | `pytest` | `passed` | 0.003 | - |
| `tests/appointments/test_calendar.py::test_4_12_inverted_date_range` | Test 4.12: Date range with to < from returns HTTP 400. | `pytest` | `passed` | 0.006 | - |
| `tests/appointments/test_calendar.py::test_4_13_missing_query_parameters` | Test 4.13: Missing required from or to parameters returns HTTP 422. | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_calendar.py::test_4_14_service_direct_invocation` | Test 4.14: Direct service invocation of get_doctor_calendar. | `pytest` | `passed` | 0.003 | - |
| `tests/appointments/test_schedule.py::test_2_1_single_available_entry` | Test 2.1: Single AVAILABLE entry creation. | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_schedule.py::test_2_2_bulk_schedule_entries` | Test 2.2: Bulk schedule entries creation (array of 3 distinct non-overlapping entries). | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_schedule.py::test_2_3_reject_invalid_time_range` | Test 2.3: Reject invalid time range (13:00 to 09:00). | `pytest` | `passed` | 0.006 | - |
| `tests/appointments/test_schedule.py::test_2_4_reject_invalid_schedule_type` | Test 2.4: Reject invalid schedule type (VACATION). | `pytest` | `passed` | 0.006 | - |
| `tests/appointments/test_schedule.py::test_2_5_create_leave_entry` | Test 2.5: Create LEAVE entry. | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_schedule.py::test_2_6_create_holiday_entry` | Test 2.6: Create HOLIDAY entry (full day). | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_schedule.py::test_2_7_create_blocked_entry` | Test 2.7: Create BLOCKED entry. | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_schedule.py::test_2_8_list_schedule_range` | Test 2.8: List schedule range. | `pytest` | `passed` | 0.018 | - |
| `tests/appointments/test_schedule.py::test_2_9_list_empty_range` | Test 2.9: List empty range. | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_schedule.py::test_2_10_delete_entry` | Test 2.10: Delete entry. | `pytest` | `passed` | 0.013 | - |
| `tests/appointments/test_schedule.py::test_2_11_delete_cross_doctor` | Test 2.11: Doctor B attempts to delete Doctor A entry -> 404. | `pytest` | `passed` | 0.01 | - |
| `tests/appointments/test_schedule.py::test_2_12_delete_nonexistent_id` | Test 2.12: Delete nonexistent ID -> 404. | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_schedule.py::test_2_13_unauthenticated_access` | Test 2.13: POST /doctor/schedule without token -> 401. | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_schedule.py::test_2_14_rate_limit_creation` | Test 2.14: Rate limit schedule creation (30 per minute allowed, 31st returns 429). | `pytest` | `passed` | 0.14 | - |
| `tests/appointments/test_schedule.py::test_overlapping_available_rejection` | Verify rejection of overlapping AVAILABLE windows in same batch and across requests. | `pytest` | `passed` | 0.02 | - |
| `tests/appointments/test_schedule.py::test_staff_receptionist_cannot_create_schedule` | Staff receptionist receives 403 when creating schedule entries. | `pytest` | `passed` | 0.013 | - |
| `tests/appointments/test_schedule.py::test_staff_doctor_cannot_create_schedule` | Staff doctor receives 403 when creating schedule entries. | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_schedule.py::test_staff_cannot_delete_schedule` | Staff member receives 403 when deleting a schedule entry. | `pytest` | `passed` | 0.014 | - |
| `tests/appointments/test_schedule.py::test_staff_cannot_update_working_hours` | Staff member receives 403 when updating clinic working hours. | `pytest` | `passed` | 0.01 | - |
| `tests/appointments/test_schedule.py::test_staff_can_read_schedule` | Staff members can still read schedule entries (GET endpoints remain open). | `pytest` | `passed` | 0.016 | - |
| `tests/appointments/test_schedule.py::test_staff_can_read_working_hours` | Staff members can still read working hours (GET endpoint remains open). | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_schedule.py::test_owner_can_still_create_schedule` | Clinic owner can still create schedule entries (sanity check after RBAC change). | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_schedule.py::test_owner_can_still_update_working_hours` | Clinic owner can still update working hours (sanity check after RBAC change). | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_schedule.py::test_available_slots_rejects_malformed_staff_id` | GET /doctor/available-slots rejects malformed staff_id with 400 Bad Request. | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_schedule.py::test_available_slots_rejects_nonexistent_staff_id` | GET /doctor/available-slots rejects nonexistent staff UUID with 404 Not Found. | `pytest` | `passed` | 0.006 | - |
| `tests/appointments/test_schedule.py::test_available_slots_rejects_foreign_staff_id` | GET /doctor/available-slots rejects foreign staff member belonging to another doctor with 404. | `pytest` | `passed` | 0.019 | - |
| `tests/appointments/test_schedule.py::test_available_slots_rejects_non_doctor_staff_id` | GET /doctor/available-slots rejects non-doctor staff (e.g. Nurse/Receptionist) with 400. | `pytest` | `passed` | 0.01 | - |
| `tests/appointments/test_schedule.py::test_available_slots_rejects_inactive_staff_doctor` | GET /doctor/available-slots rejects inactive staff doctor with 400. | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_schedule.py::test_available_slots_returns_empty_when_staff_doctor_on_leave` | GET /doctor/available-slots returns empty list when requested staff doctor is on leave. | `pytest` | `passed` | 0.014 | - |
| `tests/appointments/test_schedule.py::test_available_slots_accepts_valid_staff_doctor` | GET /doctor/available-slots returns valid slots for active staff doctor. | `pytest` | `passed` | 0.013 | - |
| `tests/appointments/test_schedule.py::test_available_slots_accepts_primary_doctor_flag` | GET /doctor/available-slots rejects legacy staff_id=primary sentinel with 400 Bad Request. | `pytest` | `passed` | 0.019 | - |
| `tests/appointments/test_schedule.py::test_public_available_slots_validates_staff_id` | Public /public/tenants/{slug}/available-slots validates staff_id properly. | `pytest` | `passed` | 0.015 | - |
| `tests/appointments/test_schedule.py::test_per_day_working_hours_update_and_slot_generation` | Per-day working hours (day_schedules) persist and control available slots per weekday. | `pytest` | `passed` | 0.027 | - |
| `tests/appointments/test_schedule.py::test_per_day_working_hours_rejects_invalid_key_or_overlap` | day_schedules rejects invalid weekday keys and overlapping shifts within a day. | `pytest` | `passed` | 0.01 | - |
| `tests/appointments/test_schedule.py::test_working_hours_disabled_shift_skips_time_order_validation` | Disabled shifts may have end <= start without triggering 422, while enabled shifts still fail. | `pytest` | `passed` | 0.013 | - |
| `tests/appointments/test_schedule.py::test_resolve_doctor_working_hours_returns_deep_copy` | Mutating resolved default working hours must not mutate DEFAULT_DOCTOR_WORKING_HOURS. | `pytest` | `passed` | 0.001 | - |
| `tests/appointments/test_schedule.py::test_get_working_hours_handles_stringified_json` | GET /doctor/working-hours must parse stringified JSON working_hours via resolve_doctor_working_hours. | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_schedule.py::test_resolve_doctor_working_hours_handles_null_or_invalid_shifts` | Malformed working_hours with shifts=None or non-list shifts must fall back to defaults. | `pytest` | `passed` | 0.001 | - |
| `tests/appointments/test_slot_generation.py::test_2_15_basic_4h_window` | Test 2.15: Basic 4h window AVAILABLE 09:00–13:00 produces 8 slots. | `pytest` | `passed` | 0.004 | - |
| `tests/appointments/test_slot_generation.py::test_2_16_multiple_available_windows` | Test 2.16: Multiple AVAILABLE windows (09:00–13:00 & 16:00–20:00) produces 16 slots. | `pytest` | `passed` | 0.005 | - |
| `tests/appointments/test_slot_generation.py::test_2_17_leave_subtraction` | Test 2.17: LEAVE subtraction (09:00–13:00 AVAILABLE, 10:00–12:00 LEAVE -> 4 slots). | `pytest` | `passed` | 0.004 | - |
| `tests/appointments/test_slot_generation.py::test_2_18_holiday_full_day` | Test 2.18: HOLIDAY full-day (09:00–13:00 AVAILABLE + HOLIDAY 00:00–23:59 -> 0 slots). | `pytest` | `passed` | 0.004 | - |
| `tests/appointments/test_slot_generation.py::test_2_19_blocked_window` | Test 2.19: BLOCKED window (09:00–13:00 AVAILABLE + BLOCKED 11:00–12:00 -> 6 slots). | `pytest` | `passed` | 0.004 | - |
| `tests/appointments/test_slot_generation.py::test_2_20_booked_appointment` | Test 2.20: BOOKED appointment (09:00–13:00 AVAILABLE + BOOKED 10:00–10:30 -> 7 slots). | `pytest` | `passed` | 0.004 | - |
| `tests/appointments/test_slot_generation.py::test_2_21_cancelled_appointment` | Test 2.21: CANCELLED appointment (09:00–13:00 AVAILABLE + CANCELLED 10:00–10:30 -> 8 slots). | `pytest` | `passed` | 0.004 | - |
| `tests/appointments/test_slot_generation.py::test_2_22_completed_appointment` | Test 2.22: COMPLETED appointment (09:00–13:00 AVAILABLE + COMPLETED 10:00–10:30 -> 7 slots). | `pytest` | `passed` | 0.004 | - |
| `tests/appointments/test_slot_generation.py::test_2_23_no_available_schedule` | Test 2.23: No AVAILABLE schedule entries and empty shifts -> 0 slots []. | `pytest` | `passed` | 0.003 | - |
| `tests/appointments/test_slot_generation.py::test_2_24_non_aligned_window` | Test 2.24: Non-aligned window (09:00–10:15 -> 2 slots, 15m dropped). | `pytest` | `passed` | 0.003 | - |
| `tests/appointments/test_slot_generation.py::test_2_25_public_slot_endpoint` | Test 2.25: Public slot endpoint returns 8 slots, unauthenticated. | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_slot_generation.py::test_2_26_public_nonexistent_slug` | Test 2.26: Public slot endpoint with nonexistent slug -> 404. | `pytest` | `passed` | 0.005 | - |
| `tests/appointments/test_slot_generation.py::test_2_27_public_slot_rate_limit` | Test 2.27: Public slot rate limit: 31 queries in 1 min -> 30 succeed, 31st returns 429. | `pytest` | `passed` | 0.055 | - |
| `tests/appointments/test_slot_generation.py::test_doctor_authenticated_available_slots` | Verify GET /api/v1/doctor/available-slots with authenticated doctor. | `pytest` | `passed` | 0.024 | - |
| `tests/appointments/test_working_hours_engine.py::test_1_get_working_hours_default_fallback` | When doctor.working_hours column is null, GET returns the 2-shift standard fallback. | `pytest` | `passed` | 0.012 | - |
| `tests/appointments/test_working_hours_engine.py::test_get_working_hours_default` | When doctor.working_hours column is null, GET returns the 2-shift standard fallback. | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_working_hours_engine.py::test_2_put_working_hours_valid_and_validation_error` | Validates start < end, persists valid shifts to DB, and rejects invalid inverted ranges with 422. | `pytest` | `passed` | 0.01 | - |
| `tests/appointments/test_working_hours_engine.py::test_put_working_hours_valid` | Valid shift configuration is stored to DB and returned. | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_working_hours_engine.py::test_put_working_hours_rejects_inverted_range` | Inverted ranges (start >= end) are rejected with 422. | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_working_hours_engine.py::test_put_working_hours_rejects_equal_start_end` | Zero-duration shift (start == end) is rejected with 422. | `pytest` | `passed` | 0.006 | - |
| `tests/appointments/test_working_hours_engine.py::test_put_working_hours_rejects_non_30m_intervals` | Shifts with non-30m boundaries (e.g. 10:15 or 12:45) are rejected with 422. | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_working_hours_engine.py::test_put_working_hours_rejects_overlapping_enabled_shifts` | Overlapping active shifts are rejected with 422. | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_working_hours_engine.py::test_put_working_hours_allows_disabled_overlap` | Disabled shifts do not cause overlap validation errors. | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_working_hours_engine.py::test_put_working_hours_rejects_more_than_4_shifts` | More than 4 shifts per day is rejected with 422. | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_working_hours_engine.py::test_put_working_hours_invalidates_cache` | Updating working hours automatically invalidates slot cache for current doctor. | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_working_hours_engine.py::test_5_migration_009_upgrade_downgrade` | Verify migration 009 applies and rolls back cleanly. | `pytest` | `passed` | 0.334 | - |
| `tests/appointments/test_working_hours_engine.py::test_alembic_migration_009_bidirectional` | Verify migration 009 applies and rolls back cleanly. | `pytest` | `passed` | 0.397 | - |
| `tests/appointments/test_working_hours_engine.py::test_3_slot_generation_from_shifts_and_closed_day` | Asserts 14 slots on weekdays, 0 on Sunday (closed_days=[0]). | `pytest` | `passed` | 0.006 | - |
| `tests/appointments/test_working_hours_engine.py::test_4_precedence_explicit_available_wins` | When explicit Schedule(type='AVAILABLE') records exist for a date, | `pytest` | `passed` | 0.004 | - |
| `tests/appointments/test_working_hours_engine.py::test_past_slot_guard_filters_expired_intervals` | When query_date == date.today(), candidate intervals where end_time <= now.time() | `pytest` | `passed` | 0.004 | - |
| `tests/appointments/test_working_hours_engine.py::test_shift_slot_generation_with_leave_and_appointment_exclusions` | Exclusions (LEAVE, BLOCKED, HOLIDAY) and occupied appointments (BOOKED, COMPLETED) | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_working_hours_engine.py::test_shift_slot_generation_disabled_shift_ignored` | Disabled shifts within doctor.working_hours do not generate candidate slots. | `pytest` | `passed` | 0.004 | - |
| `tests/appointments/test_working_hours_engine.py::test_booking_directly_within_working_hours_without_schedule_succeeds` | A doctor with configured working hours can book an appointment directly | `pytest` | `passed` | 0.018 | - |
| `tests/appointments/test_working_hours_engine.py::test_booking_outside_working_hours_rejected` | Attempting to book a slot outside enabled working shifts is rejected with HTTP 400. | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_working_hours_engine.py::test_booking_on_closed_day_rejected` | Attempting to book an appointment on a configured closed day is rejected with HTTP 400. | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_working_hours_engine.py::test_booking_during_leave_rejected_and_cancellation_restores_booking` | 1. A LEAVE slot blocks patient appointments from being booked (HTTP 400). | `pytest` | `passed` | 0.024 | - |
| `tests/appointments/test_working_hours_engine.py::test_reschedule_within_working_hours_succeeds` | Rescheduling an appointment directly against working hours succeeds when moving | `pytest` | `passed` | 0.02 | - |
| `tests/appointments/test_working_hours_engine.py::test_booking_and_slots_with_null_working_hours_uses_default` | A doctor with unconfigured working_hours (None) falls back to DEFAULT_DOCTOR_WORKING_HOURS | `pytest` | `passed` | 0.036 | - |
| `tests/appointments/test_working_hours_engine.py::test_saturday_closed_leaves_sunday_open_for_booking` | Closing Saturday (schema index 6) must NOT close Sunday (schema index 0). | `pytest` | `passed` | 0.018 | - |
| `tests/appointments/test_working_hours_engine.py::test_sunday_closed_leaves_saturday_open_for_booking` | Closing Sunday (schema index 0) must NOT close Saturday (schema index 6). | `pytest` | `passed` | 0.021 | - |
| `tests/appointments/test_working_hours_engine.py::test_alembic_migration_014_aligns_legacy_closed_days` | Forward migration 014_align_doctor_working_hours_closed_days must: | `pytest` | `passed` | 0.1 | - |
| `tests/auth/test_async_io_and_pooling.py::test_register_closes_request_db_before_email_io` | Assert request DB session is closed and its QueuePool connection is released | `pytest` | `passed` | 0.045 | - |
| `tests/auth/test_async_io_and_pooling.py::test_resend_and_forgot_password_do_not_hold_db_pool_on_slow_smtp` | With QueuePool(pool_size=1, max_overflow=0), slow email I/O in resend-verification | `pytest` | `passed` | 0.075 | - |
| `tests/auth/test_async_io_and_pooling.py::test_resend_background_failure_preserves_prior_token` | When background email delivery fails on resend-verification: | `pytest` | `passed` | 0.029 | - |
| `tests/auth/test_async_io_and_pooling.py::test_verify_google_token_reuses_pooled_session_and_timeout` | Verify verify_google_token uses a shared pooled requests.Session with timeout=5.0, | `pytest` | `passed` | 0.002 | - |
| `tests/auth/test_async_io_and_pooling.py::test_resend_email_backend_reuses_httpx_client_with_timeout` | Verify ResendEmailBackend reuses a single shared httpx.Client configured with | `pytest` | `passed` | 0.001 | - |
| `tests/auth/test_async_io_and_pooling.py::test_lifespan_shutdown_closes_pooled_http_clients` | Verify FastAPI lifespan shutdown closes both Resend and Google pooled HTTP clients. | `pytest` | `passed` | 0.009 | - |
| `tests/auth/test_async_io_and_pooling.py::test_register_does_not_hold_db_pool_on_slow_smtp` | With QueuePool(pool_size=1, max_overflow=0), slow email I/O in POST /auth/register | `pytest` | `passed` | 0.127 | - |
| `tests/auth/test_async_io_and_pooling.py::test_forgot_password_background_failure_preserves_prior_token` | When background email delivery fails on forgot-password: | `pytest` | `passed` | 0.033 | - |
| `tests/auth/test_async_io_and_pooling.py::test_concurrent_out_of_order_resend_and_forgot_password_preserves_latest_usable_token` | PH1-HIGH-01 regression test: | `pytest` | `passed` | 0.059 | - |
| `tests/auth/test_async_io_and_pooling.py::test_resend_and_forgot_password_no_post_commit_selects_or_open_transaction` | PH1-MED-01 regression test: | `pytest` | `passed` | 0.054 | - |
| `tests/auth/test_auth.py::test_slugify_helper` |  | `pytest` | `passed` | 0.001 | - |
| `tests/auth/test_auth.py::test_unique_tenant_slug_generation` |  | `pytest` | `passed` | 0.004 | - |
| `tests/auth/test_auth.py::test_google_auth_new_doctor_registration` |  | `pytest` | `passed` | 0.008 | - |
| `tests/auth/test_auth.py::test_google_auth_existing_doctor_login` |  | `pytest` | `passed` | 0.014 | - |
| `tests/auth/test_auth.py::test_get_current_doctor_me` |  | `pytest` | `passed` | 0.011 | - |
| `tests/auth/test_auth.py::test_get_me_unauthorized_invalid_token` |  | `pytest` | `passed` | 0.009 | - |
| `tests/auth/test_auth.py::test_get_me_missing_token` |  | `pytest` | `passed` | 0.004 | - |
| `tests/auth/test_auth.py::test_inactive_doctor_cannot_authenticate` |  | `pytest` | `passed` | 0.006 | - |
| `tests/auth/test_auth.py::test_email_registration_and_login_flow` |  | `pytest` | `passed` | 0.032 | - |
| `tests/auth/test_auth.py::test_bcrypt_hashing_and_verification` |  | `pytest` | `passed` | 0.005 | - |
| `tests/auth/test_auth.py::test_legacy_pbkdf2_compatibility_and_transparent_rehash` |  | `pytest` | `passed` | 0.102 | - |
| `tests/auth/test_auth.py::test_validate_email_id_logic` | Unit test for validate_email_id validator. | `pytest` | `passed` | 0.001 | - |
| `tests/auth/test_auth.py::test_login_rejects_invalid_email_ids` | Test that login endpoint rejects invalid email formats with 422 validation error. | `pytest` | `passed` | 0.011 | - |
| `tests/auth/test_auth.py::test_register_rejects_invalid_email_ids` | Test that register endpoint rejects invalid email formats with 422 validation error. | `pytest` | `passed` | 0.007 | - |
| `tests/auth/test_auth.py::test_login_authentication_with_valid_and_invalid_credentials` | Test login authenticates valid email IDs and rejects unregistered/incorrect credentials. | `pytest` | `passed` | 0.024 | - |
| `tests/auth/test_auth.py::test_doctor_registration_rejects_existing_staff_email` | Test that doctor email registration rejects emails already registered to login-enabled staff (Issue #36). | `pytest` | `passed` | 0.025 | - |
| `tests/auth/test_auth.py::test_doctor_google_auth_rejects_existing_staff_email` | Test that Google OAuth auto-registration rejects emails registered to login-enabled staff (Issue #36). | `pytest` | `passed` | 0.018 | - |
| `tests/auth/test_auth.py::test_doctor_change_password_requires_current_password` | Test that doctors (and any account where must_change_password is False) must provide current_password. | `pytest` | `passed` | 0.049 | - |
| `tests/auth/test_auth_validation.py::test_validate_email_id_valid_cases` |  | `pytest` | `passed` | 0.001 | - |
| `tests/auth/test_auth_validation.py::test_validate_email_id_rejections` |  | `pytest` | `passed` | 0.001 | - |
| `tests/auth/test_auth_validation.py::test_validate_password_strength_valid` |  | `pytest` | `passed` | 0.001 | - |
| `tests/auth/test_auth_validation.py::test_validate_password_strength_rejections` |  | `pytest` | `passed` | 0.014 | - |
| `tests/auth/test_auth_validation.py::test_sanitize_full_name` |  | `pytest` | `passed` | 0.029 | - |
| `tests/auth/test_auth_validation.py::test_sanitize_phone` |  | `pytest` | `passed` | 0.001 | - |
| `tests/auth/test_auth_validation.py::test_token_generation_and_hashing` |  | `pytest` | `passed` | 0.001 | - |
| `tests/auth/test_auth_validation.py::test_jwt_access_token_claims` |  | `pytest` | `passed` | 0.001 | - |
| `tests/auth/test_auth_validation.py::test_dummy_bcrypt_hash_constant_time` |  | `pytest` | `passed` | 0.002 | - |
| `tests/auth/test_auth_validation.py::test_register_endpoint_rejects_weak_passwords` |  | `pytest` | `passed` | 0.013 | - |
| `tests/auth/test_auth_validation.py::test_register_endpoint_sanitizes_full_name_and_phone` |  | `pytest` | `passed` | 0.024 | - |
| `tests/auth/test_auth_validation.py::test_auth_service_login_calls_dummy_hash_on_missing_user` |  | `pytest` | `passed` | 0.006 | - |
| `tests/auth/test_auth_validation.py::test_auth_service_login_calls_dummy_hash_for_google_account` |  | `pytest` | `passed` | 0.007 | - |
| `tests/auth/test_auth_validation.py::test_auth_service_register_defensive_validation` |  | `pytest` | `passed` | 0.005 | - |
| `tests/auth/test_auth_verification.py::test_layer1_email_rfc_and_boundary_cases` | Validates standard, subdomain, and + tag emails; normalizes case/whitespace; | `pytest` | `passed` | 0.001 | - |
| `tests/auth/test_auth_verification.py::test_layer1_password_policy_boundaries` | Validates password strength policy: | `pytest` | `passed` | 0.001 | - |
| `tests/auth/test_auth_verification.py::test_layer1_token_hashing_and_constant_time_compare` | Validates token generation entropy, SHA-256 storage hashing, and constant-time comparison. | `pytest` | `passed` | 0.001 | - |
| `tests/auth/test_auth_verification.py::test_layer2_end_to_end_registration_and_verification` | POST /register -> POST /verify-email -> GET /me | `pytest` | `passed` | 0.036 | - |
| `tests/auth/test_auth_verification.py::test_layer2_token_expiration_and_replay_prevention` | Expired token returns 400; reusing consumed token returns 400; | `pytest` | `passed` | 0.034 | - |
| `tests/auth/test_auth_verification.py::test_layer2_superseded_token_after_resend_has_actionable_error` | Submitting an older OTP after resend returns 400 indicating the token was superseded, | `pytest` | `passed` | 0.038 | - |
| `tests/auth/test_auth_verification.py::test_layer2_brute_force_and_rate_limiting` | Repeated failed verification attempts (5 failed attempts) invalidates the token. | `pytest` | `passed` | 0.101 | - |
| `tests/auth/test_auth_verification.py::test_layer2_cross_provider_collision_handling` | Registering an email already linked to Google requires Google login. | `pytest` | `passed` | 0.041 | - |
| `tests/auth/test_auth_verification.py::test_layer2_error_sanitization_no_internal_leaks` | Simulated DB failure rolls back cleanly (0 orphaned records) and returns | `pytest` | `passed` | 0.015 | - |
| `tests/auth/test_auth_verification.py::test_layer3_transaction_rollback_on_partial_failure` | Monkeypatch Tenant creation or token insertion to fail mid-transaction; | `pytest` | `passed` | 0.01 | - |
| `tests/auth/test_auth_verification.py::test_layer3_concurrent_duplicate_email_registration` | Fire simultaneous registration requests with identical email across concurrent threads. | `pytest` | `passed` | 0.037 | - |
| `tests/auth/test_auth_verification.py::test_layer3_concurrent_same_name_tenant_slug_collision` | Register 10 doctors named 'Dr. Same Name' with distinct emails; | `pytest` | `passed` | 0.015 | - |
| `tests/auth/test_auth_verification.py::test_layer1_email_service_backends` | Verify MemoryEmailBackend and ConsoleEmailBackend record verification emails. | `pytest` | `passed` | 0.001 | - |
| `tests/auth/test_auth_verification.py::test_layer3_email_service_failure_resilience` | Simulate SMTP timeout/connection error; verify tenacity retry executes 3 times before raising. | `pytest` | `passed` | 1.554 | - |
| `tests/auth/test_auth_verification.py::test_layer2_unverified_account_reregistration_allowed_until_verified` | Bug 1 regression test: | `pytest` | `passed` | 0.061 | - |
| `tests/auth/test_auth_verification.py::test_registration_delivery_status_success` | Registration with successful email delivery returns verification_email_sent=True | `pytest` | `passed` | 0.018 | - |
| `tests/auth/test_auth_verification.py::test_registration_delivery_status_provider_failure_and_exception` | Registration returns 201 immediately with verification_email_queued=True while | `pytest` | `passed` | 0.04 | - |
| `tests/auth/test_auth_verification.py::test_resend_verification_async_provider_failure_preserves_code` | Resend returns 200 immediately without blocking on provider I/O; when the background | `pytest` | `passed` | 0.029 | - |
| `tests/auth/test_email_verification_models.py::test_doctor_email_verification_and_lockout_fields` | Test Doctor model email verification and lockout fields and defaults. | `pytest` | `passed` | 0.009 | - |
| `tests/auth/test_email_verification_models.py::test_email_verification_token_lifecycle_and_cascade` | Test EmailVerificationToken creation, relationships, and cascade deletion. | `pytest` | `passed` | 0.014 | - |
| `tests/auth/test_email_verification_models.py::test_alembic_migration_010_upgrade_and_downgrade` | Test Alembic migration 010 forward upgrade with backfill and reverse downgrade. | `pytest` | `passed` | 0.078 | - |
| `tests/auth/test_email_verification_models.py::test_alembic_migration_012_upgrade_and_downgrade` | Test Alembic migration 012 forward upgrade adding reset index and reverse downgrade. | `pytest` | `passed` | 0.095 | - |
| `tests/auth/test_email_verification_models.py::test_login_lockout_google_unverified_and_token_revocation` | Verify Phase 3 auth hardening: password login lockout, Google email_verified check, and JWT revocation on password reset. | `pytest` | `passed` | 0.079 | - |
| `tests/auth/test_password_reset.py::test_forgot_password_sends_email` |  | `pytest` | `passed` | 0.015 | - |
| `tests/auth/test_password_reset.py::test_forgot_password_nonexistent_email_no_leak` |  | `pytest` | `passed` | 0.007 | - |
| `tests/auth/test_password_reset.py::test_forgot_password_inactive_account_no_leak` |  | `pytest` | `passed` | 0.01 | - |
| `tests/auth/test_password_reset.py::test_forgot_password_60s_cooldown` |  | `pytest` | `passed` | 0.011 | - |
| `tests/auth/test_password_reset.py::test_forgot_password_google_only_account_sends_email` |  | `pytest` | `passed` | 0.015 | - |
| `tests/auth/test_password_reset.py::test_reset_password_valid_otp` |  | `pytest` | `passed` | 0.017 | - |
| `tests/auth/test_password_reset.py::test_reset_password_valid_url_token` |  | `pytest` | `passed` | 0.014 | - |
| `tests/auth/test_password_reset.py::test_reset_password_expired_token` |  | `pytest` | `passed` | 0.009 | - |
| `tests/auth/test_password_reset.py::test_reset_password_already_used_token` |  | `pytest` | `passed` | 0.008 | - |
| `tests/auth/test_password_reset.py::test_reset_password_wrong_code_increments_attempts` |  | `pytest` | `passed` | 0.01 | - |
| `tests/auth/test_password_reset.py::test_reset_password_5_failures_invalidates_all_tokens` |  | `pytest` | `passed` | 0.015 | - |
| `tests/auth/test_password_reset.py::test_reset_password_same_as_current_rejected` |  | `pytest` | `passed` | 0.017 | - |
| `tests/auth/test_password_reset.py::test_reset_password_weak_password_rejected` |  | `pytest` | `passed` | 0.009 | - |
| `tests/auth/test_password_reset.py::test_reset_password_auto_login_returns_jwt` |  | `pytest` | `passed` | 0.019 | - |
| `tests/auth/test_password_reset.py::test_reset_password_clears_lockout` |  | `pytest` | `passed` | 0.013 | - |
| `tests/auth/test_password_reset.py::test_reset_does_not_affect_email_verification_tokens` |  | `pytest` | `passed` | 0.012 | - |
| `tests/auth/test_password_reset.py::test_concurrent_reset_requests` |  | `pytest` | `passed` | 0.032 | - |
| `tests/auth/test_password_reset.py::test_reset_password_email_delivery_failure_503` |  | `pytest` | `passed` | 0.009 | - |
| `tests/auth/test_password_reset.py::test_increment_doctor_failed_attempts_is_atomic` | Atomic SQL increment preserves DB counter even if in-memory instance attribute is stale. | `pytest` | `passed` | 0.012 | - |
| `tests/auth/test_password_reset_routes.py::test_forgot_password_route_happy_path` |  | `pytest` | `passed` | 0.022 | - |
| `tests/auth/test_password_reset_routes.py::test_forgot_password_route_nonexistent_email_anti_enumeration` |  | `pytest` | `passed` | 0.011 | - |
| `tests/auth/test_password_reset_routes.py::test_forgot_password_route_inactive_doctor_anti_enumeration` |  | `pytest` | `passed` | 0.012 | - |
| `tests/auth/test_password_reset_routes.py::test_forgot_password_route_invalid_email_format_422` |  | `pytest` | `passed` | 0.009 | - |
| `tests/auth/test_password_reset_routes.py::test_forgot_password_route_domain_cooldown_429` |  | `pytest` | `passed` | 0.017 | - |
| `tests/auth/test_password_reset_routes.py::test_forgot_password_route_slowapi_rate_limit` |  | `pytest` | `passed` | 0.028 | - |
| `tests/auth/test_password_reset_routes.py::test_reset_password_route_valid_otp` |  | `pytest` | `passed` | 0.021 | - |
| `tests/auth/test_password_reset_routes.py::test_reset_password_route_valid_url_token_without_email` |  | `pytest` | `passed` | 0.112 | - |
| `tests/auth/test_password_reset_routes.py::test_reset_password_route_missing_code_and_token_422` |  | `pytest` | `passed` | 0.008 | - |
| `tests/auth/test_password_reset_routes.py::test_reset_password_route_invalid_code_400` |  | `pytest` | `passed` | 0.013 | - |
| `tests/auth/test_password_reset_routes.py::test_reset_password_route_expired_token_400` |  | `pytest` | `passed` | 0.013 | - |
| `tests/auth/test_password_reset_routes.py::test_reset_password_route_reused_token_400` |  | `pytest` | `passed` | 0.012 | - |
| `tests/auth/test_password_reset_routes.py::test_reset_password_route_same_as_current_password_400` |  | `pytest` | `passed` | 0.013 | - |
| `tests/auth/test_password_reset_routes.py::test_reset_password_route_weak_password_400` |  | `pytest` | `passed` | 0.013 | - |
| `tests/auth/test_password_reset_routes.py::test_reset_password_route_slowapi_rate_limit` |  | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_health_and_models.py::test_root_health` |  | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_health_and_models.py::test_api_v1_health` |  | `pytest` | `passed` | 0.004 | - |
| `tests/core/test_health_and_models.py::test_api_v1_health_database_connected` |  | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_health_and_models.py::test_api_v1_health_database_disconnected` |  | `pytest` | `passed` | 0.003 | - |
| `tests/core/test_health_and_models.py::test_cors_headers` |  | `pytest` | `passed` | 0.004 | - |
| `tests/core/test_health_and_models.py::test_openapi_schema_contains_expected_routes` |  | `pytest` | `passed` | 0.129 | - |
| `tests/core/test_health_and_models.py::test_doctor_tenant_relationship` |  | `pytest` | `passed` | 0.004 | - |
| `tests/core/test_health_and_models.py::test_production_settings_validation` |  | `pytest` | `passed` | 0.014 | - |
| `tests/core/test_productionization.py::test_security_headers_present_on_response` | Verify that all production security headers are injected. | `pytest` | `passed` | 0.004 | - |
| `tests/core/test_productionization.py::test_request_id_correlation` | Verify that X-Request-Id header is propagated or auto-generated. | `pytest` | `passed` | 0.006 | - |
| `tests/core/test_productionization.py::test_idempotency_key_appointment_creation` | Verify that posting with identical Idempotency-Key returns cached response without duplicate conflicts. | `pytest` | `passed` | 0.02 | - |
| `tests/core/test_productionization.py::test_idempotency_key_rejects_mismatched_payload` | Reusing an Idempotency-Key with a different payload must be rejected with 422. | `pytest` | `passed` | 0.016 | - |
| `tests/core/test_productionization.py::test_idempotency_key_validation_errors` | Blank or oversized Idempotency-Key headers must be rejected with 400. | `pytest` | `passed` | 0.012 | - |
| `tests/core/test_productionization.py::test_idempotency_key_expired_record_allows_reuse` | Once an idempotency record expires, the key may be reused safely. | `pytest` | `passed` | 0.02 | - |
| `tests/core/test_productionization.py::test_idempotency_key_tenant_isolation_and_failed_validation_not_poisoned` | Different doctors may use the same Idempotency-Key; failed validation does not lock the key. | `pytest` | `passed` | 0.024 | - |
| `tests/core/test_productionization.py::test_idempotency_key_concurrent_requests_safe` | Concurrent submissions with the same Idempotency-Key create only one appointment and replay cleanly. | `pytest` | `passed` | 0.039 | - |
| `tests/core/test_productionization.py::test_idempotency_race_integrity_error_recovery` | Simulate a concurrent insert winning between initial lookup and flush. | `pytest` | `passed` | 0.008 | - |
| `tests/core/test_productionization.py::test_public_slot_caching_and_invalidation` | Verify that public available slots query uses TTL cache and invalidates on schedule change. | `pytest` | `passed` | 0.017 | - |
| `tests/core/test_productionization.py::test_database_pool_pre_ping_and_session_creation` | Verify database engine uses pool_pre_ping=True and create_session_with_retry creates a clean session. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_productionization.py::test_jwt_uses_token_version_claim_and_uploads_sanitize_images` | Verify doctor JWT uses integer 'token_version' (no 'tv') and avatar/logo uploads use Pillow sanitization. | `pytest` | `passed` | 0.042 | - |
| `tests/core/test_productionization.py::test_purge_expired_idempotency_records_respects_batch_size_and_active_rows` | Verify expired idempotency rows are deleted in bounded batches while active rows survive. | `pytest` | `passed` | 0.007 | - |
| `tests/core/test_productionization.py::test_slot_cache_uses_redis_when_configured_and_falls_back` | Verify O(1) versioned slot cache uses Redis INCR when available and falls back to memory on error. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_proxy_and_security_headers.py::test_production_cors_validation` | Verify production settings validate and protect CORS_ORIGINS. | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_resolution` | Verify get_client_ip accurately parses trusted proxy headers. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_ignores_spoofed_headers_when_untrusted` | When TRUSTED_PROXY_COUNT <= 0, X-Forwarded-For and X-Real-IP headers are ignored. | `pytest` | `passed` | 0.0 | - |
| `tests/core/test_proxy_and_security_headers.py::test_limiter_uses_moving_window_strategy` | Rate limiter must use moving-window strategy to prevent boundary burst exploits. | `pytest` | `passed` | 0.0 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_trusted_proxy_count_anti_spoofing` | When TRUSTED_PROXY_COUNT=1 (production default), client-spoofed leftmost XFF hops are ignored. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_proxy_and_security_headers.py::test_cors_preflight_and_access_control` | Verify CORS headers for authorized origins and rejection of unauthorized origins. | `pytest` | `passed` | 0.004 | - |
| `tests/core/test_proxy_and_security_headers.py::test_proxy_and_tls_artifacts_exist` | Ensure production proxy files, templates, and certificates are present. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_rate_limit_and_logging.py::test_health_check_observability_fields` |  | `pytest` | `passed` | 0.004 | - |
| `tests/core/test_rate_limit_and_logging.py::test_auth_login_rate_limiting_triggers_429` |  | `pytest` | `passed` | 0.024 | - |
| `tests/core/test_rate_limit_and_logging.py::test_sentry_init_with_empty_dsn` | Ensure init_sentry returns False and does not raise exception when DSN is empty. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_rate_limit_and_logging.py::test_logger_setup_and_levels` | Ensure setup_logging and get_logger configure and return bound structlog loggers. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_rate_limit_and_logging.py::test_request_logs_include_actor_context_and_clear_after_request` | Ensure authenticated requests bind actor_type/actor_id/actor_role to HTTP logs and clear context afterwards. | `pytest` | `passed` | 0.015 | - |
| `tests/core/test_rate_limit_and_logging.py::test_sentry_scrubs_phi_and_credentials_and_validates_sample_rates` | Verify Sentry hooks strip credentials/PHI and Settings validates sample rates. | `pytest` | `passed` | 0.002 | - |
| `tests/core/test_storage_and_containers.py::test_local_storage_crud` |  | `pytest` | `passed` | 0.004 | - |
| `tests/core/test_storage_and_containers.py::test_local_storage_path_traversal_protection` |  | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_storage_and_containers.py::test_s3_storage_mocked` |  | `pytest` | `passed` | 0.098 | - |
| `tests/core/test_storage_and_containers.py::test_s3_public_custom_domain` |  | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_storage_and_containers.py::test_storage_factory_selection` |  | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_storage_and_containers.py::test_s3_config_validation` |  | `pytest` | `passed` | 0.003 | - |
| `tests/core/test_storage_and_containers.py::test_static_uploads_serving` |  | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_storage_and_containers.py::test_upload_avatar_and_icon_security_hardening` |  | `pytest` | `passed` | 0.099 | - |
| `tests/core/test_storage_and_containers.py::test_avatar_and_icon_persist_canonical_storage_keys_for_s3` | Verify avatars and app icons persist canonical storage keys and resolve dynamic URLs on read. | `pytest` | `passed` | 0.02 | - |
| `tests/profile/test_profile_and_public.py::test_doctor_profile_flow_and_public_sync` |  | `pytest` | `passed` | 0.041 | - |
| `tests/profile/test_profile_and_public.py::test_public_practice_not_found` |  | `pytest` | `passed` | 0.006 | - |
| `tests/profile/test_profile_and_public.py::test_disabled_service_rejected` |  | `pytest` | `passed` | 0.007 | - |
| `tests/profile/test_profile_and_public.py::test_profile_mutations_require_clinic_owner_and_auth` |  | `pytest` | `passed` | 0.016 | - |
| `tests/profile/test_profile_and_public.py::test_profile_update_trims_whitespace_and_validates_avatar_mime` |  | `pytest` | `passed` | 0.013 | - |
| `tests/profile/test_profile_and_public.py::test_inactive_tenant_and_disabled_reports_rejected_on_public_routes` |  | `pytest` | `passed` | 0.016 | - |
| `tests/profile/test_profile_and_public.py::test_public_practitioners_filters_non_doctors_and_inactive_staff` |  | `pytest` | `passed` | 0.008 | - |
| `tests/profile/test_profile_and_public.py::test_public_booking_practitioner_selection_and_idempotency` | Verify Issue #99 multi-doctor guards, malformed staff_id 400, DB idempotency replay, and cancel-rebook. | `pytest` | `passed` | 0.027 | - |
| `tests/test_appointment_overlap.py::test_adjacent_slots_no_collision` | Adjacent intervals [10:00, 10:30) and [10:30, 11:00) must both succeed. | `pytest` | `passed` | 0.026 | - |
| `tests/test_appointment_overlap.py::test_tail_overlap_rejected_with_409` | Existing: 10:00-11:00. Attempt: 10:30-11:30 (Tail overlap). Must return 409. | `pytest` | `passed` | 0.015 | - |
| `tests/test_appointment_overlap.py::test_head_overlap_rejected_with_409` | Existing: 10:00-11:00. Attempt: 09:30-10:30 (Head overlap). Must return 409. | `pytest` | `passed` | 0.015 | - |
| `tests/test_appointment_overlap.py::test_enclosed_interval_rejected_with_409` | Existing: 10:00-11:00. Attempt: 10:15-10:45 (Enclosed sub-interval). Must return 409. | `pytest` | `passed` | 0.015 | - |
| `tests/test_appointment_overlap.py::test_enclosing_interval_rejected_with_409` | Existing: 10:15-10:45. Attempt: 10:00-11:00 (Enclosing super-interval). Must return 409. | `pytest` | `passed` | 0.022 | - |
| `tests/test_appointment_overlap.py::test_same_time_different_practitioners_allowed` | Two different staff doctors can both be booked at overlapping times. | `pytest` | `passed` | 0.017 | - |
| `tests/test_appointment_overlap.py::test_cancelled_appointment_does_not_block_overlapping_slot` | A cancelled appointment frees the time window for overlapping bookings. | `pytest` | `passed` | 0.021 | - |
| `tests/test_appointment_overlap.py::test_completed_appointment_blocks_overlapping_slot` | Completed appointments occupied practitioner time and must block overlapping slots. | `pytest` | `passed` | 0.012 | - |
| `tests/test_appointment_overlap.py::test_reschedule_overlapping_slot_rejected` | Rescheduling to an overlapping slot occupied by another appointment must return 409. | `pytest` | `passed` | 0.021 | - |
| `tests/test_appointment_overlap.py::test_reschedule_to_own_slot_succeeds` | Rescheduling an appointment to its own slot (or sub-slot) ignores itself. | `pytest` | `passed` | 0.016 | - |
| `tests/test_appointment_overlap.py::test_database_trigger_blocks_raw_overlapping_insert` | Raw insert directly into DB bypassing application layer triggers SQLite IntegrityError. | `pytest` | `passed` | 0.006 | - |
| `tests/test_appointment_overlap.py::test_database_trigger_blocks_raw_overlapping_update` | Raw update directly into DB to overlap an existing appointment triggers SQLite IntegrityError. | `pytest` | `passed` | 0.009 | - |
| `tests/test_appointment_overlap.py::test_lock_doctor_for_scheduling_uses_for_update_on_postgres` | On PostgreSQL, lock_doctor_for_scheduling issues SELECT ... FOR UPDATE on Doctor. | `pytest` | `passed` | 0.001 | - |
| `tests/test_appointment_overlap.py::test_lock_doctor_for_scheduling_noop_on_sqlite_and_called_once_per_booking` | Verify lock helper is a no-op on SQLite and invoked once per _stage_appointment. | `pytest` | `passed` | 0.008 | - |
| `tests/test_clinic_settings.py::test_clinic_settings_isolation_and_partial_update` |  | `pytest` | `passed` | 0.018 | - |
| `tests/test_clinic_settings.py::test_clinic_settings_rejects_blank_clinic_name` |  | `pytest` | `passed` | 0.012 | - |
| `tests/test_clinic_settings.py::test_clinic_logo_upload_is_atomic_and_rejects_svg` |  | `pytest` | `passed` | 0.021 | - |
| `tests/test_clinic_settings.py::test_staff_can_read_clinic_settings_but_cannot_mutate` |  | `pytest` | `passed` | 0.019 | - |
| `tests/test_clinic_settings.py::test_clinic_settings_rejects_invalid_email_and_unsafe_logo_url` |  | `pytest` | `passed` | 0.014 | - |
| `tests/test_clinic_settings.py::test_clinic_logo_ignores_spoofed_filename_extension` |  | `pytest` | `passed` | 0.012 | - |
| `tests/test_clinic_settings.py::test_clinic_logo_rejects_empty_file_and_spoofed_magic_bytes` |  | `pytest` | `passed` | 0.025 | - |
| `tests/test_clinic_settings.py::test_clinic_settings_rejects_path_traversal_logo_url` |  | `pytest` | `passed` | 0.024 | - |
| `tests/test_clinic_settings.py::test_clinic_logo_rejects_oversized_file_and_accepts_parameterized_content_type` |  | `pytest` | `passed` | 0.028 | - |
| `tests/test_clinic_settings.py::test_clinic_settings_missing_tenant_returns_404` |  | `pytest` | `passed` | 0.012 | - |
| `tests/test_clinic_settings.py::test_clinic_settings_clear_vs_reset_phone_and_email` |  | `pytest` | `passed` | 0.021 | - |
| `tests/test_clinic_settings.py::test_clinic_settings_rejects_null_clinic_name_and_malformed_logo_paths` |  | `pytest` | `passed` | 0.022 | - |
| `tests/test_clinic_settings.py::test_normalizing_legacy_logo_path_does_not_delete_active_file_and_resolves_auth_me` |  | `pytest` | `passed` | 0.019 | - |
| `tests/test_clinic_settings.py::test_clinic_settings_rejects_cross_tenant_logo_reference` |  | `pytest` | `passed` | 0.019 | - |
| `tests/test_clinic_settings.py::test_staff_clinic_settings_does_not_leak_owner_personal_contact_when_unset` |  | `pytest` | `passed` | 0.013 | - |
| `tests/test_clinic_settings.py::test_clinic_settings_rejects_foreign_tenant_logo_key` |  | `pytest` | `passed` | 0.012 | - |
| `tests/test_edge_cases.py::test_staff_create_rejects_whitespace_only_required_fields` |  | `pytest` | `passed` | 0.001 | - |
| `tests/test_edge_cases.py::test_staff_update_rejects_whitespace_only_when_provided` |  | `pytest` | `passed` | 0.0 | - |
| `tests/test_edge_cases.py::test_appointment_create_rejects_blank_patient_name_and_invalid_time_or_gender` |  | `pytest` | `passed` | 0.0 | - |
| `tests/test_edge_cases.py::test_staff_search_escapes_sql_like_wildcards` |  | `pytest` | `passed` | 0.013 | - |
| `tests/test_edge_cases.py::test_appointments_pagination_out_of_range_and_inverted_dates` |  | `pytest` | `passed` | 0.02 | - |
| `tests/test_edge_cases.py::test_unknown_user_type_in_jwt_rejected` |  | `pytest` | `passed` | 0.078 | - |
| `tests/test_edge_cases.py::test_boolean_token_version_rejected_for_staff` |  | `pytest` | `passed` | 0.016 | - |
| `tests/test_edge_cases.py::test_staff_must_change_password_blocked_on_portal_routes` |  | `pytest` | `passed` | 0.012 | - |
| `tests/test_edge_cases.py::test_get_db_rolls_back_on_exception` |  | `pytest` | `passed` | 0.001 | - |
| `tests/test_issue99_remove_primary_doctor.py::test_clinic_admin_identity_and_empty_practitioners` |  | `pytest` | `passed` | 0.032 | - |
| `tests/test_issue99_remove_primary_doctor.py::test_booking_requires_staff_id_and_clinic_wide_leave_blocks_doctors` |  | `pytest` | `passed` | 0.02 | - |
| `tests/test_issue99_remove_primary_doctor.py::test_complete_appointment_restricted_to_assigned_staff_doctor_only` |  | `pytest` | `passed` | 0.039 | - |
| `tests/test_issue99_remove_primary_doctor.py::test_migration_019_backfills_legacy_appointments_and_downgrades` |  | `pytest` | `passed` | 0.128 | - |
| `tests/test_multi_doctor_appointments.py::test_concurrent_booking_multiple_doctors_same_time_slot` | Core requirement verification: | `pytest` | `passed` | 0.042 | - |
| `tests/test_multi_doctor_appointments.py::test_same_doctor_collision_rejected_with_409` | A single doctor (primary or staff) cannot be double-booked in the same slot. | `pytest` | `passed` | 0.016 | - |
| `tests/test_multi_doctor_appointments.py::test_cancelled_appointment_frees_slot_for_that_doctor` | Cancelling an appointment allows that specific doctor to be booked again. | `pytest` | `passed` | 0.021 | - |
| `tests/test_multi_doctor_appointments.py::test_practitioners_list_endpoints` | Verify GET /doctor/practitioners and GET /public/tenants/{slug}/practitioners | `pytest` | `passed` | 0.014 | - |
| `tests/test_multi_doctor_appointments.py::test_multi_doctor_slot_availability_engine` | Total capacity = 2 (active staff doctors). Slot 10:00 stays available until ALL 2 doctors are booked! | `pytest` | `passed` | 0.013 | - |
| `tests/test_multi_doctor_appointments.py::test_calendar_and_appointments_doctor_filtering` | Verify /doctor/calendar and /doctor/appointments filter by staff_id. | `pytest` | `passed` | 0.037 | - |
| `tests/test_multi_doctor_appointments.py::test_reschedule_allows_concurrent_slots_across_doctors` | Rescheduling an appointment for staff1 to a slot already occupied by | `pytest` | `passed` | 0.025 | - |
| `tests/test_multi_doctor_appointments.py::test_staff_doctor_overlapping_interval_collision` | Attempting overlapping bookings for the same staff doctor must be rejected with 409. | `pytest` | `passed` | 0.021 | - |
| `tests/test_multi_doctor_appointments.py::test_concurrent_different_doctors_overlapping_intervals_allowed` | Overlapping intervals across different practitioners in the same clinic are allowed. | `pytest` | `passed` | 0.017 | - |
| `tests/test_professional_practices_edge_cases.py::test_escape_ilike_escapes_wildcards` |  | `pytest` | `passed` | 0.001 | - |
| `tests/test_professional_practices_edge_cases.py::test_staff_repository_tenant_isolation_and_pagination` |  | `pytest` | `passed` | 0.011 | - |
| `tests/test_professional_practices_edge_cases.py::test_staff_search_escapes_ilike_wildcards` |  | `pytest` | `passed` | 0.013 | - |
| `tests/test_professional_practices_edge_cases.py::test_staff_endpoint_pagination_and_total_header` |  | `pytest` | `passed` | 0.018 | - |
| `tests/test_professional_practices_edge_cases.py::test_staff_service_accepts_injected_repository` |  | `pytest` | `passed` | 0.01 | - |
| `tests/test_professional_practices_edge_cases.py::test_transactional_context_manager_commits_and_rolls_back` |  | `pytest` | `passed` | 0.017 | - |
| `tests/test_professional_practices_edge_cases.py::test_centralized_exception_handlers_format_and_safety` |  | `pytest` | `passed` | 0.006 | - |
| `tests/test_professional_practices_edge_cases.py::test_input_validation_edge_cases` |  | `pytest` | `passed` | 0.016 | - |
| `tests/test_professional_practices_edge_cases.py::test_rbac_and_security_headers` |  | `pytest` | `passed` | 0.016 | - |
| `tests/test_professional_practices_edge_cases.py::test_appointment_repository_and_indexes` |  | `pytest` | `passed` | 0.013 | - |
| `tests/test_scalability_and_best_practices.py::test_o1_kpi_pagination_and_date_bounds` | Verify page_size=1 KPI queries return exact totals and invalid bounds are rejected. | `pytest` | `passed` | 0.03 | - |
| `tests/test_scalability_and_best_practices.py::test_appointments_list_avoids_n_plus_one_queries` | Ensure listing appointments eager-loads doctor/staff without N+1 queries. | `pytest` | `passed` | 0.014 | - |
| `tests/test_scalability_and_best_practices.py::test_public_slot_cache_populates_and_invalidates_on_booking` | Verify public slot availability caches reads and invalidates immediately on mutation. | `pytest` | `passed` | 0.027 | - |
| `tests/test_scalability_and_best_practices.py::test_staff_list_avoids_n_plus_one_and_enforces_pagination_bounds` | Ensure staff roster listing stays query-bounded at scale and validates pagination bounds. | `pytest` | `passed` | 0.024 | - |
| `tests/test_scalability_and_best_practices.py::test_staff_summary_and_sensitive_field_masking_rbac` | Verify staff summary query bounds, HR field masking for non-owners, and owner-only mutations. | `pytest` | `passed` | 0.029 | - |
| `tests/test_scalability_and_best_practices.py::test_staff_reset_password_edge_cases` | Verify reset-code endpoint rejects non-login staff and cross-tenant/nonexistent IDs. | `pytest` | `passed` | 0.014 | - |
| `tests/test_scalability_and_best_practices.py::test_slot_cache_thread_safety_under_concurrent_rw_and_invalidation` | Verify concurrent reads, writes, and doctor-scoped invalidations do not raise RuntimeError. | `pytest` | `passed` | 0.005 | - |
| `tests/test_scalability_and_best_practices.py::test_calendar_31_day_avoids_n_plus_one_queries` | Ensure a 31-day future calendar request executes O(1) SQL queries and computes accurate slots. | `pytest` | `passed` | 0.025 | - |
| `tests/test_scalability_and_best_practices.py::test_public_slot_cache_hits_zero_db_queries_for_clinic_and_staff` | Warm GET /public/tenants/{slug}/available-slots executes 0 SQL queries on cache hit (clinic & staff). | `pytest` | `passed` | 0.019 | - |
| `tests/test_scalability_and_best_practices.py::test_public_slot_cache_rejects_malformed_staff_id_without_db_or_cache` | Malformed ?staff_id=bad-id returns 400 with 0 DB queries and 0 cache reads/writes. | `pytest` | `passed` | 0.111 | - |
| `tests/test_scalability_and_best_practices.py::test_versioned_slot_cache_invalidation_o1_across_staff_and_clinic` | invalidate_slot_cache bumps version counter in O(1) without SCAN and invalidates clinic + staff keys. | `pytest` | `passed` | 0.001 | - |
| `tests/test_scalability_and_best_practices.py::test_slug_cache_invalidated_on_clinic_settings_update` | Clinic settings update invalidates slug cache and triggers best-effort ISR revalidation. | `pytest` | `passed` | 0.021 | - |
| `tests/test_staff.py::test_create_doctor_staff_member` |  | `pytest` | `passed` | 0.016 | - |
| `tests/test_staff.py::test_create_and_list_staff` |  | `pytest` | `passed` | 0.015 | - |
| `tests/test_staff.py::test_staff_search_and_filter` |  | `pytest` | `passed` | 0.021 | - |
| `tests/test_staff.py::test_staff_update_and_delete` |  | `pytest` | `passed` | 0.021 | - |
| `tests/test_staff.py::test_staff_edit_profile_comprehensive` |  | `pytest` | `passed` | 0.057 | - |
| `tests/test_staff.py::test_staff_multi_tenant_isolation` |  | `pytest` | `passed` | 0.018 | - |
| `tests/test_staff.py::test_summary_metrics` |  | `pytest` | `passed` | 0.019 | - |
| `tests/test_staff.py::test_staff_phone_and_email_validation` |  | `pytest` | `passed` | 0.059 | - |
| `tests/test_staff.py::test_staff_username_at_symbol_normalization` |  | `pytest` | `passed` | 0.015 | - |
| `tests/test_staff.py::test_staff_update_email_collision_prevented` |  | `pytest` | `passed` | 0.02 | - |
| `tests/test_staff.py::test_staff_doctor_speciality_creation_and_update` |  | `pytest` | `passed` | 0.027 | - |
| `tests/test_staff.py::test_delete_staff_with_active_appointments_blocked` | Test (#26): Cannot delete a staff member who has active (BOOKED) appointments. | `pytest` | `passed` | 0.017 | - |
| `tests/test_staff.py::test_delete_staff_with_completed_appointments_blocked` | Test (#26): Cannot delete a staff member who has completed consultations to preserve clinical records. | `pytest` | `passed` | 0.018 | - |
| `tests/test_staff.py::test_delete_staff_after_cancellation_or_no_appointments_succeeds` | Test (#26): Deleting a staff doctor with only cancelled appointments (or 0 appointments) succeeds. | `pytest` | `passed` | 0.015 | - |
| `tests/test_staff.py::test_clinic_owner_sees_compensation_and_notes` | Test (#33): Clinic owner can view compensation, emergency contact, and notes. | `pytest` | `passed` | 0.015 | - |
| `tests/test_staff.py::test_case_insensitive_username_uniqueness_enforced` | Issue #35 & #69: Staff username uniqueness must be strictly case-insensitive, | `pytest` | `passed` | 0.025 | - |
| `tests/test_staff.py::test_case_insensitive_login_email_uniqueness_enforced` | Issue #35: Staff login-enabled emails must be strictly case-insensitive unique. | `pytest` | `passed` | 0.021 | - |
| `tests/test_staff.py::test_create_and_update_staff_rejects_existing_doctor_email` | Test that creating or updating a staff member rejects emails of registered doctors (Issue #36). | `pytest` | `passed` | 0.023 | - |
| `tests/test_staff.py::test_migration_015_deduplicates_case_colliding_usernames_and_login_emails` | Test that Migration 015 upgrade() safely drops idx_staff_username first and deduplicates collisions. | `pytest` | `passed` | 0.003 | - |
| `tests/test_staff.py::test_staff_optional_phone_create_and_clear` | Issue #105: Staff can be created without phone and phone can be cleared on update. | `pytest` | `passed` | 0.028 | - |
| `tests/test_staff.py::test_suggest_staff_username_and_edge_cases` | Issue #108: Automatic & unique Staff User ID generation endpoint and edge cases. | `pytest` | `passed` | 0.053 | - |
| `tests/test_staff_auth.py::test_create_staff_with_login_credentials` |  | `pytest` | `passed` | 0.025 | - |
| `tests/test_staff_auth.py::test_create_staff_login_validation_failures` |  | `pytest` | `passed` | 0.032 | - |
| `tests/test_staff_auth.py::test_staff_login_and_me_endpoint` |  | `pytest` | `passed` | 0.03 | - |
| `tests/test_staff_auth.py::test_staff_login_wrong_password_and_inactive` |  | `pytest` | `passed` | 0.028 | - |
| `tests/test_staff_auth.py::test_staff_cannot_perform_admin_mutations` |  | `pytest` | `passed` | 0.038 | - |
| `tests/test_staff_auth.py::test_doctor_admin_reset_staff_password_removed` | Issue #97 Phase 2: Owner-triggered password reset endpoint is removed. | `pytest` | `passed` | 0.017 | - |
| `tests/test_staff_auth.py::test_portal_type_strict_enforcement` |  | `pytest` | `passed` | 0.035 | - |
| `tests/test_staff_auth.py::test_staff_username_candidate_generator` |  | `pytest` | `passed` | 0.001 | - |
| `tests/test_staff_auth.py::test_staff_username_collision_resolution` |  | `pytest` | `passed` | 0.023 | - |
| `tests/test_staff_auth.py::test_custom_username_validation_and_collision` |  | `pytest` | `passed` | 0.017 | - |
| `tests/test_staff_auth.py::test_token_version_invalidation_on_password_reset` |  | `pytest` | `passed` | 0.062 | - |
| `tests/test_staff_auth.py::test_staff_token_without_token_version_claim_rejected` | Issue #34: Staff tokens without token_version claim must be rejected with 401. | `pytest` | `passed` | 0.026 | - |
| `tests/test_staff_auth.py::test_staff_case_insensitive_login_resolution` | Issue #35: Staff login by User ID (with or without leading @) or email | `pytest` | `passed` | 0.04 | - |
| `tests/test_staff_auth.py::test_must_change_password_enforcement_and_clearance` | Test Issue #37 (legacy must_change_password=True compatibility): | `pytest` | `passed` | 0.061 | - |
| `tests/test_staff_auth.py::test_can_login_toggle_without_password_and_code_invalidation` | Phase 2: can_login off->on needs no password; on->off bumps token_version and invalidates reset codes. | `pytest` | `passed` | 0.02 | - |
| `tests/test_staff_auth.py::test_staff_can_only_edit_own_avatar_and_nothing_else` | Each staff member can upload and remove only their own profile image, and cannot mutate any other profile fields. | `pytest` | `passed` | 0.053 | - |
| `tests/test_staff_auth.py::test_staff_login_per_account_lockout_and_reset_unlock` | Repeated failed staff login attempts lock the account across IPs and clear on reset code issuance. | `pytest` | `passed` | 0.038 | - |
| `tests/test_staff_doctor_appointment_restrictions.py::test_staff_doctor_can_only_see_own_appointments` | Test 1: Staff doctor only receives their own appointments in list and calendar. | `pytest` | `passed` | 0.031 | - |
| `tests/test_staff_doctor_appointment_restrictions.py::test_staff_doctor_cannot_book_appointment` | Test 2: Staff doctor gets 403 Forbidden when attempting to book an appointment. | `pytest` | `passed` | 0.02 | - |
| `tests/test_staff_doctor_appointment_restrictions.py::test_staff_doctor_cannot_modify_or_reschedule_appointment` | Test 3: Staff doctor cannot modify or reschedule appointments. | `pytest` | `passed` | 0.011 | - |
| `tests/test_staff_doctor_appointment_restrictions.py::test_staff_doctor_cannot_cancel_appointment` | Test 4: Staff doctor cannot cancel appointments. | `pytest` | `passed` | 0.01 | - |
| `tests/test_staff_doctor_appointment_restrictions.py::test_staff_doctor_can_complete_own_appointment` | Test 5: Staff doctor CAN complete their own appointment. | `pytest` | `passed` | 0.014 | - |
| `tests/test_staff_doctor_appointment_restrictions.py::test_staff_doctor_cannot_access_or_complete_other_doctor_appointment` | Test 6: Staff doctor gets 403 when trying to access or complete another doctor's appointment. | `pytest` | `passed` | 0.014 | - |
| `tests/test_staff_doctor_appointment_restrictions.py::test_receptionist_can_book_and_cancel_appointments` | Test 7: Receptionists are NOT restricted from booking or cancelling appointments. | `pytest` | `passed` | 0.016 | - |
| `tests/test_staff_doctor_appointment_restrictions.py::test_specialist_staff_doctor_classification_and_nurse_exclusion` | Test 8: Specialist roles (e.g. Cardiologist) are recognized as staff doctors; nurses are excluded. | `pytest` | `passed` | 0.017 | - |
| `tests/test_staff_doctor_appointment_restrictions.py::test_non_doctor_staff_cannot_complete_any_appointment` | Test 9 (#25): Non-doctor staff (e.g. Receptionist) cannot complete any appointment. | `pytest` | `passed` | 0.013 | - |
| `tests/test_staff_doctor_appointment_restrictions.py::test_nurse_cannot_complete_appointments` | Test 10 (#25): Non-doctor nurse cannot complete appointments. | `pytest` | `passed` | 0.01 | - |
| `tests/test_staff_reset_code.py::test_reset_code_per_person_isolation_and_no_store` |  | `pytest` | `passed` | 0.032 | - |
| `tests/test_staff_reset_code.py::test_reset_code_permissions_and_eligibility` |  | `pytest` | `passed` | 0.034 | - |
| `tests/test_staff_reset_code.py::test_happy_path_initial_setup_and_login` |  | `pytest` | `passed` | 0.028 | - |
| `tests/test_staff_reset_code.py::test_reset_revokes_old_password_jwt_and_used_code` |  | `pytest` | `passed` | 0.042 | - |
| `tests/test_staff_reset_code.py::test_reset_code_time_window_acceptance_and_expiry` |  | `pytest` | `passed` | 0.019 | - |
| `tests/test_staff_reset_code.py::test_generic_400_errors_and_weak_passwords` |  | `pytest` | `passed` | 0.04 | - |
| `tests/test_staff_reset_code.py::test_rate_limits_per_ip_and_per_username_across_ips` |  | `pytest` | `passed` | 0.062 | - |
| `tests/test_staff_reset_code.py::test_no_sensitive_data_logged_and_unset_login_generic_401` |  | `pytest` | `passed` | 0.023 | - |
| `tests/test_staff_reset_code.py::test_edge_cases_status_clinic_validation_oracle_and_lockout_clear` |  | `pytest` | `passed` | 0.075 | - |
| `tests/test_staff_reset_code.py::test_concurrent_token_version_cas_blocks_second_reset` |  | `pytest` | `passed` | 0.019 | - |
| `tests/test_staff_reset_code.py::test_create_and_update_with_password_rejected_422` |  | `pytest` | `passed` | 0.02 | - |
| `npm test` |  | `unit` | `failed` | 10.51 | SLOW |
| `npm run test:public-isr` |  | `unit` | `passed` | 1.047 | - |

### Git Diff Stat

```text
app/[slug]/page.tsx                                | 1149 ++------------------
 app/dr/[slug]/page.tsx                             |    3 +-
 backend/app/api/routes/auth.py                     |   15 +-
 backend/app/api/routes/doctor.py                   |   17 +-
 backend/app/api/routes/schedule.py                 |   52 +-
 backend/app/api/routes/staff.py                    |   16 +-
 backend/app/core/cache.py                          |  221 +++-
 backend/app/core/config.py                         |    2 +
 backend/tests/core/test_productionization.py       |   35 +-
 .../tests/test_scalability_and_best_practices.py   |  263 ++++-
 .../progress.md                                    |   12 +
 package.json                                       |    3 +-
 12 files changed, 697 insertions(+), 1091 deletions(-)
```
