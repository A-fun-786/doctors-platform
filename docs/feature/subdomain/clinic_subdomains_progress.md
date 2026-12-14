# Clinic Subdomain Workspaces — Execution Progress

## 1. Summary
Implemented end-to-end Clinic Subdomain Workspaces across FastAPI, PostgreSQL/Alembic, Next.js Edge Middleware, and the React App Router UI. Each clinic now operates on `{slug}.{TENANT_BASE_DOMAIN}` with host-only `__Host-` session cookies, tenant-scoped login and password reset, single-use owner cross-domain handoff (`/auth/handoff`), main-domain Owner Insights & Clinic Setup (`/insights`), 90-day slug rename redirects and deletion holds, suspension views, per-tenant audit logging, and PostgreSQL 16 `FORCE RLS` policies. All backend, frontend, TypeScript, lint, production build, and 7-scenario E2E checks pass after the final edit.

## 2. Plan Reference
- **Plan:** `/Users/mdaffanahmed/.gemini/antigravity/brain/f99fc450-37e4-489a-94ce-439f8d2faf15/implementation_plan.md` (source PRD: `docs/feature/subdomain/PRD_CLINIC_SUBDOMAINS.md`)
- **Branch:** `subdomain`
- **Base Commit SHA:** `1b4547ab38ea2f8f03c137e1e23e425f9c6985d5`

## 3. Changes
### Migrations & Backend Core/Models/Schemas
- `backend/alembic/versions/029_subdomain_workspaces_foundation.py` (added): Creates `tenant_domains` & `audit_events`, adds `slug_changed_at` on `tenants`, `scope` on `refresh_tokens`, and `tenant_id` FKs/indexes across tenant-scoped tables (`down_revision: 028_add_refresh_tokens`).
- `backend/alembic/versions/030_enable_postgres_rls.py` (added): Dialect-gated PostgreSQL `FORCE ROW LEVEL SECURITY` policies on `staff_members`, `appointments`, `schedules`, `idempotency_records`, and `audit_events`.
- `backend/app/models/tenant.py`, `tenant_domain.py`, `audit_event.py`, `staff.py`, `appointment.py`, `schedule.py`, `idempotency.py`, `refresh_token.py`, `verification_token.py`, `__init__.py`: Subdomain domain models, `tenant_id` foreign keys, and `scope` columns.
- `backend/app/core/config.py`, `host_context.py`, `slugs.py`, `security.py`, `csrf.py`, `database.py`, `cache.py`: `TENANT_BASE_DOMAIN`, `__Host-` host-only cookie helpers, `PROXY_SHARED_SECRET` host verification, slug validation/auto-suggestions, scoped JWT claims, and `set_db_tenant_context()`.
- `backend/app/schemas/auth.py`, `staff.py`, `tenant.py`: Subdomain login/handoff, insights, onboarding, slug availability/rename, status, and audit event schemas.

### Backend Routes & Services
- `backend/app/api/deps.py`, `router.py`, `routes/internal.py`, `routes/owner.py`, `routes/tenant.py`, `routes/auth.py`, `routes/public.py`, `routes/schedule.py`, `routes/staff.py`, `routes/app_build.py`: Scope guards (`require_tenant_scope`, `require_owner_portal_scope`), internal edge resolution & maintenance cleanup, `/owner/*` and `/tenant/*` routes, host-scoped auth/refresh/logout/handoff, and presigned APK redirect.
- `backend/app/services/auth_service.py`, `handoff_service.py`, `owner_insights_service.py`, `tenant_service.py`, `audit_service.py`, `staff_service.py`, `appointment_service.py`, `schedule_service.py`, `idempotency_service.py`, `email_service.py`: Host-scoped auth, atomic `GETDEL` handoff, real-time insights KPIs, atomic slug rename transaction, append-only audit events, `@{slug}.{base}` staff usernames, and subdomain email links.

