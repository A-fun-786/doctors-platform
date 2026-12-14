# Execution Plan: P0-4 — Missing Privacy Policy & Terms of Service Pages

**Feature Slug:** `p0-4-missing-privacy-policy-terms-of`  
**Baseline Commit:** `5133b2b`  
**Scope:** Publish live, brand-SSOT-compliant `/privacy` (Privacy Policy) and `/terms` (Terms of Service) pages on the apex domain, protect both routes in Edge Middleware (`APEX_KNOWN_PATHS` + subdomain redirects) and backend slug reservation (`RESERVED_SLUGS`), expose them in `sitemap.xml`, and wire discoverable legal & support links into the homepage `Footer`, patient clinic portal footer (`PublicClinicPortal`), and doctor auth screens (`EmailAuthForm`) to satisfy Google OAuth Production Verification and patient PII / DPDP Act, 2023 compliance requirements.

> **Architectural Invariants Preserved:**
> - **Brand & Contact SSOT:** All brand names, domains, site URLs, and support/privacy contact emails derive from `config/brand.config.ts` (`BRAND_CONFIG`) — zero hardcoded `"GoSmart Clinic"`, `"GoSmartClinic"`, or `"gosmartclinic.com"` literals.
> - **Theme Token SSOT:** All new and modified UI uses semantic Tailwind tokens (`brand-*`, `hospital-*`) backed by `config/theme.config.ts` — zero raw `#hex` colors or off-theme palettes (`emerald-*`, `teal-*`, `cyan-*`, `sky-*`, `blue-*`, `indigo-*`).
> - **Zero-Import Edge Boundary:** `lib/tenant-edge.ts` remains strictly zero-import (never imports TSX `config/brand.config.ts`).
> - **Test Isolation:** All tests isolate and restore `process.env` in `try ... finally` blocks rather than depending on host `.env*` files.

---

## Phase 1: Brand Contact SSOT, Edge Routing, Slug Reservation & SEO

### Goal & Architectural Choices
- **Goal:** Establish canonical support/privacy contact emails in `BRAND_CONFIG`, ensure Edge Middleware routes `/privacy` and `/terms` directly on apex (zero legacy-slug backend lookups) and redirects subdomain legal paths to apex, reserve `"privacy"`, `"terms"`, and `"legal"` in backend slug validation, and include both legal routes in the apex `sitemap.xml`.
- **Architectural Choices:**
  1. **Extend `config/brand.config.ts` Additively (`BRAND_CONFIG.contact`):**
     - Add `contact: { supportEmail, privacyEmail }` derived from optional `NEXT_PUBLIC_SUPPORT_EMAIL` / `NEXT_PUBLIC_PRIVACY_EMAIL` env vars (trimmed) with canonical fallback to `support@${brandSlug}.com` and `privacy@${brandSlug}.com`.
     - Existing `BRAND_CONFIG` keys remain untouched so existing unit tests and partial mocks continue passing unchanged.
  2. **Edge Middleware Routing (`lib/tenant-edge.ts`):**
     - Add `"/privacy"` and `"/terms"` to `APEX_KNOWN_PATHS` so apex requests for `/privacy` and `/terms` (including normalized trailing slashes such as `/privacy/`) immediately return `{ action: "next" }` without entering the `legacyMatch` block or issuing a `resolveEdgeTenant` call.
     - On clinic subdomains (`classification.kind === "subdomain"`), in both `resolved.status === "suspended"` and active workspace branches, redirect `pathname === "/privacy" || pathname === "/terms"` with HTTP `307` to `${apexOrigin}${pathname}${search}` (matching the existing `/auth/forgot-password` redirect pattern on lines 730–738 and 777–785). This ensures direct visits to `{slug}.gosmartclinic.com/privacy` or `/terms` always land on the canonical apex legal pages rather than a 404 or suspended notice.
     - Keep `lib/tenant-edge.ts` strictly zero-import.
  3. **Backend Slug Reservation (`backend/app/core/slugs.py`):**
     - Add `"privacy"`, `"terms"`, and `"legal"` to `RESERVED_SLUGS` so no clinic can claim `privacy.gosmartclinic.com`, `terms.gosmartclinic.com`, or `legal.gosmartclinic.com`. This prevents tenant impersonation and eliminates any case-variant fallthrough risk (e.g., `/Privacy` hitting `legacyMatch` with `/i`).
  4. **SEO & Discoverability (`app/sitemap.ts`):**
     - Add `${siteUrl}/privacy` and `${siteUrl}/terms` (`changeFrequency: "yearly"`, `priority: 0.3`) to the apex sitemap entries in `app/sitemap.ts`.
     - Leave staging (`[]`) and clinic subdomain (`[{ url: "${clinicUrl}/" }]`) sitemaps unchanged. `app/robots.ts` already allows `/` on apex without disallowing `/privacy` or `/terms`.

