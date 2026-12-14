# Execution Plan: Move Subdomain UI into Existing Config Single-Sources-of-Truth

**Feature Slug:** `make-plan-to-move-subdomain-ui-into`  
**Baseline Branch:** `subdomain` (`cde6a8c`, built on first feature commit `473b296` over `1b4547a`)  
**Scope:** Migrate all subdomain UI screens, subdomain additions in shared dashboard/auth components, and client/server/edge domain defaults introduced in commit `473b296` (and audited against `cde6a8c`) into the repository's existing configuration single-sources-of-truth:
- **Brand SSOT:** `config/brand.config.ts` (`PRIMARY_BRAND_NAME`, `BRAND_CONFIG`) & `components/brand/BrandLogo.tsx`
- **Theme & Color SSOT:** `config/theme.config.ts` (`HOSPITAL_THEME_COLORS`), `tailwind.config.ts` (`brand-*`, `hospital-*`), and `app/globals.css` (`--brand-*`, `--hospital-*`)
- **Shared UI Primitives:** `components/ui/Badge.tsx` and `components/ui/StatusBanner.tsx`

> **Already Compliant on Baseline (`473b296` / `cde6a8c`):**
> - `app/manifest.webmanifest/route.ts`: Already consumes `BRAND_CONFIG` and `HOSPITAL_THEME_COLORS`.
> - `app/tenant-site/[slug]/page.tsx`, `app/tenant-site/[slug]/dashboard/layout.tsx`, `app/insights/page.tsx`, `app/auth/handoff/page.tsx`: Already use `BRAND_CONFIG.formatMetaTitle()` / `BRAND_CONFIG.name` / `BRAND_CONFIG.assets`.
> - `backend/app/core/config.py` & `backend/app/services/email_service.py`: Already route backend brand & domain settings through `settings.APP_NAME` and `settings.TENANT_BASE_DOMAIN`.
> - `cde6a8c` (`fix(dev-proxy)`): Empty-string trimming and fallback ordering in `lib/tenant-edge.ts`, `lib/seo.ts`, `next.config.mjs`, and dev start scripts must be preserved intact.

---

## Phase 1: Brand & Domain Config SSOT Alignment

### Goal & Architectural Choices
- **Goal:** Eliminate hardcoded `"gosmartclinic.com"` / `"staging.gosmartclinic.com"` / `"https://gosmartclinic.com"` fallbacks scattered across 5 frontend modules in `473b296` by anchoring derived default domains in `config/brand.config.ts` while respecting Edge Runtime and standalone Node test-loader boundaries.
- **Architectural Choices:**
  1. **Extend `config/brand.config.ts` Additively:** Derive `domain: \`\${brandSlug}.com\``, `stagingDomain: \`staging.\${brandSlug}.com\``, and `siteUrl: \`https://\${brandSlug}.com\`` directly from `brandSlug` (which already derives from `PRIMARY_BRAND_NAME` / `NEXT_PUBLIC_BRAND_NAME`). Existing keys remain untouched for 100% backward compatibility.
  2. **Preserve Zero-Import / Edge / Standalone-Test Boundaries:**
     - `config/brand.config.ts` imports React TSX (`StethoscopeHeartPulseIcon`), so `lib/api.ts` (already imports `BRAND_CONFIG`) and `lib/seo.ts` (Next.js Server-only, mocked via `fakeSeo` in script tests) consume `BRAND_CONFIG.domain`, `BRAND_CONFIG.stagingDomain`, and `BRAND_CONFIG.siteUrl` directly with safe fallback (`BRAND_CONFIG.domain || "gosmartclinic.com"`) so existing partial `fakeBrand` mocks in `test_api_fetch_resilience.mjs`, `test_cross_tab_session_sync.mjs`, and `test_issue127_mobile_back_navigation.mjs` never break.
     - `lib/tenant-edge.ts` (Edge middleware, loaded with throwing `customRequire` in `scripts/test_subdomain_middleware.mjs`), `lib/staffUtils.ts` (loaded via standalone data-URI ESM in `scripts/test_staff_tab_suite.mjs`), and `lib/staffReset.ts` (loaded via standalone data-URI ESM in `scripts/test_issue97_staff_reset_phase4.mjs`) MUST remain zero-external-import. Each derives its fallback production domain using the exact canonical `brandSlug` formula from `process.env.NEXT_PUBLIC_BRAND_NAME` (`raw.toLowerCase().replace(/[^a-z0-9]/g, "") || "gosmartclinic"`) whenever `TENANT_BASE_DOMAIN` / `NEXT_PUBLIC_TENANT_BASE_DOMAIN` are unset.
     - Align `getStaffBaseDomain()` in `lib/staffUtils.ts` with `getClientTenantBaseDomain()` in `lib/api.ts`: support an optional `baseDomainOverride?: string`, recognize both `staging.${defaultDomain}` and `${defaultDomain}`, and preserve `localhost:3000` dev parity.
  3. **Preserve `cde6a8c` Dev Proxy Behavior:** Keep `.trim() ||` empty-string handling in `getBackendInternalUrl()` (`lib/tenant-edge.ts`) and `getServerApiUrl()` (`lib/seo.ts`), and keep `next.config.mjs` production `NEXT_PUBLIC_API_URL` guard intact (note: `next.config.mjs` is plain ESM executed before TS compilation, so CSP origins remain env/build-safe without importing `.ts`).