### Edge Middleware, SEO & Frontend Routes/UI
- `middleware.ts`, `lib/tenant-edge.ts`, `lib/tenant-branding-server.ts`, `lib/seo.ts`, `next.config.mjs`, `app/api/revalidate/route.ts`: Host classification, `/api/v1/*` proxy header injection, local & KV edge cache purging on `POST /api/revalidate`, production `NEXT_PUBLIC_API_URL` build guard, host-aware `robots.ts`, `sitemap.ts`, and `manifest.webmanifest/route.ts` (replacing `app/manifest.ts`).
- `app/tenant-site/[slug]/page.tsx`, `layout.tsx`, `login/page.tsx`, `dashboard/page.tsx`, `dashboard/layout.tsx`, `staff/reset-password/page.tsx`, `auth/handoff/page.tsx`, `unavailable/page.tsx`, `suspended-staff/page.tsx`, `suspended-dashboard/page.tsx`: Rewritten subdomain workspace routes, public ISR booking portal, suspension views, and handoff receiver.
- `app/insights/page.tsx`, `app/auth/handoff/page.tsx`, `app/tenant-not-found/page.tsx`, `app/apex-dashboard-not-found/page.tsx`, `app/page.tsx`, `app/onboarding/page.tsx`, `app/[slug]/page.tsx`, `app/dr/[slug]/page.tsx`, `app/dashboard/page.tsx`: Owner Insights portal, apex handoff receiver, branded 404s, `/onboarding -> /insights` redirect, and legacy `/{slug}` & `/dr/{slug}` 301s.
- `components/insights/OwnerInsightsPortal.tsx`, `components/auth/SubdomainLoginForm.tsx`, `HandoffRedeemView.tsx`, `SuspendedDashboardView.tsx`, `EmailAuthForm.tsx`, `ResetPasswordForm.tsx`, `StaffResetPasswordForm.tsx`, `components/landing/ApexOwnerAutoRedirect.tsx`: Two-tab subdomain login, hash `#code=` scrubber/redeemer, Owner Insights setup/KPIs/services/status UI, and owner `/insights` auth redirects.
- `components/dashboard/DashboardShell.tsx`, `OverviewTab.tsx`, `SettingsTab.tsx`, `PortalLoginAccessCard.tsx`, `StaffResetCodeCard.tsx`, `StaffTab.tsx`, `settings/ClinicSubdomainSection.tsx`, `hooks/useRedirectIfAuthenticated.ts`, `lib/api.ts`, `lib/staffReset.ts`, `lib/staffUtils.ts`: Dynamic subdomain URLs, reverse handoff link, "Log out everywhere", and slug rename modal with staff count & APK warning (`SecurityAuditLogSection.tsx` removed from `SettingsTab` UI; backend `audit_events` persistence retained).

### Tests, CI & Config
- `.env.example`, `.github/workflows/ci.yml`, `package.json`, `scripts/load-test.js`: Added subdomain env vars, PostgreSQL `app_user` RLS CI job, and `test:subdomains` script.
- `backend/tests/test_slug_lifecycle.py`, `test_tenant_auth_isolation.py`, `test_owner_handoff.py`, `test_owner_insights_and_suspension.py`, `test_audit_log.py`, `test_rls_postgres.py` (plus updates to existing backend tests).
- `scripts/test_subdomain_middleware.mjs`, `scripts/test_subdomain_auth_ui.mjs`, `scripts/tests/e2e/e2e_subdomains_verification.mjs` (plus updates to `test_public_isr_revalidation.mjs`, `test_staff_tab_suite.mjs`, `test_issue*_*.mjs`, `test_onboarding_hardening.mjs`).