### Files
- Modify: `config/brand.config.ts`
- Modify: `lib/tenant-edge.ts`
- Modify: `backend/app/core/slugs.py`
- Modify: `app/sitemap.ts`
- Modify: `scripts/test_subdomain_middleware.mjs`
- Modify: `scripts/test_subdomain_config_ssot.mjs`
- Modify: `backend/tests/test_slug_lifecycle.py`

### Edge Cases
- **Trailing slashes & duplicate slashes (`/privacy/`, `//terms/`):** `normalizeEdgePathname` normalizes both to `/privacy` and `/terms` before `APEX_KNOWN_PATHS.has(pathname)`, so they resolve as `{ action: "next" }` with zero backend lookup.
- **Query strings on legal routes (`/privacy?ref=oauth`):** `APEX_KNOWN_PATHS` pass-through preserves `${rawPathname}${search}`; subdomain 307 redirects preserve `${search}`.
- **Subdomain visits to legal paths (active & suspended):** Both `apollo.gosmartclinic.com/privacy` and `paused.gosmartclinic.com/terms` return `307` redirect to `https://gosmartclinic.com/privacy` and `https://gosmartclinic.com/terms` respectively; unknown subdomains still return 404 `/tenant-not-found` fail-closed.
- **Staging environment (`staging.gosmartclinic.com/privacy`):** Still receives `X-Robots-Tag: noindex, nofollow` response header and `sitemap.ts` returns `[]`.
- **Empty or whitespace-only contact env vars (`NEXT_PUBLIC_SUPPORT_EMAIL="   "`):** Trimmed before fallback so blank env values never produce empty `mailto:` links; falls back to `support@${brandSlug}.com` / `privacy@${brandSlug}.com`.
- **Local `.env.local` isolation:** Middleware and SSOT tests snapshot, override, and restore all `NEXT_PUBLIC_*` / `TENANT_BASE_DOMAIN` / `NODE_ENV` vars inside `try ... finally`.
- **Case-insensitive slug reservation:** `validate_slug_format("Privacy")`, `"TERMS"`, and `"legal"` are all rejected with a clear reserved-slug reason.

### Planned Test Cases & Methods
| Test Case | Description | Method |
|---|---|---|
| `test_brand_config_derives_contact_emails` | Verify `BRAND_CONFIG.contact.supportEmail` and `privacyEmail` derive from default `"GoSmart Clinic"`, custom `NEXT_PUBLIC_BRAND_NAME`, explicit `NEXT_PUBLIC_SUPPORT_EMAIL` / `NEXT_PUBLIC_PRIVACY_EMAIL`, and recover from whitespace-only env overrides | `unit` |
| `test_apex_privacy_and_terms_bypass_legacy_slug_resolution` | Assert `evaluateEdgeRequest` on apex `/privacy`, `/privacy/`, `/terms`, and `/terms?src=oauth` returns `{ action: "next" }` with **0** calls to `/api/v1/internal/tenant-resolve` | `integration` |
| `test_subdomain_privacy_and_terms_redirect_to_apex` | Assert both active (`apollo.gosmartclinic.com`) and suspended (`paused.gosmartclinic.com`) subdomains redirect `/privacy` and `/terms` via `307` to `https://gosmartclinic.com/privacy` and `/terms` | `integration` |
| `test_sitemap_includes_privacy_and_terms_on_apex_only` | Assert `app/sitemap.ts` includes `${siteUrl}/privacy` and `${siteUrl}/terms` on apex host, omits them on clinic subdomain hosts, and returns `[]` on staging | `mock` |
| `test_backend_slug_validation_rejects_privacy_terms_legal` | Assert `validate_slug_format` in `backend/tests/test_slug_lifecycle.py` rejects `"privacy"`, `"Privacy"`, `"terms"`, `"TERMS"`, and `"legal"` as reserved | `unit` |

