# Feature Issues: make plan to move subdomain UI into the exist...

- [RESOLVED] [HIGH] `[feat:make-plan-to-move-subdomain-ui-into:544a74cc]` (Phase 1, resolved in Phase 2): Fixer edit in lib/api.ts:9 (changing export const DEFAULT_CLINIC_LOGO = BRAND_CONFIG.assets.emblem to BRAND_CONFIG?.assets?.emblem || "/emblem-only.png") broke scripts/tests/onboarding/test_onboarding_hardening.mjs:139. Resolved in Phase 2 by updating scripts/tests/onboarding/test_onboarding_hardening.mjs:139-142 to match null-safe BRAND_CONFIG?.assets?.emblem chaining.
- [RESOLVED] [HIGH] `[feat:make-plan-to-move-subdomain-ui-into:e3054969]` (Phase 1, resolved in Phase 2): Observed failing test not reported by QA: npm test. Resolved alongside 544a74cc; npm test (including test:onboarding and test:subdomains) passes.
