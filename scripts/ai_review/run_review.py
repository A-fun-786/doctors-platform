#!/usr/bin/env python3
"""
Centralized AI Code Review runner powered by Antigravity CLI (`agy`).

Shared by both:
  - Local Git pre-push hook (.githooks/pre-push)
  - GitHub Actions Pull Request workflow (.github/workflows/ai-code-review.yml)

Exit codes:
  0 - PASS (no CRITICAL or HIGH findings, or no reviewable code changes)
  1 - BLOCK (one or more CRITICAL or HIGH findings detected)
  2 - FAIL CLOSED (execution error, auth error, timeout, malformed output, or safety violation)
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

ZERO_SHA_RE = re.compile(r"^0{40}(?:0{24})?$")
HEX_SHA_RE = re.compile(r"^[0-9a-fA-F]{40}(?:[0-9a-fA-F]{24})?$")
ZERO_SHA = "0" * 40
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
    }
)
REQUIRED_FINDING_FIELDS = (
    "severity",
    "category",
    "file",
    "line",
    "explanation",
    "suggested_fix",
)

# Lockfiles are intentionally NOT ignored so supply-chain/integrity changes are reviewed.
IGNORED_DIFF_SUFFIXES = (
    ".tsbuildinfo",
    ".min.js",
    ".min.css",
    ".map",
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".ico",
    ".webp",
    ".pdf",
    ".woff",
    ".woff2",
    ".ttf",
    ".zip",
    ".apk",
    ".aab",
    ".db",
    ".sqlite3",
)

PROTECTED_REVIEW_PREFIXES = (
    ".github/workflows/",
    ".github/actions/",
    ".github/CODEOWNERS",
    "CODEOWNERS",
    "docs/CODEOWNERS",
    "scripts/ai_review/",
    ".agents/",
    ".agent/",
    "_agents/",
    "_agent/",
    ".githooks/",
    "scripts/install-git-hooks.sh",
    "scripts/install-git-hooks.ps1",
    ".gitattributes",
)
PROTECTED_RULE_BASENAMES = frozenset({"agents.md", "gemini.md"})

DEFAULT_MAX_DIFF_CHARS = 80_000
DEFAULT_TIMEOUT_SECONDS = 180
DEFAULT_MAX_BATCHES = 12
DEFAULT_TOTAL_TIMEOUT_SECONDS = 600
MAX_MARKDOWN_COMMENT_CHARS = 60_000
MAX_METADATA_SKIPPED_FILES = 25
MAX_METADATA_INCLUDED_FILES = 200
COMMENT_MARKER = "<!-- agy-ai-code-review -->"


class ReviewExecutionError(RuntimeError):
    """Raised whenever review execution, auth, parsing, schema, or safety fails."""


@dataclass(frozen=True)
class PushRef:
    local_ref: str
    local_sha: str
    remote_ref: str
    remote_sha: str


def repo_root_from_script() -> Path:
    return Path(__file__).resolve().parents[2]


def _configure_utf8_streams() -> None:
    """Ensure stdio streams handle UTF-8 cleanly on Windows consoles (cp437/cp1252)."""
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if callable(reconfigure):
            try:
                reconfigure(encoding="utf-8", errors="replace")
            except (OSError, ValueError):
                pass


def _is_zero_sha(sha: str) -> bool:
    return bool(ZERO_SHA_RE.fullmatch(sha.strip()))


def _empty_tree_sha(repo_root: Path) -> str:
    res = subprocess.run(
        ["git", "hash-object", "-t", "tree", "--stdin"],
        cwd=str(repo_root),
        input=b"",
        capture_output=True,
        check=False,
    )
    sha = res.stdout.decode("utf-8", errors="replace").strip()
    if res.returncode == 0 and HEX_SHA_RE.fullmatch(sha):
        return sha
    return EMPTY_TREE_SHA


def run_git(args: list[str], cwd: Path, check: bool = True) -> subprocess.CompletedProcess[str]:
    # Decode raw bytes directly instead of text=True so bare '\r' inside diffs is never normalized to '\n'.
    raw = subprocess.run(
        ["git", *args],
        cwd=str(cwd),
        capture_output=True,
        text=False,
        check=False,
    )
    result = subprocess.CompletedProcess(
        args=raw.args,
        returncode=raw.returncode,
        stdout=raw.stdout.decode("utf-8", errors="replace"),
        stderr=raw.stderr.decode("utf-8", errors="replace"),
    )
    if check and result.returncode != 0:
        raise ReviewExecutionError(
            f"git {' '.join(args)} failed (exit {result.returncode}): {result.stderr.strip()}"
        )
    return result


def _run_git_diff(args: list[str], cwd: Path, check: bool = True) -> subprocess.CompletedProcess[str]:
    return run_git(
        [
            "-c",
            "core.attributesFile=",
            "-c",
            "diff.noprefix=false",
            "-c",
            "diff.mnemonicPrefix=false",
            "-c",
            "diff.relative=false",
            "diff",
            "--src-prefix=a/",
            "--dst-prefix=b/",
            "--no-textconv",
            "--no-color",
            "--no-ext-diff",
            *args,
        ],
        cwd=cwd,
        check=check,
    )


def _resolve_commit_sha(rev: str, repo_root: Path, label: str) -> str:
    cleaned = rev.strip()
    if not cleaned or cleaned.startswith("-"):
        raise ReviewExecutionError(f"Invalid {label} revision: {rev!r}")
    res = run_git(
        ["rev-parse", "--verify", "--end-of-options", f"{cleaned}^{{commit}}"],
        cwd=repo_root,
        check=False,
    )
    if res.returncode != 0 or not res.stdout.strip():
        raise ReviewExecutionError(
            f"Unable to resolve {label} commit {cleaned!r} locally. "
            "Ensure the commit exists in the local repository (run 'git fetch' if needed)."
        )
    return res.stdout.strip()


def parse_pre_push_stdin(raw: str) -> list[PushRef]:
    refs: list[PushRef] = []
    for line in raw.split("\n"):
        stripped = line.strip()
        if not stripped:
            continue
        parts = stripped.split()
        if len(parts) != 4:
            raise ReviewExecutionError(f"Malformed pre-push stdin line: {stripped!r}")
        refs.append(PushRef(*parts))
    return refs


def _remote_exclusion_args(repo_root: Path, remote_name: str) -> list[str]:
    cleaned = remote_name.strip()
    if (
        cleaned
        and not cleaned.startswith("-")
        and "/" not in cleaned
        and "\\" not in cleaned
        and ":" not in cleaned
    ):
        has_refs = run_git(
            ["for-each-ref", "--count=1", "--format=%(refname)", f"refs/remotes/{cleaned}/"],
            cwd=repo_root,
            check=False,
        )
        if has_refs.returncode == 0 and has_refs.stdout.strip():
            return [f"--remotes={cleaned}"]
    any_remotes = run_git(
        ["for-each-ref", "--count=1", "--format=%(refname)", "refs/remotes/"],
        cwd=repo_root,
        check=False,
    )
    if any_remotes.returncode == 0 and any_remotes.stdout.strip():
        return ["--remotes"]
    return []


def _pick_nearest_base(candidates: list[str], local_commit: str, repo_root: Path) -> str:
    unique = list(dict.fromkeys(c for c in candidates if c and c != local_commit and not c.startswith("-")))
    if not unique:
        return local_commit
    if len(unique) == 1:
        return unique[0]
    best_sha = unique[0]
    best_count: int | None = None
    for cand in unique:
        cnt = run_git(["rev-list", "--count", f"{cand}..{local_commit}"], cwd=repo_root, check=False)
        if cnt.returncode == 0 and cnt.stdout.strip().isdigit():
            n = int(cnt.stdout.strip())
            if best_count is None or n < best_count:
                best_count = n
                best_sha = cand
    return best_sha


def resolve_new_branch_base(
    local_sha: str,
    repo_root: Path,
    local_ref: str = "",
    remote_name: str = "origin",
) -> str:
    """Resolve the nearest base commit for a new branch or tag being pushed."""
    cleaned_sha = local_sha.strip()
    peeled = run_git(
        ["rev-parse", "--verify", "--quiet", "--end-of-options", f"{cleaned_sha}^{{commit}}"],
        cwd=repo_root,
        check=False,
    )
    if peeled.returncode != 0 or not peeled.stdout.strip():
        # Non-commit object (e.g. tag pointing to a blob/tree): no commits to review.
        return cleaned_sha
    local_commit = peeled.stdout.strip()

    remote_exclusions = _remote_exclusion_args(repo_root, remote_name)
    if remote_exclusions:
        boundary_res = run_git(
            ["rev-list", "--boundary", local_commit, "--not", *remote_exclusions],
            cwd=repo_root,
            check=False,
        )
        if boundary_res.returncode == 0:
            lines = [ln.strip() for ln in boundary_res.stdout.splitlines() if ln.strip()]
            if not lines:
                # Commit is already reachable from the remote (0 outgoing commits).
                return local_commit
            boundaries = [ln[1:] for ln in lines if ln.startswith("-") and len(ln) > 1]
            if boundaries:
                if len(boundaries) == 1:
                    return boundaries[0]
                if local_ref.startswith("refs/heads/"):
                    branch_name = local_ref[len("refs/heads/") :]
                    up = run_git(
                        ["rev-parse", "--verify", "--quiet", "--end-of-options", f"{branch_name}@{{upstream}}"],
                        cwd=repo_root,
                        check=False,
                    )
                    if up.returncode == 0 and up.stdout.strip():
                        mb = run_git(
                            ["merge-base", up.stdout.strip(), local_commit],
                            cwd=repo_root,
                            check=False,
                        )
                        if mb.returncode == 0 and mb.stdout.strip() in boundaries:
                            return mb.stdout.strip()
                return _pick_nearest_base(boundaries, local_commit, repo_root)

    # Fallback when no remote-tracking refs exist locally: check standard base branches.
    cleaned_remote = remote_name.strip()
    valid_remote = (
        cleaned_remote
        and not cleaned_remote.startswith("-")
        and "/" not in cleaned_remote
        and "\\" not in cleaned_remote
        and ":" not in cleaned_remote
    )
    remote_candidate_refs = (
        (f"{cleaned_remote}/HEAD", f"{cleaned_remote}/main", f"{cleaned_remote}/develop")
        if valid_remote
        else ()
    ) + (
        "origin/HEAD",
        "origin/main",
        "origin/develop",
    )
    candidates: list[str] = []
    for ref_name in (*remote_candidate_refs, "main", "develop"):
        verify = run_git(
            ["rev-parse", "--verify", "--quiet", "--end-of-options", ref_name],
            cwd=repo_root,
            check=False,
        )
        if verify.returncode != 0:
            continue
        candidate_sha = verify.stdout.strip()
        if candidate_sha == local_commit:
            if ref_name in remote_candidate_refs:
                return local_commit
            continue
        mb = run_git(["merge-base", candidate_sha, local_commit], cwd=repo_root, check=False)
        if mb.returncode == 0 and mb.stdout.strip():
            candidates.append(mb.stdout.strip())
    if candidates:
        return _pick_nearest_base(candidates, local_commit, repo_root)

    return _empty_tree_sha(repo_root)


def collect_pre_push_diff(
    refs: list[PushRef], repo_root: Path, remote_name: str = "origin"
) -> tuple[str, list[str]]:
    """Collect unified diffs and commit range descriptions for all outgoing push refs."""
    diffs: list[str] = []
    ranges: list[str] = []

    for ref in refs:
        if _is_zero_sha(ref.local_sha):
            # Remote branch/tag deletion — no outgoing code changes to review.
            continue

        cleaned_local = ref.local_sha.strip()
        if not cleaned_local or cleaned_local.startswith("-"):
            raise ReviewExecutionError(f"Invalid local_sha revision: {ref.local_sha!r}")

        peeled_local = run_git(
            ["rev-parse", "--verify", "--quiet", "--end-of-options", f"{cleaned_local}^{{commit}}"],
            cwd=repo_root,
            check=False,
        )
        if peeled_local.returncode != 0 or not peeled_local.stdout.strip():
            continue
        local_commit = peeled_local.stdout.strip()

        if _is_zero_sha(ref.remote_sha):
            base_sha = resolve_new_branch_base(
                local_commit, repo_root, local_ref=ref.local_ref, remote_name=remote_name
            )
        else:
            remote_commit = _resolve_commit_sha(ref.remote_sha, repo_root, "remote_sha")
            is_ff = run_git(
                ["merge-base", "--is-ancestor", remote_commit, local_commit],
                cwd=repo_root,
                check=False,
            )
            if is_ff.returncode == 0:
                base_sha = remote_commit
            else:
                # Force-push / rebase: avoid diffing unrelated base-branch commits by resolving nearest remote base.
                base_sha = resolve_new_branch_base(
                    local_commit, repo_root, local_ref=ref.local_ref, remote_name=remote_name
                )

        if base_sha == local_commit:
            continue

        range_spec = f"{base_sha}..{local_commit}"
        ranges.append(f"{ref.local_ref} ({range_spec})")
        diff_res = _run_git_diff(["--unified=3", range_spec, "--"], cwd=repo_root)
        if diff_res.stdout.strip():
            diffs.append(diff_res.stdout)

    return "\n".join(diffs), ranges


def collect_pr_diff(
    base_sha: str, head_sha: str, repo_root: Path, require_base_checkout: bool = False
) -> tuple[str, list[str]]:
    """Collect unified diff for a pull request from base_sha to head_sha."""
    if not base_sha or not head_sha:
        raise ReviewExecutionError("Both --base-sha and --head-sha are required in pr mode.")

    resolved_base = _resolve_commit_sha(base_sha, repo_root, "base_sha")
    resolved_head = _resolve_commit_sha(head_sha, repo_root, "head_sha")

    if require_base_checkout:
        checked_out = run_git(["rev-parse", "HEAD"], cwd=repo_root).stdout.strip()
        if checked_out != resolved_base:
            raise ReviewExecutionError(
                f"PR security violation: runner workspace HEAD ({checked_out[:12]}) does not match "
                f"trusted base commit ({resolved_base[:12]}). PR code must never be checked out as the "
                "execution workspace."
            )

    # Prefer three-dot merge-base diff so unrelated commits on base branch are excluded.
    three_dot = _run_git_diff(["--unified=3", f"{resolved_base}...{resolved_head}", "--"], cwd=repo_root, check=False)
    if three_dot.returncode == 0:
        return three_dot.stdout, [f"{resolved_base[:12]}...{resolved_head[:12]}"]

    two_dot = _run_git_diff(["--unified=3", f"{resolved_base}..{resolved_head}", "--"], cwd=repo_root)
    return two_dot.stdout, [f"{resolved_base[:12]}..{resolved_head[:12]}"]


def _unquote_git_path(token: str) -> str:
    """Decode a git diff path token, unquoting C-style escapes when quoted."""
    if len(token) >= 2 and token.startswith('"') and token.endswith('"'):
        inner = token[1:-1]
        raw_bytes = bytearray()
        i = 0
        escape_map = {
            "a": 0x07,
            "b": 0x08,
            "f": 0x0C,
            "n": 0x0A,
            "r": 0x0D,
            "t": 0x09,
            "v": 0x0B,
            "\\": ord("\\"),
            '"': ord('"'),
        }
        while i < len(inner):
            ch = inner[i]
            if ch == "\\" and i + 1 < len(inner):
                nxt = inner[i + 1]
                if nxt in escape_map:
                    raw_bytes.append(escape_map[nxt])
                    i += 2
                    continue
                if nxt in "01234567" and i + 3 < len(inner) and all(c in "01234567" for c in inner[i + 1 : i + 4]):
                    raw_bytes.append(int(inner[i + 1 : i + 4], 8))
                    i += 4
                    continue
            raw_bytes.extend(ch.encode("utf-8"))
            i += 1
        return raw_bytes.decode("utf-8", errors="replace")
    return token


def _strip_git_prefix(path: str, prefix: str) -> str:
    return path[len(prefix) :] if path.startswith(prefix) else path


def _split_lines_lf(text: str, keepends: bool = False) -> list[str]:
    """Split strictly on '\\n' so bare '\\r', '\\x0c', or '\\u2028' cannot forge diff boundaries."""
    if not text:
        return []
    if keepends:
        return re.findall(r"[^\n]*\n|[^\n]+", text)
    return text.split("\n")


def _scan_c_quoted_token(text: str, start: int) -> tuple[str, int] | None:
    if start >= len(text) or text[start] != '"':
        return None
    j = start + 1
    while j < len(text):
        if text[j] == "\\" and j + 1 < len(text):
            j += 2
            continue
        if text[j] == '"':
            return _unquote_git_path(text[start : j + 1]), j + 1
        j += 1
    return None


def _parse_diff_git_header(first_line: str) -> tuple[str | None, str | None]:
    """Parse `diff --git <a_path> <b_path>` handling C-quoted paths, mixed quoting, and embedded ` b/`."""
    if not first_line.startswith("diff --git "):
        return None, None
    rest = first_line[len("diff --git ") :].rstrip("\r\n").strip()
    if not rest:
        return None, None

    # Case 1: a_path is C-quoted; b_path may be quoted or unquoted (possibly containing spaces).
    if rest.startswith('"'):
        scanned_a = _scan_c_quoted_token(rest, 0)
        if scanned_a is not None:
            a_tok, pos = scanned_a
            while pos < len(rest) and rest[pos] == " ":
                pos += 1
            if pos < len(rest):
                if rest[pos] == '"':
                    scanned_b = _scan_c_quoted_token(rest, pos)
                    if scanned_b is not None and (scanned_b[1] == len(rest) or not rest[scanned_b[1] :].strip()):
                        return _strip_git_prefix(a_tok, "a/"), _strip_git_prefix(scanned_b[0], "b/")
                else:
                    return _strip_git_prefix(a_tok, "a/"), _strip_git_prefix(rest[pos:], "b/")

    # Case 2: a_path is unquoted, b_path is C-quoted (e.g., `a/foo.py "b/dir/\"q\".py"`).
    if rest.endswith('"'):
        search_idx = 0
        while True:
            pos = rest.find(' "', search_idx)
            if pos == -1:
                break
            scanned_b = _scan_c_quoted_token(rest, pos + 1)
            if scanned_b is not None and (scanned_b[1] == len(rest) or not rest[scanned_b[1] :].strip()):
                return _strip_git_prefix(rest[:pos].rstrip(" "), "a/"), _strip_git_prefix(scanned_b[0], "b/")
            search_idx = pos + 1

    # Case 3: Both unquoted — check identical `a/<p> b/<p>` first (handles paths containing " b/").
    if rest.startswith("a/"):
        idx = 0
        while True:
            pos = rest.find(" b/", idx)
            if pos == -1:
                break
            left = rest[2:pos]
            right = rest[pos + 3 :]
            if left == right:
                return left, right
            idx = pos + 1
        if " b/" in rest:
            left, right = rest.rsplit(" b/", 1)
            return _strip_git_prefix(left, "a/"), right
    elif " b/" in rest:
        left, right = rest.rsplit(" b/", 1)
        return _strip_git_prefix(left, "a/"), right
    elif " " in rest:
        parts = rest.split(" ")
        if len(parts) == 2:
            return parts[0], parts[1]

    return None, None


def _clean_header_path(raw: str) -> str:
    cleaned = raw.rstrip("\r\n").lstrip(" \t")
    if cleaned.startswith('"'):
        scanned = _scan_c_quoted_token(cleaned, 0)
        if scanned is not None:
            return scanned[0]
    if "\t" in cleaned:
        cleaned = cleaned.split("\t", 1)[0]
    return _unquote_git_path(cleaned.strip())


def _parse_binary_differ_line(middle: str) -> tuple[str | None, str | None]:
    """Parse `<old> and <new>` from `Binary files ... differ` or `Files ... differ` safely."""
    if middle.startswith('"'):
        scanned_a = _scan_c_quoted_token(middle, 0)
        if scanned_a is not None:
            a_tok, pos = scanned_a
            if middle[pos:].startswith(" and "):
                b_raw = middle[pos + len(" and ") :]
                raw_new = _clean_header_path(b_raw)
                old_p = None if a_tok == "/dev/null" else _strip_git_prefix(a_tok, "a/")
                new_p = None if raw_new == "/dev/null" else _strip_git_prefix(raw_new, "b/")
                return old_p, new_p

    if middle.startswith("/dev/null and "):
        raw_new = _clean_header_path(middle[len("/dev/null and ") :])
        return None, (None if raw_new == "/dev/null" else _strip_git_prefix(raw_new, "b/"))

    if middle.endswith(" and /dev/null"):
        raw_old = _clean_header_path(middle[: -len(" and /dev/null")])
        return (None if raw_old == "/dev/null" else _strip_git_prefix(raw_old, "a/")), None

    if middle.endswith('"'):
        search_idx = 0
        while True:
            pos = middle.find(' and "', search_idx)
            if pos == -1:
                break
            scanned_b = _scan_c_quoted_token(middle, pos + len(" and "))
            if scanned_b is not None and scanned_b[1] == len(middle):
                raw_old = _clean_header_path(middle[:pos])
                raw_new = scanned_b[0]
                old_p = None if raw_old == "/dev/null" else _strip_git_prefix(raw_old, "a/")
                new_p = None if raw_new == "/dev/null" else _strip_git_prefix(raw_new, "b/")
                return old_p, new_p
            search_idx = pos + 1

    if middle.startswith("a/") and " and b/" in middle:
        idx = 0
        while True:
            pos = middle.find(" and b/", idx)
            if pos == -1:
                break
            left = middle[2:pos]
            right = middle[pos + len(" and b/") :]
            if left == right:
                return left, right
            idx = pos + 1
        left_raw, right_raw = middle.rsplit(" and b/", 1)
        return _strip_git_prefix(_clean_header_path(left_raw), "a/"), _clean_header_path(right_raw)

    if " and " in middle:
        b_old, b_new = middle.rsplit(" and ", 1)
        raw_old = _clean_header_path(b_old)
        raw_new = _clean_header_path(b_new)
        old_p = None if raw_old == "/dev/null" else _strip_git_prefix(raw_old, "a/")
        new_p = None if raw_new == "/dev/null" else _strip_git_prefix(raw_new, "b/")
        return old_p, new_p

    return None, None


def extract_diff_paths(section: str) -> tuple[str | None, str | None]:
    """Extract (old_path, new_path) from a unified git diff section."""
    lines = _split_lines_lf(section, keepends=False)
    if not lines:
        return None, None

    old_path: str | None = None
    new_path: str | None = None

    start_idx = 1 if lines[0].startswith("diff --git ") else 0
    for line in lines[start_idx:]:
        line_clean = line.rstrip("\r")
        if line_clean.startswith("@@ "):
            break
        if line_clean.startswith("--- ") or line_clean.startswith("---\t"):
            raw = _clean_header_path(line_clean[4:])
            if raw != "/dev/null":
                old_path = _strip_git_prefix(raw, "a/")
        elif line_clean.startswith("+++ ") or line_clean.startswith("+++\t"):
            raw = _clean_header_path(line_clean[4:])
            if raw != "/dev/null":
                new_path = _strip_git_prefix(raw, "b/")
        elif line_clean.startswith("rename from "):
            old_path = _unquote_git_path(line_clean[len("rename from ") :].strip())
        elif line_clean.startswith("rename to "):
            new_path = _unquote_git_path(line_clean[len("rename to ") :].strip())
        elif line_clean.startswith("copy from "):
            old_path = _unquote_git_path(line_clean[len("copy from ") :].strip())
        elif line_clean.startswith("copy to "):
            new_path = _unquote_git_path(line_clean[len("copy to ") :].strip())
        elif (line_clean.startswith("Binary files ") or line_clean.startswith("Files ")) and line_clean.endswith(
            " differ"
        ):
            prefix_len = len("Binary files ") if line_clean.startswith("Binary files ") else len("Files ")
            middle = line_clean[prefix_len : -len(" differ")].strip()
            b_old_p, b_new_p = _parse_binary_differ_line(middle)
            if old_path is None and b_old_p is not None:
                old_path = b_old_p
            if new_path is None and b_new_p is not None:
                new_path = b_new_p

    if old_path is not None or new_path is not None:
        return old_path, new_path

    hdr_old, hdr_new = _parse_diff_git_header(lines[0])
    if hdr_old is not None or hdr_new is not None:
        return hdr_old, hdr_new

    return None, lines[0].strip()


def extract_diff_file_path(section: str) -> str:
    old_path, new_path = extract_diff_paths(section)
    return new_path or old_path or ""


def should_skip_diff_file(file_path: str) -> bool:
    lower = file_path.lower()
    return any(lower.endswith(suffix) for suffix in IGNORED_DIFF_SUFFIXES)


def should_skip_diff_section(old_path: str | None, new_path: str | None) -> bool:
    paths = [p for p in (old_path, new_path) if p]
    if not paths:
        return False
    # Never skip protected review/workflow/agent paths regardless of extension tricks.
    if find_protected_review_files(paths):
        return False
    return all(should_skip_diff_file(p) for p in paths)


def _normalize_repo_path(path: str) -> str:
    norm = path.replace("\\", "/").strip()
    while norm.startswith("./"):
        norm = norm[2:]
    return norm.lstrip("/")


def _is_protected_review_path(path: str) -> bool:
    norm_lower = _normalize_repo_path(path).lower()
    if not norm_lower:
        return False
    basename = norm_lower.rsplit("/", 1)[-1]
    if basename in PROTECTED_RULE_BASENAMES:
        return True
    return any(
        norm_lower == prefix.rstrip("/").lower() or norm_lower.startswith(prefix.lower())
        for prefix in PROTECTED_REVIEW_PREFIXES
    )


def find_protected_review_files(files: list[str]) -> list[str]:
    return [path for path in files if _is_protected_review_path(path)]


def _is_binary_diff_section(section: str) -> bool:
    """Detect Git binary diff markers strictly in the section header (before any '@@ ' hunk)."""
    for line in _split_lines_lf(section, keepends=False):
        clean = line.rstrip("\r")
        if clean.startswith("@@ "):
            break
        if clean.startswith("Binary files ") or clean == "GIT binary patch":
            return True
    return False


def _chunk_long_line(prefix: str, line: str, max_chars: int) -> list[str]:
    if max_chars < 1:
        return []
    effective_prefix = prefix if len(prefix) < max_chars else ""
    step = max(1, max_chars - len(effective_prefix))
    if not line:
        return [effective_prefix] if effective_prefix else []
    return [effective_prefix + line[i : i + step] for i in range(0, len(line), step)]


def _split_oversized_section(file_path: str, section: str, max_chars: int) -> list[str]:
    """Split a large file diff (e.g. lockfile) across hunk/line boundaries without dropping lines."""
    if len(section) <= max_chars:
        return [section]

    lines = _split_lines_lf(section, keepends=True)
    header_lines: list[str] = []
    body_start = 0
    for idx, line in enumerate(lines):
        if line.startswith("@@ "):
            body_start = idx
            break
        header_lines.append(line)
    else:
        body_start = len(lines)

    header = "".join(header_lines)
    if len(header) >= max_chars:
        fallback_hdr = f"diff --git a/{file_path} b/{file_path}\n"
        header = fallback_hdr if len(fallback_hdr) < max_chars else ""

    hunks: list[str] = []
    current_hunk: list[str] = []
    for line in lines[body_start:]:
        if line.startswith("@@ ") and current_hunk:
            hunks.append("".join(current_hunk))
            current_hunk = [line]
        else:
            current_hunk.append(line)
    if current_hunk:
        hunks.append("".join(current_hunk))

    if not hunks:
        # Hunkless oversized section: split cleanly across line boundaries without truncation.
        pieces: list[str] = []
        buf: list[str] = []
        buf_len = 0
        for ln in lines:
            if len(ln) > max_chars:
                if buf:
                    pieces.append("".join(buf))
                    buf = []
                    buf_len = 0
                pieces.extend(_chunk_long_line("", ln, max_chars))
            elif buf and buf_len + len(ln) > max_chars:
                pieces.append("".join(buf))
                buf = [ln]
                buf_len = len(ln)
            else:
                buf.append(ln)
                buf_len += len(ln)
        if buf:
            pieces.append("".join(buf))
        if not pieces and section:
            pieces = [section[i : i + max_chars] for i in range(0, len(section), max_chars)]
        return pieces

    pieces = []
    budget = max(1, max_chars - len(header))
    current_body: list[str] = []
    current_len = 0

    for hunk in hunks:
        if len(hunk) > budget:
            if current_body:
                pieces.append(header + "".join(current_body))
                current_body = []
                current_len = 0
            hunk_lines = _split_lines_lf(hunk, keepends=True)
            hunk_hdr = hunk_lines[0] if hunk_lines and hunk_lines[0].startswith("@@ ") else ""

            # Determine piece_prefix for hunk pieces, ensuring piece 2..N retain @@ hunk context
            piece_prefix = ""
            if hunk_hdr:
                if len(header + hunk_hdr) < max_chars:
                    piece_prefix = header + hunk_hdr
                elif len(hunk_hdr) < max_chars:
                    fallback_hdr = f"diff --git a/{file_path} b/{file_path}\n"
                    if len(fallback_hdr + hunk_hdr) < max_chars:
                        piece_prefix = fallback_hdr + hunk_hdr
                    else:
                        piece_prefix = hunk_hdr
                else:
                    core_hdr = re.sub(r"^(@@\s+-[0-9,]+\s+\+[0-9,]+\s+@@).*", r"\1\n", hunk_hdr)
                    if len(core_hdr) < max_chars:
                        piece_prefix = core_hdr
                    elif 3 <= max_chars:
                        piece_prefix = "@@\n" if 3 < max_chars else "@@"
                    else:
                        piece_prefix = hunk_hdr[: max(0, max_chars - 1)] if max_chars > 1 else ""
            elif len(header) < max_chars:
                piece_prefix = header

            line_budget = max(1, max_chars - len(piece_prefix))
            line_buf: list[str] = []
            line_len = 0
            body_lines = hunk_lines[1:] if hunk_hdr else hunk_lines
            for hunk_line in body_lines:
                if len(hunk_line) > line_budget:
                    if line_buf:
                        pieces.append(piece_prefix + "".join(line_buf))
                        line_buf = []
                        line_len = 0
                    pieces.extend(_chunk_long_line(piece_prefix, hunk_line, max_chars))
                elif line_buf and line_len + len(hunk_line) > line_budget:
                    pieces.append(piece_prefix + "".join(line_buf))
                    line_buf = [hunk_line]
                    line_len = len(hunk_line)
                else:
                    line_buf.append(hunk_line)
                    line_len += len(hunk_line)
            if line_buf or (hunk_hdr and not body_lines):
                pieces.append(piece_prefix + "".join(line_buf))
            continue

        if current_body and current_len + len(hunk) > budget:
            pieces.append(header + "".join(current_body))
            current_body = [hunk]
            current_len = len(hunk)
        else:
            current_body.append(hunk)
            current_len += len(hunk)

    if current_body:
        pieces.append(header + "".join(current_body))

    return pieces


def split_diff_into_sections(raw_diff: str) -> list[tuple[str, str]]:
    """Split a unified diff (git or non-git multi-file) into (file_path, section_text) tuples."""
    if not raw_diff.strip():
        return []

    lines = _split_lines_lf(raw_diff, keepends=True)
    has_diff_git = any(line.startswith("diff --git ") for line in lines)

    sections: list[tuple[str, str]] = []
    current_lines: list[str] = []

    if has_diff_git:
        for line in lines:
            if line.startswith("diff --git ") and current_lines:
                section = "".join(current_lines)
                sections.append((extract_diff_file_path(section), section))
                current_lines = [line]
            else:
                current_lines.append(line)
    else:
        for idx, line in enumerate(lines):
            is_new_nongit_file = False
            if current_lines:
                has_content = any(
                    l.startswith(("--- ", "---\t", "Binary files ", "Files ")) for l in current_lines
                )
                if has_content:
                    if line.startswith("diff ") and not line.startswith("diff --git "):
                        is_new_nongit_file = True
                    elif line.startswith("Index: "):
                        is_new_nongit_file = True
                    elif line.startswith("Binary files ") or line.startswith("Files "):
                        is_new_nongit_file = True
                    elif (line.startswith("--- ") or line.startswith("---\t")) and idx + 1 < len(lines):
                        next_line = lines[idx + 1]
                        if next_line.startswith("+++ ") or next_line.startswith("+++\t"):
                            for j in range(idx + 2, min(idx + 6, len(lines))):
                                ahead = lines[j]
                                if (
                                    ahead.startswith("@@ ")
                                    or ahead.startswith("Binary files ")
                                    or ahead.startswith("GIT binary patch")
                                    or ahead.startswith("new file mode ")
                                    or ahead.startswith("deleted file mode ")
                                    or ahead.startswith("index ")
                                    or ahead.startswith("--- ")
                                    or ahead.startswith("diff ")
                                    or ahead.startswith("Index: ")
                                ):
                                    is_new_nongit_file = True
                                    break
                            if not is_new_nongit_file and idx + 2 >= len(lines):
                                is_new_nongit_file = True

            if is_new_nongit_file:
                section = "".join(current_lines)
                sections.append((extract_diff_file_path(section), section))
                current_lines = [line]
            else:
                current_lines.append(line)

    if current_lines:
        section = "".join(current_lines)
        sections.append((extract_diff_file_path(section), section))

    return sections


def _canonical_test_stem(file_path: str) -> tuple[str, bool]:
    """Return `(canonical_stem, is_test_file)` so source and matching test diffs pack together."""
    norm = _normalize_repo_path(file_path).lower()
    parts = [p for p in norm.split("/") if p]
    base = parts[-1] if parts else norm
    stem = base.rsplit(".", 1)[0] if "." in base else base
    is_test = any(p in ("tests", "__tests__", "test") for p in parts[:-1])
    if stem.startswith("test_"):
        stem = stem[len("test_") :]
        is_test = True
    elif stem.endswith("_test"):
        stem = stem[: -len("_test")]
        is_test = True
    elif stem.endswith(".test"):
        stem = stem[: -len(".test")]
        is_test = True
    elif stem.endswith(".spec"):
        stem = stem[: -len(".spec")]
        is_test = True
    return stem, is_test


def _pair_test_sections(items: list[tuple[str, str]]) -> list[tuple[str, str]]:
    """Order matching test file sections adjacent to their source file while preserving other order."""
    source_group: dict[str, int] = {}
    for idx, (fp, _) in enumerate(items):
        stem, is_test = _canonical_test_stem(fp)
        if stem and not is_test and stem not in source_group:
            source_group[stem] = idx

    def _key(entry: tuple[int, tuple[str, str]]) -> tuple[int, int, int]:
        orig_idx, (fp, _) = entry
        stem, is_test = _canonical_test_stem(fp)
        if is_test and stem in source_group:
            return (source_group[stem], 1, orig_idx)
        return (orig_idx, 0, orig_idx)

    return [item for _, item in sorted(enumerate(items), key=_key)]


def filter_and_chunk_diff(
    raw_diff: str, max_chars: int = DEFAULT_MAX_DIFF_CHARS
) -> tuple[list[str], list[str], list[str]]:
    """
    Filter binary/generated build artifacts (preserving lockfiles and protected files)
    and split remaining diffs into bounded chunks.

    Returns:
      (chunks, included_files, skipped_files)
    """
    if max_chars < 1:
        raise ReviewExecutionError(f"max_diff_chars must be >= 1, got {max_chars}.")

    sections = split_diff_into_sections(raw_diff)
    if not sections:
        return [], [], []

    included_files: list[str] = []
    skipped_files: list[str] = []
    reviewable_items: list[tuple[str, str]] = []

    for file_path, section in sections:
        old_path, new_path = extract_diff_paths(section)
        paths = [p for p in (old_path, new_path, file_path) if p]
        is_protected = bool(find_protected_review_files(paths))
        is_binary = _is_binary_diff_section(section)

        if is_binary:
            if is_protected:
                raise ReviewExecutionError(
                    f"Protected review/workflow/agent file modified as unreviewable binary diff: {', '.join(paths)}. "
                    "Failing closed."
                )
            if should_skip_diff_section(old_path, new_path):
                skipped_files.append(file_path)
                continue
            raise ReviewExecutionError(
                f"Reviewable file modified as unreviewable binary diff: {', '.join(paths)}. "
                "Failing closed."
            )

        if not is_protected and should_skip_diff_section(old_path, new_path):
            skipped_files.append(file_path)
            continue

        for candidate_path in (file_path, old_path):
            if candidate_path and candidate_path not in included_files:
                included_files.append(candidate_path)
        for piece in _split_oversized_section(file_path, section, max_chars):
            reviewable_items.append((file_path, piece))

    ordered_sections = [piece for _, piece in _pair_test_sections(reviewable_items)]

    chunks: list[str] = []
    current_chunk: list[str] = []
    current_len = 0

    for section in ordered_sections:
        if current_chunk and current_len + len(section) > max_chars:
            chunks.append("".join(current_chunk))
            current_chunk = [section]
            current_len = len(section)
        else:
            current_chunk.append(section)
            current_len += len(section)

    if current_chunk:
        chunks.append("".join(current_chunk))

    return chunks, included_files, skipped_files


def _is_transient_snapshot_path(rel_path: str) -> bool:
    norm = rel_path.replace("\\", "/").strip("/")
    parts = norm.split("/")
    transient_dirs = {
        ".vscode",
        ".idea",
        ".history",
        "__pycache__",
        ".pytest_cache",
        "node_modules",
        ".next",
        ".worktrees",
    }
    if any(p in transient_dirs for p in parts):
        return True

    transient_prefixes = (
        ".worktrees/",
        ".next/",
        ".pytest_cache/",
        "__pycache__/",
        "node_modules/",
        ".vscode/",
        ".idea/",
        ".history/",
    )
    if any(norm == p.rstrip("/") or norm.startswith(p) for p in transient_prefixes):
        return True

    basename = parts[-1] if parts else norm
    transient_suffixes = (
        ".pyc",
        ".pyo",
        ".DS_Store",
        ".tsbuildinfo",
        ".swp",
        ".swo",
        ".swx",
        "~",
        ".tmp",
        ".bak",
    )
    if basename.endswith(transient_suffixes):
        return True

    if basename.startswith(".#") or (basename.startswith("#") and basename.endswith("#")):
        return True

    return False


def _hash_path_bytes(hasher: "hashlib._Hash", target: Path) -> None:
    try:
        st = os.lstat(target)
    except OSError:
        hasher.update(b"missing\0")
        return

    if stat.S_ISLNK(st.st_mode):
        hasher.update(b"symlink:")
        try:
            hasher.update(os.readlink(target).encode("utf-8", errors="replace"))
        except OSError:
            hasher.update(b"broken\0")
        return

    # Skip special devices, named pipes, and sockets to avoid hangs and illegal I/O
    if stat.S_ISFIFO(st.st_mode) or stat.S_ISSOCK(st.st_mode) or stat.S_ISCHR(st.st_mode) or stat.S_ISBLK(st.st_mode):
        hasher.update(f"special:{st.st_mode}:{st.st_size}\0".encode("utf-8"))
        return

    if stat.S_ISREG(st.st_mode):
        try:
            with target.open("rb") as fh:
                while True:
                    buf = fh.read(65_536)
                    if not buf:
                        break
                    hasher.update(buf)
        except PermissionError:
            # Catch PermissionError on locked Windows files by recording file presence and size
            hasher.update(f"locked:{st.st_size}\0".encode("utf-8"))


def _hash_extra_path(hasher: "hashlib._Hash", repo_root: Path, rel: str) -> None:
    target = repo_root / rel
    if target.exists() or target.is_symlink():
        hasher.update(rel.encode("utf-8"))
        try:
            _hash_path_bytes(hasher, target)
        except OSError as exc:
            raise ReviewExecutionError(
                f"Unable to hash workspace path {rel!r} during safety snapshot: {exc}"
            ) from exc
        hasher.update(b"\0")


def snapshot_workspace(repo_root: Path, ignore_transient: bool = False) -> str:
    """
    Create a cryptographic fingerprint of HEAD, refs, git index, working tree,
    non-transient ignored files (e.g. .env), and Git internal configs/hooks.
    Used before and after invoking `agy` to guarantee the reviewer never mutates code.
    """
    is_git = run_git(["rev-parse", "--is-inside-work-tree"], cwd=repo_root, check=False)
    if is_git.returncode != 0:
        return "non-git"

    hasher = hashlib.sha256()
    head_sha = run_git(["rev-parse", "--verify", "--quiet", "HEAD"], cwd=repo_root, check=False)
    hasher.update(head_sha.stdout.strip().encode("utf-8"))
    hasher.update(b"\0")

    refs_res = run_git(["for-each-ref", "--format=%(refname) %(objectname)"], cwd=repo_root, check=False)
    hasher.update(refs_res.stdout.encode("utf-8"))
    hasher.update(b"\0")

    status_raw = subprocess.run(
        ["git", "status", "--porcelain=v1", "--untracked-files=all", "-z"],
        cwd=str(repo_root),
        capture_output=True,
        text=False,
        check=False,
    )
    if status_raw.returncode != 0:
        raise ReviewExecutionError(
            f"git status failed during workspace snapshot: {status_raw.stderr.decode('utf-8', errors='replace').strip()}"
        )

    entries = status_raw.stdout.split(b"\0")
    untracked_files: list[str] = []
    dirty_tracked_files: list[str] = []
    idx = 0
    while idx < len(entries):
        entry = entries[idx]
        idx += 1
        if not entry:
            continue
        decoded = entry.decode("utf-8", errors="replace")
        status_code = decoded[:2]
        rel = decoded[3:] if len(decoded) > 3 else ""
        if status_code[0] in ("R", "C") and idx < len(entries):
            idx += 1  # consume secondary rename/copy source path
        if ignore_transient and _is_transient_snapshot_path(rel):
            continue
        hasher.update(decoded.encode("utf-8"))
        hasher.update(b"\0")
        if status_code == "??":
            untracked_files.append(rel)
        elif rel:
            dirty_tracked_files.append(rel)

    for diff_args in (
        ["--raw", "--no-abbrev", "--"],
        ["--cached", "--raw", "--no-abbrev", "--"],
        ["--"],
        ["--cached", "--"],
    ):
        diff_res = _run_git_diff(diff_args, cwd=repo_root)
        hasher.update(diff_res.stdout.encode("utf-8"))
        hasher.update(b"\0")

    hashed_paths: set[str] = set()
    # Hash untracked and dirty tracked file bytes incrementally so binary edits are also detected.
    for rel in sorted(set(untracked_files + dirty_tracked_files)):
        hashed_paths.add(rel)
        _hash_extra_path(hasher, repo_root, rel)

    # Hash non-transient gitignored files (e.g. .env) without walking node_modules/.next.
    ignored_raw = subprocess.run(
        ["git", "status", "--porcelain=v1", "--ignored=matching", "-z"],
        cwd=str(repo_root),
        capture_output=True,
        text=False,
        check=False,
    )
    if ignored_raw.returncode == 0:
        for entry in ignored_raw.stdout.split(b"\0"):
            if not entry:
                continue
            decoded = entry.decode("utf-8", errors="replace")
            if not decoded.startswith("!! "):
                continue
            rel = decoded[3:]
            if ignore_transient and _is_transient_snapshot_path(rel):
                continue
            hasher.update(decoded.encode("utf-8"))
            hasher.update(b"\0")
            if not rel.endswith("/") and rel not in hashed_paths:
                hashed_paths.add(rel)
                _hash_extra_path(hasher, repo_root, rel)

    # Also hash any files under agy auto-discovered config roots even if their parent directory is gitignored.
    for cfg_root in (".agent", ".agents", "_agent", "_agents"):
        cfg_dir = repo_root / cfg_root
        if cfg_dir.is_dir():
            for child in sorted(cfg_dir.rglob("*")):
                if child.is_file() or child.is_symlink():
                    rel_child = child.relative_to(repo_root).as_posix()
                    if rel_child not in hashed_paths:
                        hashed_paths.add(rel_child)
                        _hash_extra_path(hasher, repo_root, rel_child)

    # Include .git/config and the contents of .git/hooks/ in the snapshot hash to detect stealth hook and configuration tampering.
    dot_git = repo_root / ".git"
    git_dir = dot_git if dot_git.is_dir() else None
    common_dir: Path | None = None
    if dot_git.is_file():
        try:
            content = dot_git.read_text(encoding="utf-8", errors="replace").strip()
            if content.startswith("gitdir:"):
                gd_raw = content[len("gitdir:") :].strip()
                gd_path = Path(gd_raw)
                if not gd_path.is_absolute():
                    gd_path = (repo_root / gd_path).resolve()
                if gd_path.exists():
                    git_dir = gd_path
                    commondir_file = gd_path / "commondir"
                    if commondir_file.exists():
                        cd_raw = commondir_file.read_text(encoding="utf-8", errors="replace").strip()
                        cd_path = Path(cd_raw)
                        if not cd_path.is_absolute():
                            cd_path = (gd_path / cd_path).resolve()
                        if cd_path.exists():
                            common_dir = cd_path
        except OSError:
            pass

    config_candidates: list[tuple[str, Path]] = []
    if (dot_git / "config").exists():
        config_candidates.append((".git/config", dot_git / "config"))
    if git_dir and git_dir != dot_git and (git_dir / "config").exists():
        config_candidates.append(("git_dir/config", git_dir / "config"))
    if common_dir and (common_dir / "config").exists():
        config_candidates.append(("common_dir/config", common_dir / "config"))
    if git_dir and (git_dir / "config.worktree").exists():
        config_candidates.append(("git_dir/config.worktree", git_dir / "config.worktree"))

    for label, cfg_path in config_candidates:
        hasher.update(label.encode("utf-8"))
        hasher.update(b"\0")
        _hash_path_bytes(hasher, cfg_path)
        hasher.update(b"\0")

    hook_dirs: list[Path] = []
    if (dot_git / "hooks").is_dir():
        hook_dirs.append(dot_git / "hooks")
    if git_dir and (git_dir / "hooks").is_dir() and (git_dir / "hooks") not in hook_dirs:
        hook_dirs.append(git_dir / "hooks")
    if common_dir and (common_dir / "hooks").is_dir() and (common_dir / "hooks") not in hook_dirs:
        hook_dirs.append(common_dir / "hooks")

    for hdir in hook_dirs:
        for hook_file in sorted(hdir.rglob("*")):
            if hook_file.is_file() or hook_file.is_symlink():
                rel_h = str(hook_file.relative_to(hdir))
                hasher.update(f".git/hooks/{rel_h}\0".encode("utf-8"))
                _hash_path_bytes(hasher, hook_file)
                hasher.update(b"\0")

    return hasher.hexdigest()


def validate_auth_environment(mode: str, auth_mode: str, env: dict[str, str]) -> None:
    """
    Validate authentication prerequisites fail-closed for subscription-backed `agy` execution.
    """
    valid_modes = {"local", "self-hosted"}
    if auth_mode not in valid_modes:
        raise ReviewExecutionError(
            f"Unsupported AGY_AUTH_MODE={auth_mode!r}. Expected one of: {', '.join(sorted(valid_modes))}."
        )

    if mode == "pr" and auth_mode == "local":
        raise ReviewExecutionError(
            "AGY_AUTH_MODE='local' is forbidden in PR/CI mode. Do not assume cached local "
            "credentials exist on GitHub-hosted runners; use 'self-hosted' on an isolated "
            "`agy` intelligence node runner."
        )

    if auth_mode == "self-hosted" and env.get("RUNNER_ENVIRONMENT") == "github-hosted":
        raise ReviewExecutionError(
            "AGY_AUTH_MODE='self-hosted' cannot run on ephemeral GitHub-hosted runners "
            "(no authenticated agy session). Route this job to your isolated self-hosted "
            "`agy` intelligence node runner."
        )


def _diff_fence(diff_chunk: str) -> str:
    """Return a backtick fence longer than any backtick run in `diff_chunk` to prevent breakout."""
    runs = re.findall(r"`{3,}", diff_chunk)
    longest = max((len(r) for r in runs), default=2)
    return "`" * max(3, longest + 1)


def _extract_chunk_files(diff_chunk: str) -> list[str]:
    files: list[str] = []
    for _, sec in split_diff_into_sections(diff_chunk):
        fp = extract_diff_file_path(sec)
        if fp and fp not in files:
            files.append(fp)
    return files


def _detect_context_skew(
    repo_root: Path | None,
    pushed_ref: str | None = None,
    pushed_sha: str | None = None,
) -> bool:
    """Detect local pre-push context skew: uncommitted changes or mismatched branch/HEAD."""
    if repo_root is None:
        return False
    try:
        # 1. Check if repo_root has uncommitted modifications (working tree or index)
        status_res = subprocess.run(
            ["git", "status", "--porcelain=v1", "--untracked-files=all", "-z"],
            cwd=str(repo_root),
            capture_output=True,
            text=False,
            check=False,
        )
        if status_res.returncode == 0:
            entries = status_res.stdout.split(b"\0")
            idx = 0
            while idx < len(entries):
                raw_entry = entries[idx]
                idx += 1
                if not raw_entry:
                    continue
                decoded = raw_entry.decode("utf-8", errors="replace")
                status_code = decoded[:2]
                path = decoded[3:] if len(decoded) > 3 else ""
                if status_code[0] in ("R", "C") and idx < len(entries):
                    idx += 1
                if path and not _is_transient_snapshot_path(path):
                    return True

        # 2. Check if current checked-out HEAD differs from the ref being pushed
        head_sha_res = subprocess.run(
            ["git", "rev-parse", "--verify", "--quiet", "HEAD"],
            cwd=str(repo_root),
            capture_output=True,
            text=True,
            check=False,
        )
        head_sha = head_sha_res.stdout.strip() if head_sha_res.returncode == 0 else ""

        branch_res = subprocess.run(
            ["git", "symbolic-ref", "--quiet", "HEAD"],
            cwd=str(repo_root),
            capture_output=True,
            text=True,
            check=False,
        )
        current_branch = branch_res.stdout.strip() if branch_res.returncode == 0 else ""

        if pushed_ref:
            pref = pushed_ref.strip()
            if current_branch:
                short_pushed = pref[len("refs/heads/") :] if pref.startswith("refs/heads/") else pref
                short_curr = current_branch[len("refs/heads/") :] if current_branch.startswith("refs/heads/") else current_branch
                if short_pushed != short_curr:
                    return True
            else:
                return True

        if pushed_sha and head_sha:
            peeled_pushed = subprocess.run(
                ["git", "rev-parse", "--verify", "--quiet", "--end-of-options", f"{pushed_sha.strip()}^{{commit}}"],
                cwd=str(repo_root),
                capture_output=True,
                text=True,
                check=False,
            )
            target_sha = (
                peeled_pushed.stdout.strip()
                if peeled_pushed.returncode == 0 and peeled_pushed.stdout.strip()
                else pushed_sha.strip()
            )
            if target_sha != head_sha:
                return True
    except Exception:
        pass
    return False


def _format_file_list(files: list[str], limit: int, empty_label: str = "none") -> str:
    if not files:
        return empty_label
    if len(files) <= limit:
        return ", ".join(files)
    remaining = len(files) - limit
    return f"{', '.join(files[:limit])}, ... (+{remaining} more)"


def build_review_prompt(
    prompt_template: str,
    agents_md: str,
    diff_chunk: str,
    included_files: list[str],
    skipped_files: list[str],
    protected_files: list[str],
    ranges: list[str],
    batch_index: int,
    batch_total: int,
    repo_root: Path | None = None,
    pushed_ref: str | None = None,
    pushed_sha: str | None = None,
    context_skew: bool | None = None,
    is_skewed: bool | None = None,
) -> str:
    fence = _diff_fence(diff_chunk)
    batch_files = _extract_chunk_files(diff_chunk)

    has_skew = False
    if context_skew is True or is_skewed is True:
        has_skew = True
    elif context_skew is False or is_skewed is False:
        has_skew = False
    elif repo_root is not None:
        has_skew = _detect_context_skew(repo_root, pushed_ref=pushed_ref, pushed_sha=pushed_sha)

    sections = [prompt_template.strip()]
    if agents_md.strip():
        sections.extend(
            [
                "\n---\n## Repository `AGENTS.md` (Authoritative Rules)\n",
                agents_md.strip(),
            ]
        )

    sections.extend(
        [
            "\n---\n## Review Metadata\n",
            f"- Commit/PR Scope: {', '.join(ranges) if ranges else 'manual diff'}",
            f"- Diff Batch: {batch_index} of {batch_total}",
            f"- Files In This Batch ({len(batch_files)}): {', '.join(batch_files) or 'see diff'}",
        ]
    )
    if batch_total > 1:
        sections.append(
            f"- All Reviewable Changed Files ({len(included_files)}): "
            f"{_format_file_list(included_files, MAX_METADATA_INCLUDED_FILES)}"
        )
    if has_skew:
        sections.append(
            "- ALERT — Local Workspace State Differs from Outgoing Commit: "
            "Working tree is dirty or HEAD differs from the pushed ref. "
            "Inspect the Unified Git Diff directly and do not rely on local file contents."
        )
    if batch_total > 1:
        sections.append(
            "- Multi-Batch Note: Other changed files (including test files) may appear in other batches; "
            "do not report missing test coverage for a file if corresponding test files appear in All Reviewable Changed Files."
        )
    if protected_files:
        sections.append(
            "- ALERT — Protected Workflow/Reviewer/Runner Files Touched: "
            + ", ".join(protected_files)
            + " (Audit strictly for any attempt to weaken, bypass, or tamper with review protections.)"
        )
    if skipped_files:
        sections.append(
            f"- Omitted Binary/Generated Files ({len(skipped_files)}): "
            f"{_format_file_list(skipped_files, MAX_METADATA_SKIPPED_FILES)}"
        )
    sections.extend(
        [
            "\n---\n## Unified Git Diff To Review\n",
            f"{fence}diff",
            diff_chunk.rstrip(),
            fence,
            "\nReturn strictly the JSON object matching the provided schema. Do not modify any files or run any commands.",
        ]
    )
    return "\n".join(sections)


def validate_review_payload(payload: Any) -> dict[str, Any]:
    """Strictly validate the structured review JSON payload. Fail closed on any violation."""
    if not isinstance(payload, dict):
        raise ReviewExecutionError(f"Review payload must be a JSON object, got {type(payload).__name__}.")

    summary = payload.get("summary")
    if not isinstance(summary, str) or not summary.strip():
        raise ReviewExecutionError("Review payload missing non-empty string field 'summary'.")

    findings = payload.get("findings")
    if not isinstance(findings, list):
        raise ReviewExecutionError("Review payload field 'findings' must be a JSON array.")

    validated_findings: list[dict[str, Any]] = []
    for idx, item in enumerate(findings):
        if not isinstance(item, dict):
            raise ReviewExecutionError(f"Finding #{idx} must be a JSON object.")

        missing = [k for k in REQUIRED_FINDING_FIELDS if k not in item]
        if missing:
            raise ReviewExecutionError(f"Finding #{idx} missing required fields: {', '.join(missing)}.")

        raw_severity = item["severity"]
        severity = raw_severity.strip().upper() if isinstance(raw_severity, str) else raw_severity
        if not isinstance(severity, str) or severity not in ALLOWED_SEVERITIES:
            raise ReviewExecutionError(
                f"Finding #{idx} has invalid severity {raw_severity!r}; allowed: {ALLOWED_SEVERITIES}."
            )

        raw_category = item["category"]
        category = raw_category.strip().lower() if isinstance(raw_category, str) else raw_category
        if not isinstance(category, str) or category not in ALLOWED_CATEGORIES:
            raise ReviewExecutionError(
                f"Finding #{idx} has invalid category {raw_category!r}; allowed: {sorted(ALLOWED_CATEGORIES)}."
            )

        file_path = item["file"]
        if not isinstance(file_path, str) or not file_path.strip():
            raise ReviewExecutionError(f"Finding #{idx} must have a non-empty string 'file'.")

        line = item["line"]
        if isinstance(line, bool) or not isinstance(line, int) or line < 1:
            raise ReviewExecutionError(f"Finding #{idx} must have a positive integer 'line' (>= 1), got {line!r}.")

        explanation = item["explanation"]
        if not isinstance(explanation, str) or not explanation.strip():
            raise ReviewExecutionError(f"Finding #{idx} must have a non-empty string 'explanation'.")

        suggested_fix = item["suggested_fix"]
        if not isinstance(suggested_fix, str) or not suggested_fix.strip():
            raise ReviewExecutionError(f"Finding #{idx} must have a non-empty string 'suggested_fix'.")

        validated_findings.append(
            {
                "severity": severity,
                "category": category,
                "file": file_path.strip(),
                "line": line,
                "explanation": explanation.strip(),
                "suggested_fix": suggested_fix.strip(),
            }
        )

    return {"summary": summary.strip(), "findings": validated_findings}


def _unwrap_single_json_envelope(parsed: dict[str, Any]) -> dict[str, Any]:
    if parsed.get("event") == "result":
        res = parsed.get("result")
        if not isinstance(res, dict):
            raise ReviewExecutionError("agy stream-json 'result' event missing 'result' object.")
        return res
    if parsed.get("event") == "error":
        raise ReviewExecutionError(f"agy stream error: {parsed.get('error') or parsed}")
    if "event" in parsed:
        raise ReviewExecutionError("agy stream-json output ended without a terminal 'result' event.")
    return parsed


def _extract_envelope_from_stdout(raw_stdout: str) -> dict[str, Any]:
    """Extract the terminal `agy` result envelope from either JSON or stream-json NDJSON output."""
    stripped = raw_stdout.strip()
    try:
        parsed = json.loads(stripped)
        if isinstance(parsed, dict):
            return _unwrap_single_json_envelope(parsed)
        raise ReviewExecutionError("agy JSON envelope must be a JSON object.")
    except json.JSONDecodeError:
        pass

    # If the full stdout didn't parse as a single JSON document (e.g. startup noise preceded '{'),
    # try locating the first JSON object from the first '{' to last '}' before falling back to NDJSON.
    start_idx = stripped.find("{")
    end_idx = stripped.rfind("}")
    if start_idx != -1 and end_idx > start_idx:
        try:
            parsed = json.loads(stripped[start_idx : end_idx + 1])
            if isinstance(parsed, dict):
                return _unwrap_single_json_envelope(parsed)
        except json.JSONDecodeError:
            pass

    result_envelope: dict[str, Any] | None = None
    last_error: str | None = None
    parsed_any_event = False
    for raw_line in raw_stdout.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        try:
            event_obj = json.loads(line)
        except json.JSONDecodeError as exc:
            if not parsed_any_event:
                # Tolerate startup banners, compiler messages, or CLI warnings before NDJSON stream starts
                continue
            raise ReviewExecutionError(
                f"agy returned malformed JSON/NDJSON output: {exc}. Raw line prefix: {line[:300]!r}"
            ) from exc
        if not isinstance(event_obj, dict):
            raise ReviewExecutionError("agy NDJSON event must be a JSON object.")
        parsed_any_event = True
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
    if parsed_any_event:
        raise ReviewExecutionError("agy stream-json output ended without a terminal 'result' event.")
    raise ReviewExecutionError(f"agy returned malformed JSON envelope. Raw output prefix: {raw_stdout[:300]!r}")


def _parse_response_json(response_text: str) -> Any:
    cleaned = response_text.strip()
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        pass

    fence_match = re.search(r"```(?:json)?\s*\n(.*?)\n```", cleaned, flags=re.DOTALL | re.IGNORECASE)
    if fence_match:
        try:
            return json.loads(fence_match.group(1).strip())
        except json.JSONDecodeError as exc:
            raise ReviewExecutionError(f"agy response is not valid JSON matching schema: {exc}") from exc

    raise ReviewExecutionError("agy response is not valid JSON matching schema.")


def parse_agy_envelope(raw_stdout: str, raw_stderr: str, returncode: int) -> dict[str, Any]:
    """Parse and validate the `json` or `stream-json` envelope produced by `agy`."""
    if returncode != 0:
        combined_output = f"{raw_stderr}\n{raw_stdout}".lower()
        if (
            "unrecognized" in combined_output
            or "unknown flag" in combined_output
            or "unknown option" in combined_output
            or "flag provided but not defined" in combined_output
            or "no such option" in combined_output
            or "invalid option" in combined_output
        ) and (
            "--input-format" in combined_output
            or "--output-format" in combined_output
            or "input-format" in combined_output
            or "output-format" in combined_output
        ):
            raise ReviewExecutionError(
                "The installed 'agy' binary does not support required flags (--input-format / --output-format). "
                "Please upgrade agy by running:\n"
                "  curl -fsSL https://antigravity.google/cli/install.sh | bash"
            )
        detail = raw_stderr.strip() or raw_stdout.strip() or f"exit code {returncode}"
        raise ReviewExecutionError(f"agy exited with status {returncode}: {detail[:600]}")

    if not raw_stdout.strip():
        raise ReviewExecutionError(
            f"agy produced empty stdout. stderr: {raw_stderr.strip()[:400]}"
        )

    envelope = _extract_envelope_from_stdout(raw_stdout)

    status = envelope.get("status")
    error = envelope.get("error")
    if status != "SUCCESS" or error:
        raise ReviewExecutionError(
            f"agy execution did not succeed (status={status!r}, error={error!r})."
        )

    structured = envelope.get("structured_output")
    if structured is None:
        response_text = envelope.get("response")
        if not isinstance(response_text, str) or not response_text.strip():
            raise ReviewExecutionError("agy envelope missing both 'structured_output' and 'response'.")
        structured = _parse_response_json(response_text)

    return validate_review_payload(structured)


def _resolve_agy_binary(agy_bin: str, env: dict[str, str]) -> str:
    path_env = env.get("PATH")
    has_sep = "/" in agy_bin or "\\" in agy_bin
    if not has_sep:
        resolved = shutil.which(agy_bin, path=path_env)
    else:
        candidate = Path(agy_bin)
        if candidate.is_file():
            resolved = str(candidate)
        else:
            resolved = shutil.which(agy_bin, path=path_env)
    if not resolved or not Path(resolved).is_file():
        raise ReviewExecutionError(
            f"Antigravity CLI binary {agy_bin!r} not found in PATH. Install `agy` or set AGY_BIN."
        )
    return resolved


def invoke_agy(
    prompt: str,
    schema_path: Path,
    repo_root: Path,
    agy_bin: str,
    agent_name: str,
    model: str | None,
    timeout_seconds: int,
    env: dict[str, str],
    ignore_transient: bool = False,
) -> dict[str, Any]:
    """Execute `agy` in read-only headless stream-json mode and enforce workspace immutability."""
    resolved_bin = _resolve_agy_binary(agy_bin, env)

    cmd = [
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
        "--print-timeout",
        f"{timeout_seconds}s",
    ]
    if model:
        cmd.extend(["--model", model])

    stdin_payload = json.dumps({"event": "user", "message": {"content": prompt}}, ensure_ascii=False) + "\n"

    before_snapshot = snapshot_workspace(repo_root, ignore_transient=ignore_transient)
    completed: subprocess.CompletedProcess[str] | None = None
    exec_error: ReviewExecutionError | None = None
    try:
        raw_completed = subprocess.run(
            cmd,
            cwd=str(repo_root),
            env=env,
            input=stdin_payload.encode("utf-8"),
            capture_output=True,
            text=False,
            timeout=timeout_seconds + 30,
            check=False,
        )
        completed = subprocess.CompletedProcess(
            args=raw_completed.args,
            returncode=raw_completed.returncode,
            stdout=raw_completed.stdout.decode("utf-8", errors="replace"),
            stderr=raw_completed.stderr.decode("utf-8", errors="replace"),
        )
    except subprocess.TimeoutExpired as exc:
        exec_error = ReviewExecutionError(
            f"agy review timed out after {timeout_seconds + 30}s."
        )
        exec_error.__cause__ = exc
    except OSError as exc:
        exec_error = ReviewExecutionError(f"Failed to launch agy binary {resolved_bin!r}: {exc}")
        exec_error.__cause__ = exc
    except Exception as exc:
        exec_error = ReviewExecutionError(f"Unexpected error executing agy binary {resolved_bin!r}: {exc}")
        exec_error.__cause__ = exc
    finally:
        after_snapshot = snapshot_workspace(repo_root, ignore_transient=ignore_transient)

    if before_snapshot != after_snapshot:
        raise ReviewExecutionError(
            "SAFETY VIOLATION: Repository working tree or index changed during AI review execution. "
            "Reviewers are strictly read-only; failing closed."
        )

    if exec_error is not None:
        raise exec_error

    assert completed is not None
    return parse_agy_envelope(completed.stdout, completed.stderr, completed.returncode)


def evaluate_findings(findings: list[dict[str, Any]]) -> tuple[str, int, dict[str, int]]:
    """Deterministically compute verdict and exit code from validated findings."""
    counts = {sev: 0 for sev in ALLOWED_SEVERITIES}
    for finding in findings:
        counts[finding["severity"]] += 1

    blocking_count = sum(counts[sev] for sev in BLOCKING_SEVERITIES)
    if blocking_count > 0:
        return "BLOCK", 1, counts
    return "PASS", 0, counts


def format_terminal_report(report: dict[str, Any]) -> str:
    verdict = report["verdict"]
    counts = report["counts"]
    lines = [
        "=" * 72,
        f"Antigravity (`agy`) AI Code Review — {verdict}",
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
        severity_rank = {sev: i for i, sev in enumerate(ALLOWED_SEVERITIES)}
        for idx, item in enumerate(
            sorted(findings, key=lambda f: (severity_rank[f["severity"]], f["file"], f["line"])),
            start=1,
        ):
            lines.append(
                f"{idx}. [{item['severity']}] ({item['category']}) {item['file']}:{item['line']}"
            )
            lines.append(f"   Explanation  : {item['explanation']}")
            lines.append(f"   Suggested Fix: {item['suggested_fix']}")
    lines.append("=" * 72)
    return "\n".join(lines)


def _escape_md_cell(value: str) -> str:
    return value.replace("\r\n", "\n").replace("\r", "\n").replace("|", "\\|").replace("\n", "<br>")


def _escape_md_inline(value: str) -> str:
    return value.replace("\r\n", " ").replace("\r", " ").replace("\n", " ").replace("`", "'")


def format_markdown_report(report: dict[str, Any]) -> str:
    verdict = report["verdict"]
    badge = (
        ":white_check_mark: **PASSED**"
        if verdict == "PASS"
        else (":no_entry: **BLOCKED**" if verdict == "BLOCK" else ":x: **FAILED CLOSED (ERROR)**")
    )
    counts = report["counts"]
    lines = [
        COMMENT_MARKER,
        f"## Antigravity (`agy`) AI Code Review — {badge}",
        "",
        f"**Summary:** {_escape_md_cell(report['summary'])}",
        "",
        (
            f"| CRITICAL | HIGH | MEDIUM | LOW |\n"
            f"| :---: | :---: | :---: | :---: |\n"
            f"| {counts['CRITICAL']} | {counts['HIGH']} | {counts['MEDIUM']} | {counts['LOW']} |"
        ),
        "",
    ]

    if report.get("error"):
        lines.extend(
            [
                "> [!CAUTION]",
                f"> Review failed closed due to an execution/validation error: `{_escape_md_inline(str(report['error']))}`",
                "",
            ]
        )

    findings = report.get("findings", [])
    footer_lines = [
        "",
        "_Policy: `CRITICAL` and `HIGH` findings, as well as review execution errors, block merges._",
    ]
    if findings:
        lines.extend(
            [
                "### Findings",
                "",
                "| Severity | Category | Location | Explanation | Suggested Fix |",
                "| :--- | :--- | :--- | :--- | :--- |",
            ]
        )
        severity_rank = {sev: i for i, sev in enumerate(ALLOWED_SEVERITIES)}
        sorted_findings = sorted(
            findings, key=lambda f: (severity_rank[f["severity"]], f["file"], f["line"])
        )
        current_chars = sum(len(ln) + 1 for ln in lines) + sum(len(ln) + 1 for ln in footer_lines) + 120
        omitted = 0
        for item in sorted_findings:
            location = f"`{_escape_md_inline(item['file'])}:{item['line']}`"
            row = (
                f"| **{item['severity']}** | `{item['category']}` | {location} | "
                f"{_escape_md_cell(item['explanation'])} | {_escape_md_cell(item['suggested_fix'])} |"
            )
            if current_chars + len(row) + 1 > MAX_MARKDOWN_COMMENT_CHARS:
                omitted += 1
                continue
            lines.append(row)
            current_chars += len(row) + 1
        if omitted:
            lines.append("")
            lines.append(
                f"_({omitted} additional finding(s) omitted to stay within GitHub PR comment size limits; see uploaded JSON artifact.)_"
            )
    elif verdict == "PASS":
        lines.append("_No findings reported._")

    lines.extend(footer_lines)
    return "\n".join(lines)


def write_optional_outputs(
    report: dict[str, Any], json_out: str | None, markdown_out: str | None
) -> None:
    if json_out:
        out_path = Path(json_out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    if markdown_out:
        md_path = Path(markdown_out)
        md_path.parent.mkdir(parents=True, exist_ok=True)
        md_path.write_text(format_markdown_report(report) + "\n", encoding="utf-8")


def _parse_positive_int(raw_value: str | None, name: str, default: int) -> int:
    text = str(default) if raw_value is None else raw_value.strip()
    if not text:
        raise ReviewExecutionError(f"{name} must be a positive integer, got empty string.")
    try:
        parsed = int(text)
    except ValueError as exc:
        raise ReviewExecutionError(f"{name} must be a positive integer, got {raw_value!r}.") from exc
    if parsed < 1:
        raise ReviewExecutionError(f"{name} must be >= 1, got {parsed}.")
    return parsed


_BENIGN_SUMMARY_RE = re.compile(
    r"\b(?:no\s+(?:blocking\s+)?(?:issues|findings|problems|defects)\b|looks?\s+good\b|clean\s+(?:change|diff|pr)\b)",
    re.IGNORECASE,
)


def _deduplicate_findings(findings: list[dict[str, Any]]) -> list[dict[str, Any]]:
    seen: set[tuple[str, str, str, int, str]] = set()
    deduped: list[dict[str, Any]] = []
    for item in findings:
        key = (
            item["severity"],
            item["category"],
            item["file"],
            item["line"],
            item["explanation"],
        )
        if key not in seen:
            seen.add(key)
            deduped.append(item)
    return deduped


def _summarize_batches(
    batch_summaries: list[str],
    findings: list[dict[str, Any]],
    verdict: str,
    counts: dict[str, int],
) -> str:
    """Synthesize a coherent summary across multiple diff batches without contradictions."""
    cleaned = [s.strip() for s in batch_summaries if s and s.strip()]
    if not cleaned:
        return f"Reviewed {len(batch_summaries)} batch(es): {verdict}."
    if len(cleaned) == 1:
        return cleaned[0]
    if findings:
        relevant = [s for s in cleaned if not _BENIGN_SUMMARY_RE.search(s)]
        selected = relevant or cleaned
    else:
        selected = cleaned
    headline = (
        f"Reviewed {len(batch_summaries)} batches ({verdict}: "
        f"CRITICAL={counts['CRITICAL']}, HIGH={counts['HIGH']}, "
        f"MEDIUM={counts['MEDIUM']}, LOW={counts['LOW']})."
    )
    details = " ".join(dict.fromkeys(selected))
    return f"{headline} {details}".strip()


def _parse_bool_flag(cli_flag: bool, env_value: str | None) -> bool:
    if cli_flag:
        return True
    if not env_value:
        return False
    return env_value.strip().lower() in {"1", "true", "yes", "on"}


def _emit_error_report(
    *,
    mode: str,
    auth_mode: str,
    summary: str,
    error_text: str,
    collected_findings: list[dict[str, Any]],
    json_out: str | None,
    markdown_out: str | None,
) -> int:
    deduped = _deduplicate_findings(collected_findings)
    _, _, counts = evaluate_findings(deduped)
    report = {
        "verdict": "ERROR",
        "exit_code": 2,
        "mode": mode,
        "auth_mode": auth_mode,
        "summary": summary,
        "error": error_text,
        "counts": counts,
        "findings": deduped,
    }
    try:
        write_optional_outputs(report, json_out, markdown_out)
    except OSError as io_exc:
        print(f"[ai-review] WARNING: unable to write report outputs: {io_exc}", file=sys.stderr)
    print(format_terminal_report(report), file=sys.stderr)
    return 2


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Run centralized read-only AI code review using Antigravity CLI (`agy`)."
    )
    parser.add_argument(
        "--mode",
        choices=("pre-push", "pr", "diff"),
        required=True,
        help="Execution mode: local pre-push hook, GitHub Actions PR, or explicit diff file.",
    )
    parser.add_argument("--base-sha", default=os.environ.get("BASE_SHA", ""), help="PR base commit SHA.")
    parser.add_argument("--head-sha", default=os.environ.get("HEAD_SHA", ""), help="PR head commit SHA.")
    parser.add_argument("--diff-file", help="Path to unified diff file (use '-' for stdin) in diff mode.")
    parser.add_argument("--refs-file", help="Optional file containing git pre-push stdin lines.")
    parser.add_argument(
        "--remote-name",
        default=os.environ.get("AGY_REMOTE_NAME", "origin"),
        help="Git remote name for pre-push base resolution.",
    )
    parser.add_argument(
        "--repo-root",
        default=str(repo_root_from_script()),
        help="Repository root directory.",
    )
    parser.add_argument(
        "--auth-mode",
        default="",
        help="Auth mode: local or self-hosted (defaults by --mode / AGY_AUTH_MODE).",
    )
    parser.add_argument("--agy-bin", default=os.environ.get("AGY_BIN", "agy"), help="Path or name of agy CLI.")
    parser.add_argument(
        "--agent",
        default=os.environ.get("AGY_REVIEW_AGENT", "ai-code-reviewer"),
        help="Read-only Antigravity agent name.",
    )
    parser.add_argument(
        "--model",
        default=os.environ.get("AGY_MODEL", ""),
        help="Optional model override (defaults to agy configured model).",
    )
    parser.add_argument(
        "--timeout",
        default=os.environ.get("AGY_REVIEW_TIMEOUT"),
        help="Timeout in seconds per agy review invocation.",
    )
    parser.add_argument(
        "--total-timeout",
        default=os.environ.get("AGY_TOTAL_TIMEOUT"),
        help="Global timeout in seconds across all batches in a review run.",
    )
    parser.add_argument(
        "--max-diff-chars",
        default=os.environ.get("AGY_MAX_DIFF_CHARS"),
        help="Maximum diff characters per agy batch.",
    )
    parser.add_argument(
        "--max-batches",
        default=os.environ.get("AGY_MAX_BATCHES"),
        help="Maximum diff batches allowed before failing closed.",
    )
    parser.add_argument(
        "--embed-agents-md",
        action="store_true",
        default=False,
        help="Inline AGENTS.md contents into each prompt (disabled by default since agy auto-loads it).",
    )
    parser.add_argument("--json-out", help="Optional path to write structured JSON report.")
    parser.add_argument("--markdown-out", help="Optional path to write Markdown PR summary.")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    _configure_utf8_streams()
    args = parse_args(argv if argv is not None else sys.argv[1:])
    repo_root = Path(args.repo_root).resolve()
    script_dir = Path(__file__).resolve().parent
    prompt_path = script_dir / "review_prompt.md"
    schema_path = script_dir / "review_schema.json"
    agents_md_path = repo_root / "AGENTS.md"

    env = os.environ.copy()
    default_auth_mode = "self-hosted" if args.mode == "pr" else "local"
    auth_mode = (args.auth_mode or env.get("AGY_AUTH_MODE") or default_auth_mode).strip().lower()

    empty_counts = {sev: 0 for sev in ALLOWED_SEVERITIES}
    all_findings: list[dict[str, Any]] = []

    try:
        timeout_seconds = _parse_positive_int(
            None if args.timeout is None else str(args.timeout),
            "AGY_REVIEW_TIMEOUT/--timeout",
            DEFAULT_TIMEOUT_SECONDS,
        )
        total_timeout_seconds = _parse_positive_int(
            None if args.total_timeout is None else str(args.total_timeout),
            "AGY_TOTAL_TIMEOUT/--total-timeout",
            DEFAULT_TOTAL_TIMEOUT_SECONDS,
        )
        max_diff_chars = _parse_positive_int(
            None if args.max_diff_chars is None else str(args.max_diff_chars),
            "AGY_MAX_DIFF_CHARS/--max-diff-chars",
            DEFAULT_MAX_DIFF_CHARS,
        )
        max_batches = _parse_positive_int(
            None if args.max_batches is None else str(args.max_batches),
            "AGY_MAX_BATCHES/--max-batches",
            DEFAULT_MAX_BATCHES,
        )
        embed_agents_md = _parse_bool_flag(args.embed_agents_md, env.get("AGY_EMBED_AGENTS_MD"))

        if not prompt_path.is_file():
            raise ReviewExecutionError(f"Centralized review prompt missing: {prompt_path}")
        if not schema_path.is_file():
            raise ReviewExecutionError(f"Review JSON schema missing: {schema_path}")

        validate_auth_environment(args.mode, auth_mode, env)

        # Collect unified diff based on mode.
        if args.mode == "pre-push":
            if args.refs_file:
                raw_refs = Path(args.refs_file).read_text(encoding="utf-8", errors="replace")
            else:
                raw_refs = sys.stdin.read()
            refs = parse_pre_push_stdin(raw_refs)
            remote_name = args.remote_name.strip() if args.remote_name and args.remote_name.strip() else "origin"
            raw_diff, ranges = collect_pre_push_diff(refs, repo_root, remote_name=remote_name)
        elif args.mode == "pr":
            require_base_checkout = env.get("GITHUB_ACTIONS", "").lower() == "true"
            raw_diff, ranges = collect_pr_diff(
                args.base_sha,
                args.head_sha,
                repo_root,
                require_base_checkout=require_base_checkout,
            )
        else:
            if not args.diff_file:
                raise ReviewExecutionError("--diff-file is required in diff mode.")
            if args.diff_file == "-":
                raw_diff = sys.stdin.read()
            else:
                raw_diff = Path(args.diff_file).read_text(encoding="utf-8", errors="replace")
            ranges = [args.diff_file]

        chunks, included_files, skipped_files = filter_and_chunk_diff(
            raw_diff, max_chars=max_diff_chars
        )
        protected_files = find_protected_review_files(included_files)

        if not chunks:
            report = {
                "verdict": "PASS",
                "exit_code": 0,
                "mode": args.mode,
                "auth_mode": auth_mode,
                "summary": "No reviewable code changes detected in outgoing diff.",
                "counts": empty_counts,
                "findings": [],
                "included_files": included_files,
                "skipped_files": skipped_files,
                "protected_files": protected_files,
                "ranges": ranges,
            }
            write_optional_outputs(report, args.json_out, args.markdown_out)
            print(format_terminal_report(report))
            return 0

        if len(chunks) > max_batches:
            raise ReviewExecutionError(
                f"Diff requires {len(chunks)} review batches, exceeding limit of {max_batches} "
                "(AGY_MAX_BATCHES/--max-batches). Split the change or raise AGY_MAX_BATCHES / AGY_MAX_DIFF_CHARS."
            )

        prompt_template = prompt_path.read_text(encoding="utf-8")
        agents_md = (
            agents_md_path.read_text(encoding="utf-8")
            if (embed_agents_md and agents_md_path.is_file())
            else ""
        )

        batch_summaries: list[str] = []
        pushed_ref_val: str | None = None
        pushed_sha_val: str | None = None
        if args.mode == "pre-push":
            active_refs = [r for r in refs if not _is_zero_sha(r.local_sha)]
            if active_refs:
                pushed_ref_val = active_refs[0].local_ref
                pushed_sha_val = active_refs[0].local_sha

        deadline = time.monotonic() + total_timeout_seconds
        for idx, chunk in enumerate(chunks, start=1):
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise ReviewExecutionError(
                    f"Global AI review timeout ({total_timeout_seconds}s) exceeded before batch {idx} of {len(chunks)}."
                )
            batch_timeout = min(timeout_seconds, max(1, int(remaining)))
            full_prompt = build_review_prompt(
                prompt_template=prompt_template,
                agents_md=agents_md,
                diff_chunk=chunk,
                included_files=included_files,
                skipped_files=skipped_files,
                protected_files=protected_files,
                ranges=ranges,
                batch_index=idx,
                batch_total=len(chunks),
                repo_root=repo_root if args.mode == "pre-push" else None,
                pushed_ref=pushed_ref_val,
                pushed_sha=pushed_sha_val,
            )
            batch_result = invoke_agy(
                prompt=full_prompt,
                schema_path=schema_path,
                repo_root=repo_root,
                agy_bin=args.agy_bin,
                agent_name=args.agent,
                model=args.model.strip() or None,
                timeout_seconds=batch_timeout,
                env=env,
                ignore_transient=(args.mode == "pre-push"),
            )
            batch_summaries.append(batch_result["summary"])
            all_findings.extend(batch_result["findings"])

        deduped_findings = _deduplicate_findings(all_findings)
        verdict, exit_code, counts = evaluate_findings(deduped_findings)
        combined_summary = _summarize_batches(batch_summaries, deduped_findings, verdict, counts)
        report = {
            "verdict": verdict,
            "exit_code": exit_code,
            "mode": args.mode,
            "auth_mode": auth_mode,
            "summary": combined_summary,
            "counts": counts,
            "findings": deduped_findings,
            "included_files": included_files,
            "skipped_files": skipped_files,
            "protected_files": protected_files,
            "ranges": ranges,
        }
        write_optional_outputs(report, args.json_out, args.markdown_out)
        print(format_terminal_report(report))
        return exit_code

    except ReviewExecutionError as exc:
        return _emit_error_report(
            mode=args.mode,
            auth_mode=auth_mode,
            summary="AI code review failed closed due to an execution, authentication, validation, or safety error.",
            error_text=str(exc),
            collected_findings=all_findings,
            json_out=args.json_out,
            markdown_out=args.markdown_out,
        )
    except Exception as exc:  # noqa: BLE001 — fail closed on any unexpected runtime error
        return _emit_error_report(
            mode=args.mode,
            auth_mode=auth_mode,
            summary="AI code review failed closed due to an unexpected internal error.",
            error_text=f"{type(exc).__name__}: {exc}",
            collected_findings=all_findings,
            json_out=args.json_out,
            markdown_out=args.markdown_out,
        )


if __name__ == "__main__":
    sys.exit(main())
