"""Comprehensive unit and integration tests for scripts/ai_review/run_review.py."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock

import pytest

# Ensure scripts/ai_review is importable regardless of pytest invocation cwd.
AI_REVIEW_DIR = Path(__file__).resolve().parent
if str(AI_REVIEW_DIR) not in sys.path:
    sys.path.insert(0, str(AI_REVIEW_DIR))

import run_review  # noqa: E402


# ---------------------------------------------------------------------------
# Fixtures & Helpers
# ---------------------------------------------------------------------------


def _make_finding(
    severity: str = "LOW",
    category: str = "testing",
    file: str = "app/main.py",
    line: int = 10,
    explanation: str = "Minor issue.",
    suggested_fix: str = "Fix it.",
) -> dict[str, Any]:
    return {
        "severity": severity,
        "category": category,
        "file": file,
        "line": line,
        "explanation": explanation,
        "suggested_fix": suggested_fix,
    }


def _make_payload(summary: str = "Looks good.", findings: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    return {
        "summary": summary,
        "findings": findings if findings is not None else [],
    }


# ---------------------------------------------------------------------------
# 1. SHA & Range Resolution
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("sha", "expected"),
    [
        ("0" * 40, True),
        ("0" * 64, True),
        (f"  {'0' * 40}  ", True),
        ("a" * 40, False),
        ("0" * 39, False),
        ("", False),
    ],
)
def test_is_zero_sha(sha: str, expected: bool) -> None:
    assert run_review._is_zero_sha(sha) is expected


def test_resolve_pre_push_ranges_skips_deletions_and_unchanged(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    zero = "0" * 40
    local_sha = "a" * 40
    remote_sha = "b" * 40
    unchanged_local = "c" * 40
    unchanged_remote = "d" * 40

    raw_refs = "\n".join(
        [
            f"refs/heads/deleted {zero} refs/heads/deleted {remote_sha}",
            f"refs/heads/unchanged {unchanged_local} refs/heads/unchanged {unchanged_remote}",
            f"refs/heads/feature {local_sha} refs/heads/feature {remote_sha}",
        ]
    )

    monkeypatch.setattr(run_review, "_commit_exists", lambda _root, _sha: True)
    monkeypatch.setattr(
        run_review,
        "_range_has_changes",
        lambda _root, rev_range: rev_range == f"{remote_sha}..{local_sha}",
    )

    ranges = run_review.resolve_pre_push_ranges(raw_refs, tmp_path, "origin")
    assert ranges == [f"{remote_sha}..{local_sha}"]


def test_resolve_pre_push_ranges_new_branch_uses_nearest_remote_base(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    zero = "0" * 40
    local_sha = "a" * 40
    base_sha = "b" * 40
    raw_refs = f"refs/heads/new-feat {local_sha} refs/heads/new-feat {zero}"

    monkeypatch.setattr(run_review, "_commit_exists", lambda _root, _sha: True)
    monkeypatch.setattr(run_review, "_resolve_nearest_remote_base", lambda _root, _sha, _remote: base_sha)
    monkeypatch.setattr(run_review, "_range_has_changes", lambda _root, _rng: True)

    ranges = run_review.resolve_pre_push_ranges(raw_refs, tmp_path, "origin")
    assert ranges == [f"{base_sha}..{local_sha}"]


def test_resolve_pre_push_ranges_invalid_sha_raises(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setattr(run_review, "_commit_exists", lambda _root, _sha: False)
    raw_refs = f"refs/heads/feat not-a-sha refs/heads/feat {'0' * 40}"
    with pytest.raises(run_review.ReviewExecutionError, match="not found in repository"):
        run_review.resolve_pre_push_ranges(raw_refs, tmp_path, "origin")


def test_resolve_pr_ranges_valid_and_empty(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    base_sha = "a" * 40
    head_sha = "b" * 40
    monkeypatch.setattr(run_review, "_commit_exists", lambda _root, _sha: True)

    def fake_run_git(args: list[str], _root: Path, check: bool = True) -> MagicMock:
        if args[:2] == ["rev-parse", f"{base_sha}^{{commit}}"] or args[:2] == ["rev-parse", "HEAD"]:
            return MagicMock(stdout=base_sha)
        if args[:2] == ["rev-parse", f"{head_sha}^{{commit}}"]:
            return MagicMock(stdout=head_sha)
        if args[0] == "merge-base":
            return MagicMock(stdout=base_sha)
        return MagicMock(stdout="")

    monkeypatch.setattr(run_review, "run_git", fake_run_git)
    monkeypatch.setattr(run_review, "_range_has_changes", lambda _root, _rng: True)
    assert run_review.resolve_pr_ranges(base_sha, head_sha, tmp_path) == [f"{base_sha}..{head_sha}"]

    monkeypatch.setattr(run_review, "_range_has_changes", lambda _root, _rng: False)
    assert run_review.resolve_pr_ranges(base_sha, head_sha, tmp_path) == []


def test_resolve_pr_ranges_missing_or_unknown_sha_raises(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    with pytest.raises(run_review.ReviewExecutionError, match="required in pr mode"):
        run_review.resolve_pr_ranges("", "b" * 40, tmp_path)

    monkeypatch.setattr(run_review, "_commit_exists", lambda _root, sha: sha != "a" * 40)
    with pytest.raises(run_review.ReviewExecutionError, match="not found in repository"):
        run_review.resolve_pr_ranges("a" * 40, "b" * 40, tmp_path)


# ---------------------------------------------------------------------------
# 2. Workspace Immutability & Transient Paths
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("path_str", "expected"),
    [
        ("backend/__pycache__/main.cpython-314.pyc", True),
        (".pytest_cache/v/cache/nodeids", True),
        ("frontend/.next/static/chunk.js", True),
        (".DS_Store", True),
        ("src/file.py.swp", True),
        ("src/file.tmp", True),
        ("src/file~", True),
        ("backend/app/main.py", False),
        ("scripts/ai_review/run_review.py", False),
    ],
)
def test_is_transient_path(path_str: str, expected: bool) -> None:
    assert run_review._is_transient_path(path_str) is expected


def test_describe_workspace_delta_detects_mutations() -> None:
    before = ("head1", ("a.py",), "diff1", "idx1")
    after_same = ("head1", ("a.py",), "diff1", "idx1")
    assert run_review._describe_workspace_delta(before, after_same) == "unknown workspace change"

    after_changed = ("head2", ("a.py", "b.py"), "diff2", "idx1")
    delta_str = run_review._describe_workspace_delta(before, after_changed)
    assert "HEAD changed" in delta_str
    assert "added/modified=['b.py']" in delta_str
    assert "working tree diff changed" in delta_str


# ---------------------------------------------------------------------------
# 3. CLI Failure Classification, JSON Extraction & Payload Validation
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("detail", "expected"),
    [
        ("401 Unauthorized: invalid api key", None),
        ("User is not logged in", None),
        ("unknown flag --bogus", None),
        ("DEADLINE_EXCEEDED while waiting", "timeout"),
        ("print_timeout reached", "timeout"),
        ("429 Too Many Requests: rate limit", "transient"),
        ("503 Service Unavailable", "transient"),
        ("ECONNRESET", "transient"),
        ("some completely unknown error", None),
    ],
)
def test_classify_cli_failure(detail: str, expected: str | None) -> None:
    assert run_review._classify_cli_failure(detail) == expected


def test_extract_result_envelope_single_and_ndjson() -> None:
    single = json.dumps({"status": "SUCCESS", "structured_output": {"summary": "ok", "findings": []}})
    assert run_review._extract_result_envelope(single)["status"] == "SUCCESS"

    ndjson = "\n".join(
        [
            json.dumps({"event": "init", "session": "123"}),
            json.dumps({"event": "agent_response", "text_delta": "hello"}),
            json.dumps({"event": "result", "result": {"status": "SUCCESS", "response": "{}"}}),
        ]
    )
    assert run_review._extract_result_envelope(ndjson)["status"] == "SUCCESS"


def test_extract_result_envelope_errors() -> None:
    with pytest.raises(run_review.ReviewExecutionError, match="without a terminal 'result' event"):
        run_review._extract_result_envelope(json.dumps({"event": "init"}))

    with pytest.raises(run_review.ReviewExecutionError, match="malformed output"):
        run_review._extract_result_envelope("not json at all")


@pytest.mark.parametrize(
    "raw_text",
    [
        '{"summary": "ok", "findings": []}',
        '```json\n{"summary": "ok", "findings": []}\n```',
    ],
)
def test_parse_response_json_variants(raw_text: str) -> None:
    parsed = run_review._parse_response_json(raw_text)
    assert parsed == {"summary": "ok", "findings": []}


def test_validate_review_payload_valid_and_normalizes() -> None:
    payload = {
        "summary": "  All good.  ",
        "findings": [
            {
                "severity": "MEDIUM",
                "category": "bug_edge_case",
                "file": " app/foo.py ",
                "line": 42,
                "explanation": " Edge case. ",
                "suggested_fix": " Handle None. ",
            }
        ],
    }
    validated = run_review.validate_review_payload(payload)
    assert validated["summary"] == "All good."
    assert validated["findings"][0]["file"] == "app/foo.py"
    assert validated["findings"][0]["explanation"] == "Edge case."


@pytest.mark.parametrize(
    "bad_payload",
    [
        "not a dict",
        {"summary": "   ", "findings": []},
        {"summary": "ok", "findings": "not a list"},
        {"summary": "ok", "findings": ["not a dict"]},
        {"summary": "ok", "findings": [{"severity": "LOW"}]},
        {"summary": "ok", "findings": [_make_finding(severity="INVALID")]},
        {"summary": "ok", "findings": [_make_finding(category="unknown_cat")]},
        {"summary": "ok", "findings": [_make_finding(line=0)]},
        {"summary": "ok", "findings": [_make_finding(line=True)]},  # type: ignore[arg-type]
        {"summary": "ok", "findings": [_make_finding(explanation="   ")]},
    ],
)
def test_validate_review_payload_rejects_invalid(bad_payload: Any) -> None:
    with pytest.raises(run_review._RetryableReviewError) as exc_info:
        run_review.validate_review_payload(bad_payload)
    assert exc_info.value.kind == "malformed"


def test_parse_agy_envelope_fallback_to_response_text() -> None:
    payload = _make_payload("Recovered from response", [_make_finding(severity="HIGH")])
    envelope = json.dumps({"status": "SUCCESS", "structured_output": None, "response": json.dumps(payload)})
    parsed = run_review.parse_agy_envelope(envelope, "", 0)
    assert parsed["summary"] == "Recovered from response"
    assert len(parsed["findings"]) == 1


def test_parse_agy_envelope_print_timeout_is_retryable_timeout() -> None:
    ndjson = json.dumps({"status": "SUCCESS", "finished_reason": "print_timeout"})
    with pytest.raises(run_review._RetryableReviewError) as exc_info:
        run_review.parse_agy_envelope(ndjson, "", 0)
    assert exc_info.value.kind == "timeout"


def test_parse_agy_envelope_empty_raises_empty_envelope_error() -> None:
    ndjson = json.dumps({"status": "SUCCESS", "structured_output": None, "response": ""})
    with pytest.raises(run_review._EmptyEnvelopeError):
        run_review.parse_agy_envelope(ndjson, "", 0)


# ---------------------------------------------------------------------------
# 4. Retry Logic & invoke_agy
# ---------------------------------------------------------------------------


def test_step_down_effort() -> None:
    assert run_review._step_down_effort("max") == "high"
    assert run_review._step_down_effort("high") == "medium"
    assert run_review._step_down_effort("medium") == "low"
    assert run_review._step_down_effort("low") == "low"
    assert run_review._step_down_effort(None) is None


def test_invoke_agy_retries_on_timeout_and_steps_down_effort(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setattr(run_review, "_resolve_agy_binary", lambda b, _e: b)
    monkeypatch.setattr(run_review, "snapshot_workspace", lambda _root: ("h1", (), "", ""))
    monkeypatch.setattr(run_review.time, "sleep", lambda _s: None)

    calls: list[list[str]] = []

    def fake_run(cmd: list[str], **_kwargs: Any) -> subprocess.CompletedProcess[bytes]:
        calls.append(cmd)
        if len(calls) == 1:
            envelope = {"status": "SUCCESS", "finished_reason": "print_timeout"}
            return subprocess.CompletedProcess(cmd, 0, json.dumps(envelope).encode("utf-8"), b"")
        envelope = {
            "status": "SUCCESS",
            "structured_output": _make_payload("Passed on retry"),
        }
        return subprocess.CompletedProcess(cmd, 0, json.dumps(envelope).encode("utf-8"), b"")

    monkeypatch.setattr(run_review.subprocess, "run", fake_run)

    result = run_review.invoke_agy(
        prompt="Review",
        schema_path=tmp_path / "schema.json",
        repo_root=tmp_path,
        agy_bin="agy",
        agent_name="ai-code-reviewer",
        model="",
        effort="high",
        timeout_seconds=100,
        env={},
    )
    assert result["summary"] == "Passed on retry"
    assert len(calls) == 2
    assert "--effort" in calls[0] and calls[0][calls[0].index("--effort") + 1] == "high"
    assert "--effort" in calls[1] and calls[1][calls[1].index("--effort") + 1] == "medium"


def test_invoke_agy_fails_closed_on_non_retryable_error(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setattr(run_review, "_resolve_agy_binary", lambda b, _e: b)

    def fake_run(cmd: list[str], **_kwargs: Any) -> subprocess.CompletedProcess[bytes]:
        return subprocess.CompletedProcess(cmd, 1, b"", b"401 Unauthorized")

    monkeypatch.setattr(run_review.subprocess, "run", fake_run)

    with pytest.raises(run_review.ReviewExecutionError, match="401 Unauthorized"):
        run_review.invoke_agy(
            prompt="Review",
            schema_path=tmp_path / "schema.json",
            repo_root=tmp_path,
            agy_bin="agy",
            agent_name="ai-code-reviewer",
            model="",
            effort="medium",
            timeout_seconds=100,
            env={},
        )


# ---------------------------------------------------------------------------
# 5. Verdict Evaluation, Formatting, Output Writing & main()
# ---------------------------------------------------------------------------


def test_evaluate_findings_verdicts() -> None:
    verdict, code, counts = run_review.evaluate_findings([])
    assert (verdict, code) == ("PASS", 0)
    assert counts == {"CRITICAL": 0, "HIGH": 0, "MEDIUM": 0, "LOW": 0}

    verdict, code, counts = run_review.evaluate_findings([_make_finding(severity="MEDIUM"), _make_finding(severity="LOW")])
    assert (verdict, code) == ("PASS", 0)
    assert counts["MEDIUM"] == 1 and counts["LOW"] == 1

    verdict, code, counts = run_review.evaluate_findings([_make_finding(severity="HIGH")])
    assert (verdict, code) == ("BLOCK", 1)
    assert counts["HIGH"] == 1


def test_format_markdown_report_escapes_and_sorts() -> None:
    report = {
        "verdict": "BLOCK",
        "summary": "Found issues",
        "counts": {"CRITICAL": 1, "HIGH": 0, "MEDIUM": 0, "LOW": 1},
        "ranges": ["a..b"],
        "findings": [
            _make_finding(severity="LOW", file="z.py", line=5, explanation="a | b\nc"),
            _make_finding(severity="CRITICAL", file="a.py", line=1, explanation="crit"),
        ],
    }
    md = run_review.format_markdown_report(report)
    assert run_review.COMMENT_MARKER in md
    assert ":no_entry: **BLOCKED**" in md
    assert "a \\| b<br>c" in md
    # CRITICAL finding should appear before LOW finding
    assert md.index("CRITICAL") < md.index("LOW")


def test_write_outputs_creates_files(tmp_path: Path) -> None:
    report = {
        "verdict": "PASS",
        "summary": "Clean",
        "counts": {"CRITICAL": 0, "HIGH": 0, "MEDIUM": 0, "LOW": 0},
        "findings": [],
    }
    json_path = tmp_path / "nested" / "report.json"
    md_path = tmp_path / "nested" / "report.md"
    run_review.write_outputs(report, str(json_path), str(md_path))

    assert json.loads(json_path.read_text(encoding="utf-8"))["verdict"] == "PASS"
    assert run_review.COMMENT_MARKER in md_path.read_text(encoding="utf-8")


def test_main_no_ranges_returns_zero(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setattr(run_review, "resolve_pr_ranges", lambda *_args: [])
    exit_code = run_review.main(
        ["--mode", "pr", "--base-sha", "a" * 40, "--head-sha", "b" * 40, "--repo-root", str(tmp_path)]
    )
    assert exit_code == 0


def test_main_blocks_on_high_finding_and_fails_closed_on_execution_error(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setattr(run_review, "resolve_pr_ranges", lambda *_args: ["a..b"])
    monkeypatch.setattr(run_review, "snapshot_workspace", lambda _root: ("h1", (), "", ""))
    monkeypatch.setattr(
        run_review,
        "invoke_agy",
        lambda **_kwargs: _make_payload("Blocked", [_make_finding(severity="HIGH")]),
    )
    monkeypatch.setattr(run_review, "run_git", lambda *_args, **_kwargs: MagicMock(stdout="1 file changed"))

    (tmp_path / "scripts" / "ai_review").mkdir(parents=True)
    (tmp_path / "scripts" / "ai_review" / "review_prompt.md").write_text("Prompt", encoding="utf-8")
    (tmp_path / "scripts" / "ai_review" / "review_schema.json").write_text("{}", encoding="utf-8")
    monkeypatch.setattr(run_review, "__file__", str(tmp_path / "scripts" / "ai_review" / "run_review.py"))

    code_block = run_review.main(
        ["--mode", "pr", "--base-sha", "a" * 40, "--head-sha", "b" * 40, "--repo-root", str(tmp_path)]
    )
    assert code_block == 1

    def raise_err(**_kwargs: Any) -> dict[str, Any]:
        raise run_review.ReviewExecutionError("boom")

    monkeypatch.setattr(run_review, "invoke_agy", raise_err)
    code_fail = run_review.main(
        ["--mode", "pr", "--base-sha", "a" * 40, "--head-sha", "b" * 40, "--repo-root", str(tmp_path)]
    )
    assert code_fail == 2
