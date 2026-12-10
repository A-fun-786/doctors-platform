# AI Code Reviewer Fixes: Audit Issues 2.1 and 2.7

## 1. Plan of Fix

This change resolves the remaining open items from **Issue 2.1** (duplicate `AGENTS.md` prompt injection) and **Issue 2.7** (multi-batch cross-file blindness, unbounded runtime, partial-finding loss, contradictory batch summaries, and prompt metadata bloat) in the `ai_reviewer_audit_report.md` audit:

1. **Eliminate Duplicate `AGENTS.md` Injection (Issue 2.1)**
   - Stop inlining `AGENTS.md` into every batch prompt by default since `agy` natively discovers workspace `AGENTS.md`.
   - Provide an opt-in `--embed-agents-md` flag (`AGY_EMBED_AGENTS_MD=1`) while preserving explicit `agents_md` arguments in `build_review_prompt()` for callers and tests.
2. **Enforce Global Batch & Timeout Caps with Partial-Finding Preservation (Issue 2.7)**
   - Add `--max-batches` / `AGY_MAX_BATCHES` (default `12`) to fail closed (`exit 2`) before invoking `agy` when a diff exceeds the batch cap.
   - Add `--total-timeout` / `AGY_TOTAL_TIMEOUT` (default `600`s) tracked via `time.monotonic()`, bounding each batch's timeout to the remaining global budget.
   - Preserve any findings already collected from completed batches inside `ERROR` reports when a later batch times out or fails.
3. **Coherent Multi-Batch Summaries & Reduced Metadata Bloat (Issue 2.7)**
   - Replace naive `" ".join(batch_summaries)` concatenation with `_summarize_batches()`, which synthesizes verdict/counts and filters contradictory benign boilerplate when blocking findings exist.
   - Omit the redundant `All Reviewable Changed Files` line on single-batch reviews (`batch_total == 1`) and cap `Omitted Binary/Generated Files` display at 25 entries (`+N more`).
4. **Mitigate Multi-Batch Cross-File `testing` Blindness (Issue 2.7)**
   - Pair matching test files (`test_*`, `*_test.*`, `*.test.*`, `*.spec.*`, `tests/`) adjacent to their corresponding source file sections during chunking (`_pair_test_sections()`).
   - Reinforce in `review_prompt.md` not to emit `HIGH` `testing` findings when matching test files appear in `All Reviewable Changed Files` on multi-batch runs.
5. **CI Wiring, Docs, & Unit Tests**
   - Forward `AGY_TOTAL_TIMEOUT` and `AGY_MAX_BATCHES` in `.github/workflows/ai-code-review.yml`, update `docs/AI_CODE_REVIEW.md`, and add unit tests in `scripts/ai_review/test_ai_review.py`.

---

## 2. Implementation Summary

- **`scripts/ai_review/run_review.py`**
  - Added `DEFAULT_MAX_BATCHES = 12`, `DEFAULT_TOTAL_TIMEOUT_SECONDS = 600`, `MAX_METADATA_SKIPPED_FILES = 25`, and `MAX_METADATA_INCLUDED_FILES = 200`.
  - Added `_canonical_test_stem()` and `_pair_test_sections()` in `filter_and_chunk_diff()` to pack matching test diffs adjacent to their source diffs while keeping `included_files` order intact.
  - Updated `build_review_prompt()` and added `_format_file_list()` to omit empty `AGENTS.md` headers, omit redundant `All Reviewable Changed Files` on 1-batch reviews, and cap long file lists.
  - Added `_summarize_batches()`, `_parse_bool_flag()`, `_emit_error_report()`, `--total-timeout`, `--max-batches`, and `--embed-agents-md` in `parse_args()` / `main()`, enforcing `time.monotonic()` deadlines and preserving partial findings on mid-run errors.
- **`scripts/ai_review/review_prompt.md`**
  - Updated Section 3 and the `HIGH` severity rule to prevent false-positive `HIGH` `testing` findings when matching tests appear in `All Reviewable Changed Files` across multi-batch reviews.
- **`.github/workflows/ai-code-review.yml` & `docs/AI_CODE_REVIEW.md`**
  - Wired `AGY_TOTAL_TIMEOUT` and `AGY_MAX_BATCHES` from GitHub repository `vars` and documented `AGY_TOTAL_TIMEOUT`, `AGY_MAX_BATCHES`, and `AGY_EMBED_AGENTS_MD`.
- **`scripts/ai_review/test_ai_review.py`**
  - Added `test_agents_md_not_duplicated_and_metadata_debloated` and `test_max_batches_total_timeout_partial_findings_and_summary_synthesis`.

---

## 3. Verification

- `python3 -m unittest discover -s scripts/ai_review -p "test_*.py" -v` — **36 tests ran and passed (`OK`)**.
- `sh -n .githooks/pre-push` — **passed (`exit 0`)**.
- `sh -n scripts/install-git-hooks.sh` — **passed (`exit 0`)**.
- `python3 -c "import json; json.load(open('scripts/ai_review/review_schema.json'))"` — **passed (`exit 0`)**.