---

## Phase 2: Modular Legal Layout & `/privacy` + `/terms` App Router Pages

### Goal & Architectural Choices
- **Goal:** Create clean, authoritative, accessible, and white-label-safe `/privacy` (Privacy Policy) and `/terms` (Terms of Service) Server Component pages suitable for Google OAuth Production Verification and healthcare patient PII / India DPDP Act, 2023 transparency.
- **Architectural Choices:**
  1. **Shared Legal Layout Component (`components/legal/LegalDocumentLayout.tsx`):**
     - Avoids duplicating layout chrome across both pages; keeps each route file concise (~30–40 lines).
     - Composes existing `<Navbar />` (top) and `<Footer />` (bottom) for consistent landing-site navigation, plus a "Back to Home" link (`BRAND_CONFIG.backToHome`).
     - Document header uses `bg-hospital-surface border-b border-hospital-border` with `<Badge>`, `<h1>`, subtitle, `Effective Date` / `Last Updated` dates, and a switcher link to the companion legal page (`/terms` ↔ `/privacy`).
     - Body uses a responsive 2-column layout (`grid-cols-1 lg:grid-cols-12`): sticky desktop Table of Contents (`<nav aria-label="Table of contents">`) linking to section anchors (`#section-id`) + main `<article>` rendering data-driven sections via `.map()` inside `Card` / `bg-hospital-card` containers with `scroll-mt-24` anchor offset (clearing the sticky `Navbar`).
     - Bottom Contact & Grievance Card displays clickable `mailto:` links sourced from `BRAND_CONFIG.contact.privacyEmail` and `BRAND_CONFIG.contact.supportEmail`.
     - Uses exclusively semantic Tailwind tokens (`brand-*`, `hospital-*`, `slate-*`) — zero raw `#hex` colors or off-theme palettes.
  2. **Data-Driven Legal Content Factories (`components/legal/privacyContent.ts` & `components/legal/termsContent.ts`):**
     - Pure TypeScript builder functions accepting `BrandConfig` (or reading `BRAND_CONFIG`) and returning strongly typed `{ title, badge, subtitle, effectiveDate, lastUpdated, sections, companionLink, contactHeading, contactDescription }` so dynamic rebranding propagates everywhere without hardcoded strings.
     - **`privacyContent.ts` (`/privacy`)** covers:
       1. Scope & Data Roles (Platform as Data Processor for clinic patient bookings; Platform as Data Fiduciary for clinic owner & staff accounts; Clinics as Data Fiduciaries for their patients).
       2. Information We Collect (Clinic owner/staff profile & credentials, Google OAuth identity fields `name`/`email`/`profile picture`, patient booking PII — name, phone, optional email, appointment date/time, visit reason/notes — and technical security telemetry).
       3. Google User Data & OAuth Limited Use Disclosure (explicit commitment that Google Sign-In data is used solely for authentication/account provisioning, never sold, never shared for advertising, and handled in compliance with the Google API Services User Data Policy).
       4. How We Use Personal Data (appointment lifecycle & notifications, email verification, multi-tenant clinic portal rendering, rate-limiting & security monitoring).
       5. Data Sharing & Infrastructure Sub-Processors (no sale of personal data; infrastructure categories: cloud hosting, managed PostgreSQL, transactional email delivery, error monitoring).
       6. Data Security & Multi-Tenant Isolation (TLS encryption in transit, encryption at rest, database Row-Level Security / strict clinic tenant isolation, salted password hashing, token-version session revocation, role-based access control).
       7. Data Retention & Deletion (account & booking retention, clinic-controlled medical record obligations, soft/hard deletion, 90-day clinic subdomain redirect hold).
       8. Your Privacy Rights & DPDP Act, 2023 Disclosures (rights to access, correction, erasure, consent withdrawal, and grievance redressal; clear guidance for patients to contact their clinic vs. the platform Privacy/Grievance Officer).
       9. Essential Cookies & Local Storage (authentication cookies/tokens only; no third-party advertising trackers).
       10. Children's Privacy & Policy Updates.
       11. Contact & Grievance Officer (`BRAND_CONFIG.contact.privacyEmail`, `BRAND_CONFIG.contact.supportEmail`, `BRAND_CONFIG.siteUrl`).
     - **`termsContent.ts` (`/terms`)** covers:
       1. Acceptance of Terms & Eligibility.
       2. Description of Platform Services (multi-tenant clinic websites/subdomains, appointment scheduling, staff management, owner portal).
       3. Not Medical Advice & Emergency Disclaimer (software-only platform; medical emergencies must contact local emergency services such as 112 / 911).
       4. Clinic Accounts, Subdomains & Security Responsibilities (email/Google OAuth signup, staff User IDs & code-based password reset, reserved/prohibited subdomains, clinic owner accountability for staff actions and clinical accuracy, 90-day slug rename/redirect policy).
       5. Healthcare & Patient Data Compliance Obligations (clinic responsibility for patient consent, accurate clinical records, and DPDP Act, 2023 compliance).
       6. Acceptable Use Policy (prohibition on scraping, bypassing tenant isolation, credential stuffing, spam, impersonation, or illegal use).
       7. Intellectual Property & Clinic Content License.
       8. Service Availability, Modifications & Suspension/Termination.
       9. Disclaimer of Warranties & Limitation of Liability.
       10. Governing Law, Changes to Terms & Support Contact (`BRAND_CONFIG.contact.supportEmail`).
  3. **Next.js App Router Pages (`app/privacy/page.tsx` & `app/terms/page.tsx`):**
     - Export Next.js `Metadata` with `title: BRAND_CONFIG.formatMetaTitle("Privacy Policy")` / `BRAND_CONFIG.formatMetaTitle("Terms of Service")`, `description`, `alternates: { canonical: "/privacy" }` / `{ canonical: "/terms" }`, `openGraph`, and `robots: { index: true, follow: true }`.
     - Server Components with zero client-only runtime dependencies, ensuring fast static/SSR HTML delivery for Google OAuth verification bots and search engines.
  4. **SSOT Regression Gate Registration:**
     - Register all 5 new files (`app/privacy/page.tsx`, `app/terms/page.tsx`, `components/legal/LegalDocumentLayout.tsx`, `components/legal/privacyContent.ts`, `components/legal/termsContent.ts`) in `SUBDOMAIN_BRAND_SCOPED_FILES` and `SUBDOMAIN_PALETTE_STRICT_FILES` inside `scripts/test_subdomain_config_ssot.mjs`.

