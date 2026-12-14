# P0-4. Missing Privacy Policy & Terms of Service Pages

Approved plan: `docs/features/p0-4-missing-privacy-policy-terms-of/00_execution_plan.md`

## Phase 1: Brand Contact SSOT, Edge Routing, Slug Reservation & SEO
- **`config/brand.config.ts` (`BRAND_CONFIG.contact`)**:
  - `BRAND_CONFIG.contact.supportEmail`: `(process.env.NEXT_PUBLIC_SUPPORT_EMAIL || "").trim() || \`support@\${brandSlug}.com\`` (default: `"support@gosmartclinic.com"`).
  - `BRAND_CONFIG.contact.privacyEmail`: `(process.env.NEXT_PUBLIC_PRIVACY_EMAIL || "").trim() || \`privacy@\${brandSlug}.com\`` (default: `"privacy@gosmartclinic.com"`).
  - Phase 2 partial-mock safety note: when rendering components against partial `BRAND_CONFIG` test mocks that omit `contact`, guard reads with `BRAND_CONFIG.contact?.privacyEmail || \`privacy@\${BRAND_CONFIG.domain}\`` and `BRAND_CONFIG.contact?.supportEmail || \`support@\${BRAND_CONFIG.domain}\``.
- **`lib/tenant-edge.ts` (Edge Routing)**:
  - `APEX_KNOWN_PATHS` includes `"/privacy"` and `"/terms"`, matched case-insensitively via `collapsedPathLower` (`pathname.toLowerCase()`), so apex requests (including `/Privacy` or `/TERMS`) bypass `legacyMatch` / `resolveEdgeTenant`.
  - Clinic subdomains (`classification.kind === "subdomain"`), both `active` and `suspended`, `307`-redirect `/privacy` and `/terms` (matched case-insensitively via `collapsedPathLower`) to canonical `${apexOrigin}${collapsedPathLower}${search}`; unknown subdomains still `404` `/tenant-not-found`.
- **`backend/app/core/slugs.py` (`RESERVED_SLUGS`)**:
  - Reserves `"privacy"`, `"terms"`, and `"legal"` case-insensitively in `validate_slug_format`.
- **`app/sitemap.ts`**:
  - Apex sitemap emits `${siteUrl}/privacy` and `${siteUrl}/terms` (`changeFrequency: "yearly"`, `priority: 0.3`). Subdomain (`/` only) and staging (`[]`) sitemaps are unchanged.

## Phase 2: Modular Legal Layout & `/privacy` + `/terms` App Router Pages
- **`components/legal/LegalDocumentLayout.tsx`**:
  - Server Component layout wrapping `<Navbar />`, `<header>` (`bg-hospital-surface border-b border-hospital-border`), sticky desktop Table of Contents (`<nav aria-label="Table of contents">`), `<article>` with `scroll-mt-24` `Card` sections, bottom Contact & Grievance Card (`mailto:` links from `document.contact`), and `<Footer />`.
  - Exports types `LegalBrandInput`, `LegalSectionBullet`, `LegalCallout`, `LegalSection`, `LegalContactDetails`, `LegalDocumentData`.
- **`components/legal/privacyContent.ts` & `components/legal/termsContent.ts`**:
  - Pure TS builders (`getPrivacyDocumentData(brand = BRAND_CONFIG)` and `getTermsDocumentData(brand = BRAND_CONFIG)`) plus shared `buildLegalContact(brand)` (exported from `privacyContent.ts`), guarding partial `BRAND_CONFIG` mocks so `privacyEmail`/`supportEmail` fall back cleanly without `"undefined"`.
  - `/privacy` includes Google API Services User Data Policy Limited Use disclosure, patient booking PII scope, multi-tenant RLS isolation, 90-day subdomain redirect retention, and DPDP Act 2023 rights; `/terms` includes emergency disclaimer (`112`/`911`), subdomain/staff security obligations, and acceptable use.
- **`app/privacy/page.tsx` & `app/terms/page.tsx`**:
  - Static App Router Server Components exporting `metadata` (`title`, `description`, `alternates.canonical`, `openGraph`, `robots: { index: true, follow: true }`) and rendering `<LegalDocumentLayout />`.
  - Phase 3 note: All 5 legal files are registered in `SUBDOMAIN_BRAND_SCOPED_FILES` and `SUBDOMAIN_PALETTE_STRICT_FILES` in `scripts/test_subdomain_config_ssot.mjs`; `loadComponent` there passes `mocks.react || React` so `Footer.tsx` and App Router pages without `import React` can be SSR-tested directly in `scripts/test_legal_pages.mjs`.

## Phase 3: Footer, Clinic Portal & Auth Screen Legal Links + Verification Suite
- **`components/landing/Footer.tsx`**:
  - Server Component footer rendered on `/` and legal pages; uses a `md:grid-cols-5` grid with a **Legal & Support** column (`<Link href="/privacy">`, `<Link href="/terms">`, `<a href="mailto:${supportEmail}">`) and compact bottom-bar `<nav aria-label="Footer legal links">`.
  - Safely guards `BRAND_CONFIG.contact?.supportEmail` with `support@${domain}` fallback for partial test mocks; registered in `SUBDOMAIN_BRAND_SCOPED_FILES` and `SUBDOMAIN_PALETTE_STRICT_FILES`.
- **`components/public-booking/PublicClinicPortal.tsx`**:
  - Patient portal footer links to canonical apex legal routes via `buildApexDomainUrl("/privacy")` and `buildApexDomainUrl("/terms")` alongside the emergency disclaimer.
- **`components/auth/EmailAuthForm.tsx`**:
  - Renders `By continuing, you agree to our Terms of Service and Privacy Policy` (`<Link href="/terms">` and `<Link href="/privacy">`) below the workspace assurance banner in both `login` and `register` modes.
- **`scripts/test_legal_pages.mjs` & `package.json`**:
  - Exposes `npm run test:legal` (appended to `npm test`) validating legal page SSR/metadata/TOC anchor parity, dynamic rebranding, `Footer`, `PublicClinicPortal`, `EmailAuthForm`, `app/sitemap.ts`, and SSOT brand/palette gates with full `process.env` isolation.
