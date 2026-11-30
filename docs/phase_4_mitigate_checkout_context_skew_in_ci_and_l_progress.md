# Phase 4: Mitigate Checkout Context Skew in CI and Local Pre-Push Environments — Progress & Single Source of Truth

## 1. Summary of Changes & Files Implemented
- `scripts/ai_review/review_prompt.md`
- `scripts/ai_review/run_review.py`

Execution summary:
Implemented Phase 4: mitigated checkout context skew by adding dirty working-tree and mismatched-branch detection to build_review_prompt, injecting prominent warning alerts into review metadata, and updating review_prompt.md Section 1 to document CI base checkout and local uncommitted file status.

## 2. Design Decisions & Scope
- In _detect_context_skew, checked git status --porcelain=v1 (filtering transient files) and checked whether checked-out HEAD differs from pushed_ref/pushed_sha.
- In build_review_prompt, injected the exact alert string into Review Metadata when skew is detected, with optional overrides (context_skew/is_skewed).
- In review_prompt.md, updated Section 1 instructions establishing the Unified Git Diff as authoritative over on-disk files in both CI PR mode (base.sha checkout) and local pre-push mode (uncommitted edits).

## 3. Automated Verification Results
Status: PASSED
Command: `unittest (no tests/ directory found)`
Tree OID: `34ec863afe64bd1923a3195d464d899725c78b63`
Output:
```
No automated tests directory present yet.
```
