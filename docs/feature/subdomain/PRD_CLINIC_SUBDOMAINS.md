# PRD — Clinic Subdomain Workspaces

| | |
|---|---|
| **Status** | Draft v1.1 (Reviewed & Clarified) |
| **Date** | 11 Dec 2026 |
| **Owner** | GoSmartClinic Platform |
| **Scope** | Web (Next.js frontend, FastAPI backend, Postgres). Android app out of scope. |

---

## 1. Problem & Goal

Today every clinic is served from one domain (`gosmartclinic.com/dashboard`, `/login`, `/{slug}`, `/dr/{slug}`). Marketing, owner, staff and patient traffic is mixed, and session cookies are not scoped per clinic.

**Goal:** give each clinic its own isolated workspace at `{slug}.gosmartclinic.com`, reachable only by that clinic's employees, while `gosmartclinic.com` becomes a marketing + owner‑insights site.

### Goals
1. Hard tenant isolation at every layer: DNS → edge routing → cookie → token → query → database (RLS).
2. Staff only ever interact with their clinic's subdomain.
3. Owners get a main‑domain portal (insights + upsell) and switch to their clinic dashboard without logging in again.
4. Zero broken links for existing clinics (permanent 301s).

### Non‑goals (v1)
- Android app tenant discovery.
- Internal super‑admin console.
- Multi‑clinic identity / clinic switcher (one person = one User ID per clinic).
- Custom domains (deferred to post‑v1; `tenant_domains` schema supports them later, but no clinic receives a custom domain in v1).

---

## 2. Decisions Log

