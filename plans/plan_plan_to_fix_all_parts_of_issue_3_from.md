# Fix All Medium-Severity Parser, Chunking, Snapshot, and Context-Skew Edge Cases in AI Reviewer

**Risk Level:** `medium` | **Implementation Strategy:** `phasewise`

Comprehensive architectural implementation plan to resolve all five sub-issues of Issue 3 (MEDIUM) from the AI Reviewer audit report. This hardens diff path parsing for mixed quoting and non-git diffs, preserves hunk context and character boundaries in oversized section chunking, eliminates workspace snapshot blindspots and false-positive editor blocks, mitigates checkout context skew between CI and local pre-push environments, and safeguards stream-json NDJSON transport and nearest-base Git resolution against CLI edge cases and subprocess performance traps.

## Architecture Decisions & Tradeoffs
- **Lossless Hunk Chunking with Preserved Sub-Hunk Headers**: When large hunks (such as lockfiles or long source files) are partitioned across max_chars boundaries, pieces 2..N must retain hunk headers with adjusted line offsets or contextual @@ markers rather than dropping them, preventing reviewer line-number disorientation and hallucinations.
- **Layered Workspace Snapshotting with Transient Editor Filtering**: Hashing HEAD, .git/config, and .git/hooks detects unauthorized Git hook tampering, while streaming 64KB file reads prevents OOM on large untracked files. Filtering transient IDE files (.vscode/, .idea/, *.swp) prevents false-positive safety violations during local pre-push execution while maintaining zero-tolerance fail-closed immutability in CI.
- **Prompt-Level and Metadata-Level Workspace Skew Warning System**: Because CI PR workflows intentionally checkout base.sha and local pre-push hooks may be invoked with uncommitted changes or on mismatched branches, injecting explicit skew alerts into review metadata and rubric documentation ensures the LLM relies solely on the Unified Git Diff as ground truth.
- **Tolerant NDJSON Stream Parser with Fail-Closed Terminal Result Validation**: Ignoring non-JSON startup noise or deprecation warnings on stdout allows agy execution to succeed across environments while strictly requiring a terminal result event and surfacing actionable upgrade messages if stream-json flags are unrecognized.

## File Scope
- Modify `scripts/ai_review/run_review.py`
- Modify `scripts/ai_review/review_prompt.md`
- Modify `.githooks/pre-push`

## Acceptance Criteria
- **AC-1**: Diff path parsing correctly extracts paths with mixed quoting, embedded spaces, copy operations, and separates multi-file non-git diff sections without dropping subsequent code files. — *Execute targeted unit tests verifying mixed quoting (a quoted / b unquoted with spaces and vice versa), copy from/to headers, timestamp stripping after quotes, and multi-file non-git diff attribution.* (`python3 -m unittest scripts/ai_review/test_ai_review.py -k test_diff_path_parsing`)
- **AC-2**: Oversized diff section splitting strictly bounds all pieces within max_chars without dropping diff lines, retains hunk headers on split hunks, and avoids buffer overflow on single long lines. — *Run unit test verifying that split pieces never exceed max_chars, every piece of an oversized hunk contains a valid @@ hunk header, and minified lines longer than max_chars are cleanly segmented.* (`python3 -m unittest scripts/ai_review/test_ai_review.py -k test_oversized`)
- **AC-3**: Workspace snapshotting detects mutations to HEAD, .git/config, and .git/hooks, streams untracked files safely without OOM or symlink traversal, handles locked Windows files gracefully, evaluates safety checks before handling timeout errors, and ignores transient IDE editor files in pre-push. — *Run unit test verifying detection of rogue commits and hook mutations, streaming read of untracked files, safety violation precedence over timeouts, and absence of false-positive blocks from transient editor files.* (`python3 -m unittest scripts/ai_review/test_ai_review.py -k test_snapshot`)
- **AC-4**: Review prompt metadata and rubric explicitly warn the AI reviewer when the local workspace is dirty or branch-skewed, and clearly document that in CI PR mode newly added files exist only in the diff. — *Inspect generated review prompts in pre-push mode with simulated dirty working directory and mismatched branch ref to confirm the presence of skew alerts, and verify rubric guidance in review_prompt.md.* (`python3 -m unittest scripts/ai_review/test_ai_review.py -k test_workspace_skew`)
- **AC-5**: Stream-json envelope parsing ignores non-JSON startup warnings while requiring a terminal result event, provides actionable upgrade errors when agy lacks stream-json flags, and nearest-base resolution uses a single boundary pass without N-branch subprocess iteration. — *Run unit tests checking stdout with prelude warning lines, missing result events, unknown flag error handling, peeled commit resolution for annotated tags, and single-pass boundary ref exclusion.* (`python3 -m unittest scripts/ai_review/test_ai_review.py -k test_stream_json`)

