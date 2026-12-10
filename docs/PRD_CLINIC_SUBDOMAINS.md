# PRD — Clinic Subdomain Workspaces

| | |
|---|---|
| **Status** | Draft v1 |
| **Date** | 10 Dec 2026 |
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
| D3 | Slug generation | `clinic-name` → on collision `clinic-name-city` → on collision `clinic-name-city-2`, `-3`, … |
| D4 | Slug rename | Owner can rename anytime, subject to a live availability check. |
| D5 | Staff IDs on rename | Rewritten directly to the new slug (no alias). Staff notified. |
| D6 | Old subdomain after rename | 301 → new subdomain for 90 days, then slug released. |
| D7 | Legacy URLs | `gosmartclinic.com/{slug}` and `/dr/{slug}` → permanent 301 to `{slug}.gosmartclinic.com` |
| D8 | Main domain audience | **Owners only.** Staff are not served anything on the main domain. |
| D9 | Owner flow | Log in on `gosmartclinic.com` → insights portal → “Open clinic dashboard” hands off to the subdomain (no second login). Owners can also log in directly with email/password on their clinic subdomain. |
| D10 | Insights content | Real‑time aggregate queries: appointment volume, no‑shows, staff utilisation, feature/plan usage, upsell cards for unused services. |
| D11 | Staff login | **Full User ID required** (`ravi@apollo.gosmartclinic.com`). If the ID's domain ≠ this clinic → “This User ID doesn't belong to this clinic.” |
| D12 | Bad credentials | Generic “Invalid credentials” (no account‑existence hints). |
| D13 | Login page branding | Clinic logo + name prominent; GoSmartClinic logo small. |
| D14 | Hosting | Frontend on Vercel with wildcard `*.gosmartclinic.com`; backend at `api.gosmartclinic.com`. |
| D15 | Browser → API | Each subdomain proxies `/api/*` to the backend (same‑origin). Cookies stay host‑only. Backend also validates tenant. |
| D16 | Cookies | Host‑only per subdomain (`COOKIE_DOMAIN` unset). |
| D17 | Google Sign‑In | Owner only. |
| D18 | Suspended clinic | Subdomain shows “Clinic unavailable”; dashboard blocked except owner's billing/reactivation page. |
| D19 | Email links | Always point to the clinic subdomain. |
| D20 | Data isolation | Shared tables + Postgres Row‑Level Security on `tenant_id`. |
| D21 | Custom domains | Deferred to post‑v1 (no clinic gets a custom domain now; when added later, will serve public patient page only). |
| D22 | v1 extras in scope | RLS isolation, per‑tenant audit log, staging mirror `*.staging.gosmartclinic.com`. |

---

## 3. Domain Map

| Host | Audience | Serves |
|---|---|---|
| `gosmartclinic.com` / `www.` | Prospects, clinic owners | Marketing, pricing, signup, onboarding, owner login, insights portal |
| `{slug}.gosmartclinic.com` | Patients + that clinic's staff/owner | `/` public page & booking, `/login`, `/dashboard`, `/staff/reset-password`, `/billing` (owner), `/auth/handoff` |
| `api.gosmartclinic.com` | Proxies only (+ future mobile) | FastAPI backend |
| `book.apolloclinic.in` (custom, post‑v1) | Patients | Future phase: public page & booking only. `/login`, `/dashboard` → 301 to `{slug}.gosmartclinic.com` |
| `*.staging.gosmartclinic.com` | Internal QA | Mirror of production topology |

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
    MW -- "/api proxy + tenant header" --> API["api.gosmartclinic.com (FastAPI)"]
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
| View tenant audit log | — | ✅ | ❌ | ❌ | — |

Existing RBAC inside the dashboard (owner vs staff doctor vs receptionist, see `AGENTS.md`) is unchanged.

---

## 5. Functional Requirements

### 5.1 Slug lifecycle

**FR‑1 Generation (onboarding).**
1. Normalise clinic name: lowercase, ASCII only, `[a-z0-9-]`, collapse/strip hyphens, 3–40 chars.
2. If taken or reserved → append `-{city}` (from `tenant.location`).
3. If still taken → append `-2`, `-3`, …
4. Show the result to the owner during onboarding with live availability check.

**FR‑2 Reserved slugs.** Block: `www, api, app, admin, auth, login, signup, dashboard, staging, dev, mail, email, smtp, static, cdn, assets, help, support, status, blog, docs, billing, pay, secure, account, gosmartclinic` + offensive/brand list. Slugs containing `--` or starting/ending with `-` are rejected.