### Files
- Modify: `config/brand.config.ts`
- Modify: `lib/api.ts`
- Modify: `lib/seo.ts`
- Modify: `lib/tenant-edge.ts`
- Modify: `lib/staffUtils.ts`
- Modify: `lib/staffReset.ts`
- Modify: `scripts/test_subdomain_middleware.mjs`
- Create: `scripts/test_subdomain_config_ssot.mjs`

### Edge Cases
- `NEXT_PUBLIC_BRAND_NAME` contains spaces, punctuation, or uppercase (e.g., `"Acme Health & Care!"`) -> slug normalizes cleanly to `"acmehealthcare"` -> domain `"acmehealthcare.com"`; empty or non-alphanumeric string falls back safely to `"gosmartclinic.com"`.
- Existing test suites pass partial `fakeBrand` objects (`{ storage: { ... } }`) without `domain` / `stagingDomain` -> `lib/api.ts` and `lib/seo.ts` guard with `|| "gosmartclinic.com"` / `|| "staging.gosmartclinic.com"` so no `undefined` string leaks into URLs.
- Local `.env.local` defines `TENANT_BASE_DOMAIN` and `NEXT_PUBLIC_TENANT_BASE_DOMAIN` -> all tests snapshot, clear/override, and restore `process.env` in `try ... finally` blocks so tests never depend on host `.env*` files.
- `NODE_ENV === "development"` vs `"production"` when env domain vars are empty -> development resolves to `"localhost:3000"`, production resolves to derived `${brandSlug}.com`.
- `lib/tenant-edge.ts`, `lib/staffUtils.ts`, and `lib/staffReset.ts` remain zero-import so Edge runtime bundling and standalone data-URI ESM test loaders continue passing with zero modifications to unrelated suites.