### Dev Proxy & Environment Follow-Up Fix (`GET /api/v1/auth/me` `Failed to fetch`)
- `.env.development` (modified) & `.env.development.local` (local untracked, updated): Cleared `NEXT_PUBLIC_API_URL=` and set `BACKEND_INTERNAL_URL=http://127.0.0.1:8000` so `next dev` routes browser calls through the same-origin `/api/v1/*` Edge proxy instead of cross-origin `http://localhost:8000` (which failed CORS on `{slug}.localhost:3000` with `TypeError: Failed to fetch`).
- `scripts/start-servers.sh`, `scripts/start-servers.ps1` (modified): Write `NEXT_PUBLIC_API_URL=` and `BACKEND_INTERNAL_URL=http://127.0.0.1:8000` when creating `.env.development.local` and auto-migrate legacy `NEXT_PUBLIC_API_URL=http://localhost:8000` / `http://127.0.0.1:8000` entries.
- `lib/tenant-edge.ts`, `lib/seo.ts`, `next.config.mjs` (modified): Updated `getBackendInternalUrl()`, `getServerApiUrl()`, and `apiUrl` to trim and ignore empty/whitespace env vars (`||`) so empty `NEXT_PUBLIC_API_URL=""` falls back to `http://127.0.0.1:8000` when `BACKEND_INTERNAL_URL` is unset.
- `scripts/test_subdomain_middleware.mjs` (modified): Added regression test for `getBackendInternalUrl()` empty-string fallback (`9/9` checks).

## 4. Decisions
- **Align `OwnerInsightsPortal` to nested `OwnerInsightsResponse`:** Updated `OwnerInsightsPortal.tsx` to read `insights.clinic.*`, `insights.kpis.*`, `insights.services.*`, and `suggested_slugs` matching `backend/app/schemas/tenant.py` and `lib/api.ts` rather than flattening the backend API contract; preserves typed schema separation across clinic profile, services, and KPIs.
- **Avoid double `#code=` on handoff redirects:** Guarded `res.redirect_url.includes("#code=")` in `OwnerInsightsPortal.tsx`, `DashboardShell.tsx`, and `EmailAuthForm.tsx` because `issue_handoff_code()` already embeds `#code={raw_code}` in `redirect_url`. Rejected stripping `#code=` on the backend because `test_owner_handoff.py` asserts `#code=` in `redirect_url`.
- **Internal `request.nextUrl.clone()` rewrites & Edge/Node cache sync in `middleware.ts`:** Rewrote internal destinations via `request.nextUrl.clone()` instead of `new URL(decision.target, request.url)` and started E2E `next start` without `-H 127.0.0.1` so Next.js treats rewrites as internal instead of externally proxying `localhost` (which failed DNS in sandboxed `next start`). Added constant-time `x-revalidate-secret` check in `middleware.ts` for `POST /api/revalidate` so local in-memory edge cache is purged inside the Edge VM on `/api/revalidate`.
- **Server-first `TENANT_BASE_DOMAIN` lookup in `lib/seo.ts`:** Checked `process.env.TENANT_BASE_DOMAIN` before `process.env.NEXT_PUBLIC_TENANT_BASE_DOMAIN` in `getTenantBaseDomain()` so runtime server overrides (E2E/staging) take precedence over build-time `.env.local` inlining.
- **Dev port regex alignment:** Allowed optional `(?::\d{1,5})?` in `lib/staffReset.ts` `STAFF_USERNAME_REGEX` for `localhost:<port>` dev parity with `backend/app/schemas/staff.py`.
- **Hide Security & Audit Log UI while keeping silent DB audit logging:** Removed `components/dashboard/settings/SecurityAuditLogSection.tsx` and the `"audit"` section from `SettingsTab.tsx` (updating `scripts/test_subdomain_config_ssot.mjs` and `scripts/test_subdomain_auth_ui.mjs`) so clinic owners are not shown raw audit trails in the Settings UI, while retaining `audit_events` DB recording, 365-day pruning, and `GET /api/v1/tenant/audit-events` on the backend for compliance/support.
- **Same-origin `/api/v1/*` proxy in `next dev` (vs. wildcard CORS on backend):** Cleared `NEXT_PUBLIC_API_URL` in `.env.development`, `.env.development.local`, `scripts/start-servers.sh`, and `scripts/start-servers.ps1`, and used `.trim() ||` in `getBackendInternalUrl()` (`lib/tenant-edge.ts`) rather than adding wildcard `*.localhost:3000` CORS origins. Preserves host-only cookies, CSRF `X-GSC-Tenant-Host` validation, and parity with staging/production.

