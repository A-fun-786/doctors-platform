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
