# Feature Issues: make plan to move subdomain UI into the exist...

- [RESOLVED] [HIGH] `[feat:make-plan-to-move-subdomain-ui-into:544a74cc]` (Phase 1): Fixer edit in lib/api.ts:9 (changing export const DEFAULT_CLINIC_LOGO = BRAND_CONFIG.assets.emblem to BRAND_CONFIG?.assets?.emblem || "/emblem-only.png") broke scripts/tests/onboarding/test_onboarding_hardening.mjs:139 (assert.ok(apiTs.includes("export const DEFAULT_CLINIC_LOGO = BRAND_CONFIG.assets.emblem"))), causing npm test (test:onboarding, 20/21) to fail with exit code 1.
- [RESOLVED] [HIGH] `[feat:make-plan-to-move-subdomain-ui-into:e3054969]` (Phase 1): Observed failing test not reported by QA: npm test