### Planned Test Cases & Methods
| Test Case | Description | Method |
|---|---|---|
| `test_brand_config_derives_domain_and_site_url` | Verify `BRAND_CONFIG.domain`, `stagingDomain`, and `siteUrl` derive cleanly from both default `"GoSmart Clinic"` and custom `NEXT_PUBLIC_BRAND_NAME` | `unit` |
| `test_api_client_domain_uses_brand_config_and_handles_partial_mock` | Verify `getClientTenantBaseDomain()` honors `NEXT_PUBLIC_TENANT_BASE_DOMAIN`, falls back to `BRAND_CONFIG.domain` / `stagingDomain` in prod, `localhost:3000` in dev, and survives partial `fakeBrand` mocks | `mock` |
| `test_seo_and_edge_domain_precedence_isolated_env` | With cleared/overridden `process.env` in `try/finally`, verify `TENANT_BASE_DOMAIN` > `NEXT_PUBLIC_TENANT_BASE_DOMAIN` > `NEXT_PUBLIC_BRAND_NAME` slug > `localhost:3000` across `lib/seo.ts` and `lib/tenant-edge.ts` | `unit` |
| `test_staff_utils_and_reset_domain_fallback_zero_import` | Verify `getStaffBaseDomain()` and `validateStaffResetForm()` reflect custom `NEXT_PUBLIC_BRAND_NAME` and `NEXT_PUBLIC_TENANT_BASE_DOMAIN` while loading cleanly with zero external imports | `unit` |
| `test_existing_subdomain_and_staff_suites_unbroken` | Run `scripts/test_subdomain_middleware.mjs`, `scripts/test_staff_tab_suite.mjs`, `scripts/test_issue97_staff_reset_phase4.mjs`, `scripts/test_api_fetch_resilience.mjs`, `scripts/test_cross_tab_session_sync.mjs` | `integration` |

---

## Phase 2: Subdomain Route Pages & Auth/Lifecycle Views -> `BRAND_CONFIG` & `HOSPITAL_THEME_COLORS`

### Goal & Architectural Choices
- **Goal:** Migrate all standalone subdomain App Router pages and auth/handoff/suspension components added or modified in commit `473b296` off hardcoded `"GoSmartClinic"` strings, unformatted metadata titles, raw `#e2e8f0` hex colors, and hardcoded `emerald-*` / `teal-*` / `cyan-*` classes onto `BRAND_CONFIG` and `brand-*` / `hospital-*` / `--hospital-border` tokens.
- **Architectural Choices:**
  1. **Brand Strings & Metadata Titles (`BRAND_CONFIG`):**
     - Replace every hardcoded `"GoSmartClinic"` in `app/tenant-not-found/page.tsx`, `app/tenant-site/[slug]/suspended-staff/page.tsx`, `components/auth/SubdomainLoginForm.tsx`, `components/auth/HandoffRedeemView.tsx`, `components/auth/SuspendedDashboardView.tsx`, and `components/auth/EmailAuthForm.tsx` (line 954) with `BRAND_CONFIG.name` or `BRAND_CONFIG.poweredBy`.
     - Format apex/platform error page titles (`app/apex-dashboard-not-found/page.tsx`, `app/tenant-not-found/page.tsx`) with `BRAND_CONFIG.formatMetaTitle(...)`. Keep tenant workspace pages (`login`, `staff/reset-password`, `suspended-staff`, `suspended-dashboard`, `unavailable`, `auth/handoff`) clinic-branded in their `<title>` per PRD (`Sign in | {clinicName}`), while using `BRAND_CONFIG` for platform footer/owner-portal links.
  2. **Theme Token Harmonization (`config/theme.config.ts` -> Tailwind `brand-*` & `hospital-*`):**
     - Replace multi-color clutter in `SubdomainLoginForm.tsx` (`from-emerald-500 via-teal-500 to-cyan-600`, `from-emerald-600 to-teal-700`, `hover:from-emerald-700 hover:to-teal-800`) and all `emerald-*` interactive/accent/spinner/focus classes across Phase 2 files with `brand-*` tokens (`from-brand-500 via-brand-600 to-brand-700`, `bg-brand-600 hover:bg-brand-700`, `focus:ring-brand-500/10 focus:border-brand-600`, `group-focus-within:text-brand-600`, `text-brand-700 hover:text-brand-800`, `text-brand-600`).
     - Replace raw hex `#e2e8f0` in `SubdomainLoginForm.tsx:206` and `StaffResetPasswordForm.tsx:185` radial-gradient dot grid with `var(--hospital-border)` from `app/globals.css`, and migrate standalone page canvases (`min-h-screen ... bg-slate-50`) to `bg-hospital-surface` (matching pre-`473b296` `app/onboarding/page.tsx`).
     - Keep semantic warning (`amber-*`) and error (`rose-*`) banners unchanged so warnings/errors stay legible regardless of brand theme color.
     - In `StaffResetPasswordForm.tsx`, scope edits strictly to commit `473b296` subdomain additions (line 206 `text-emerald-700` -> `text-brand-700`, line 185 `#e2e8f0` -> `var(--hospital-border)`) to avoid unrelated churn outside subdomain UI.
  3. **Test Suite Alignment (`scripts/test_subdomain_auth_ui.mjs`):**
     - Inject `@/config/brand.config` into `loadComponent` mocks and assert dynamic `BRAND_CONFIG.poweredBy` / `BRAND_CONFIG.name` propagation rather than hardcoded `"GoSmartClinic"` strings.