### Files
- Create: `components/legal/LegalDocumentLayout.tsx`
- Create: `components/legal/privacyContent.ts`
- Create: `components/legal/termsContent.ts`
- Create: `app/privacy/page.tsx`
- Create: `app/terms/page.tsx`
- Modify: `scripts/test_subdomain_config_ssot.mjs`

### Edge Cases
- **Sticky Navbar anchor overlap:** Section headings use `scroll-mt-24` so clicking any Table of Contents anchor link does not hide the heading behind the sticky `h-16 sm:h-20` `Navbar`.
- **Unique, valid section anchor IDs:** Every section in `privacyContent.ts` and `termsContent.ts` has a unique URL-safe kebab-case `id`, matching TOC `href="#<id>"` 1-to-1.
- **Dynamic rebranding (white-label):** When `BRAND_CONFIG` is overridden (e.g., `"RebrandMed Health"`, `rebrandmedhealth.com`, `privacy@rebrandmedhealth.com`), rendered HTML for both `/privacy` and `/terms` contains zero occurrences of `"GoSmart Clinic"`, `"GoSmartClinic"`, or `"gosmartclinic.com"`.
- **Partial `BRAND_CONFIG` fallback safety:** Guard optional nested `contact` fields (`BRAND_CONFIG.contact?.privacyEmail || \`privacy@\${BRAND_CONFIG.domain}\``) so partial mocks never render `"undefined"` in `mailto:` links.
- **Mobile readability & zero horizontal overflow:** Tables/lists/long emails use `break-words` and responsive padding so 375px viewports have no horizontal scrollbar.

