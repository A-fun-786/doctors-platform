# Implementation Plan: Fix WinError 206 CLI Length Overflow and Pre-Push Base Resolution in AI Code Reviewer

**Risk Level:** `medium` | **Implementation Strategy:** `direct`

Resolves all parts of the two core AI code reviewer issues: (1) eliminating Windows WinError 206 and Linux E2BIG CLI length overflows by migrating agy execution to NDJSON stdin streaming in stream-json mode with robust stream envelope parsing, and (2) fixing base commit resolution in resolve_new_branch_base and collect_pre_push_diff using efficient single-pass boundary resolution, upstream tracking detection, annotated tag peeling, force-push handling, and remote name forwarding.

## Architecture Decisions & Tradeoffs
- **Stream review prompts over NDJSON stdin via agy --input-format stream-json --output-format stream-json instead of CLI argument -p**: Windows CreateProcessW enforces a 32,767-character limit and Linux execve enforces a 131,072-byte MAX_ARG_STRLEN limit. Standard input streaming keeps the process argument list under 300 characters regardless of diff, prompt template, or repository rule size.
- **Use single-pass git rev-list --boundary resolution with count disambiguation instead of looping merge-base across all remote branches**: Looping merge-base and rev-list --count across all remote branches spawns 2 * N subprocesses, degrading pre-push performance on repositories with dozens of branches. Single-pass boundary evaluation identifies candidate branch points immediately in one command.
- **Validate remote SHAs locally and fail closed with exit code 2 on missing objects or unresolvable Git references**: Prevents silent pass-through and crashes with exit 128 when a remote SHA is absent locally or malformed, maintaining the fail-closed security guarantee of the AI review system.

## File Scope
- Modify `scripts/ai_review/run_review.py`
- Modify `.githooks/pre-push`

## Acceptance Criteria
- **AC-1**: invoke_agy sends prompts via stdin using --input-format stream-json --output-format stream-json without -p in command-line arguments, remaining unaffected by prompts exceeding 32,767 characters or 128 KiB. — *Unit test verifying invoke_agy passes stdin payload formatted as JSON event and does not include -p flag in command arguments.* (`python3 -m unittest discover -s scripts/ai_review -p "test_*.py" -v`)
- **AC-2**: parse_agy_envelope and _extract_envelope_from_stdout parse NDJSON streams line-by-line, extract the terminal result event, handle intermediate stream events, and fail closed with ReviewExecutionError on error events, missing result events, or non-zero exits. — *Unit tests verifying valid NDJSON parsing, error event rejection, missing terminal result event rejection, and malformed line handling.* (`python3 -m unittest discover -s scripts/ai_review -p "test_*.py" -v`)
- **AC-3**: resolve_new_branch_base selects the nearest ancestor branch fork point using boundary commits (git rev-list --boundary) and upstream tracking ref (@{upstream}), limiting review scope to the branch's actual commits rather than the entire history against origin/main. — *Integration test creating a parent branch and a child feature branch with one commit, confirming pre-push diff includes only child branch commits.* (`python3 -m unittest discover -s scripts/ai_review -p "test_*.py" -v`)
- **AC-4**: collect_pre_push_diff peels annotated tag objects to commits, skips diff generation for zero-commit branches and tags pointing to already-pushed commits, and detects force-push / non-fast-forward updates to resolve against the nearest base rather than diffing old remote history. — *Test cases for annotated tag pushes, zero-commit branches, and rebased branch pushes verifying exact range specifications and diff contents.* (`python3 -m unittest discover -s scripts/ai_review -p "test_*.py" -v`)
- **AC-5**: .githooks/pre-push captures Git's $1 remote argument and passes --remote-name to run_review.py, and run_review.py accepts --remote-name with secure validation against option injection. — *Verify .githooks/pre-push forwards remote argument to runner, and run_review.py parses --remote-name safely.* (`python3 -m unittest discover -s scripts/ai_review -p "test_*.py" -v`)