### Files
- Modify: `app/apex-dashboard-not-found/page.tsx`
- Modify: `app/tenant-not-found/page.tsx`
- Modify: `app/onboarding/page.tsx`
- Modify: `app/tenant-site/[slug]/login/page.tsx`
- Modify: `app/tenant-site/[slug]/staff/reset-password/page.tsx`
- Modify: `app/tenant-site/[slug]/suspended-staff/page.tsx`
- Modify: `app/tenant-site/[slug]/unavailable/page.tsx`
- Modify: `components/auth/SubdomainLoginForm.tsx`
- Modify: `components/auth/HandoffRedeemView.tsx`
- Modify: `components/auth/SuspendedDashboardView.tsx`
- Modify: `components/auth/EmailAuthForm.tsx`
- Modify: `components/auth/StaffResetPasswordForm.tsx`
- Modify: `scripts/test_subdomain_auth_ui.mjs`

### Edge Cases
- `BRAND_CONFIG.name` changes via `NEXT_PUBLIC_BRAND_NAME="CareFlow Health"` -> `"Powered by CareFlow Health"`, `"Visit CareFlow Health"`, `"Log in to CareFlow Health"`, and `"Clinic Owner? Manage account on CareFlow Health"` all update automatically with zero component edits.
- `HandoffRedeemView` in `mode="tenant"` with missing/empty `clinicName` -> falls back to `"your clinic"` (never leaks platform brand as clinic name), while `mode="owner_portal"` uses `BRAND_CONFIG.name`.
- `SubdomainLoginForm` SSR markup when `clinicLogoUrl` is `null` -> renders clinic initials monogram using `from-brand-600 to-brand-700` and preserves all PRD constraints (no `/register` link, no Google CTA on Staff tab, `/staff/reset-password` link present, `CLINIC_ADDRESS_CHANGED` banner intact).
- `StaffResetPasswordForm` and `EmailAuthForm` existing test suites (`test_issue97_staff_reset_phase4.mjs`, `test_issue127_mobile_back_navigation.mjs`) continue passing without regressions.

