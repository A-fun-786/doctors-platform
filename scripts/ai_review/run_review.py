#!/usr/bin/env python3
"""
Lean fail-closed AI Code Review runner powered by Antigravity CLI (`agy`).

Shared by:
  - Local Git pre-push hook (.githooks/pre-push)
  - GitHub Actions PR workflow (.github/workflows/ai-code-review.yml)

Delegates commit inspection, triage, and subagent fan-out to `agy` via read-only
`git` commands. Keeps deterministic range resolution, workspace immutability,
schema validation, and exit-code gating here.

Exit codes:
  0 - PASS (no CRITICAL or HIGH findings, or no outgoing changes)
  1 - BLOCK (one or more CRITICAL or HIGH findings detected)
  2 - FAIL CLOSED (execution, auth, timeout, malformed output, or safety error)
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import random
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

ZERO_SHA_RE = re.compile(r"^0{40}(?:0{24})?$")
HEX_SHA_RE = re.compile(r"^[0-9a-fA-F]{40}(?:[0-9a-fA-F]{24})?$")
EMPTY_TREE_SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"

ALLOWED_SEVERITIES = ("CRITICAL", "HIGH", "MEDIUM", "LOW")
BLOCKING_SEVERITIES = frozenset({"CRITICAL", "HIGH"})
ALLOWED_CATEGORIES = frozenset(
    {
        "security",
        "auth_rbac",
        "bug_edge_case",
        "architecture",
        "naming",
        "api_database",
        "regression",
        "testing",
        "agents_md",
        "plan",
    }
)
REQUIRED_FINDING_FIELDS = ("severity", "category", "file", "line", "explanation", "suggested_fix")
DEFAULT_TIMEOUT_SECONDS = 300
MAX_RETRY_TIMEOUT_SECONDS = 600
MAX_REVIEW_ATTEMPTS = 3
DEFAULT_EFFORT = "medium"
MAX_LOG_STAT_CHARS = 4000
COMMENT_MARKER = "<!-- agy-ai-code-review -->"
REVIEW_SESSION_SETTINGS: dict[str, Any] = {
    "permissions": {
        "allow": [
            "read_file",
            "view_file",
            "grep_search",
            "find_by_name",
            "list_dir",
            "run_command(git *)",
            "invoke_subagent",
            "send_message",
            "manage_subagents",
            "finish",
        ]
    }
}
TRANSIENT_DIRS = frozenset({"__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".next"})
TRANSIENT_FILENAMES = frozenset({".DS_Store", "Thumbs.db"})
TRANSIENT_SUFFIXES = (".swp", ".swo", ".tmp", "~")
_NON_RETRYABLE_PATTERNS = (
    "401",
    "403",
    "unauthorized",
    "forbidden",
    "not logged in",
    "authentication",
    "invalid api key",
    "unknown flag",
    "unknown option",
    "invalid argument",
)
_TIMEOUT_PATTERNS = ("print_timeout", "deadline_exceeded", "timed out")
_TRANSIENT_PATTERNS = (
    "429",
    "502",
    "503",
    "504",
    "rate limit",
    "overloaded",
    "unavailable",
    "resource_exhausted",
    "connection reset",
    "econnreset",
    "etimedout",
    "temporary",
    "try again",
)


class ReviewExecutionError(RuntimeError):
    """Raised on any execution, auth, timeout, schema, or safety violation."""


class _RetryableReviewError(ReviewExecutionError):
    """Transient or recoverable review error eligible for bounded retry."""

    def __init__(self, message: str, kind: str = "transient") -> None:
        super().__init__(message)
        self.kind = kind


class _EmptyEnvelopeError(_RetryableReviewError):
    """Raised when agy exits SUCCESS without structured_output or response."""

    def __init__(self, message: str) -> None:
        super().__init__(message, kind="empty")


def _configure_utf8_streams() -> None:
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if callable(reconfigure):
            try:
                reconfigure(encoding="utf-8", errors="replace")
            except (OSError, ValueError):
                pass


def run_git(args: list[str], cwd: Path, check: bool = True) -> subprocess.CompletedProcess[str]:
    raw = subprocess.run(["git", *args], cwd=str(cwd), capture_output=True, text=False, check=False)
    res = subprocess.CompletedProcess(
        args=raw.args,
        returncode=raw.returncode,
        stdout=raw.stdout.decode("utf-8", errors="replace"),
        stderr=raw.stderr.decode("utf-8", errors="replace"),
    )
    if check and res.returncode != 0:
        raise ReviewExecutionError(f"git {' '.join(args)} failed: {res.stderr.strip() or res.stdout.strip()}")
    return res


def _is_zero_sha(sha: str) -> bool:
    return bool(ZERO_SHA_RE.fullmatch(sha.strip()))


def _commit_exists(repo_root: Path, sha: str) -> bool:
    return run_git(["cat-file", "-e", f"{sha}^{{commit}}"], repo_root, check=False).returncode == 0


def _empty_tree_sha(repo_root: Path) -> str:
    res = subprocess.run(
        ["git", "hash-object", "-t", "tree", "--stdin"],
        cwd=str(repo_root),
        input=b"",
        capture_output=True,
        check=False,
    )
    sha = res.stdout.decode("utf-8", errors="replace").strip()
    return sha if res.returncode == 0 and HEX_SHA_RE.fullmatch(sha) else EMPTY_TREE_SHA


def _resolve_nearest_remote_base(repo_root: Path, local_sha: str, remote_name: str) -> str:
    refs_res = run_git(
        ["for-each-ref", "--format=%(objectname)", f"refs/remotes/{remote_name}"],
        repo_root,
        check=False,
    )
    remote_shas = [line.strip() for line in refs_res.stdout.splitlines() if HEX_SHA_RE.fullmatch(line.strip())]
    best_base: str | None = None
    best_distance: int | None = None
    seen_bases: set[str] = set()

    for rsha in remote_shas:
        mb = run_git(["merge-base", local_sha, rsha], repo_root, check=False)
        if mb.returncode != 0:
            continue
        base = mb.stdout.strip()
        if not base or base in seen_bases:
            continue
        seen_bases.add(base)
        cnt = run_git(["rev-list", "--count", f"{base}..{local_sha}"], repo_root, check=False)
        if cnt.returncode != 0:
            continue
        try:
            dist = int(cnt.stdout.strip())
        except ValueError:
            continue
        if best_distance is None or dist < best_distance:
            best_distance = dist
            best_base = base

    return best_base or _empty_tree_sha(repo_root)


def _range_has_changes(repo_root: Path, rev_range: str) -> bool:
    res = run_git(["diff", "--name-only", rev_range], repo_root, check=True)
    return bool(res.stdout.strip())


def resolve_pre_push_ranges(raw_refs: str, repo_root: Path, remote_name: str) -> list[str]:
    ranges: list[str] = []
    for raw_line in raw_refs.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        parts = line.split()
        if len(parts) != 4:
            raise ReviewExecutionError(f"Malformed pre-push ref line: {line!r}")
        _, local_sha, _, remote_sha = parts
        if _is_zero_sha(local_sha):
            continue  # Branch/tag deletion
        if not _commit_exists(repo_root, local_sha):
            raise ReviewExecutionError(f"Local commit {local_sha} not found in repository.")

        if not _is_zero_sha(remote_sha) and _commit_exists(repo_root, remote_sha):
            base_sha = remote_sha
        else:
            base_sha = _resolve_nearest_remote_base(repo_root, local_sha, remote_name)

        if base_sha == local_sha:
            continue
        rev_range = f"{base_sha}..{local_sha}"
        if rev_range not in ranges and _range_has_changes(repo_root, rev_range):
            ranges.append(rev_range)
    return ranges


def resolve_pr_ranges(base_sha: str, head_sha: str, repo_root: Path) -> list[str]:
    if not base_sha or not head_sha:
        raise ReviewExecutionError("--base-sha and --head-sha are required in pr mode.")
    if not _commit_exists(repo_root, base_sha):
        raise ReviewExecutionError(f"Base commit {base_sha} not found in repository.")
    if not _commit_exists(repo_root, head_sha):
        raise ReviewExecutionError(f"Head commit {head_sha} not found in repository.")
    resolved_base = run_git(["rev-parse", f"{base_sha}^{{commit}}"], repo_root).stdout.strip()
    resolved_head = run_git(["rev-parse", f"{head_sha}^{{commit}}"], repo_root).stdout.strip()
    checked_out_head = run_git(["rev-parse", "HEAD"], repo_root).stdout.strip()
    if checked_out_head != resolved_base:
        raise ReviewExecutionError(
            f"SAFETY VIOLATION: Checked-out HEAD ({checked_out_head}) does not match base_sha ({resolved_base})."
        )
    if resolved_base == resolved_head:
        return []
    merge_base = run_git(["merge-base", resolved_base, resolved_head], repo_root).stdout.strip()
    rev_range = f"{merge_base}..{resolved_head}"
    return [rev_range] if _range_has_changes(repo_root, rev_range) else []


def _is_transient_path(path_part: str) -> bool:
    parts = [p for p in path_part.split("/") if p]
    if any(part in TRANSIENT_DIRS for part in parts):
        return True
    filename = parts[-1] if parts else path_part
    return filename in TRANSIENT_FILENAMES or filename.endswith(TRANSIENT_SUFFIXES)


def snapshot_workspace(repo_root: Path) -> tuple[str, tuple[str, ...], str, str]:
    head = run_git(["rev-parse", "HEAD"], repo_root, check=False).stdout.strip()
    status_lines = []
    for line in run_git(["status", "--porcelain=v1", "--untracked-files=all"], repo_root).stdout.splitlines():
        path_part = line[3:].strip().strip('"').replace("\\", "/")
        if _is_transient_path(path_part):
            continue
        status_lines.append(line)
    diff_hash = hashlib.sha256(run_git(["diff"], repo_root).stdout.encode("utf-8")).hexdigest()
    cached_hash = hashlib.sha256(run_git(["diff", "--cached"], repo_root).stdout.encode("utf-8")).hexdigest()
    return head, tuple(sorted(status_lines)), diff_hash, cached_hash


def _describe_workspace_delta(
    before: tuple[str, tuple[str, ...], str, str],
    after: tuple[str, tuple[str, ...], str, str],
) -> str:
    details: list[str] = []
    if before[0] != after[0]:
        details.append(f"HEAD changed ({before[0][:8]} -> {after[0][:8]})")
    added = sorted(set(after[1]) - set(before[1]))
    removed = sorted(set(before[1]) - set(after[1]))
    if added:
        details.append(f"added/modified={added[:5]}")
    if removed:
        details.append(f"removed={removed[:5]}")
    if before[2] != after[2]:
        details.append("working tree diff changed")
    if before[3] != after[3]:
        details.append("staged index changed")
    return "; ".join(details) or "unknown workspace change"


def _resolve_agy_binary(agy_bin: str, env: dict[str, str]) -> str:
    candidate = Path(agy_bin)
    resolved = str(candidate) if candidate.is_file() else shutil.which(agy_bin, path=env.get("PATH"))
    if not resolved or not Path(resolved).is_file():
        raise ReviewExecutionError(
            f"Antigravity CLI binary {agy_bin!r} not found in PATH. Install `agy` or set AGY_BIN."
        )
    return resolved


def _extract_result_envelope(raw_stdout: str) -> dict[str, Any]:
    stripped = raw_stdout.strip()
    try:
        parsed = json.loads(stripped)
        if isinstance(parsed, dict):
            if parsed.get("event") == "result" and isinstance(parsed.get("result"), dict):
                return parsed["result"]
            if parsed.get("event") == "error":
                raise ReviewExecutionError(f"agy stream error: {parsed.get('error') or parsed}")
            if "event" not in parsed:
                return parsed
    except json.JSONDecodeError:
        pass

    result_envelope: dict[str, Any] | None = None
    last_error: str | None = None
    parsed_any = False

    for raw_line in raw_stdout.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        try:
            event_obj = json.loads(line)
        except json.JSONDecodeError as exc:
            if not parsed_any:
                continue
            raise ReviewExecutionError(f"agy returned malformed NDJSON: {exc}") from exc
        if not isinstance(event_obj, dict):
            raise ReviewExecutionError("agy NDJSON event must be a JSON object.")
        parsed_any = True
        ev_type = event_obj.get("event")
        if ev_type == "error":
            last_error = str(event_obj.get("error") or event_obj.get("message") or event_obj)
        elif ev_type == "result":
            res = event_obj.get("result")
            if not isinstance(res, dict):
                raise ReviewExecutionError("agy stream-json 'result' event missing 'result' object.")
            result_envelope = res

    if last_error:
        raise ReviewExecutionError(f"agy execution emitted stream error: {last_error[:500]}")
    if result_envelope is not None:
        return result_envelope
    if parsed_any:
        raise ReviewExecutionError("agy stream-json output ended without a terminal 'result' event.")
    raise ReviewExecutionError(f"agy returned malformed output. Prefix: {raw_stdout[:300]!r}")


def _extract_agent_response_texts(raw_stdout: str) -> list[str]:
    """Collect complete agent_response text blocks from NDJSON step_update events in order."""
    chunks_by_step: dict[int, list[str]] = {}
    anonymous_chunks: list[str] = []
    for raw_line in raw_stdout.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        try:
            event_obj = json.loads(line)
        except json.JSONDecodeError:
            continue
        if not isinstance(event_obj, dict) or event_obj.get("event") != "step_update":
            continue
        step = event_obj.get("step_update")
        if not isinstance(step, dict) or step.get("step_type") != "agent_response":
            continue
        delta = step.get("text_delta")
        if not isinstance(delta, str) or not delta:
            continue
        step_idx = step.get("step_index")
        if isinstance(step_idx, int) and not isinstance(step_idx, bool):
            chunks_by_step.setdefault(step_idx, []).append(delta)
        else:
            anonymous_chunks.append(delta)

    texts = ["".join(chunks_by_step[idx]).strip() for idx in sorted(chunks_by_step)]
    if anonymous_chunks:
        texts.append("".join(anonymous_chunks).strip())
    return [t for t in texts if t]


def _classify_cli_failure(detail: str) -> str | None:
    """Return retryable failure kind for transient CLI/network errors, or None if fatal."""
    lowered = detail.lower()
    if any(pat in lowered for pat in _NON_RETRYABLE_PATTERNS):
        return None
    if any(pat in lowered for pat in _TIMEOUT_PATTERNS):
        return "timeout"
    if any(pat in lowered for pat in _TRANSIENT_PATTERNS):
        return "transient"
    return None


def _parse_response_json(text: str) -> Any:
    cleaned = text.strip()
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        match = re.search(r"```(?:json)?\s*\n(.*?)\n```", cleaned, flags=re.DOTALL | re.IGNORECASE)
        if match:
            try:
                return json.loads(match.group(1).strip())
            except json.JSONDecodeError as exc:
                raise _RetryableReviewError(f"agy response is not valid JSON: {exc}", kind="malformed") from exc
        # Handle concatenated JSON objects (e.g. multi-turn agy responses joined together).
        decoder = json.JSONDecoder()
        pos = 0
        parsed_objects: list[Any] = []
        while pos < len(cleaned):
            while pos < len(cleaned) and cleaned[pos].isspace():
                pos += 1
            if pos >= len(cleaned):
                break
            try:
                obj, next_pos = decoder.raw_decode(cleaned, pos)
            except json.JSONDecodeError:
                parsed_objects = []
                break
            parsed_objects.append(obj)
            pos = next_pos
        if parsed_objects:
            return parsed_objects[-1]
        raise _RetryableReviewError("agy response is not valid JSON matching schema.", kind="malformed")


def validate_review_payload(payload: Any) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise _RetryableReviewError("Review payload must be a JSON object.", kind="malformed")
    summary = payload.get("summary")
    findings = payload.get("findings")
    if not isinstance(summary, str) or not summary.strip():
        raise _RetryableReviewError("Review payload missing non-empty 'summary'.", kind="malformed")
    if not isinstance(findings, list):
        raise _RetryableReviewError("Review payload missing 'findings' array.", kind="malformed")

    validated: list[dict[str, Any]] = []
    for idx, item in enumerate(findings):
        if not isinstance(item, dict):
            raise _RetryableReviewError(f"Finding #{idx + 1} must be an object.", kind="malformed")
        missing = [f for f in REQUIRED_FINDING_FIELDS if f not in item]
        if missing:
            raise _RetryableReviewError(
                f"Finding #{idx + 1} missing required fields: {', '.join(missing)}.", kind="malformed"
            )
        sev = item["severity"]
        cat = item["category"]
        line = item["line"]
        if sev not in ALLOWED_SEVERITIES:
            raise _RetryableReviewError(f"Finding #{idx + 1} has invalid severity {sev!r}.", kind="malformed")
        if cat not in ALLOWED_CATEGORIES:
            raise _RetryableReviewError(f"Finding #{idx + 1} has invalid category {cat!r}.", kind="malformed")
        if isinstance(line, bool) or not isinstance(line, int) or line < 1:
            raise _RetryableReviewError(f"Finding #{idx + 1} has invalid line {line!r}.", kind="malformed")
        for field in ("file", "explanation", "suggested_fix"):
            if not isinstance(item[field], str) or not item[field].strip():
                raise _RetryableReviewError(f"Finding #{idx + 1} has empty '{field}'.", kind="malformed")
        validated.append(
            {
                "severity": sev,
                "category": cat,
                "file": item["file"].strip(),
                "line": line,
                "explanation": item["explanation"].strip(),
                "suggested_fix": item["suggested_fix"].strip(),
            }
        )
    return {"summary": summary.strip(), "findings": validated}


def parse_agy_envelope(raw_stdout: str, raw_stderr: str, returncode: int) -> dict[str, Any]:
    if returncode != 0:
        detail = raw_stderr.strip() or raw_stdout.strip() or f"exit code {returncode}"
        msg = f"agy exited with status {returncode}: {detail[:600]}"
        retry_kind = _classify_cli_failure(detail)
        if retry_kind is not None:
            raise _RetryableReviewError(msg, kind=retry_kind)
        raise ReviewExecutionError(msg)
    if not raw_stdout.strip():
        detail = raw_stderr.strip()[:400]
        msg = f"agy produced empty stdout. stderr: {detail}"
        retry_kind = _classify_cli_failure(detail) or "empty"
        raise _RetryableReviewError(msg, kind=retry_kind)

    try:
        envelope = _extract_result_envelope(raw_stdout)
    except ReviewExecutionError as exc:
        retry_kind = _classify_cli_failure(str(exc))
        if retry_kind is not None:
            raise _RetryableReviewError(str(exc), kind=retry_kind) from exc
        if "without a terminal 'result' event" in str(exc) or "malformed" in str(exc):
            raise _RetryableReviewError(str(exc), kind="malformed") from exc
        raise

    status = envelope.get("status")
    error = envelope.get("error")
    if status != "SUCCESS" or error:
        msg = f"agy execution did not succeed (status={status!r}, error={error!r})."
        retry_kind = _classify_cli_failure(f"{status} {error} {raw_stderr}")
        if retry_kind is not None:
            raise _RetryableReviewError(msg, kind=retry_kind)
        raise ReviewExecutionError(msg)

    finished_reason = envelope.get("finished_reason")
    structured = envelope.get("structured_output")
    response_text = envelope.get("response")
    if finished_reason == "print_timeout" or (
        structured is None
        and (not isinstance(response_text, str) or not response_text.strip())
        and ("print_timeout" in raw_stderr or "DEADLINE_EXCEEDED" in raw_stderr)
    ):
        raise _RetryableReviewError(
            "agy review hit --print-timeout before completing its turn (finished_reason='print_timeout'). "
            "Raise AGY_REVIEW_TIMEOUT / --timeout.",
            kind="timeout",
        )

    if structured is None:
        if isinstance(response_text, str) and response_text.strip():
            try:
                return validate_review_payload(_parse_response_json(response_text))
            except ReviewExecutionError as primary_exc:
                for candidate_text in reversed(_extract_agent_response_texts(raw_stdout)):
                    try:
                        return validate_review_payload(_parse_response_json(candidate_text))
                    except ReviewExecutionError:
                        continue
                raise primary_exc
        # Recover from streamed agent_response text_delta if result omitted response.
        for candidate_text in reversed(_extract_agent_response_texts(raw_stdout)):
            try:
                return validate_review_payload(_parse_response_json(candidate_text))
            except ReviewExecutionError:
                continue
        stderr_hint = raw_stderr.strip()[:200]
        raise _EmptyEnvelopeError(
            "agy envelope missing both 'structured_output' and 'response' "
            f"(finished_reason={finished_reason!r}, num_turns={envelope.get('num_turns')!r}, "
            f"keys={sorted(envelope.keys())}"
            + (f", stderr={stderr_hint!r}" if stderr_hint else "")
            + ")."
        )

    return validate_review_payload(structured)


def _step_down_effort(effort: str | None) -> str | None:
    if not effort:
        return None
    ladder = {"max": "high", "xhigh": "high", "high": "medium", "medium": "low"}
    return ladder.get(effort.lower(), effort)


def invoke_agy(
    prompt: str,
    schema_path: Path,
    repo_root: Path,
    agy_bin: str,
    agent_name: str,
    model: str | None,
    effort: str | None,
    timeout_seconds: int,
    env: dict[str, str],
) -> dict[str, Any]:
    resolved_bin = _resolve_agy_binary(agy_bin, env)
    current_prompt = prompt
    current_effort = effort
    current_timeout = timeout_seconds
    base_cmd = [
        resolved_bin,
        "--agent",
        agent_name,
        "--sandbox",
        "--disable-slash-commands",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--json-schema",
        str(schema_path),
        "--settings",
        json.dumps(REVIEW_SESSION_SETTINGS, separators=(",", ":")),
    ]
    if model:
        base_cmd.extend(["--model", model])

    for attempt in range(1, MAX_REVIEW_ATTEMPTS + 1):
        cmd = [*base_cmd, "--print-timeout", f"{current_timeout}s"]
        if current_effort:
            cmd.extend(["--effort", current_effort])

        stdin_payload = json.dumps({"event": "user", "message": {"content": current_prompt}}, ensure_ascii=False) + "\n"
        before = snapshot_workspace(repo_root)
        completed: subprocess.CompletedProcess[str] | None = None
        exec_error: ReviewExecutionError | None = None
        try:
            raw = subprocess.run(
                cmd,
                cwd=str(repo_root),
                env=env,
                input=stdin_payload.encode("utf-8"),
                capture_output=True,
                text=False,
                timeout=current_timeout + 30,
                check=False,
            )
            completed = subprocess.CompletedProcess(
                args=raw.args,
                returncode=raw.returncode,
                stdout=raw.stdout.decode("utf-8", errors="replace"),
                stderr=raw.stderr.decode("utf-8", errors="replace"),
            )
        except subprocess.TimeoutExpired as exc:
            exec_error = _RetryableReviewError(
                f"agy review timed out after {current_timeout + 30}s.", kind="timeout"
            )
            exec_error.__cause__ = exc
        except OSError as exc:
            exec_error = ReviewExecutionError(f"Failed to launch agy binary {resolved_bin!r}: {exc}")
            exec_error.__cause__ = exc
        finally:
            after = snapshot_workspace(repo_root)

        if before != after:
            delta = _describe_workspace_delta(before, after)
            raise ReviewExecutionError(
                f"SAFETY VIOLATION: Repository working tree or index changed during AI review execution ({delta}). Failing closed."
            )

        try:
            if exec_error is not None:
                raise exec_error
            assert completed is not None
            return parse_agy_envelope(completed.stdout, completed.stderr, completed.returncode)
        except _RetryableReviewError as exc:
            if attempt >= MAX_REVIEW_ATTEMPTS:
                raise
            if exc.kind in ("empty", "malformed"):
                if "IMPORTANT: Your previous attempt did not emit valid JSON." not in current_prompt:
                    current_prompt = (
                        f"{current_prompt.rstrip()}\n\n"
                        "IMPORTANT: Your previous attempt did not emit valid JSON. "
                        "Return ONLY the valid JSON object matching the schema in your final assistant message."
                    )
                delay = 1.0
            elif exc.kind == "timeout":
                current_effort = _step_down_effort(current_effort)
                current_timeout = max(current_timeout, min(int(current_timeout * 1.5), MAX_RETRY_TIMEOUT_SECONDS))
                delay = random.uniform(1.5, 2.5) if attempt == 1 else random.uniform(4.0, 6.0)
            else:
                delay = random.uniform(1.5, 2.5) if attempt == 1 else random.uniform(4.0, 6.0)

            print(
                f"[ai-review] Attempt {attempt}/{MAX_REVIEW_ATTEMPTS} failed ({exc.kind}); "
                f"retrying in {delay:.1f}s...",
                file=sys.stderr,
                flush=True,
            )
            time.sleep(delay)

    raise ReviewExecutionError("agy review failed after maximum retry attempts.")


def evaluate_findings(findings: list[dict[str, Any]]) -> tuple[str, int, dict[str, int]]:
    counts = {sev: 0 for sev in ALLOWED_SEVERITIES}
    for item in findings:
        counts[item["severity"]] += 1
    if any(counts[sev] > 0 for sev in BLOCKING_SEVERITIES):
        return "BLOCK", 1, counts
    return "PASS", 0, counts


def format_terminal_report(report: dict[str, Any]) -> str:
    counts = report["counts"]
    lines = [
        "=" * 72,
        f"Antigravity (`agy`) AI Code Review — {report['verdict']}",
        "=" * 72,
        f"Summary : {report['summary']}",
        (
            f"Counts  : CRITICAL={counts['CRITICAL']} | HIGH={counts['HIGH']} | "
            f"MEDIUM={counts['MEDIUM']} | LOW={counts['LOW']}"
        ),
    ]
    if report.get("error"):
        lines.append(f"Error   : {report['error']}")
    findings = report.get("findings", [])
    if findings:
        lines.append("-" * 72)
        rank = {sev: i for i, sev in enumerate(ALLOWED_SEVERITIES)}
        for idx, item in enumerate(
            sorted(findings, key=lambda f: (rank[f["severity"]], f["file"], f["line"])), start=1
        ):
            lines.append(f"{idx}. [{item['severity']}] ({item['category']}) {item['file']}:{item['line']}")
            lines.append(f"   Explanation  : {item['explanation']}")
            lines.append(f"   Suggested Fix: {item['suggested_fix']}")
    lines.append("=" * 72)
    return "\n".join(lines)


def _escape_md(value: str) -> str:
    return value.replace("\r\n", "\n").replace("\r", "\n").replace("|", "\\|").replace("\n", "<br>")


def format_markdown_report(report: dict[str, Any]) -> str:
    verdict = report["verdict"]
    badge = (
        ":white_check_mark: **PASS**"
        if verdict == "PASS"
        else ":no_entry: **BLOCKED**"
        if verdict == "BLOCK"
        else ":x: **FAILED CLOSED**"
    )
    counts = report["counts"]
    lines = [
        COMMENT_MARKER,
        f"## Antigravity (`agy`) AI Code Review — {badge}",
        "",
        f"**Summary:** {report['summary']}",
        "",
        f"**Counts:** CRITICAL={counts['CRITICAL']} | HIGH={counts['HIGH']} | MEDIUM={counts['MEDIUM']} | LOW={counts['LOW']}",
    ]
    if report.get("ranges"):
        lines.append(f"**Reviewed Range(s):** `{', '.join(report['ranges'])}`")
    if report.get("error"):
        lines.extend(["", f"> **Error:** `{report['error']}`"])

    findings = report.get("findings", [])
    if findings:
        rank = {sev: i for i, sev in enumerate(ALLOWED_SEVERITIES)}
        lines.extend(["", "| Severity | Category | Location | Explanation | Suggested Fix |", "| :--- | :--- | :--- | :--- | :--- |"])
        for item in sorted(findings, key=lambda f: (rank[f["severity"]], f["file"], f["line"])):
            lines.append(
                f"| **{item['severity']}** | `{item['category']}` | `{_escape_md(item['file'])}:{item['line']}` | "
                f"{_escape_md(item['explanation'])} | {_escape_md(item['suggested_fix'])} |"
            )
    return "\n".join(lines) + "\n"


def write_outputs(report: dict[str, Any], json_out: str | None, markdown_out: str | None) -> None:
    if json_out:
        p = Path(json_out)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    if markdown_out:
        p = Path(markdown_out)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(format_markdown_report(report), encoding="utf-8")


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Lean fail-closed Antigravity (agy) AI Code Review runner.")
    parser.add_argument("--mode", choices=("pre-push", "pr"), required=True)
    parser.add_argument("--base-sha", default="")
    parser.add_argument("--head-sha", default="")
    parser.add_argument("--refs-file", default="")
    parser.add_argument("--remote-name", default="origin")
    parser.add_argument("--repo-root", default=str(Path(__file__).resolve().parents[2]))
    parser.add_argument("--auth-mode", default="")
    parser.add_argument("--agy-bin", default=os.environ.get("AGY_BIN", "agy"))
    parser.add_argument("--agent", default=os.environ.get("AGY_REVIEW_AGENT", "ai-code-reviewer"))
    parser.add_argument("--model", default=os.environ.get("AGY_MODEL", ""))
    parser.add_argument("--effort", default=os.environ.get("AGY_EFFORT", DEFAULT_EFFORT))
    parser.add_argument("--timeout", default=os.environ.get("AGY_REVIEW_TIMEOUT", str(DEFAULT_TIMEOUT_SECONDS)))
    parser.add_argument("--json-out", default="")
    parser.add_argument("--markdown-out", default="")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    _configure_utf8_streams()
    args = parse_args(argv if argv is not None else sys.argv[1:])
    repo_root = Path(args.repo_root).resolve()
    script_dir = Path(__file__).resolve().parent
    prompt_path = script_dir / "review_prompt.md"
    schema_path = script_dir / "review_schema.json"
    env = os.environ.copy()
    empty_counts = {sev: 0 for sev in ALLOWED_SEVERITIES}
    ranges: list[str] = []

    try:
        try:
            timeout_seconds = int(str(args.timeout).strip())
            if timeout_seconds < 1:
                raise ValueError
        except ValueError as exc:
            raise ReviewExecutionError(f"Invalid timeout value: {args.timeout!r}") from exc

        if not prompt_path.is_file():
            raise ReviewExecutionError(f"Review prompt missing: {prompt_path}")
        if not schema_path.is_file():
            raise ReviewExecutionError(f"Review JSON schema missing: {schema_path}")

        if args.mode == "pre-push":
            raw_refs = (
                Path(args.refs_file).read_text(encoding="utf-8", errors="replace")
                if args.refs_file
                else sys.stdin.read()
            )
            ranges = resolve_pre_push_ranges(raw_refs, repo_root, (args.remote_name or "origin").strip())
        else:
            ranges = resolve_pr_ranges(args.base_sha.strip(), args.head_sha.strip(), repo_root)

        if not ranges:
            report = {
                "verdict": "PASS",
                "exit_code": 0,
                "mode": args.mode,
                "summary": "No outgoing code changes detected.",
                "counts": empty_counts,
                "findings": [],
                "ranges": [],
            }
            write_outputs(report, args.json_out or None, args.markdown_out or None)
            print(format_terminal_report(report))
            return 0

        prompt_template = prompt_path.read_text(encoding="utf-8")
        range_lines = "\n".join(f"- `{r}`" for r in ranges)
        log_sections: list[str] = []
        changed_file_sections: list[str] = []
        for rev_range in ranges:
            stat_out = run_git(["log", "--stat", rev_range], repo_root, check=False).stdout.strip()
            if stat_out:
                log_sections.append(f"### `{rev_range}`\n```\n{stat_out}\n```")
            names_out = run_git(["diff", "--name-only", rev_range], repo_root, check=False).stdout.strip()
            if names_out:
                changed_file_sections.append(f"### `{rev_range}`\n```\n{names_out}\n```")
        log_summary = "\n\n".join(log_sections)
        if len(log_summary) > MAX_LOG_STAT_CHARS:
            changed_summary = "\n\n".join(changed_file_sections)
            log_summary = (
                log_summary[:MAX_LOG_STAT_CHARS]
                + "\n...(truncated; run `git log --stat` for full list)\n```"
                + (f"\n\n### Full Changed File List (`git diff --name-only`)\n{changed_summary}" if changed_summary else "")
            )

        prompt = (
            f"{prompt_template.rstrip()}\n\n"
            f"## Review Target\n"
            f"- **Mode**: `{args.mode}`\n"
            f"- **Git Range(s)**:\n{range_lines}\n\n"
            f"## Commit Summary (`git log --stat`)\n"
            f"{log_summary or '(empty)'}\n\n"
            f"Inspect ONLY the commits in the Git range(s) above using read-only `git` commands.\n"
        )

        result = invoke_agy(
            prompt=prompt,
            schema_path=schema_path,
            repo_root=repo_root,
            agy_bin=args.agy_bin,
            agent_name=args.agent,
            model=args.model.strip() or None,
            effort=args.effort.strip() or None,
            timeout_seconds=timeout_seconds,
            env=env,
        )
        verdict, exit_code, counts = evaluate_findings(result["findings"])
        report = {
            "verdict": verdict,
            "exit_code": exit_code,
            "mode": args.mode,
            "summary": result["summary"],
            "counts": counts,
            "findings": result["findings"],
            "ranges": ranges,
        }
        write_outputs(report, args.json_out or None, args.markdown_out or None)
        print(format_terminal_report(report))
        return exit_code

    except ReviewExecutionError as exc:
        report = {
            "verdict": "ERROR",
            "exit_code": 2,
            "mode": args.mode,
            "summary": "AI code review failed closed due to an execution, authentication, validation, or safety error.",
            "counts": empty_counts,
            "findings": [],
            "ranges": ranges,
            "error": str(exc),
        }
        write_outputs(report, args.json_out or None, args.markdown_out or None)
        print(format_terminal_report(report))
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
