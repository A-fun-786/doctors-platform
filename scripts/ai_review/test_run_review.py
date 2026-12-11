#!/usr/bin/env python3
"""Unit tests for the AI code review runner (scripts/ai_review/run_review.py)."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import run_review  # noqa: E402


class RunReviewTests(unittest.TestCase):
    def test_session_settings_allow_only_read_only_tools(self) -> None:
        allow = run_review.REVIEW_SESSION_SETTINGS["permissions"]["allow"]
        self.assertIn("read_file", allow)
        self.assertIn("run_command(git *)", allow)
        self.assertNotIn("run_command", allow)
        for forbidden in ("write_to_file", "edit_file", "replace_file_content", "multi_replace_file_content"):
            self.assertNotIn(forbidden, allow)

    def test_invoke_agy_passes_sandbox_and_settings(self) -> None:
        repo_root = Path(__file__).resolve().parents[2]
        schema_path = Path(__file__).resolve().parent / "review_schema.json"
        captured_cmds: list[list[str]] = []

        valid_result = json.dumps(
            {
                "event": "result",
                "result": {
                    "status": "SUCCESS",
                    "structured_output": {"summary": "Clean.", "findings": []},
                },
            }
        )

        def fake_run(cmd, **kwargs):  # type: ignore[no-untyped-def]
            captured_cmds.append(list(cmd))
            return subprocess.CompletedProcess(
                args=cmd,
                returncode=0,
                stdout=(valid_result + "\n").encode("utf-8"),
                stderr=b"",
            )

        with (
            patch.object(run_review, "_resolve_agy_binary", return_value="agy"),
            patch.object(run_review, "snapshot_workspace", return_value=("abc", (), "h1", "h2")),
            patch.object(run_review.subprocess, "run", side_effect=fake_run),
        ):
            out = run_review.invoke_agy(
                prompt="Review",
                schema_path=schema_path,
                repo_root=repo_root,
                agy_bin="agy",
                agent_name="ai-code-reviewer",
                model=None,
                effort="medium",
                timeout_seconds=60,
                env=dict(os.environ),
            )

        self.assertEqual(out, {"summary": "Clean.", "findings": []})
        self.assertEqual(len(captured_cmds), 1)
        cmd = captured_cmds[0]
        self.assertIn("--sandbox", cmd)
        self.assertIn("--settings", cmd)
        settings_idx = cmd.index("--settings") + 1
        parsed_settings = json.loads(cmd[settings_idx])
        self.assertEqual(parsed_settings, run_review.REVIEW_SESSION_SETTINGS)

    def test_invoke_agy_fails_closed_on_workspace_mutation(self) -> None:
        repo_root = Path(__file__).resolve().parents[2]
        schema_path = Path(__file__).resolve().parent / "review_schema.json"
        snapshots = [("abc", (), "h1", "h2"), ("abc", (" M foo.py",), "h3", "h2")]

        with (
            patch.object(run_review, "_resolve_agy_binary", return_value="agy"),
            patch.object(run_review, "snapshot_workspace", side_effect=snapshots),
            patch.object(
                run_review.subprocess,
                "run",
                return_value=subprocess.CompletedProcess(args=["agy"], returncode=0, stdout=b"", stderr=b""),
            ),
        ):
            with self.assertRaises(run_review.ReviewExecutionError) as ctx:
                run_review.invoke_agy(
                    prompt="Review",
                    schema_path=schema_path,
                    repo_root=repo_root,
                    agy_bin="agy",
                    agent_name="ai-code-reviewer",
                    model=None,
                    effort="medium",
                    timeout_seconds=60,
                    env=dict(os.environ),
                )
        self.assertIn("SAFETY VIOLATION", str(ctx.exception))

    def test_parse_agy_envelope_rejects_non_zero_exit(self) -> None:
        with self.assertRaises(run_review.ReviewExecutionError):
            run_review.parse_agy_envelope("", "unauthorized", 1)

    def test_resolve_pre_push_ranges_in_temp_repo(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            subprocess.run(["git", "init", "-b", "main"], cwd=repo, check=True, capture_output=True)
            subprocess.run(["git", "config", "user.email", "ci@example.com"], cwd=repo, check=True, capture_output=True)
            subprocess.run(["git", "config", "user.name", "CI"], cwd=repo, check=True, capture_output=True)

            (repo / "a.txt").write_text("v1\n", encoding="utf-8")
            subprocess.run(["git", "add", "a.txt"], cwd=repo, check=True, capture_output=True)
            subprocess.run(["git", "commit", "-m", "init"], cwd=repo, check=True, capture_output=True)
            base_sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=repo, text=True).strip()

            (repo / "a.txt").write_text("v2\n", encoding="utf-8")
            subprocess.run(["git", "commit", "-am", "update"], cwd=repo, check=True, capture_output=True)
            head_sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=repo, text=True).strip()

            ranges = run_review.resolve_pre_push_ranges(
                f"refs/heads/main {head_sha} refs/heads/main {base_sha}\n",
                repo,
                "origin",
            )
            self.assertEqual(ranges, [f"{base_sha}..{head_sha}"])

    def test_review_schema_and_hook_present(self) -> None:
        schema_path = Path(__file__).resolve().parent / "review_schema.json"
        schema = json.loads(schema_path.read_text(encoding="utf-8"))
        self.assertIn("properties", schema)
        hook_path = Path(__file__).resolve().parents[2] / ".githooks" / "pre-push"
        self.assertTrue(hook_path.is_file())


if __name__ == "__main__":
    unittest.main()