## Phase 1: Harden Diff Path Parser and Non-Git Multi-File Section Splitting
**Objective:** Resolve Issue 3.1 by supporting all mixed-quoting variations, embedded spaces, copy operations, and multi-file unified diff partitioning in scripts/ai_review/run_review.py.
**Files in scope:** `scripts/ai_review/run_review.py`
**Steps:**
- In scripts/ai_review/run_review.py:_clean_header_path, strip trailing timestamps and tabs from unified diff headers (--- and +++) even when the path is wrapped in quotes or C-escaped.
- In _parse_diff_git_header, support asymmetric quoting where a_path is quoted and b_path is unquoted with multiple embedded spaces, and where a_path is unquoted and b_path is C-quoted with embedded escaped quotes.
- In extract_diff_paths, ensure copy from <path> and copy to <path> lines are parsed alongside rename headers.
- In split_diff_into_sections, enhance non-git unified diff parsing so that each --- / +++ / @@ file boundary creates an independent section, preventing trailing code files from being subsumed into an earlier skipped binary section.
**Edge Cases:**
- Header with unquoted path containing spaces followed by quoted path: diff --git a/path with spaces.py "b/new path.py"
- Unified diff header with tab and timestamp after quoted filename: --- "a/my file.py"	2026-11-30 12:00:00
- Multi-file patch where the first file is a skipped asset (logo.png) followed by a code file (auth.py)
**Targeted Checks:** `python3 -m unittest scripts/ai_review/test_ai_review.py -k test_diff_path_parsing`
**Completion Conditions:**
- _parse_diff_git_header and extract_diff_paths correctly resolve all combinations of quotes, spaces, and copy headers.
- split_diff_into_sections partitions multi-file non-git diffs into discrete sections without loss.

## Phase 2: Lossless Oversized Section Chunking and Hunk Line Context Preservation
**Objective:** Resolve Issue 3.2 by preserving hunk headers across split hunk pieces, strictly enforcing max_chars on long lines, and eliminating lossy diff truncation.
**Files in scope:** `scripts/ai_review/run_review.py`
**Steps:**
- In scripts/ai_review/run_review.py:_split_oversized_section, when an oversized hunk is split into multiple pieces, ensure piece 2..N retain the @@ hunk header or an adjusted sub-hunk header so line numbers remain contextually grounded.
- In _chunk_long_line, ensure that if the prefix length is greater than or equal to max_chars, the prefix is truncated or omitted so the returned chunk string length is strictly <= max_chars.
- Remove any lower-bound clamping that forces chunk sizes above max_chars (e.g., budget = max(512, ...)), ensuring that arbitrary max_chars values down to 1 are strictly respected.
- In hunkless oversized sections, perform lossless line-bounded or character-bounded chunking across pieces without slicing truncation (remove section[:max_chars]).
**Edge Cases:**
- A single minified line exceeding max_chars (e.g. 100KB line with max_chars=80,000)
- Oversized hunk split across 4 pieces where every piece must have a valid @@ header
- Extremely constrained max_chars (< 100 characters) where prefix exceeds budget
**Targeted Checks:** `python3 -m unittest scripts/ai_review/test_ai_review.py -k test_oversized`
**Completion Conditions:**
- No chunk emitted by _split_oversized_section or filter_and_chunk_diff exceeds max_chars.
- All pieces of a split hunk contain valid @@ header markers.
- Diff content is completely preserved across chunks without silent truncation.

## Phase 3: Harden Workspace Snapshot Immutability and Eliminate OOM and False-Positive Blocks
**Objective:** Resolve Issue 3.3 by expanding cryptographic snapshots to Git internal configs/hooks, streaming untracked files safely, and filtering transient IDE files in local pre-push mode.
**Files in scope:** `scripts/ai_review/run_review.py`
**Steps:**
- In scripts/ai_review/run_review.py:snapshot_workspace, include .git/config and the contents of .git/hooks/ in the snapshot hash to detect stealth hook and configuration tampering.
- In _hash_path_bytes, verify target is a regular file before opening; skip special devices, named pipes, and sockets (stat.S_ISFIFO, stat.S_ISSOCK) and catch PermissionError on locked Windows files by recording file presence and size instead of aborting.
- Stream file reads in 64KB chunks to eliminate out-of-memory errors on large untracked files.
- In _is_transient_snapshot_path, filter out transient editor and IDE auto-save artifacts (.vscode/, .idea/, *.swp, *~, .history/) so that saving a file during a long-running review in local pre-push mode does not trigger a false-positive safety violation.
- Ensure the workspace integrity comparison (before_snapshot != after_snapshot) executes before processing any subprocess.TimeoutExpired exception so that timeouts cannot mask unauthorized workspace writes.
**Edge Cases:**
- Modifying .git/config or adding an untracked script to .git/hooks/ triggers SAFETY VIOLATION
- Large untracked multi-megabyte file hashed via 64KB buffer without excessive memory allocation
- Transient IDE file saved during review does not alter snapshot in pre-push mode
- Execution timeout occurring after workspace write fails closed as SAFETY VIOLATION rather than plain timeout
**Targeted Checks:** `python3 -m unittest scripts/ai_review/test_ai_review.py -k test_snapshot`
**Completion Conditions:**
- snapshot_workspace hashes HEAD, git status -z, git diff --raw, .git/config, and .git/hooks/.
- Transient editor files are ignored by snapshot comparison.
- Timeout handling verifies workspace snapshot before raising timeout error.