| # | Topic | Decision |
|---|---|---|
| D1 | Subdomain format | `{slug}.gosmartclinic.com` |
| D2 | Subdomain root | Public patient page (booking). Staff dashboard at `/dashboard`. |
| D3 | Slug generation & onboarding | Auto-suggested `clinic-name` → `clinic-name-city` → `clinic-name-city-2`, `-3`, … during the **Clinic Setup tab inside `/insights`** (collects clinic name, location, official contact number, and subdomain slug with live availability check). |
| D4 | Slug rename | Owner can rename anytime in Dashboard → Settings, subject to live availability check and rate limit (3/30d). |
| D5 | Staff IDs on rename | Rewritten directly to the new slug (no alias). **No third-party SMS/email in v1** — staff are notified in-app on login when entering their old ID, and owners receive a copyable summary. Active staff reset codes are dropped on rename. |
| D6 | Old subdomain after rename | 301 → new subdomain for 90 days (enforced at query time via `expires_at > now()`), then slug released. |
| D7 | Legacy URLs | `gosmartclinic.com/{slug}` and `/dr/{slug}` → permanent 301 to `{slug}.gosmartclinic.com` |
| D8 | Main domain audience | **Owners only.** Logged-in owners on `gosmartclinic.com` land on `/insights`. Staff are not served anything on the main domain. |
| D9 | Owner flow | Log in on `gosmartclinic.com` → `/insights` (onboarding tab if incomplete, KPI overview, plan/billing management) → “Open clinic dashboard” hands off to the subdomain (no second login). Owners can also log in directly via the **Clinic Owner** tab on their clinic subdomain. |
| D10 | Insights content | Simple admin-overview style real-time aggregates (appointments today/7d/30d, booked vs completed, completion rate, active staff / utilisation), enabled services & plan/billing management, and clinic setup tab. *(No-show rate and booking-channel breakdown dropped from v1.)* |
| D11 | Subdomain login | **Two tabs** on `{slug}.gosmartclinic.com/login`: **Staff** (full User ID `ravi@{slug}.{base_domain}` + password + `/staff/reset-password`; domain ≠ this clinic → “This User ID doesn't belong to this clinic.”) and **Clinic Owner** (email/password, Google Sign-In, forgot password → main domain). No signup/register on subdomains. |
| D12 | Bad credentials | Generic “Invalid credentials” (no account‑existence hints). |
| D13 | Login page branding | Clinic logo (or initials monogram fallback) + name prominent; GoSmartClinic logo small. |
| D14 | Hosting | Frontend on Vercel with wildcard `*.gosmartclinic.com` (`output: "standalone"` gated behind `BUILD_STANDALONE=true`); backend at `api.gosmartclinic.com`. |
| D15 | Browser → API | Browser calls relative same-origin `/api/v1/*` (`NEXT_PUBLIC_API_URL` empty in prod builds); Next.js middleware strips spoofed headers, injects `X-GSC-Tenant-Host` + `X-GSC-Proxy-Secret`, and proxies to backend. Cookies stay host-only; no wildcard CORS needed. |
| D16 | Cookies | Host-only per host (`COOKIE_DOMAIN` unset); `__Host-` prefix enabled whenever `COOKIE_SECURE=true` (staging/prod) and omitted on local HTTP `*.localhost:3000`. |
| D17 | Google Sign‑In | Owner only. From a subdomain, verifies the Google email belongs to that clinic's owner (rejects otherwise; never auto-registers a new clinic from a subdomain). |
| D18 | Suspended clinic | All owner ↔ GoSmartClinic contract, billing, suspension, and reactivation live on `gosmartclinic.com/insights` (no `/billing` on subdomain). On a suspended subdomain: public page shows “Clinic unavailable” with clinic name & phone; staff see “Service not available”; owners are redirected to `gosmartclinic.com/insights`. |
| D19 | Email links | Tenant-scoped transactional emails use `https://{slug}.gosmartclinic.com`; owner-account & billing emails use `gosmartclinic.com`. No third-party SMS/email for staff slug-rename alerts in v1. |
| D20 | Data isolation | Shared tables + Postgres Row‑Level Security on `tenant_id` (`FORCE ROW LEVEL SECURITY`, fail-closed `NULLIF(current_setting('app.tenant_id', true), '')::uuid`, non-owner `app_user` role). |
| D21 | Custom domains | Deferred to post‑v1 (no clinic gets a custom domain now; when added later, will serve public patient page only). |
| D22 | v1 extras in scope | RLS isolation (CI Postgres suite), silent per‑tenant DB audit log (`audit_events`; UI viewer deferred), staging mirror `*.staging.gosmartclinic.com`, clean pre-launch data wipe (no legacy data migration). |

---

## 3. Domain Map

| Host | Audience | Serves |
|---|---|---|
| `gosmartclinic.com` / `www.` | Prospects, clinic owners | Marketing, pricing, signup (`/register`), owner login (`/login`), `/verify-email`, `/auth/forgot-password`, `/auth/reset-password`, `/insights` (owner overview, clinic onboarding tab, plan/billing/reactivation) |
| `{slug}.gosmartclinic.com` | Patients + that clinic's staff/owner | `/` public page & booking, `/login` (Staff + Clinic Owner tabs), `/dashboard`, `/staff/reset-password`, `/auth/handoff` |
| `api.gosmartclinic.com` | Proxies only (+ existing mobile APK) | FastAPI backend |
| `book.apolloclinic.in` (custom, post‑v1) | Patients | Future phase: public page & booking only. `/login`, `/dashboard` → 301 to `{slug}.gosmartclinic.com` |
| `*.staging.gosmartclinic.com` | Internal QA | Mirror of production topology (`noindex, nofollow`) |

```mermaid
flowchart LR
    P["Patient"] --> SUB
    S["Clinic staff"] --> SUB
    O["Clinic owner"] --> MAIN
    V["Prospect"] --> MAIN
    P --> CUST

    subgraph Vercel["Vercel (Next.js, wildcard domain)"]
        MW["Edge middleware: resolve Host to tenant"]
        MAIN["gosmartclinic.com: marketing + owner insights"]
        SUB["slug.gosmartclinic.com: public page + dashboard"]
        CUST["Custom domain: public page only"]
    end

    MAIN -- "handoff" --> SUB
    MAIN --> MW
    SUB --> MW
    CUST --> MW
    MW -- "/api/v1 proxy + tenant header" --> API["api.gosmartclinic.com (FastAPI)"]
    API --> DB[("Postgres with RLS on tenant_id")]
    API --> REDIS[("Redis: tenant cache, handoff codes, rate limits")]
```

---

## 4. Personas & Access Matrix

| Capability | Prospect | Owner | Staff doctor | Receptionist | Patient |
|---|---|---|---|---|---|
| Marketing / signup (main) | ✅ | ✅ | — | — | — |
| Log in on main domain | — | ✅ | ❌ | ❌ | — |
| Insights portal (main) | — | ✅ | ❌ | ❌ | — |
| Public page / booking (subdomain or custom) | — | ✅ | ✅ | ✅ | ✅ |
| Log in on own subdomain | — | ✅ | ✅ | ✅ | — |
| Log in on another clinic's subdomain | — | ❌ | ❌ | ❌ | — |
| Google Sign‑In | — | ✅ | ❌ | ❌ | — |
| Rename slug / manage custom domain | — | ✅ | ❌ | ❌ | — |
| View tenant audit log in UI | — | ❌ *(Deferred; backend API & DB logging active)* | ❌ | ❌ | — |

Existing RBAC inside the dashboard (owner vs staff doctor vs receptionist, see `AGENTS.md`) is unchanged.

---

## 5. Functional Requirements

### 5.1 Slug lifecycle & Clinic Onboarding

**FR‑1 Generation & Onboarding (inside `/insights`).**
1. New owners sign up on `gosmartclinic.com` and land directly on `gosmartclinic.com/insights` with `tenants.status = 'pending'` (retiring the standalone `/onboarding` wizard; `/onboarding` redirects to `/insights`).
2. While setup is incomplete, `/insights` presents a **Clinic Setup / Onboarding tab** collecting: **Clinic Name, Location, Official Contact Number, and Subdomain Slug**.
3. Slug auto-suggestion rules:
   - Normalise clinic name: lowercase, ASCII only, `[a-z0-9-]`, collapse/strip hyphens, 3–40 chars.
   - If taken (active tenant or unexpired `redirect` row) or reserved → append `-{city}` (from `tenant.location`).
   - If still taken → append `-2`, `-3`, …
   - Owner can edit the suggested slug with a live availability check (`GET /api/v1/tenant/slug-availability?slug=`).
4. Submitting Clinic Setup sets `tenants.status = 'active'`, creates the primary `tenant_domains` row (deleting any expired `redirect` row for that hostname inside the transaction), and enables **Open clinic dashboard**.

**FR‑2 Reserved slugs.** Block: `www, api, app, admin, auth, login, signup, dashboard, insights, onboarding, billing, staging, dev, mail, email, smtp, static, cdn, assets, help, support, status, blog, docs, pay, secure, account, gosmartclinic` + offensive/brand list. Slugs containing `--` or starting/ending with `-` are rejected.

**FR‑3 Rename (in Dashboard → Settings tab).**
- Owner edits slug inside `SettingsTab`; debounced availability check (`GET /api/v1/tenant/slug-availability?slug=`).
- Confirmation dialog lists affected staff count (“This will change the User IDs of 12 staff members.”) and, if an Android APK build exists for the clinic, warns: *“Patients using your existing Android app will keep working for 90 days. Rebuild and republish your Android app with the new address before then.”*
- On confirm (single transaction, under `lock_doctor_for_scheduling`‑style tenant lock):
  - Delete any expired `redirect` row claiming the target hostname; update `tenants.slug` and primary `tenant_domains.hostname`.
  - Insert old hostname into `tenant_domains` as `type='redirect', expires_at=now()+90d`.
  - Rewrite all staff `username` domain parts `ravi@old.{base_domain} → ravi@new.{base_domain}` (collision‑safe; functional unique index `uq_staff_username_lower` still enforced; `create_staff`/`update_staff` always lock domain part to `@{tenant.slug}.{TENANT_BASE_DOMAIN}`).
  - Increment every staff `token_version` and **drop/invalidate all active staff reset codes** (`email_verification_tokens` for that tenant's staff — owner must issue fresh codes under the new slug).
  - **No third-party SMS/email notification in v1**: show the owner a simple in-app confirmation with copyable new URL/ID instructions, and notify staff in-app on the login screen when they enter their old User ID (`FR-6`).
  - Atomically purge edge tenant cache & revalidate ISR via `/api/revalidate`.
  - Write audit log entry.
- Rate limit: max 3 renames per 30 days per tenant.
- **90-day release (query-time + cleanup):** `tenant-resolve` and `slug-availability` treat a `redirect` row as active **only when `expires_at > now()`**, so the slug is immediately released on day 91 even before physical cleanup. A daily cron triggers `POST /api/v1/internal/maintenance/cleanup` (secret-protected) to prune expired `redirect` rows and `audit_events` older than 365 days.

### 5.2 Host routing (edge middleware) & SEO

**FR‑4** Next.js middleware (`middleware.ts`) runs on every request and classifies `Host`:

| Host class | Action |
|---|---|
| Apex / `www` | Serve marketing + owner routes (`/`, `/register`, `/login`, `/verify-email`, `/auth/forgot-password`, `/auth/reset-password`, `/insights`). Logged-in owners on `/` redirect to `/insights`. `/dashboard` → 404 (“Looking for your clinic? Ask your clinic for its address.” — no clinic finder, D8). `/staff/reset-password` → 404. |
| `{slug}.gosmartclinic.com`, slug active | Rewrite to internal `/_tenant/{slug}/…` routes (`/`, `/login`, `/dashboard`, `/staff/reset-password`, `/auth/handoff`). `/register` → 404 or redirect to `gosmartclinic.com/register`. `/auth/forgot-password` → redirect to `gosmartclinic.com/auth/forgot-password`. |
| `{slug}` in redirect window (`expires_at > now()`) | 301 to new slug, preserving path + query. |
| `{slug}` suspended | Public routes → “Clinic unavailable” (showing clinic name & contact phone); `/login` and `/staff/reset-password` → staff see “Service not available”; owner login redirects to `https://gosmartclinic.com/insights`. |
| Unknown slug | Branded 404 (“This clinic address doesn't exist”). Never fall back to main site content. |
| Verified custom domain *(post‑v1)* | Rewrite to `/_tenant/{slug}/` **public routes only**; `/login`, `/dashboard`, `/staff/*` → 301 to `{slug}.gosmartclinic.com`. |

- **Proxy scope & header trust:** Narrow backend proxy in `middleware.ts` to `/api/v1/:path*` (so Next.js-owned `/api/revalidate` never collides). Middleware **strips** any client-supplied `X-GSC-Tenant-Host` / `X-GSC-Proxy-Secret` and injects trusted values from the real `Host` before rewriting to `BACKEND_INTERNAL_URL`. Browser `lib/api.ts` always uses relative `/api/v1/...` paths (`next.config.mjs` fails production builds if `NEXT_PUBLIC_API_URL` is non-empty).
- **Resolution & invalidation:** `GET /api/v1/internal/tenant-resolve?host=` (backend), cached at the edge (Vercel KV / Upstash) with 60 s TTL. `/api/revalidate` atomically runs `revalidateTag("clinic-" + slug)`, `revalidatePath("/_tenant/" + slug)`, and purges the edge tenant-resolution cache key.
- **Uploads & downloads:** Image uploads (`/doctor/clinic-logo`, `/auth/avatar`, `/doctor/app/icon`) stay ≤ 2 MB (`uploads.py`), well under Vercel's 4.5 MB proxy limit. Staging/prod serve media directly from R2/S3 public domain (`/uploads/*` rewrite dev-only). Future large uploads (> 2 MB) use direct-to-R2 presigned PUT; APK downloads (`/doctor/app/download/{task_id}`) return a short-lived R2/S3 presigned redirect rather than streaming binaries through Vercel.
- **SEO, `robots.txt` & Web Manifest:** `generateMetadata` on `/_tenant/[slug]` derives canonical/OG URLs from `https://{slug}.{TENANT_BASE_DOMAIN}` (`noindex, nofollow` on staging). Dynamic `app/robots.ts` scopes rules per host (apex disallows `/insights`, `/auth/*`; subdomains allow `/` and disallow `/dashboard`, `/login`, `/staff/*`, `/auth/*`). Host-aware `app/manifest.webmanifest/route.ts` serves clinic name/icon on subdomains and GoSmartClinic on apex.

**FR‑5 Legacy redirects & Public API compatibility.**
- `gosmartclinic.com/{slug}` and `/dr/{slug}` → `301 https://{slug}.gosmartclinic.com/`. Unknown slug → marketing 404.
- Keep `/api/v1/public/tenants/{slug}/*` endpoints unchanged for existing Android APKs. When proxied from web (`X-GSC-Proxy-Secret` present), backend verifies `{slug}` matches `X-GSC-Tenant-Host` (else 400/404). In `get_active_tenant_by_slug`, if no active `Tenant.slug == slug` matches, fall back to an unexpired `tenant_domains` `redirect` row so existing built APKs keep working for 90 days after a rename.

### 5.3 Authentication

**FR‑6 Subdomain login — Two tabs (`Staff` | `Clinic Owner`).**
1. `{slug}.gosmartclinic.com/login` fetches tenant branding server‑side (clinic logo or initials fallback + clinic name prominent; GoSmartClinic logo small). No signup/register link on subdomains.
2. **Staff tab (default):**
   - User enters full User ID (`name@{slug}.{TENANT_BASE_DOMAIN}`) + password.
   - Client & server validate format (`name@host`; no leading `@`, single `@`).
   - If domain part ≠ current tenant's host:
     - If it matches an active **redirect** hostname of the *same* tenant → in-app notice: “This clinic's address changed. Your User ID is now `ravi@new.gosmartclinic.com`.”
     - Else → “This User ID doesn't belong to this clinic.” (format check only — no DB lookup, reveals nothing about account existence).
   - Credential lookup is **scoped by resolved tenant**: `WHERE tenant_id = :tenant AND lower(username) = lower(:id)`.
   - Failure → generic “Invalid credentials” + existing atomic failed‑attempt counter.
   - Success → host‑only cookies, JWT contains `tenant_id`, `scope="tenant"`, and `token_version`. Existing `must_change_password` flow unchanged.
   - Includes **“Forgot / set up password”** link to `/staff/reset-password` (same subdomain; **no** Google Sign‑In on Staff tab).
3. **Staff Reset-Code flow (`/staff/reset-password`, Issue #97):**
   - Blocked (404) on apex; tenant-scoped on `{slug}.gosmartclinic.com` (same host-match check + blocked if clinic is suspended).
   - `StaffResetCodeCard` share instructions include `https://{slug}.gosmartclinic.com/staff/reset-password`.
   - Active reset codes are invalidated on slug rename (owner must generate a new code).
4. **Clinic Owner tab (FR‑8):**
   - Email + password login (`dr@gmail.com` works without triggering staff domain-mismatch rules). Scoped to the clinic's owner (`doctor_id == tenant.doctor_id`).
   - **“Continue with Google”** redirects to main-domain Google OAuth with target slug intent; backend verifies the Google email belongs to **that clinic's owner** and rejects with an error otherwise (**never auto-registers** a new clinic from a subdomain, §6.4).
   - **“Forgot password?”** redirects to `https://gosmartclinic.com/auth/forgot-password`.
   - If the clinic is `suspended`, owner login redirects straight to `https://gosmartclinic.com/insights` (billing/reactivation).

**FR‑7 Owner login (main domain).** Email + password or Google on `gosmartclinic.com/login`. Main‑domain login rejects staff credentials with generic “Invalid credentials”. Session cookies are host‑only on `gosmartclinic.com` with `scope="owner_portal"`. Logged-in owners land on `/insights`.

**FR‑8 *(Merged into FR‑6 Clinic Owner tab above.)***

**FR‑9 Owner handoff (main ↔ subdomain).** “Open clinic dashboard” button on `/insights` (and reverse “Insights” link in `DashboardShell` on the subdomain):
1. `POST /api/v1/auth/handoff` (active owner session) → returns single‑use code: 256‑bit random, 60 s TTL, stored in Redis (atomic `GETDEL`; in-memory `threading.Lock` fallback in dev/test only) bound to `{owner_id, tenant_id, token_version, user_agent_hash, target_scope}`.
2. Browser navigates to `https://{slug}.gosmartclinic.com/auth/handoff#code=…` (fragment ⇒ never in server logs/Referer).
3. **Resilient `/auth/handoff` client flow:**
   - Immediately strip `#code=…` via `history.replaceState` and navigate on success via `router.replace("/dashboard")` (never `push`).
   - Show minimal loading state: clinic logo + *“Signing you into {Clinic Name}…”*.
   - `POST /api/v1/auth/handoff/redeem {code}` → backend verifies host tenant matches code's tenant, deletes code (`GETDEL`), mints a fresh host-scoped refresh family (`scope="tenant"`), and sets host‑only cookies.
   - If code is missing or `redeem` returns `401`, check `GET /api/v1/auth/me` once — if the owner already has a valid session on that host (e.g. double-click or refresh), silently redirect to `/dashboard`.
   - On genuine failure (expired, reused, UA mismatch, wrong tenant), render one non-leaking error card: *“Your sign-in link expired or is no longer valid.”* with **Primary CTA: “Return to Insights”** (`https://gosmartclinic.com/insights`) and **Secondary CTA: “Log in here”** (`/login`). For reverse handoff (subdomain → main), primary CTA is **“Log in to GoSmartClinic”** (`https://gosmartclinic.com/login`).

**FR‑10 Backend tenant & refresh-token enforcement (defence in depth).**
- **Access JWTs (`get_current_doctor`):** Require `tenant_id`, `scope` (`"tenant"` | `"owner_portal"`), and `token_version`. Missing → 401. If proxied (valid `X-GSC-Proxy-Secret`), `X-GSC-Tenant-Host` must resolve to the same tenant as the token (or apex for `owner_portal`) → else 401 `"Session does not belong to this clinic."` Main‑domain `owner_portal` tokens are rejected on tenant dashboard endpoints and vice versa.
- **Refresh tokens (`refresh_tokens` + `POST /api/v1/auth/refresh`):**
  - Bind every refresh token family to `(scope, tenant_id)` at issuance: main-domain login mints `scope="owner_portal"`, subdomain login and `/auth/handoff/redeem` mint a separate `family_id` with `scope="tenant"`. `refresh_session()` copies `rt.scope` and `rt.tenant_id` onto the rotated token and new access JWT.
  - On `POST /api/v1/auth/refresh`: apex host requires `rt.scope == "owner_portal"` and `user_type == "doctor"`; subdomain host requires `rt.scope == "tenant"` and `rt.tenant_id == host_tenant.id`. Mismatch revokes `rt.family_id`, clears cookies, and returns `401`.
- **CSRF without wildcard CORS:** Keep `CORS_ORIGINS` strictly limited to `gosmartclinic.com` / `www.gosmartclinic.com` (no `allow_origin_regex`, since browser `/api/v1/*` requests are same-origin). In `validate_cookie_csrf` (`csrf.py`), perform a constant-time (`hmac.compare_digest`) check on `X-GSC-Proxy-Secret`, validate `X-GSC-Tenant-Host` matches `TENANT_BASE_DOMAIN` (or `*.localhost:3000` in dev), and add **only** `https://{X-GSC-Tenant-Host}` (`http://` in dev) to `allowed_origins` for that request.
- **Cookies:** `COOKIE_DOMAIN` unset in prod; apply `__Host-` prefix when `COOKIE_SECURE=true` (staging/prod), omit prefix in local HTTP dev (`*.localhost:3000`).
- **RLS:** Every DB transaction runs `set_db_tenant_context(db, tenant_id)` (`SELECT set_config('app.tenant_id', :tid, true)` on Postgres, §7).

**FR‑11 Logout.** Owner logout uses **Log out everywhere**: revokes all `RefreshToken` rows for `user_id` across both scopes (`owner_portal` and `tenant`) **and** increments `doctor.token_version` so existing access JWTs fail immediately on both hosts. Staff logout revokes their tenant refresh family and clears host-only cookies.

### 5.4 Owner insights portal (main domain)

**FR‑12** Portal at `gosmartclinic.com/insights` (owner only, `scope="owner_portal"`):
- **Simple admin-overview layout** (similar to the existing Overview tab):
  - KPI cards: appointments (today / 7d / 30d), booked vs completed counts, completion rate, active staff count & basic staff utilisation. *(No-show rate and booking-channel breakdown are dropped from v1.)*
  - Real‑time SQL aggregate/count queries (`page_size: 1` / `total` pattern, no item batches), backed by composite `(tenant_id, scheduled_at, status)` indexes.
- **Clinic Setup / Onboarding tab:** Shown until initial clinic setup is complete (Clinic Name, Location, Official Contact Number, Subdomain Slug with live availability check, `FR-1`).
- **Plan, Services & Billing tab:** All owner ↔ GoSmartClinic contract and plan management lives here — enabled services (`service_appointment`, `service_video_consultation` [presented in the Clinic Portal UI as **EMR Service**], `service_medicine_inventory`, `service_lab_reports`), expandable module capability cards, and **clinic suspension / reactivation** *(implemented on the live `/portal` route in `components/portal/*` following the 5-viewport Clinic Dashboard Overview shell and analytics layout; the static `Standard Clinic Plan` card was retired in favor of expandable `Clinic Services & Modules` cards)*.
- **Primary CTA:** **Open clinic dashboard** (`FR-9` handoff to `{slug}.gosmartclinic.com/dashboard`; disabled while `pending` or `suspended`).

### 5.5 Suspension & Reactivation

**FR‑13** `tenants.status ∈ {pending, active, suspended, deleted}`.
- All clinic suspension, payment updates, and reactivation are handled on the **main domain (`gosmartclinic.com/insights`)** — there is no `/billing` route on tenant subdomains.
- `pending`: onboarding incomplete in `/insights`; subdomain public page & dashboard unavailable until activated.
- `suspended`:
  - Subdomain public page & booking → “Clinic unavailable” **while still showing the clinic's name and contact phone number** so existing patients can reach the clinic.
  - Subdomain staff login, dashboard, & `/staff/reset-password` → “Service not available. This clinic's account is currently inactive. Please contact your clinic.”
  - Subdomain owner login / access → redirected to `https://gosmartclinic.com/insights` to update payment and reactivate; all tenant operational APIs return `403`.
- `deleted`: subdomain → 404; slug held for 90 days before release.
- Status changes immediately purge the edge tenant cache via `/api/revalidate`.

### 5.6 Emails & Dashboard UI Updates

**FR‑14**
- Tenant-scoped transactional email links (appointment confirmations, etc.) are built via `tenant_base_url(tenant)` → `https://{slug}.{TENANT_BASE_DOMAIN}` (replacing direct uses of `FRONTEND_URL`). Owner‑account and billing emails (signup verification, owner password reset, plan/billing alerts) use `gosmartclinic.com`.
- **No third-party SMS or email notifications for staff slug renames in v1** (handled in-app on login, `FR-3` & `FR-6`).
- **Dashboard UI updates (`{slug}.gosmartclinic.com/dashboard`):**
  - All clinic URL display/copy surfaces (Overview, Settings, `StaffResetCodeCard`) switch from `gosmartclinic.com/{slug}` to `https://{slug}.gosmartclinic.com`.
  - Owner-only **Insights** reverse-handoff link in `DashboardShell` and **Log out everywhere** (`FR-11`).
  - **Slug Rename** lives inside `SettingsTab` (owner-only). *(Security / Audit Log UI viewer is omitted from `SettingsTab` in v1; audit events remain recorded silently in the database.)*

### 5.7 Custom domains (Post‑v1 / Deferred)

**FR‑15 (Deferred)** No clinic receives a custom domain in v1. The `tenant_domains` table reserves `type = 'custom'` so custom domains (serving public booking routes only) can be enabled later without schema rework, along with plan/pricing gating and Vercel Domains API automation.

### 5.8 Audit log

**FR‑16** Per‑tenant append‑only `audit_events`: login success/failure, logout, handoff issue/redeem, password change/reset‑code issued, slug rename, custom domain changes, suspension/reactivation, staff create/deactivate, role changes. Fields: `tenant_id, actor_type, actor_id, action, ip, user_agent, metadata JSONB, created_at`. Retention 1 year (pruned via daily cleanup cron). Events are recorded silently in the database and exposed via the owner-only `GET /api/v1/tenant/audit-events` API (date, actor, action, paginated); the `SettingsTab` UI viewer was removed/deferred so clinic owners are not surfaced raw audit logs in v1.

### 5.9 Staging & Local Dev

**FR‑17** `*.staging.gosmartclinic.com` (Vercel wildcard on staging project, staging backend `api.staging.gosmartclinic.com`, `noindex, nofollow`). Middleware base domain and staff User ID suffix driven by env `TENANT_BASE_DOMAIN`. Local dev uses `*.localhost:3000` (e.g. `apollo.localhost:3000`) with `__Host-` cookie prefix omitted when `COOKIE_SECURE=false`.

---

## 6. Architecture Flows

### 6.1 Request resolution

```mermaid
sequenceDiagram
    participant B as Browser
    participant E as Edge middleware
    participant C as Edge tenant cache
    participant N as Next.js app
    participant A as FastAPI
    participant D as Postgres (RLS)

    B->>E: GET apollo.gosmartclinic.com/dashboard
    E->>C: lookup host
    alt cache miss
        E->>A: GET /internal/tenant-resolve?host=
        A-->>E: tenant_id, slug, status, branding
        E->>C: store (60s)
    end
    E->>N: rewrite /_tenant/apollo/dashboard
    N-->>B: HTML
    B->>E: GET /api/v1/appointments (cookie host-only)
    E->>A: proxy + X-GSC-Tenant-Host + X-GSC-Proxy-Secret
    A->>A: verify JWT tenant_id == host tenant
    A->>D: set_config('app.tenant_id', ...), then query
    D-->>A: rows of this tenant only
    A-->>B: JSON
```

### 6.2 Staff login

```mermaid
flowchart TD
    A["Staff opens slug.gosmartclinic.com/login"] --> B["Enter full User ID + password"]
    B --> C{"Valid format?"}
    C -- "No" --> C1["Show format error"]
    C -- "Yes" --> D{"ID domain equals this clinic?"}
    D -- "No, old slug of same clinic" --> D1["Show: clinic address changed, new ID is ..."]
    D -- "No, other" --> D2["Show: User ID doesn't belong to this clinic"]
    D -- "Yes" --> E{"Tenant active?"}
    E -- "No" --> E1["Show: Service not available"]
    E -- "Yes" --> F{"Credentials valid (tenant-scoped lookup)?"}
    F -- "No" --> F1["Generic invalid credentials + attempt counter"]
    F -- "Yes" --> G{"must_change_password?"}
    G -- "Yes" --> G1["Mandatory change password modal"]
    G -- "No" --> H["Set host-only cookies, go to /dashboard"]
```

### 6.3 Owner handoff

```mermaid
sequenceDiagram
    participant O as Owner browser
    participant M as gosmartclinic.com
    participant A as FastAPI
    participant R as Redis
    participant S as apollo.gosmartclinic.com

    O->>M: Click Open clinic dashboard
    M->>A: POST /auth/handoff (main session)
    A->>R: store code (60s, single use, tenant, owner, token_version)
    A-->>O: code
    O->>S: navigate /auth/handoff#code=...
    S->>A: POST /auth/handoff/redeem {code} via proxy
    A->>R: GETDEL code
    A->>A: check host tenant == code tenant, token_version
    A-->>O: Set-Cookie host-only (apollo)
    O->>S: /dashboard
```

### 6.4 Google Sign‑In constraint

Google OAuth requires exact JavaScript origins and redirect URIs — **no wildcards**. Therefore Google Sign‑In is only registered for `gosmartclinic.com` (and staging apex). Subdomain “Continue with Google” (on the **Clinic Owner** tab only) redirects to the main‑domain flow with target slug intent, verifies the Google email belongs to **that specific clinic's owner** (rejecting mismatched or unregistered emails without ever auto‑registering a new clinic), and returns via handoff (6.3). This matches D17 (owner only).

### 6.5 Slug rename state

```mermaid
stateDiagram-v2
    [*] --> Active: slug created
    Active --> Renamed: owner renames
    Renamed --> Active: new slug live
    state Renamed {
        [*] --> RedirectWindow
        RedirectWindow --> Released: after 90 days
        Released --> [*]
    }
```

---

## 7. Data Model Changes

```mermaid
erDiagram
    TENANTS ||--o{ TENANT_DOMAINS : has
    TENANTS ||--o{ STAFF : employs
    TENANTS ||--o{ APPOINTMENTS : owns
    TENANTS ||--o{ AUDIT_EVENTS : logs
    TENANTS {
        uuid id PK
        uuid doctor_id FK
        string slug UK
        string status
        timestamp slug_changed_at
    }
    TENANT_DOMAINS {
        uuid id PK
        uuid tenant_id FK
        string hostname UK
        string type "primary, redirect, custom"
        timestamp verified_at
        timestamp expires_at
    }
    AUDIT_EVENTS {
        uuid id PK
        uuid tenant_id FK
        string actor_type
        uuid actor_id
        string action
        jsonb metadata
        timestamp created_at
    }
```

- **`tenant_id` column** added (NOT NULL, indexed) to every tenant‑scoped table in `backend/app/models`: `staff_members`, `appointments`, `schedules`, `idempotency_records`, `refresh_tokens`, `email_verification_tokens`, and `audit_events`. *(Note: `working_hours` is a JSON column on `doctors`, and there is no `uploads` metadata table.)*
- **`refresh_tokens` scoping:** Add non-null `tenant_id` and `scope` (`"tenant"` | `"owner_portal"`) columns so main-domain and subdomain refresh families remain isolated and verifiable on `/api/v1/auth/refresh`.
- **Bootstrap tables kept outside RLS:** `tenants`, `tenant_domains`, and `doctors` remain outside RLS so host resolution (`tenant-resolve`) and main-domain owner login can resolve tenant context first (`doctors.working_hours` is only queried after `doctor_id`/`tenant_id` ownership verification).
- **Fail-closed Postgres RLS (`FORCE ROW LEVEL SECURITY`):**
  ```sql
  ALTER TABLE <table_name> ENABLE ROW LEVEL SECURITY;
  ALTER TABLE <table_name> FORCE ROW LEVEL SECURITY;
  CREATE POLICY tenant_isolation ON <table_name>
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
  ```
  When `app.tenant_id` is unset or empty, `NULLIF(..., '')` returns `NULL` so queries fail closed (**0 rows**) without raising a Postgres runtime error. App DB role (`app_user`) is non-owner with `NOBYPASSRLS`; Alembic migrations run as table-owner role (`migration_user`).
- **Two-stage RLS context (`set_db_tenant_context(db, tenant_id)`):**
  - Dialect-gated to Postgres (`SELECT set_config('app.tenant_id', :tid, true)`) so local SQLite tests stay fast, while CI runs `backend/tests/test_rls_postgres.py` against `postgres:16` as `app_user`.
  - Called in: (1) `get_current_doctor` after JWT `tenant_id` ↔ host check, (2) `resolve_host_tenant` dependency on subdomain pre-auth routes (`/auth/login`, `/auth/refresh`, `/auth/staff/reset-password`, `/auth/handoff/redeem`), (3) `get_active_tenant_by_slug` on `/api/v1/public/tenants/{slug}/*`, and (4) main-domain owner endpoints after resolving `doctor.tenant`.
- **Staff `username`:** Locked to `@{tenant.slug}.{TENANT_BASE_DOMAIN}` in `create_staff`/`update_staff` (replacing `clinic_name` sanitization); tenant‑scoped lookup added. Existing functional unique indexes (`uq_staff_username_lower`, `uq_staff_login_email_lower`) kept.
- **JWT:** Add `tenant_id` and `scope` (`"tenant"` | `"owner_portal"`) claims.
- **Config:** `TENANT_BASE_DOMAIN`, `BACKEND_INTERNAL_URL`, `PROXY_SHARED_SECRET`, `REDIS_URL` (required in `production`/`staging`; in-memory `threading.Lock` TTL fallback in `development`/`test` only), `BUILD_STANDALONE` (gates `output: "standalone"`), `VERCEL_API_TOKEN` (post-v1); `COOKIE_DOMAIN` must be empty in production (validator added); `NEXT_PUBLIC_API_URL` must be empty in production frontend builds; `__Host-` cookie prefix enabled when `COOKIE_SECURE=true` (omitted in local HTTP dev).

---

## 8. API Changes (summary)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/v1/internal/tenant-resolve?host=` | Edge only (proxy secret). Returns tenant_id, slug, status, branding (name, logo, phone), host type; ignores expired redirects (`expires_at <= now()`). |
| POST | `/api/v1/internal/maintenance/cleanup` | Cron only (internal secret). Deletes expired `redirect` rows (`expires_at < now()`) and `audit_events` older than 365 days. |
| GET | `/api/v1/public/tenant-branding` | Tenant from host header; logo/name/phone for login & unavailable pages. |
| GET | `/api/v1/tenant/slug-availability?slug=` | Owner. Checks reserved list, active slugs, and unexpired redirects. |
| PATCH | `/api/v1/tenant/slug` | Owner. Rename transaction (FR‑3): rewrites staff IDs, increments `token_version`, drops active staff reset codes, purges edge cache. |
| POST | `/api/v1/auth/handoff` | Owner, main or tenant session. Issues single-use Redis code (`GETDEL`). |
| POST | `/api/v1/auth/handoff/redeem` | Public, rate limited. Verifies host↔tenant, redeems code, mints host-scoped refresh family. |
| GET | `/api/v1/owner/insights` | `scope=owner_portal`. Simple admin-overview KPIs, onboarding status, plan/service status. |
| POST/PATCH | `/api/v1/owner/onboarding` | `scope=owner_portal`. Saves basic clinic info (name, location, phone, slug) from `/insights` tab and activates tenant. |
| POST/DELETE | `/api/v1/tenant/custom-domain` | *(Post‑v1)* Owner. Vercel Domains API. |
| GET | `/api/v1/tenant/audit-events` | Owner, paginated & filterable (date, actor, action); retained in backend while UI viewer is hidden from `SettingsTab`. |
| Changed | `/api/v1/auth/login` | Unified endpoint, host + tab/scope-aware: tenant-scoped staff/owner lookup on subdomains; owner-only on apex; format-only domain mismatch error; `scope` + `tenant_id` claims. |
| Changed | `/api/v1/auth/google` | Main domain only; when initiated from a subdomain, verifies email belongs to that clinic's owner (no auto-register) before handoff. |
| Changed | `/api/v1/auth/refresh`, `/auth/logout` | Enforces refresh token `(scope, tenant_id)` ↔ host match (revokes family on mismatch); owner logout revokes all families across both hosts + increments `token_version`. |
| Changed | `/api/v1/auth/staff/reset-password` | Subdomain-only (404 on apex), tenant-scoped, blocked when suspended, codes dropped on slug rename. |
| Changed | `/api/v1/public/tenants/{slug}/*` | Kept unchanged for Android APKs; web proxy validates `{slug}` == host slug; falls back to unexpired `redirect` row for 90-day APK grace period. |
| Changed | `/api/revalidate` *(Next.js route)* | Exempt from `/api/v1/*` proxy; atomically runs `revalidateTag`, `revalidatePath("/_tenant/" + slug)`, and purges edge tenant cache. |

---

## 9. Security Considerations

| Risk | Mitigation |
|---|---|
| Cross‑tenant session reuse | Host‑only `__Host-` cookies; JWT `tenant_id`; host↔token check; RLS. |
| Spoofed tenant header | Middleware overwrites header; backend trusts it only with proxy secret; token claim is authoritative. |
| Main‑domain session used on tenant API | `scope` claim separation. |
| Subdomain takeover | Wildcard DNS points only to Vercel; unknown slugs render branded 404, never arbitrary content. Custom domains re‑verified daily. |
| Phishing / look‑alike slugs | ASCII‑only, reserved list, brand list; released slugs only after 90 days. |
| Handoff code theft | 60 s TTL, single use, fragment transport, UA hash binding, tenant check, audit logged. |
| Account enumeration | Format‑only mismatch messages; generic invalid credentials. |
| Cache poisoning across tenants | ISR/edge cache keys include tenant slug (rewritten path); `Vary: Host` on dynamic responses. |
| CSRF & CORS | Same‑origin `/api/v1/*` proxy (no wildcard CORS in prod — `CORS_ORIGINS` stays apex-only), `SameSite=Lax`; `validate_cookie_csrf` verifies `X-GSC-Proxy-Secret` in constant time (`hmac.compare_digest`), validates `X-GSC-Tenant-Host` against `TENANT_BASE_DOMAIN`, and trusts only that single request origin. |

---

## 10. Non‑Functional Requirements

- Tenant resolution adds **≤ 20 ms p95** at the edge (cache hit ≥ 99%).
- Rename propagation (edge purge + redirect live) **≤ 60 s**.
- No regression of existing performance rules (dynamic imports, GZip, `pool_pre_ping`).
- RLS adds ≤ 5% query latency (benchmark before enabling in prod).

---

## 11. Rollout Plan

```mermaid
flowchart LR
    P0["P0 Foundations: clean data slate, tenant_domains, reserved slugs, tenant_id columns, middleware, staging wildcard"] --> P1["P1 Subdomain auth: host-only cookies, two-tab login, refresh/JWT scoping, handoff, Google owner check"]
    P1 --> P2["P2 Main domain: owner-only login, insights portal, legacy 301s, email links"]
    P2 --> P3["P3 Lifecycle: slug rename, suspension, audit log"]
    P3 --> P4["P4 RLS enforcement"]
    P4 -.-> P5["Post-v1: Custom domains"]
```

**Pre-launch clean slate (during P0/P1):**
1. Wipe existing pre-launch dev/staging data cleanly before rollout — **no legacy clinic or staff User ID data migration is required**.
2. All newly onboarded clinics create their primary `tenant_domains` row and lock staff IDs to `name@{slug}.{TENANT_BASE_DOMAIN}` from day one.
3. Legacy public paths `gosmartclinic.com/{slug}` and `/dr/{slug}` return 301 to `{slug}.gosmartclinic.com`.
4. `gosmartclinic.com/login` serves owner login only.

---

## 12. Acceptance Criteria

1. Staff session cookie set on `apollo.gosmartclinic.com` is **not** sent to `fortis.gosmartclinic.com` or `gosmartclinic.com`.
2. A valid Apollo token replayed against the API with `X-GSC-Tenant-Host: fortis…` → 401.
3. Staff credentials on `gosmartclinic.com/login` → generic invalid credentials.
4. On Apollo's **Staff** login tab, `ravi@fortis.gosmartclinic.com` → “This User ID doesn't belong to this clinic.”, no DB credential lookup performed; on the **Clinic Owner** tab, the owner's personal email (`dr@gmail.com`) logs in normally.
5. Owner clicks “Open clinic dashboard” → lands on subdomain dashboard without a password prompt; reusing the same code → 401 (with graceful fallback to `/dashboard` if already logged in, or non-leaking error card with “Return to Insights”).
6. Rename `apollo → apollo-care` in `SettingsTab`: staff IDs rewritten, active staff reset codes dropped, in-app login notice shown when staff enter old ID, `apollo.gosmartclinic.com/book?x=1` → 301 `apollo-care.gosmartclinic.com/book?x=1` for 90 days; slug available on day 91 (query-time `expires_at > now()`); existing Android APKs continue resolving for 90 days.
7. Slug generation (in `/insights` Clinic Setup tab): second “Apollo Clinic” in Pune → `apollo-clinic-pune`; third → `apollo-clinic-pune-2`.
8. Suspended tenant: public page shows “Clinic unavailable” with clinic name & phone; staff see “Service not available”; owner is redirected to `gosmartclinic.com/insights` to update payment & reactivate.
9. With RLS on (`FORCE ROW LEVEL SECURITY` + `app_user` `NOBYPASSRLS`), a raw query without `app.tenant_id` set returns 0 rows without throwing a Postgres error (verified in CI `test_rls_postgres.py`).
10. *(Post‑v1)* Custom domain serves booking; `/dashboard` on it → 301 to slug subdomain.
11. `gosmartclinic.com/apollo` and `/dr/apollo` → 301 `apollo.gosmartclinic.com`.
12. All tenant email links and dashboard booking/reset copy URLs use `https://{slug}.gosmartclinic.com`; owner billing/account emails and forgot-password redirect to `gosmartclinic.com`.
13. Refresh token minted on `gosmartclinic.com` (`scope="owner_portal"`) replayed on `apollo.gosmartclinic.com/api/v1/auth/refresh` → revokes family, clears cookies, returns 401. Owner logout revokes sessions on both hosts immediately.

---

## 13. Success Metrics

- 0 cross‑tenant access incidents.
- 100% staff logins occur on tenant subdomains within 60 days.
- Login success rate unchanged (±2%) after migration.
- ≥ 30% of owners use the insights portal monthly; upsell CTA click‑through tracked.

---

## 14. Remaining Technical Risks & Dependencies

1. **SQLite local dev** cannot test RLS — `set_db_tenant_context` is dialect-gated to Postgres, and `backend/tests/test_rls_postgres.py` runs against `postgres:16` in CI as `app_user` (`NOBYPASSRLS`).
2. **Vercel limits:** confirm wildcard domain support and KV/Upstash quotas on the target Vercel plan; keep proxied uploads ≤ 2 MB (`uploads.py`) and use R2/S3 presigned URLs for APK downloads and future large files (> 2 MB).
3. **Android app** (out of scope) keeps working against `/api/v1/public/tenants/{slug}/*` (with 90-day redirect grace period on rename) and requires a `tenant_id` claim in authenticated mobile tokens before P4 (RLS) is enabled.
4. **Redis availability:** `REDIS_URL` is enforced by startup config validation in `production` and `staging` (used for atomic `GETDEL` handoff codes and SlowAPI rate limits); local dev/test uses an in-memory `threading.Lock` TTL store.
5. **Real‑time insights load:** monitor p95 latency on `/api/v1/owner/insights` as appointment volume grows; ensure composite indexes on `(tenant_id, scheduled_at, status)` exist before launch.