## Phase 1: Implement Stdin Stream-JSON Piping and NDJSON Envelope Parsing in run_review.py
**Objective:** Eliminate CLI argument length limits by passing prompts through stdin and parsing NDJSON stream outputs safely.
**Files in scope:** `scripts/ai_review/run_review.py`
**Steps:**
- In invoke_agy(), replace '--output-format', 'json' and '-p', prompt with '--input-format', 'stream-json' and '--output-format', 'stream-json'.
- Construct stdin_payload as json.dumps({'event': 'user', 'message': {'content': prompt}}, ensure_ascii=False) + '\n' and pass via input=stdin_payload.encode('utf-8') to subprocess.run.
- Ensure subprocess.run retains capture_output=True, text=False, and timeout=timeout_seconds + 30 as a hard kill-switch.
- In _extract_envelope_from_stdout(), process raw_stdout by attempting direct JSON parsing first for backwards compatibility, then line-by-line NDJSON parsing.
- In the NDJSON loop, ignore empty lines, parse each line as JSON, extract the event field, record any 'error' event details, and capture the 'result' dictionary from terminal 'result' events.
- Raise ReviewExecutionError if an 'error' event is encountered, if stdout contains events but lacks a terminal 'result' event, or if output is malformed JSON.
- Ensure workspace immutability snapshots (before_snapshot and after_snapshot) execute in invoke_agy() even when exceptions or timeouts occur.
**Edge Cases:**
- Prompt containing multi-byte UTF-8 characters exceeding 128 KiB
- agy emitting intermediate status/progress events before final result event
- agy emitting an error event (e.g., quota or auth failure) in the stream
- agy exiting with code 0 without outputting a result event (fail closed)
- agy process timing out during execution triggering hard kill-switch and immutability check
**Targeted Checks:** `python3 -m unittest discover -s scripts/ai_review -p "test_*.py" -v`
**Completion Conditions:**
- invoke_agy command list contains no -p argument
- Prompts of arbitrary size stream through stdin without raising OS argument length errors
- All stream-json unit tests pass

## Phase 2: Implement Boundary Base Resolution, Tag Peeling, Force-Push, and Remote Name Handling
**Objective:** Resolve correct base commits for new branches, annotated tags, zero-commit branches, and rebased pushes, forwarding remote names from git pre-push hooks.
**Files in scope:** `scripts/ai_review/run_review.py`, `.githooks/pre-push`
**Steps:**
- In run_review.py, add --remote-name argument to parse_args() defaulting to AGY_REMOTE_NAME or 'origin'.
- In resolve_new_branch_base(), peel local_sha with git rev-parse --verify --quiet --end-of-options local_sha^{commit} to handle tag objects and non-commit objects cleanly.
- Implement _remote_exclusion_args() to detect valid remote-tracking refs (e.g. refs/remotes/{remote_name}/) while guarding against path separators and flag characters.
- Use git rev-list --boundary local_commit --not *remote_exclusions to extract boundary commits in a single pass; if boundary lines are empty, return local_commit (0 outgoing commits).
- If local_ref is a branch, check if branch@{upstream} resolves to a valid commit matching a boundary; if so, select its merge-base.
- If multiple boundary commits exist, implement _pick_nearest_base() to select the boundary with the minimum git rev-list --count boundary..local_commit.
- Provide fallback to standard remote references (origin/HEAD, origin/main) and dynamic _empty_tree_sha() when no remote tracking branches exist.
- In collect_pre_push_diff(), validate remote_sha exists locally using _resolve_commit_sha(); if missing, fail closed with clear guidance to run git fetch.
- For non-zero remote_sha, check git merge-base --is-ancestor remote_commit local_commit; if false (rebase/force push), invoke resolve_new_branch_base() instead of diffing remote_sha..local_commit.
- In .githooks/pre-push, capture Git's $1 argument as REMOTE_NAME="${1:-origin}" and append --remote-name "$REMOTE_NAME" to the python runner execution.
**Edge Cases:**
- Annotated tag pointing to a commit or tree/blob
- Zero-commit branch created from an existing remote commit
- Child feature branch branched off another feature branch rather than main
- Force-pushed rebased branch where remote_sha is no longer in the ancestor tree
- Unfetched remote_sha missing from local repository objects
- Remote name or branch name containing leading dashes (flag injection prevention via --end-of-options and --)
**Targeted Checks:** `python3 -m unittest discover -s scripts/ai_review -p "test_*.py" -v`
**Completion Conditions:**
- Pre-push diff of a child branch off a parent feature branch only reviews commits on the child branch
- Annotated tags and zero-commit branch pushes produce empty diffs without errors
- All pre-push base resolution unit and integration tests pass

## Final Regression
- `python3 -m unittest discover -s scripts/ai_review -p "test_*.py" -v`