**FR‑3 Rename.**
- Owner edits slug in settings; debounced availability check (`GET /api/v1/tenant/slug-availability?slug=`).
- Confirmation dialog lists affected staff: “This will change the User IDs of 12 staff members.”
- On confirm (single transaction, under `lock_doctor_for_scheduling`‑style tenant lock):
  - `tenants.slug` updated; old hostname inserted into `tenant_domains` as `type=redirect, expires_at=now()+90d`.
  - All staff `username` domain parts rewritten `ravi@old.gosmartclinic.com → ravi@new.gosmartclinic.com` (collision‑safe; functional unique index `uq_staff_username_lower` still enforced).
  - Increment every staff `token_version` (sessions die anyway because cookies are host‑only).
  - Notify staff (email/SMS) with new User ID and new login URL.
  - Audit log entry.
- Rate limit: max 3 renames per 30 days per tenant.
- After 90 days a scheduled job deletes the redirect row → slug becomes available.

### 5.2 Host routing (edge middleware)

**FR‑4** Next.js middleware runs on every request and classifies `Host`:

| Host class | Action |
|---|---|
| Apex / `www` | Serve marketing + owner routes. Requests to `/dashboard` → 404 page with “Looking for your clinic? Ask your clinic for its address.” (no clinic finder — D8). |
| `{slug}.gosmartclinic.com`, slug active | Rewrite to internal `/_tenant/{slug}/…` routes. |
| `{slug}` in redirect window | 301 to new slug, preserving path + query. |
| `{slug}` suspended | Public routes → “Clinic unavailable”; `/login` allowed (owner only, routed to `/billing`). |
| Unknown slug | Branded 404 (“This clinic address doesn't exist”). Never fall back to main site content. |
| Verified custom domain | Rewrite to `/_tenant/{slug}/` **public routes only**; `/login`, `/dashboard`, `/staff/*` → 301 to `{slug}.gosmartclinic.com`. |

- Resolution source: `GET /api/v1/internal/tenant-resolve?host=` (backend), cached at the edge (Vercel Edge Config or KV) with 60 s TTL and explicit purge on rename/suspend/custom‑domain change.
- Middleware **overwrites** any client‑sent `X-GSC-Tenant-Host` header and sets it from the real `Host`, plus `X-GSC-Proxy-Secret` (shared secret) on `/api/*` rewrites.

**FR‑5 Legacy redirects.** `gosmartclinic.com/{slug}` and `/dr/{slug}` → `301 https://{slug}.gosmartclinic.com/`. Unknown slug → marketing 404.

### 5.3 Authentication

**FR‑6 Staff login (subdomain).**
1. Login page fetches tenant branding (logo, name) server‑side.
2. User enters full User ID + password.
3. Client & server validate format (`name@{slug}.gosmartclinic.com`; no leading `@`, single `@`).
4. If domain part ≠ current tenant's slug:
   - If it matches a **redirect** hostname of the *same* tenant → “This clinic's address changed. Your User ID is now `ravi@new.gosmartclinic.com`.”
   - Else → “This User ID doesn't belong to this clinic.” (format check only — reveals nothing about account existence).
5. Credential lookup is **scoped by resolved tenant**: `WHERE tenant_id = :tenant AND lower(username) = lower(:id)`.
6. Failure → generic “Invalid credentials” + existing atomic failed‑attempt counter.
7. Success → host‑only cookies, JWT contains `tenant_id` + `token_version`. Existing `must_change_password` flow unchanged.

**FR‑7 Owner login (main domain).** Email + password or Google. Main‑domain login rejects staff credentials with the generic error. Session cookies are host‑only on `gosmartclinic.com`.

**FR‑8 Owner login (subdomain).** Owner may also log in directly on their subdomain with email + password. “Continue with Google” on the subdomain redirects to the main‑domain Google flow and returns via handoff (see §6.4 — Google OAuth does not allow wildcard origins/redirect URIs).

**FR‑9 Owner handoff (main → subdomain).** “Open clinic dashboard” button:
1. `POST /api/v1/auth/handoff` (main session) → returns single‑use code: 256‑bit random, 60 s TTL, stored in Redis bound to `{owner_id, tenant_id, token_version, user_agent_hash}`.
2. Browser navigates to `https://{slug}.gosmartclinic.com/auth/handoff#code=…` (fragment ⇒ never in server logs/Referer).
3. Page JS `POST /api/v1/auth/handoff/redeem {code}` → backend verifies tenant from host matches code's tenant, deletes code, sets host‑only cookies → `history.replaceState` → `/dashboard`.
4. Reverse direction (“Insights” link in subdomain dashboard) uses the same mechanism toward the main domain.

**FR‑10 Backend tenant enforcement (defence in depth).** In `get_current_doctor`:
- Token `tenant_id` claim required; missing → 401.
- If request came via proxy (valid `X-GSC-Proxy-Secret`), `X-GSC-Tenant-Host` must resolve to the same tenant as the token → else 401 `"Session does not belong to this clinic."`
- Main‑domain sessions carry `scope=owner_portal` and are rejected on tenant dashboard endpoints (and vice versa).
- Every DB transaction runs `SET LOCAL app.tenant_id = :tenant_id` (RLS, §7).

**FR‑11 Logout.** Logs out of the current host only. Owner “Log out everywhere” revokes refresh families on both hosts.

### 5.4 Owner insights portal (main domain)

**FR‑12** Dashboard at `gosmartclinic.com/insights` (owner only):
- KPI cards: appointments (today / 7d / 30d), no‑show rate, completion rate.
- Charts: appointment volume trend, bookings by channel (public page vs reception), staff utilisation (booked slots ÷ available slots per staff doctor).
- Plan & usage: services enabled (`service_appointment`, `service_video_consultation`, `service_medicine_inventory`, `service_lab_reports`), usage against plan limits.
- Upsell cards for disabled services with “Learn more / Enable” CTAs.
- Primary CTA: **Open clinic dashboard** (FR‑9).
- KPIs run **real‑time** SQL aggregate/count queries (`page_size: 1` / `total` pattern, no item batches), backed by composite `(tenant_id, scheduled_at, status)` indexes.

### 5.5 Suspension

**FR‑13** `tenants.status ∈ {pending, active, suspended, deleted}`.
- `suspended`: public page and booking → “Clinic unavailable”. Staff login → “This clinic's account is currently inactive. Please contact your clinic.” Owner login → only `/billing` reachable; all other APIs 403.
- `deleted`: subdomain → 404; slug held for 90 days before release.
- Status changes purge the edge tenant cache immediately.

### 5.6 Emails

**FR‑14** All transactional email links (staff reset codes, verification, appointment confirmations) are built via `tenant_base_url(tenant)` → `https://{slug}.gosmartclinic.com`. Replace direct uses of `FRONTEND_URL` for tenant‑scoped links. Owner‑account emails (billing, signup verification) use the main domain.

### 5.7 Custom domains (Post‑v1 / Deferred)

**FR‑15 (Deferred)** No clinic receives a custom domain in v1. The `tenant_domains` table reserves `type = 'custom'` so custom domains (serving public booking routes only) can be enabled later without schema rework, along with plan/pricing gating and Vercel Domains API automation.

### 5.8 Audit log

**FR‑16** Per‑tenant append‑only `audit_events`: login success/failure, logout, handoff issue/redeem, password change/reset‑code issued, slug rename, custom domain changes, suspension, staff create/deactivate, role changes. Fields: `tenant_id, actor_type, actor_id, action, ip, user_agent, metadata JSONB, created_at`. Owner can view/filter in dashboard (Settings → Security). Retention 1 year.

### 5.9 Staging

**FR‑17** `*.staging.gosmartclinic.com` (Vercel wildcard on staging project, staging backend `api.staging.gosmartclinic.com`). Middleware base domain driven by env `TENANT_BASE_DOMAIN`. Local dev uses `*.localhost:3000` (e.g. `apollo.localhost:3000`).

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
    A->>D: SET LOCAL app.tenant_id, then query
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
    E -- "No" --> E1["Show: clinic account inactive"]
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

Google OAuth requires exact JavaScript origins and redirect URIs — **no wildcards**. Therefore Google Sign‑In is only registered for `gosmartclinic.com` (and staging apex). Subdomain “Continue with Google” → main‑domain flow → handoff (6.3). This matches D17 (owner only).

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

- **`tenant_id` column** added (NOT NULL, indexed) to every tenant‑scoped table: `staff`, `appointments`, `schedules`, working hours, `verification_tokens` (staff), `idempotency`, refresh token families, uploads metadata. Backfilled from `doctor_id → tenants.doctor_id` (tenant is 1:1 with owner doctor today).
- **RLS:** `ALTER TABLE … ENABLE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation USING (tenant_id = current_setting('app.tenant_id')::uuid)`. App DB role is not table owner and has no `BYPASSRLS`. Migration/maintenance jobs use a separate role.
- **Staff `username`:** unchanged column; tenant‑scoped lookup added. Existing functional unique indexes (`uq_staff_username_lower`, `uq_staff_login_email_lower`) kept.
- **JWT:** add `tenant_id` and `scope` (`tenant` | `owner_portal`) claims.
- **Config:** `TENANT_BASE_DOMAIN`, `PROXY_SHARED_SECRET`, `VERCEL_API_TOKEN`; `COOKIE_DOMAIN` must be empty in production (validator added); cookies renamed with `__Host-` prefix.

---

## 8. API Changes (summary)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/v1/internal/tenant-resolve?host=` | Edge only (proxy secret). Returns tenant_id, slug, status, branding, host type. |
| GET | `/api/v1/public/tenant-branding` | Tenant from host header; logo/name for login page. |
| GET | `/api/v1/tenant/slug-availability?slug=` | Owner. |
| PATCH | `/api/v1/tenant/slug` | Owner. Rename transaction (FR‑3). |
| POST | `/api/v1/auth/handoff` | Owner, main or tenant session. |
| POST | `/api/v1/auth/handoff/redeem` | Public, rate limited. |
| GET | `/api/v1/owner/insights` | `scope=owner_portal`. Aggregates. |
| POST/DELETE | `/api/v1/tenant/custom-domain` | *(Post‑v1)* Owner. Vercel Domains API. |
| GET | `/api/v1/tenant/audit-events` | Owner, paginated. |
| Changed | `/api/v1/auth/login`, `/auth/staff-login` | Tenant‑scoped lookup; domain mismatch error; scope claim. |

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
| CSRF | Same‑origin `/api`, `SameSite=Lax`, Origin header check on state‑changing requests. |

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
    P0["P0 Foundations: tenant_domains, reserved slugs, tenant_id backfill, middleware, staging wildcard"] --> P1["P1 Subdomain auth: host-only cookies, tenant claim, scoped login, handoff, Google via main"]
    P1 --> P2["P2 Main domain: owner-only login, insights portal, legacy 301s, email links"]
    P2 --> P3["P3 Lifecycle: slug rename, suspension, audit log"]
    P3 --> P4["P4 RLS enforcement"]
    P4 -.-> P5["Post-v1: Custom domains"]
```

**Migration of existing clinics (during P1/P2):**
1. Every existing tenant gets `tenant_domains` primary row from its current slug.
2. Legacy staff IDs (non‑`@` alphanumeric) are rewritten to `name@{slug}.gosmartclinic.com`; staff notified with their new ID and clinic URL.
3. Old `gosmartclinic.com/login` shows owner login only; banner for 60 days: “Staff: please use your clinic's address, e.g. yourclinic.gosmartclinic.com.”
4. Old public URLs 301 to subdomains.

---

## 12. Acceptance Criteria

1. Staff session cookie set on `apollo.gosmartclinic.com` is **not** sent to `fortis.gosmartclinic.com` or `gosmartclinic.com`.
2. A valid Apollo token replayed against the API with `X-GSC-Tenant-Host: fortis…` → 401.
3. Staff credentials on `gosmartclinic.com/login` → generic invalid credentials.
4. `ravi@fortis.gosmartclinic.com` entered on Apollo login → “This User ID doesn't belong to this clinic.”, no DB credential lookup performed.
5. Owner clicks “Open clinic dashboard” → lands on subdomain dashboard without a password prompt; reusing the same code → 401.
6. Rename `apollo → apollo-care`: staff IDs rewritten, staff notified, `apollo.gosmartclinic.com/book?x=1` → 301 `apollo-care.gosmartclinic.com/book?x=1` for 90 days; slug available on day 91.
7. Slug generation: second “Apollo Clinic” in Pune → `apollo-clinic-pune`; third → `apollo-clinic-pune-2`.
8. Suspended tenant: public page shows “Clinic unavailable”; owner reaches `/billing` only.
9. With RLS on, a raw query without `app.tenant_id` set returns 0 rows.
10. *(Post‑v1)* Custom domain serves booking; `/dashboard` on it → 301 to slug subdomain.
11. `gosmartclinic.com/apollo` and `/dr/apollo` → 301 `apollo.gosmartclinic.com`.
12. All tenant email links use `https://{slug}.gosmartclinic.com`.

---

## 13. Success Metrics

- 0 cross‑tenant access incidents.
- 100% staff logins occur on tenant subdomains within 60 days.
- Login success rate unchanged (±2%) after migration.
- ≥ 30% of owners use the insights portal monthly; upsell CTA click‑through tracked.

---

## 14. Remaining Technical Risks & Dependencies

1. **SQLite local dev** cannot test RLS — RLS tests must run against Postgres in CI.
2. **Vercel limits:** confirm wildcard domain support and Edge Config/KV quotas on the target Vercel plan.
3. **Android app** (out of scope) must keep working against `api.gosmartclinic.com` — requires a `tenant_id` claim in mobile tokens before P4 (RLS) is enabled.
4. **Real‑time insights load:** monitor p95 latency on `/api/v1/owner/insights` as appointment volume grows; ensure composite indexes on `(tenant_id, scheduled_at, status)` exist before launch.