## 5. Deviations from Plan
- **Routable `/tenant-site/[slug]` instead of `/_tenant/[slug]`:** Next.js App Router treats underscore-prefixed folders (`_tenant`) as private non-routable segments, so `middleware.ts` rewrites subdomain routes to `/tenant-site/[slug]/*`, and `lib/tenant-edge.ts` blocks direct external access to `/tenant-site/*` with 404.
- **`POST /api/revalidate` middleware cache-purge hook:** Added edge-VM local memory purge in `middleware.ts` because Next.js runs `middleware.ts` (Edge sandbox) and `/api/revalidate` (Node.js) in separate module contexts when Upstash/Vercel KV is not configured.

## 6. Assumptions
- Production and staging deployments configure `KV_REST_API_URL` / `KV_REST_API_TOKEN` (or Upstash equivalents) for shared multi-region edge caching, `PROXY_SHARED_SECRET`, `REVALIDATE_SECRET`, and `REDIS_URL`.
- Pre-launch dev/staging databases are cleanly migrated or reset per PRD §11 before enabling `029`/`030`.

## 7. Verification Results
| Step | Type | Command | Result | Evidence |
|---|---|---|---|---|
| Backend Lint | Automated | `./backend/.venv/bin/ruff check backend/` | PASS | Exit 0 (`All checks passed!`) |
| Backend Tests | Automated | `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests -q` | PASS | Exit 0 (`477 passed, 2 skipped` — skips are Postgres-only CI tests) |
| TypeScript Check | Automated | `npx tsc --noEmit` | PASS | Exit 0 (0 errors; baseline had 26 errors in `OwnerInsightsPortal.tsx`) |
| ESLint | Automated | `npm run lint` | PASS | Exit 0 (`No ESLint warnings or errors`) |
| Production Build | Automated | `npm run build` | PASS | Exit 0 (`next build` succeeded, all 28 routes built) |
| Frontend Suite | Automated | `npm test` | PASS | Exit 0 (all suites passed including `test:subdomains` 9/9 + 6/6, `test:public-isr`) |
| 7-Scenario E2E | Agent Executable | `node scripts/tests/e2e/e2e_subdomains_verification.mjs` | PASS | Exit 0 (`Scorecard: 7/7 E2E scenarios passed` against live FastAPI + `next start`) |
| `next dev` Subdomain Auth Check | Agent Executable | Live `next dev` + `uvicorn` with workspace `.env*` | PASS | Exit 0 (`GET /api/v1/auth/me` -> 200, `/dashboard` -> 200, `leakedLocalhost8000: false`) |

## 8. Manual Steps Pending
- Run PostgreSQL 16 `alembic upgrade head` and `pytest backend/tests/test_rls_postgres.py` via GitHub Actions CI (or local Postgres 16 with `RLS_APP_DATABASE_URL` configured for `app_user`).
- Smoke-test real wildcard DNS (`*.staging.gosmartclinic.com`), browser Google OAuth (`?google_target={slug}`), and Upstash/Vercel KV edge cache invalidation in staging before production cutover.

## 9. Known Issues & Follow-Ups
- Two backend tests (`test_migrations_populated.py:482` and `test_rls_postgres.py:32`) skip locally when `TEST_DATABASE_URL` / `RLS_APP_DATABASE_URL` are SQLite rather than PostgreSQL; CI exercises both against PostgreSQL 16.
- Real browser visual/OAuth verification on wildcard TLS domains remains pending staging deploy.

## 10. Rollback
- Revert the feature commit(s) and run database migration downgrade if rolling back schema:
  ```bash
  cd backend && ./.venv/bin/alembic downgrade 028_add_refresh_tokens
  ```
- **Data implications:** Downgrading drops `audit_events`, `tenant_domains`, `tenants.slug_changed_at`, `refresh_tokens.scope`, `tenant_id` columns on tenant-scoped tables, and PostgreSQL RLS policies (`030`). Because PRD §11 specifies pre-launch clean-slate rollout, only perform a downgrade on pre-launch environments or after backing up tenant/audit data.