### Planned Test Cases & Methods
| Test Case | Description | Method |
|---|---|---|
| `test_privacy_page_metadata_and_ssr_content` | Render `app/privacy/page.tsx` via `renderToStaticMarkup` and assert `metadata.title`, `metadata.alternates.canonical === "/privacy"`, Google OAuth limited-use disclosure, DPDP Act rights, patient booking PII coverage, and valid TOC anchor parity | `unit` |
| `test_terms_page_metadata_and_ssr_content` | Render `app/terms/page.tsx` via `renderToStaticMarkup` and assert `metadata.title`, `metadata.alternates.canonical === "/terms"`, non-medical-advice/emergency disclaimer, clinic subdomain/security terms, acceptable use, and valid TOC anchor parity | `unit` |
| `test_legal_pages_dynamic_rebrand_ssr_propagation` | Render `/privacy` and `/terms` with a swapped `BRAND_CONFIG` (`RebrandMed Health` / `rebrandmedhealth.com`) and verify brand name, `mailto:` emails, and zero `"GoSmart"` / `"gosmartclinic.com"` leaks | `mock` |
| `test_legal_files_pass_brand_and_palette_ssot_gates` | Verify all 5 new legal files pass `HARDCODED_BRAND_RE`, `HARDCODED_PALETTE_RE`, and `HARDCODED_HEX_RE` in `scripts/test_subdomain_config_ssot.mjs` | `unit` |

---

## Phase 3: Footer, Clinic Portal & Auth Screen Legal Links + Verification Suite

### Goal & Architectural Choices
- **Goal:** Add prominent, crawlable Privacy Policy, Terms of Service, and Support Contact links to the homepage `Footer.tsx` (satisfying Google OAuth Production Verification on `https://gosmartclinic.com`), add apex legal links to the patient booking portal footer (`PublicClinicPortal.tsx`) and doctor auth screen (`EmailAuthForm.tsx`), and wire a dedicated `npm run test:legal` suite into `npm test`.
- **Architectural Choices:**
  1. **Homepage Footer (`components/landing/Footer.tsx`):**
     - Expand the link grid from `md:grid-cols-4` to `md:grid-cols-5` (Brand column `md:col-span-2`, Platform, Clinic Portals, **Legal & Support**).
     - Add the **Legal & Support** column containing:
       - `<Link href="/privacy">Privacy Policy</Link>`
       - `<Link href="/terms">Terms of Service</Link>`
       - `<a href={\`mailto:\${supportEmail}\`}>Support ({supportEmail})</a>` (sourced from `BRAND_CONFIG.contact.supportEmail`).
     - Add compact bottom-bar legal links (`Privacy Policy` · `Terms of Service`) alongside `BRAND_CONFIG.copyright()` so legal links are immediately visible on both desktop and mobile.
     - Register `components/landing/Footer.tsx` in `SUBDOMAIN_BRAND_SCOPED_FILES` and `SUBDOMAIN_PALETTE_STRICT_FILES`.
  2. **Patient Booking Portal Footer (`components/public-booking/PublicClinicPortal.tsx`):**
     - Import `buildApexDomainUrl` from `@/lib/api` and add `Privacy Policy` (`buildApexDomainUrl("/privacy")`) and `Terms of Service` (`buildApexDomainUrl("/terms")`) links inside the existing patient footer (lines 1084–1094) so patients submitting personal/clinical booking details on any `{slug}.gosmartclinic.com` portal can review privacy disclosures directly.
  3. **Doctor Auth Form (`components/auth/EmailAuthForm.tsx`):**
     - Add a concise consent notice below the workspace assurance banner: `By continuing, you agree to our Terms of Service and Privacy Policy` with `<Link href="/terms">` and `<Link href="/privacy">`, using `brand-600` / `brand-700` link tokens.
  4. **Dedicated Legal Regression Suite (`scripts/test_legal_pages.mjs` + `package.json`):**
     - Consolidate SSR, metadata, anchor-integrity, rebrand-propagation, `Footer` link presence, `PublicClinicPortal` footer link presence, `EmailAuthForm` legal link presence, and `sitemap.ts` apex legal entry checks into `scripts/test_legal_pages.mjs`.
     - Add `"test:legal": "node scripts/test_legal_pages.mjs"` to `package.json` and append `&& npm run test:legal` to `"test"` so CI runs it automatically on every `npm test`.
  5. **Full Build & Verification Gate:**
     - Run all repository verification commands: backend `pytest`, `npm test`, `npx tsc --noEmit`, `npm run lint`, and `npm run build` (verifying `/privacy` and `/terms` compile cleanly as App Router routes).