### Planned Test Cases & Methods
| Test Case | Description | Method |
|---|---|---|
| `test_subdomain_login_form_renders_dynamic_brand_and_brand_tokens` | Render `SubdomainLoginForm` via `renderToStaticMarkup` with mocked `BRAND_CONFIG` (`name: "TestMed Clinic"`, `poweredBy: "Powered by TestMed Clinic"`); assert dynamic brand text renders and zero `emerald-`/`teal-`/`cyan-`/`#e2e8f0` tokens appear in output | `mock` |
| `test_handoff_redeem_view_dynamic_brand_both_modes` | Render `HandoffRedeemView` in `mode="tenant"` and `mode="owner_portal"` with mocked `BRAND_CONFIG`; verify dynamic `BRAND_CONFIG.name` / `BRAND_CONFIG.poweredBy`, `#code` scrubbing order, and `brand-*` classes | `mock` |
| `test_suspended_dashboard_view_dynamic_brand_and_tokens` | Verify `SuspendedDashboardView` renders dynamic `BRAND_CONFIG.name` and uses `brand-*` / `bg-hospital-surface` tokens | `mock` |
| `test_subdomain_route_pages_metadata_and_zero_hardcoded_brand` | Static check verifying all 7 updated App Router pages have zero `GoSmartClinic` literals, zero `emerald-*` tokens, and apex error routes use `BRAND_CONFIG.formatMetaTitle` | `unit` |
| `test_auth_ui_regression_suite` | Run `scripts/test_subdomain_auth_ui.mjs`, `scripts/test_issue127_mobile_back_navigation.mjs`, `scripts/test_issue97_staff_reset_phase4.mjs`, `scripts/test_issue36_doctor_staff_email_shadowing.mjs` | `integration` |

---

## Phase 3: Owner Insights Portal (`OwnerInsightsPortal.tsx`) -> Theme SSOT & Shared UI Primitives

### Goal & Architectural Choices
- **Goal:** Migrate `components/insights/OwnerInsightsPortal.tsx` (1,036 lines, 54 hardcoded `emerald-*` / `teal-*` / `sky-*` classes introduced in `473b296`) completely onto `config/theme.config.ts` (`brand-*`, `hospital-*`) and shared `components/ui/` primitives (`StatusBanner`, `Badge`) without altering any API contracts, state transitions, or nested `OwnerInsightsResponse` bindings.
- **Architectural Choices:**
  1. **Eliminate Multi-Color Clutter & Hardcoded Brand Palette:**
     - Replace all `emerald-*` and `from-emerald-600 to-teal-700` CTAs, active tabs, spinners, input focus rings (`focus:ring-brand-500/10 focus:border-brand-600`), checkbox `accent-brand-600`, availability indicator, suggestion chips, clinic URL link, and copy confirmation tick with `brand-*` tokens.
     - Harmonize KPI card accent icons (`Calendar`, `Activity`, `BarChart3`, `ShieldCheck` — currently mixed `emerald-600`, `teal-600`, `sky-600`) and KPI summary tiles (`Completed`, `Utilisation` — currently `emerald-50` and `teal-50`) to `brand-*` (`text-brand-600`, `bg-brand-50 border-brand-100 text-brand-700 / text-brand-800`) following `docs/ui-progress/theme_ui_progress.md`'s single-color clinical identity rule.
     - Use `bg-hospital-surface` on the portal loading, error-fallback, and main shell wrappers.
  2. **Reuse Existing Shared UI Primitives (`Badge`, `StatusBanner`):**
     - Replace the inline header status pill (`active` / `suspended` / `pending`) and `Standard Clinic Plan` pill with `Badge` (`components/ui/Badge.tsx`): `variant="default"` (`brand-50`/`brand-700`/`brand-200`) for `active` and `Standard Clinic Plan`, `variant="warning"` for `suspended`, and `variant="outline"` for `pending`.
     - Replace the inline `error` and `bannerSuccess` alert blocks with `StatusBanner` (`components/ui/StatusBanner.tsx`, passing `onDismiss={() => setError(null)}` and `onDismiss={() => setBannerSuccess(null)}`), matching `SettingsTab.tsx` and `ProfileTab.tsx` while preserving `role="alert"` / `role="status"` semantics.
  3. **Preserve Semantic Warning/Destructive States:** Keep `amber-*` for clinic suspension banner/controls and `rose-*` for permanent deletion confirmation and cancelled-appointment count tile.

### Files
- Modify: `components/insights/OwnerInsightsPortal.tsx`