## Phase 4: Mitigate Checkout Context Skew in CI and Local Pre-Push Environments
**Objective:** Resolve Issue 3.4 by detecting workspace context skew and alerting the AI reviewer via review prompt metadata and updated rubric instructions.
**Files in scope:** `scripts/ai_review/run_review.py`, `scripts/ai_review/review_prompt.md`
**Steps:**
- In scripts/ai_review/run_review.py:build_review_prompt, add detection for local pre-push context skew: check if repo_root has uncommitted modifications or if current checked-out HEAD differs from the ref being pushed.
- If context skew is detected, inject a prominent alert section into the prompt metadata: 'ALERT — Local Workspace State Differs from Outgoing Commit: Working tree is dirty or HEAD differs from the pushed ref. Inspect the Unified Git Diff directly and do not rely on local file contents.'
- In scripts/ai_review/review_prompt.md, update the instructions in Section 1 ('Understand the change') to clearly state that in CI pull request mode, the workspace is checked out at base.sha (newly added files exist only in the diff, and modified files reflect base code), and in local pre-push mode, uncommitted edits may be present on disk, establishing the Unified Git Diff as the authoritative ground truth.
**Edge Cases:**
- Local git push performed while working directory has unstaged edits
- Local git push targeting branch B while branch A is checked out
- CI PR review where new files are added that do not exist on disk at base.sha
**Targeted Checks:** `python3 -m unittest scripts/ai_review/test_ai_review.py -k test_workspace_skew`
**Completion Conditions:**
- build_review_prompt injects context skew warning when local working tree is dirty or branch is mismatched.
- review_prompt.md explicitly instructs the model regarding CI base checkout and local uncommitted file status.

## Phase 5: Stream-JSON Transport Resilience and Fast Boundary-Based Base Resolution
**Objective:** Resolve Issue 3.5 by tolerating non-JSON startup noise, requiring terminal result events, providing actionable upgrade errors, and avoiding N-branch subprocess iteration in base resolution.
**Files in scope:** `scripts/ai_review/run_review.py`, `.githooks/pre-push`
**Steps:**
- In scripts/ai_review/run_review.py:_extract_envelope_from_stdout, gracefully skip non-JSON startup warnings or logging lines that precede NDJSON event lines instead of crashing with JSONDecodeError.
- Ensure parse_agy_envelope fails closed with ReviewExecutionError if valid stream events were parsed but no terminal event of type 'result' was found.
- In invoke_agy / parse_agy_envelope, detect if agy exited with an error indicating unknown flags '--input-format' or '--output-format', and raise a ReviewExecutionError with an actionable message prompting the developer to update agy via curl -fsSL https://antigravity.google/cli/install.sh | bash.
- In resolve_new_branch_base, peel local_sha via rev-parse --verify --quiet --end-of-options <sha>^{commit} so annotated tags resolve to commit objects.
- In resolve_new_branch_base and _remote_exclusion_args, execute a single git rev-list --boundary <commit> --not --remotes=<remote> query to discover boundary commits in one subprocess call, only invoking _pick_nearest_base if multiple boundary commits exist.
- In .githooks/pre-push, pass the remote name ($1) to run_review.py via --remote-name "$1" so push hooks targeting non-origin remotes resolve boundaries against the correct remote tracking refs.
**Edge Cases:**
- agy CLI prints deprecation warning line before NDJSON stream lines
- agy CLI exits 0 without emitting a result event
- Legacy agy CLI fails with unrecognized option --input-format
- Pushing annotated release tag pointing to tag object rather than commit object
- Repository with 100+ remote branches resolves nearest base in single git rev-list call
**Targeted Checks:** `python3 -m unittest scripts/ai_review/test_ai_review.py -k test_stream_json`, `python3 -m unittest scripts/ai_review/test_ai_review.py -k test_nearest_parent`
**Completion Conditions:**
- _extract_envelope_from_stdout extracts result events even with leading non-JSON lines.
- Actionable error is raised if agy does not support stream-json.
- resolve_new_branch_base resolves boundary base commits using a single Git boundary pass and respects forwarded remote name.

## Final Regression
- `python3 -m unittest discover -s scripts/ai_review -p "test_*.py" -v`
- `sh -n .githooks/pre-push`
- `sh -n scripts/install-git-hooks.sh`
- `python3 -c "import json; json.load(open('scripts/ai_review/review_schema.json'))"`
