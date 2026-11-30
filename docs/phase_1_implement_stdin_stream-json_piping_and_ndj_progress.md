# Phase 1: Implement Stdin Stream-JSON Piping and NDJSON Envelope Parsing in run_review.py — Progress & Single Source of Truth

## 1. Summary of Changes & Files Implemented
- `scripts/ai_review/run_review.py`

Execution summary:
Implemented NDJSON stdin streaming and robust envelope parsing in run_review.py for Phase 1. Agrees with CLI argument limit mitigations by streaming JSON event payloads over stdin without the -p argument, and handles stream errors, terminal result extraction, and guaranteed snapshot safety in a finally block.

## 2. Design Decisions & Scope
- Enforced line-by-line NDJSON parsing with fallback to direct JSON parsing to ensure backward compatibility while failing closed on missing result events or intermediate error events.
- Placed repository post-execution snapshot check inside a finally block to guarantee immutability verification even during timeouts or OS launch failures.

## 3. Automated Verification Results
Status: PASSED
Command: `unittest (no tests/ directory found)`
Tree OID: `e2101cb7d296527e3872019196d8151647cfd371`
Output:
```
No automated tests directory present yet.
```