### Edge Cases
- Dismissing `StatusBanner` for `error` or `bannerSuccess` resets local state cleanly without interfering with in-flight slug checks or setup form submission.
- Pending vs. Active vs. Suspended status transitions: `Badge` variant switches accurately across all three statuses; `Open clinic dashboard` CTA stays disabled when `status !== "active"`.
- Slug setup auto-suggestion chips and live availability indicator remain clickable and accessible after moving from `emerald-*` to `brand-*`.
- Existing contract checks in `scripts/test_subdomain_auth_ui.mjs` (`insights.clinic.slug`, `insights.kpis.appointments_today`, `insights.services[item.key]`, `includes("#code=")`) remain 100% intact.

### Planned Test Cases & Methods
| Test Case | Description | Method |
|---|---|---|
| `test_owner_insights_zero_hardcoded_palette_tokens` | Static assertion that `OwnerInsightsPortal.tsx` contains zero `emerald-`, `teal-`, `cyan-`, `sky-`, `blue-`, or raw `#hex` tokens | `unit` |
| `test_owner_insights_reuses_shared_ui_primitives_and_brand_tokens` | Assert `OwnerInsightsPortal.tsx` imports `BrandLogo`, `Badge`, and `StatusBanner`, uses `bg-hospital-surface`, `bg-brand-600`, `focus:border-brand-600`, and `accent-brand-600` | `unit` |
| `test_owner_insights_ssr_render_smoke` | Render `OwnerInsightsPortal` initial loading view via `renderToStaticMarkup` with mocked hooks/API and verify `text-brand-600` spinner and `bg-hospital-surface` render cleanly without runtime errors | `mock` |
| `test_owner_insights_contract_and_typecheck` | Run `npx tsc --noEmit`, `npm run lint`, and `scripts/test_subdomain_auth_ui.mjs` to verify nested `OwnerInsightsResponse` types and handoff guards | `integration` |

---

## Phase 4: Dashboard Subdomain Components & Automated Config-SSOT Regression Gate

### Goal & Architectural Choices
- **Goal:** Harmonize every dashboard subdomain UI addition from commit `473b296` (`DashboardShell.tsx`, `OverviewTab.tsx`, `ClinicSubdomainSection.tsx`, `SecurityAuditLogSection.tsx`) onto `brand-*` tokens matching sibling dashboard/settings cards, and lock in an automated regression gate in `package.json` (`npm run test:subdomains` / `npm test`).
- **Architectural Choices:**
  1. **`DashboardShell.tsx` (Subdomain Additions Only):** Migrate all 3 Owner Insights entry points added in `473b296` (header dropdown card, mobile drawer CTA, desktop sidebar button — 18 `emerald-*` classes) to `brand-*` (`bg-brand-50`, `hover:bg-brand-100`, `border-brand-200`, `text-brand-700`, `hover:text-brand-800`, `focus-visible:ring-brand-500`), matching the adjacent dashboard navigation items. Leave unrelated pre-existing lines untouched.
  2. **`OverviewTab.tsx` (Subdomain Addition Only):** Migrate the clinic booking URL copy-confirmation `<Check>` icon (line 245 `text-emerald-600` -> `text-brand-600`) to match the surrounding `brand-*` classes in the same booking-URL banner.
  3. **`ClinicSubdomainSection.tsx`:** Migrate all 20 hardcoded `emerald-*` classes (current subdomain pill, copy checkmark, availability text, suggestion chips, post-rename summary card, buttons, links, updated staff IDs) to `brand-*`, resolving the internal mismatch where the same file already used `bg-brand-600` and `focus:border-brand-600` alongside `emerald-*`. Preserve `amber-*` on the rename-impact warning callout and `rose-600` on unavailable-slug errors.
  4. **`SecurityAuditLogSection.tsx`:** Migrate `ShieldCheck` and `Loader2` from `text-emerald-600` to `text-brand-600`; add `focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600` on filter `<select>` and `<input type="date">` elements for parity with `ClinicSubdomainSection.tsx`.
  5. **Automated Config-SSOT Regression Gate (`scripts/test_subdomain_config_ssot.mjs` + `package.json`):**
     - Complete `scripts/test_subdomain_config_ssot.mjs` to enforce:
       - Zero hardcoded `GoSmartClinic` literals across all subdomain UI files and `473b296`-modified auth/dashboard files.
       - Zero hardcoded `emerald-*`, `teal-*`, `cyan-*`, `sky-*`, `blue-*`, `indigo-*` classes and zero raw `#hex` colors across all new subdomain UI files (plus targeted check on the Owner Insights blocks in `DashboardShell.tsx` and booking-URL block in `OverviewTab.tsx`).
       - Dynamic rebrand SSR verification proving a single `BRAND_CONFIG` override updates rendered HTML across `SubdomainLoginForm`, `HandoffRedeemView`, and `SuspendedDashboardView`.
       - Env-isolated domain SSOT verification from Phase 1.
     - Wire `node scripts/test_subdomain_config_ssot.mjs` into `package.json` `test:subdomains` so `npm test` and CI execute it automatically.

