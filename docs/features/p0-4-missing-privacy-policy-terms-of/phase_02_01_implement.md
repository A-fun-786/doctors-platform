# Phase 2: Modular Legal Layout & `/privacy` + `/terms` App Router Pages

## Execution Plan
1. **Shared Legal Layout (`components/legal/LegalDocumentLayout.tsx`)**: Build a Server Component layout composing `<Navbar />`, `<Footer />`, a `bg-hospital-surface` header with `<Badge>`, `<h1>`, subtitle, Effective/Last Updated dates, a "Back to Home" link, and a companion page switcher (`/privacy` ↔ `/terms`). Render a responsive 2-column grid (`grid-cols-1 lg:grid-cols-12`) with a sticky desktop Table of Contents (`<nav aria-label="Table of contents">`), `scroll-mt-24` anchor offsets, `Card`-wrapped sections (`bg-hospital-card border-hospital-border`), and a bottom Contact & Grievance Card displaying `mailto:` links from `BRAND_CONFIG.contact`.
2. **Data-Driven Legal Content Builders (`components/legal/privacyContent.ts` & `components/legal/termsContent.ts`)**: Author pure TypeScript factories accepting `LegalBrandInput` (defaulting to `BRAND_CONFIG`) and returning structured `LegalDocumentData` for Privacy Policy (10 numbered sections covering data roles, collected info, Google OAuth Limited Use, data usage, sub-processors, multi-tenant RLS isolation, retention/90-day redirects, DPDP Act 2023 rights, essential storage, children's privacy/updates, plus contact card) and Terms of Service (10 numbered sections covering acceptance/eligibility, platform services, non-medical-advice & emergency 112/911 disclaimer, clinic accounts/subdomains/security, healthcare/DPDP compliance, acceptable use, IP/clinic content license, availability/suspension, warranties/liability, governing law/contact).
3. **Next.js App Router Pages (`app/privacy/page.tsx` & `app/terms/page.tsx`)**: Create concise Server Component routes exporting `metadata` (`title`, `description`, `alternates.canonical`, `openGraph`, `robots: { index: true, follow: true }`) and rendering `<LegalDocumentLayout />`.
4. **SSOT Registration & Automated Tests (`scripts/test_subdomain_config_ssot.mjs`)**: Register all 5 new legal files in `SUBDOMAIN_BRAND_SCOPED_FILES` and `SUBDOMAIN_PALETTE_STRICT_FILES`; add SSR, metadata, anchor parity, dynamic rebrand (full & partial mock), and SSOT gate checks.
5. **Verification**: Run `scripts/test_subdomain_config_ssot.mjs`, `npx tsc --noEmit`, `npm run lint`, `npm test`, and `npm run build`.

## Files Created / Modified & Key Design Decisions
- **`components/legal/LegalDocumentLayout.tsx`** (Created):
  - Exports `LegalBrandInput`, `LegalSectionBullet`, `LegalCallout`, `LegalSection`, `LegalContactDetails`, and `LegalDocumentData` interfaces alongside the default `LegalDocumentLayout` Server Component.
  - Uses semantic Tailwind tokens (`brand-*`, `hospital-*`, `slate-*`, plus `amber-*` strictly on the `"warning"` callout) with zero raw `#hex` colors, zero off-theme palettes, and zero hardcoded brand/domain strings.
  - Applies `min-w-0`, `break-words`, and `break-all` on `mailto:` links to prevent horizontal overflow on 375px mobile viewports.
  - Uses `scroll-mt-24` on every `<section>` anchor so TOC navigation clears the sticky `h-16 sm:h-20` `Navbar`.
- **`components/legal/privacyContent.ts`** (Created):
  - Exports shared `buildLegalContact(brand: LegalBrandInput)` helper (with partial-mock fallbacks guarding optional `contact`, `domain`, `siteUrl`, and `backToHome` so `"undefined"` can never render in `mailto:` links) and `getPrivacyDocumentData(brand = BRAND_CONFIG)`.
  - Pure TypeScript with zero React/UI runtime imports so Phase 3 verification scripts can import and validate content directly.
- **`components/legal/termsContent.ts`** (Created):
  - Reuses `buildLegalContact` from `./privacyContent` (avoiding duplicated brand fallback logic) and exports `getTermsDocumentData(brand = BRAND_CONFIG)`.
  - Includes a prominent `"warning"` callout in `#not-medical-advice` instructing users to call local emergency services (`112` / `911`) for medical emergencies.
- **`app/privacy/page.tsx`** (Created) & **`app/terms/page.tsx`** (Created):
  - Concise App Router Server Components (~36 lines each) exporting static `Metadata` with `alternates: { canonical: "/privacy" }` / `"/terms"`, `openGraph`, and `robots: { index: true, follow: true }`.
- **`scripts/test_subdomain_config_ssot.mjs`** (Modified):
  - Registered all 5 new legal files in `SUBDOMAIN_BRAND_SCOPED_FILES` and `SUBDOMAIN_PALETTE_STRICT_FILES`.
  - Updated `loadComponent` to pass `mocks.react || React` into the compiled module wrapper so Next.js automatic-JSX files without explicit `import React` (such as `Footer.tsx`, `app/privacy/page.tsx`, and `app/terms/page.tsx`) can be SSR-rendered directly in Node tests.
  - Added `test_privacy_page_metadata_and_ssr_content`, `test_terms_page_metadata_and_ssr_content`, `test_legal_pages_dynamic_rebrand_ssr_propagation`, and `test_legal_files_pass_brand_and_palette_ssot_gates`.

## Test Execution Log
| Test Case / Suite | Command | Method | Outcome |
|---|---|---|---|
| `test_privacy_page_metadata_and_ssr_content`, `test_terms_page_metadata_and_ssr_content`, `test_legal_pages_dynamic_rebrand_ssr_propagation`, `test_legal_files_pass_brand_and_palette_ssot_gates` (+9 existing config SSOT checks) | `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node scripts/test_subdomain_config_ssot.mjs` (or direct `node`) | `unit` / `mock` | **PASS** (13/13 checks passed) |
| TypeScript Typecheck & ESLint | `npx tsc --noEmit && npm run lint` | `unit` | **PASS** (0 type errors, 0 ESLint warnings/errors) |
| Full Frontend Test Suite (`test:calendar:all`, `test:onboarding`, `test:dashboard`, `test:settings`, `test:staff`, `test:issues`, `test:session-sync`, `test:api-resilience`, `test:public-isr`, `test:subdomains`) | `npm test` (via `$AGY_OBSERVABLE_TEST_SCRIPT` when set) | `integration` / `unit` / `mock` | **PASS** (exit code 0; `test_subdomain_config_ssot.mjs` 13/13, `test_subdomain_middleware.mjs` 13/13, `test_subdomain_auth_ui.mjs` 8/8) |
| Production Next.js Build | `npm run build` | `integration` | **PASS** (exit code 0; `/privacy` and `/terms` compiled and prerendered cleanly as static routes at 128 B / 117 kB First Load JS) |

---

## Run Telemetry & Verification (`p2_implement`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `48ccdba4-ca23-4c96-b71f-b88f0ab027ce`
- **Status:** `success`
- **Duration:** `330.73s`
- **Tokens:** input=144711, output=37477, thinking=17043, cache_read=2241414

### Tool Call Timeline

1. `read_file` (1.27s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/docs/features/p0-4-missing-privacy-policy-terms-of/00_execution_plan.md`
2. `read_file` (1.00s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/docs/features/p0-4-missing-privacy-policy-terms-of/p0-4-missing-privacy-policy-terms-of_summary.md`
3. `read_file` (0.80s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/docs/features/p0-4-missing-privacy-policy-terms-of/issues.md`
4. `run_command` (0.14s) — `wc -l config/brand.config.ts components/ui/Card.tsx components/ui/Badge.tsx components/landing/Navbar.tsx components/landing/Footer.tsx scripts/test_subdomain_config_ssot.mjs`
5. `read_file` (1.84s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/config/brand.config.ts`
6. `read_file` (1.63s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/components/ui/Card.tsx`
7. `read_file` (1.40s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/components/ui/Badge.tsx`
8. `read_file` (1.18s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/components/landing/Navbar.tsx`
9. `read_file` (0.96s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/components/landing/Footer.tsx`
10. `run_command` (0.63s) — `rg -n "SUBDOMAIN_BRAND_SCOPED_FILES|SUBDOMAIN_PALETTE_STRICT_FILES|HARDCODED_BRAND_RE|HARDCODED_PALETTE_RE|HARDCODED_HEX_RE|test\(" scripts/test_subdomain_config_ssot.mjs`
11. `run_command` (0.36s) — `grep -nE "SUBDOMAIN_BRAND_SCOPED_FILES|SUBDOMAIN_PALETTE_STRICT_FILES|HARDCODED_BRAND_RE|HARDCODED_PALETTE_RE|HARDCODED_HEX_RE|test\(" scripts/test_subdomain_config_ssot.mjs`
12. `read_file` (1.81s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/scripts/test_subdomain_config_ssot.mjs`
13. `read_file` (1.60s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/package.json`
14. `read_file` (1.48s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/tailwind.config.ts`
15. `read_file` (1.25s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/app/layout.tsx`
16. `read_file` (0.52s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/scripts/test_subdomain_config_ssot.mjs`
17. `read_file` (0.33s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/scripts/test_subdomain_config_ssot.mjs`
18. `read_file` (0.35s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/components/brand/BrandLogo.tsx`
19. `read_file` (0.35s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/app/page.tsx`
20. `read_file` (0.34s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/app/globals.css`
21. `run_command` (0.30s) — `wc -l lib/seo.ts`
22. `read_file` (0.27s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/lib/seo.ts`
23. `run_command` (0.64s) — `git status && git log -n 3 --oneline`
24. `run_command` (0.64s) — `git show --stat e47f3ad`
25. `read_file` (0.94s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/docs/features/p0-4-missing-privacy-policy-terms-of/testing.md`
26. `read_file` (0.71s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/docs/features/p0-4-missing-privacy-policy-terms-of/phase_01_01_implement.md`
27. `run_command` (1.30s) — `ls -la components/ui components/legal 2>&1 || true`
28. `read_file` (1.04s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/app/sitemap.ts`
29. `read_file` (0.28s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/components/ui/StatusBanner.tsx`
30. `read_file` (0.69s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/app/tenant-not-found/page.tsx`
31. `read_file` (0.58s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/app/apex-dashboard-not-found/page.tsx`
32. `run_command` (1.16s) — `ls -la .eslint* tsconfig.json next.config.* 2>&1 || true`
33. `read_file` (1.34s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/.eslintrc.json`
34. `read_file` (0.01s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/tsconfig.json`
35. `read_file` (0.24s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/lib/utils.ts`
36. `read_file` (0.58s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/components/portal/portalConfig.ts`
37. `update_steps` (32.91s) — ``
38. `write_file` (22.60s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/components/legal/LegalDocumentLayout.tsx`
39. `write_file` (10.28s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/components/legal/privacyContent.ts`
40. `write_file` (0.73s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/components/legal/termsContent.ts`
41. `update_steps` (4.27s) — ``
42. `edit_file` (2.91s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/components/legal/privacyContent.ts`
43. `edit_file` (0.51s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/components/legal/termsContent.ts`
44. `write_file` (0.51s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/app/privacy/page.tsx`
45. `write_file` (0.51s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/app/terms/page.tsx`
46. `update_steps` (9.77s) — ``
47. `edit_file` (0.60s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/scripts/test_subdomain_config_ssot.mjs`
48. `run_command` (2.42s) — `if [ -n "$AGY_OBSERVABLE_TEST_SCRIPT" ]; then python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node scripts/test_subdomain_config_ssot.mjs; else node scripts/test_subdomain_config_ssot.mjs; fi`
49. `edit_file` (0.90s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/scripts/test_subdomain_config_ssot.mjs`
50. `run_command` (1.82s) — `if [ -n "$AGY_OBSERVABLE_TEST_SCRIPT" ]; then python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node scripts/test_subdomain_config_ssot.mjs; else node scripts/test_subdomain_config_ssot.mjs; fi`
51. `edit_file` (0.88s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/scripts/test_subdomain_config_ssot.mjs`
52. `run_command` (2.19s) — `if [ -n "$AGY_OBSERVABLE_TEST_SCRIPT" ]; then python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node scripts/test_subdomain_config_ssot.mjs; else node scripts/test_subdomain_config_ssot.mjs; fi`
53. `update_steps` (0.70s) — ``
54. `run_command` (6.09s) — `npx tsc --noEmit && npm run lint`
55. `run_command` (13.57s) — `if [ -n "$AGY_OBSERVABLE_TEST_SCRIPT" ]; then python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- npm test; else npm test; fi`
56. `read_file` (0.62s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/next.config.mjs`
57. `run_command` (22.51s) — `npm run build`
58. `write_file` (3.42s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/docs/features/p0-4-missing-privacy-policy-terms-of/phase_02_01_implement.md`
59. `edit_file` (0.67s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/docs/features/p0-4-missing-privacy-policy-terms-of/p0-4-missing-privacy-policy-terms-of_summary.md`
60. `run_command` (0.87s) — `git status`
61. `update_steps` (0.74s) — ``

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `node scripts/test_subdomain_config_ssot.mjs` |  | `unit` | `failed` | 1.555 | - |
| `node scripts/test_subdomain_config_ssot.mjs` |  | `unit` | `failed` | 1.115 | - |
| `node scripts/test_subdomain_config_ssot.mjs` |  | `unit` | `passed` | 1.518 | - |
| `npm test` |  | `integration` | `passed` | 12.626 | SLOW |

### Git Diff Stat

```text
...p0-4-missing-privacy-policy-terms-of_summary.md |  11 ++
 scripts/test_subdomain_config_ssot.mjs             | 192 ++++++++++++++++++++-
 2 files changed, 201 insertions(+), 2 deletions(-)
```