### Files
- Modify: `components/landing/Footer.tsx`
- Modify: `components/public-booking/PublicClinicPortal.tsx`
- Modify: `components/auth/EmailAuthForm.tsx`
- Create: `scripts/test_legal_pages.mjs`
- Modify: `scripts/test_subdomain_config_ssot.mjs`
- Modify: `package.json`

### Edge Cases
- **Google OAuth Verification crawler check on homepage (`/`):** `Footer.tsx` is a Server Component rendered directly in `app/page.tsx` (`<Home />`), so `<a href="/privacy">` and `<a href="/terms">` appear in the initial server-rendered HTML without requiring client-side JS hydration.
- **Clinic subdomain legal link resolution:** In `PublicClinicPortal.tsx`, `buildApexDomainUrl("/privacy")` and `buildApexDomainUrl("/terms")` target the apex domain (`https://gosmartclinic.com/privacy` in prod, `http://localhost:3000/privacy` in dev), and even if a user manually visits `{slug}.gosmartclinic.com/privacy`, Phase 1 Edge Middleware redirects `307` to apex.
- **Existing auth/portal regression suites unbroken:** Verify `scripts/test_subdomain_auth_ui.mjs`, `scripts/test_issue36_doctor_staff_email_shadowing.mjs`, `scripts/test_issue97_staff_reset_phase4.mjs`, `scripts/test_issue99_remove_primary_doctor.mjs`, `scripts/test_issue127_mobile_back_navigation.mjs`, and `scripts/test_public_isr_revalidation.mjs` all remain green after editing `EmailAuthForm.tsx` and `PublicClinicPortal.tsx`.
- **Accessibility & keyboard navigation:** All newly added footer and auth links use visible text labels, semantic `<Link>` / `<a>` elements, and sufficient contrast on both dark (`Footer.tsx` `bg-slate-900`) and light (`PublicClinicPortal.tsx`, `EmailAuthForm.tsx`) backgrounds.

### Planned Test Cases & Methods
| Test Case | Description | Method |
|---|---|---|
| `test_footer_renders_privacy_terms_and_support_mailto` | SSR-render `components/landing/Footer.tsx` and assert `<a href="/privacy">`, `<a href="/terms">`, and `mailto:` support contact link from `BRAND_CONFIG.contact.supportEmail`, with dynamic rebranding and zero hardcoded brand/palette strings | `unit` |
| `test_public_clinic_portal_footer_links_to_apex_legal_pages` | Inspect/render `PublicClinicPortal.tsx` footer and assert it wires `buildApexDomainUrl("/privacy")` and `buildApexDomainUrl("/terms")` alongside the emergency disclaimer | `unit` |
| `test_email_auth_form_links_to_terms_and_privacy` | Inspect `components/auth/EmailAuthForm.tsx` to verify `/terms` and `/privacy` links are rendered in the auth consent notice without breaking existing `test_subdomain_auth_ui.mjs` assertions | `unit` |
| `test_full_verification_gate` | Execute backend `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests`, `npm test` (including `test:legal` & `test:subdomains`), `npx tsc --noEmit`, `npm run lint`, and `npm run build` | `integration` |
| `test_live_http_routes_privacy_terms_and_homepage_footer` | Smoke-test built Next.js server (or `next start` / local E2E check) verifying HTTP `200` on `/`, `/privacy`, `/terms`, presence of `/privacy` and `/terms` hrefs in `/` HTML, and `307` redirect from subdomain `/privacy` to apex | `e2e` |