### Files
- Modify: `components/dashboard/DashboardShell.tsx`
- Modify: `components/dashboard/OverviewTab.tsx`
- Modify: `components/dashboard/settings/ClinicSubdomainSection.tsx`
- Modify: `components/dashboard/settings/SecurityAuditLogSection.tsx`
- Modify: `scripts/test_subdomain_config_ssot.mjs`
- Modify: `package.json`

### Edge Cases
- `DashboardShell.tsx` mobile drawer, collapsed desktop sidebar (`isSidebarCollapsed === true`), and expanded desktop sidebar all retain visible `focus-visible:ring-2 focus-visible:ring-brand-500` keyboard focus states and accessible contrast (`brand-700`/`brand-800` on `brand-50` >= 7.8:1 AAA per `doctor_dashboard_theme_plan.md`).
- `ClinicSubdomainSection.tsx` confirmation modal and post-rename summary card keep all `data-testid` attributes (`clinic-subdomain-section`, `slug-rename-summary`) and existing text assertions (`This will change the User IDs of`, `availability.has_android_build`) unchanged for `test_subdomain_auth_ui.mjs` and `e2e_subdomains_verification.mjs`.
- `SecurityAuditLogSection.tsx` retains `actor_type="doctor"` and canonical backend `AUDIT_ACTIONS` filters unchanged.
- `scripts/test_subdomain_config_ssot.mjs` scopes its color-token assertions to subdomain files and subdomain-owned blocks in shared components so pre-existing untouched `emerald-*` lines in `StaffTab.tsx` or `PortalLoginAccessCard.tsx` do not cause false positives.

### Planned Test Cases & Methods
| Test Case | Description | Method |
|---|---|---|
| `test_dashboard_subdomain_components_use_brand_tokens` | Static assertions verifying zero `emerald-*` / `teal-*` / `sky-*` tokens in `ClinicSubdomainSection.tsx`, `SecurityAuditLogSection.tsx`, `DashboardShell.tsx` Owner Insights blocks, and `OverviewTab.tsx` booking URL banner | `unit` |
| `test_clinic_subdomain_and_audit_ssr_render_smoke` | Render `ClinicSubdomainSection` and `SecurityAuditLogSection` with mocked API via `renderToStaticMarkup`; verify `brand-*` classes, `data-testid`s, and zero `emerald-*` in output | `mock` |
| `test_full_frontend_and_build_verification` | Run `npx tsc --noEmit`, `npm run lint`, `npm test` (including updated `test:subdomains`), and `npm run build` | `integration` |
| `test_backend_and_subdomain_e2e_no_regression` | Run `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests` and `node scripts/tests/e2e/e2e_subdomains_verification.mjs` against live FastAPI + `next start` to verify end-to-end subdomain flows remain green | `e2e` |
