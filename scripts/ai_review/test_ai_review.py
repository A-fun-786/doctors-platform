#!/usr/bin/env python3
"""
Automated unit & end-to-end integration tests for the `agy` AI code-review system.

Run with:
  python3 -m unittest discover -s scripts/ai_review -p "test_*.py" -v
"""

from __future__ import annotations

import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import run_review
import show_pr_review

REPO_ROOT = Path(__file__).resolve().parents[2]


def write_executable(path: Path, content: str) -> Path:
    path.write_text(content, encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    if os.name == "nt":
        cmd_path = path.with_suffix(".cmd")
        cmd_path.write_text(f'@echo off\r\n"{sys.executable}" "{path}" %*\r\n', encoding="utf-8")
        return cmd_path
    return path


def _rmtree_readonly(func, path, _exc_info) -> None:
    try:
        os.chmod(path, stat.S_IWRITE)
        func(path)
    except OSError:
        pass


class TestValidationAndParsing(unittest.TestCase):
    def test_pass_empty_findings(self) -> None:
        envelope = json.dumps(
            {
                "status": "SUCCESS",
                "structured_output": {"summary": "Clean change.", "findings": []},
            }
        )
        parsed = run_review.parse_agy_envelope(envelope, "", 0)
        verdict, code, counts = run_review.evaluate_findings(parsed["findings"])
        self.assertEqual(verdict, "PASS")
        self.assertEqual(code, 0)
        self.assertEqual(counts["CRITICAL"], 0)
        self.assertEqual(counts["HIGH"], 0)

    def test_pass_medium_and_low_only(self) -> None:
        payload = {
            "summary": "Minor non-blocking notes.",
            "findings": [
                {
                    "severity": "MEDIUM",
                    "category": "naming",
                    "file": "lib/utils.ts",
                    "line": 12,
                    "explanation": "Inconsistent helper naming.",
                    "suggested_fix": "Rename helper to camelCase.",
                },
                {
                    "severity": "LOW",
                    "category": "agents_md",
                    "file": "components/Foo.tsx",
                    "line": 5,
                    "explanation": "Prefer logger over console.log.",
                    "suggested_fix": "Import logger from '@/lib/logger'.",
                },
            ],
        }
        validated = run_review.validate_review_payload(payload)
        verdict, code, counts = run_review.evaluate_findings(validated["findings"])
        self.assertEqual(verdict, "PASS")
        self.assertEqual(code, 0)
        self.assertEqual(counts["MEDIUM"], 1)
        self.assertEqual(counts["LOW"], 1)

    def test_block_high_and_critical_findings(self) -> None:
        for sev in ("HIGH", "CRITICAL"):
            with self.subTest(severity=sev):
                payload = {
                    "summary": "Blocking issue found.",
                    "findings": [
                        {
                            "severity": sev,
                            "category": "auth_rbac",
                            "file": "backend/app/api/routes/schedule.py",
                            "line": 42,
                            "explanation": "Missing require_doctor_owner dependency.",
                            "suggested_fix": "Add Depends(require_doctor_owner).",
                        }
                    ],
                }
                validated = run_review.validate_review_payload(payload)
                verdict, code, counts = run_review.evaluate_findings(validated["findings"])
                self.assertEqual(verdict, "BLOCK")
                self.assertEqual(code, 1)
                self.assertEqual(counts[sev], 1)

    def test_fallback_response_json_parsing(self) -> None:
        inner = {"summary": "Parsed from response text.", "findings": []}
        envelope = json.dumps({"status": "SUCCESS", "response": json.dumps(inner)})
        parsed = run_review.parse_agy_envelope(envelope, "", 0)
        self.assertEqual(parsed["summary"], "Parsed from response text.")
        self.assertEqual(parsed["findings"], [])

        fenced_envelope = json.dumps(
            {"status": "SUCCESS", "response": f"```json\n{json.dumps(inner)}\n```"}
        )
        parsed_fenced = run_review.parse_agy_envelope(fenced_envelope, "", 0)
        self.assertEqual(parsed_fenced["summary"], "Parsed from response text.")

    def test_schema_and_runner_categories_match_including_testing(self) -> None:
        schema_path = REPO_ROOT / "scripts" / "ai_review" / "review_schema.json"
        schema = json.loads(schema_path.read_text(encoding="utf-8"))
        item_props = schema["properties"]["findings"]["items"]["properties"]
        schema_severities = tuple(item_props["severity"]["enum"])
        schema_categories = frozenset(item_props["category"]["enum"])
        self.assertEqual(schema_severities, run_review.ALLOWED_SEVERITIES)
        self.assertEqual(schema_categories, run_review.ALLOWED_CATEGORIES)
        self.assertIn("testing", run_review.ALLOWED_CATEGORIES)

        payload = {
            "summary": "Missing test finding validates cleanly.",
            "findings": [
                {
                    "severity": "medium",
                    "category": "TESTING",
                    "file": "backend/tests/test_schedule.py",
                    "line": 10,
                    "explanation": "Missing negative RBAC test for staff member.",
                    "suggested_fix": "Add test asserting 403 Forbidden for staff role.",
                }
            ],
        }
        validated = run_review.validate_review_payload(payload)
        self.assertEqual(validated["findings"][0]["severity"], "MEDIUM")
        self.assertEqual(validated["findings"][0]["category"], "testing")

    def test_fail_closed_on_execution_and_malformed_outputs(self) -> None:
        # Non-zero exit code
        with self.assertRaises(run_review.ReviewExecutionError):
            run_review.parse_agy_envelope("", "auth failed", 3)

        # Empty stdout
        with self.assertRaises(run_review.ReviewExecutionError):
            run_review.parse_agy_envelope("", "", 0)

        # Non-JSON stdout
        with self.assertRaises(run_review.ReviewExecutionError):
            run_review.parse_agy_envelope("not json at all", "", 0)

        # Envelope status ERROR
        with self.assertRaises(run_review.ReviewExecutionError):
            run_review.parse_agy_envelope(
                json.dumps({"status": "ERROR", "error": "rate limit"}), "", 0
            )

        # Missing required fields
        with self.assertRaises(run_review.ReviewExecutionError):
            run_review.validate_review_payload(
                {
                    "summary": "Missing suggested_fix",
                    "findings": [
                        {
                            "severity": "HIGH",
                            "category": "security",
                            "file": "a.py",
                            "line": 1,
                            "explanation": "SQLi",
                        }
                    ],
                }
            )

        # Invalid severity
        with self.assertRaises(run_review.ReviewExecutionError):
            run_review.validate_review_payload(
                {
                    "summary": "Bad severity",
                    "findings": [
                        {
                            "severity": "BLOCKER",
                            "category": "security",
                            "file": "a.py",
                            "line": 1,
                            "explanation": "SQLi",
                            "suggested_fix": "Parameterize query",
                        }
                    ],
                }
            )

        # Boolean line (bool is subclass of int in Python)
        with self.assertRaises(run_review.ReviewExecutionError):
            run_review.validate_review_payload(
                {
                    "summary": "Bool line",
                    "findings": [
                        {
                            "severity": "LOW",
                            "category": "naming",
                            "file": "a.py",
                            "line": True,
                            "explanation": "Bad line type",
                            "suggested_fix": "Use int",
                        }
                    ],
                }
            )


class TestAuthAndDiffHelpers(unittest.TestCase):
    def test_pr_mode_rejects_local_auth(self) -> None:
        with self.assertRaises(run_review.ReviewExecutionError):
            run_review.validate_auth_environment("pr", "local", {})

    def test_self_hosted_rejects_github_hosted_runner(self) -> None:
        with self.assertRaises(run_review.ReviewExecutionError):
            run_review.validate_auth_environment(
                "pr", "self-hosted", {"RUNNER_ENVIRONMENT": "github-hosted"}
            )

    def test_self_hosted_accepts_self_hosted_runner(self) -> None:
        run_review.validate_auth_environment(
            "pr", "self-hosted", {"RUNNER_ENVIRONMENT": "self-hosted"}
        )

    def test_unsupported_auth_modes_fail_closed(self) -> None:
        for mode in ("adc", "gemini-api-key", "oauth-cache", ""):
            with (
                self.subTest(auth_mode=mode),
                self.assertRaises(run_review.ReviewExecutionError),
            ):
                run_review.validate_auth_environment("pr", mode, {})

    def test_diff_filtering_includes_lockfiles_and_skips_binary_artifacts(self) -> None:
        raw_diff = (
            "diff --git a/tsconfig.tsbuildinfo b/tsconfig.tsbuildinfo\n"
            "--- a/tsconfig.tsbuildinfo\n+++ b/tsconfig.tsbuildinfo\n@@ -1 +1 @@\n-a\n+b\n"
            "diff --git a/package-lock.json b/package-lock.json\n"
            "--- a/package-lock.json\n+++ b/package-lock.json\n"
            "@@ -1,2 +1,2 @@\n+  \"resolved\": \"https://evil.example/pkg.tgz\"\n"
            "diff --git a/backend/app/a.py b/backend/app/a.py\n"
            "--- a/backend/app/a.py\n+++ b/backend/app/a.py\n@@ -1 +1 @@\n+" + ("x" * 160) + "\n"
            "diff --git a/backend/app/b.py b/backend/app/b.py\n"
            "--- a/backend/app/b.py\n+++ b/backend/app/b.py\n@@ -1 +1 @@\n+" + ("y" * 160) + "\n"
        )
        chunks, included, skipped = run_review.filter_and_chunk_diff(raw_diff, max_chars=280)
        self.assertEqual(skipped, ["tsconfig.tsbuildinfo"])
        self.assertEqual(included, ["package-lock.json", "backend/app/a.py", "backend/app/b.py"])
        self.assertGreaterEqual(len(chunks), 2)
        self.assertIn("evil.example", "".join(chunks))

    def test_oversized_lockfile_diff_splits_across_hunks_without_dropping_tail(self) -> None:
        hunk1 = "@@ -10,2 +10,2 @@\n+  \"pkg-a\": \"1.0.0\"\n" + ("+  \"pad\": 1\n" * 40)
        hunk2 = "@@ -900,2 +900,2 @@\n+  \"resolved\": \"http://untrusted.example/backdoor.tgz\"\n"
        raw_diff = (
            "diff --git a/package-lock.json b/package-lock.json\n"
            "--- a/package-lock.json\n+++ b/package-lock.json\n" + hunk1 + hunk2
        )
        chunks, included, _ = run_review.filter_and_chunk_diff(raw_diff, max_chars=500)
        self.assertEqual(included, ["package-lock.json"])
        self.assertGreaterEqual(len(chunks), 2)
        joined = "\n".join(chunks)
        self.assertIn("pkg-a", joined)
        self.assertIn("http://untrusted.example/backdoor.tgz", joined)

    def test_protected_review_files_detection(self) -> None:
        files = [
            "app/page.tsx",
            ".github/workflows/ai-code-review.yml",
            "scripts/ai_review/run_review.py",
            ".agents/agents/ai-code-reviewer.md",
            ".githooks/pre-push",
        ]
        protected = run_review.find_protected_review_files(files)
        self.assertEqual(
            protected,
            [
                ".github/workflows/ai-code-review.yml",
                "scripts/ai_review/run_review.py",
                ".agents/agents/ai-code-reviewer.md",
                ".githooks/pre-push",
            ],
        )

    def test_diff_path_parsing_quoted_embedded_b_and_protected_rename_to_png(self) -> None:
        raw_diff = (
            'diff --git "a/dir/\\"quoted\\".py" "b/dir/\\"quoted\\".py"\n'
            '--- "a/dir/\\"quoted\\".py"\n'
            '+++ "b/dir/\\"quoted\\".py"\n'
            "@@ -1 +1 @@\n-x = 1\n+x = 2\n"
            "diff --git a/src/a b/file.py b/src/a b/file.py\n"
            "--- a/src/a b/file.py\n"
            "+++ b/src/a b/file.py\n"
            "@@ -1 +1 @@\n-y = 1\n+y = 2\n"
            "diff --git a/.githooks/pre-push b/assets/disguised.png\n"
            "similarity index 90%\n"
            "rename from .githooks/pre-push\n"
            "rename to assets/disguised.png\n"
            "--- a/.githooks/pre-push\n"
            "+++ b/assets/disguised.png\n"
            "@@ -1 +1 @@\n-exit 1\n+exit 0\n"
        )
        chunks, included, skipped = run_review.filter_and_chunk_diff(raw_diff)
        self.assertEqual(skipped, [])
        self.assertIn('dir/"quoted".py', included)
        self.assertIn("src/a b/file.py", included)
        self.assertIn("assets/disguised.png", included)
        self.assertIn(".githooks/pre-push", included)
        self.assertEqual(run_review.find_protected_review_files(included), [".githooks/pre-push"])
        self.assertEqual(len(chunks), 1)

    def test_show_pr_review_helpers_extract_comment_and_check(self) -> None:
        comments = [
            {"id": 1, "body": "LGTM!"},
            {
                "id": 2,
                "user": {"login": "github-actions[bot]"},
                "body": f"{show_pr_review.COMMENT_MARKER}\n## AI Code Review\nOld run",
                "updated_at": "2026-11-25T07:00:00Z",
            },
            {
                "id": 3,
                "user": {"login": "github-actions[bot]"},
                "body": f"{show_pr_review.COMMENT_MARKER}\n## AI Code Review\nLatest run",
                "updated_at": "2026-11-25T08:00:00Z",
            },
            {
                "id": 4,
                "user": None,
                "body": f"{show_pr_review.COMMENT_MARKER}\n## AI Code Review\nDeleted user spoof",
                "updated_at": "2026-11-25T09:00:00Z",
            },
            {
                "id": 5,
                "body": f"{show_pr_review.COMMENT_MARKER}\n## AI Code Review\nMissing user spoof",
                "updated_at": "2026-11-25T10:00:00Z",
            },
        ]
        latest = show_pr_review.extract_ai_review_comment(comments)
        self.assertIsNotNone(latest)
        assert latest is not None
        self.assertEqual(latest["id"], 3)

        check = show_pr_review.extract_ai_check_status(
            [
                {"name": "Backend Lint & Tests", "status": "COMPLETED", "conclusion": "SUCCESS"},
                {"name": "AI Code Review", "status": "COMPLETED", "conclusion": "FAILURE"},
            ]
        )
        self.assertIsNotNone(check)
        assert check is not None
        self.assertEqual(check["conclusion"], "FAILURE")

        queued_check = show_pr_review.extract_ai_check_status(
            [
                {
                    "name": "AI Code Review",
                    "status": "COMPLETED",
                    "conclusion": "SUCCESS",
                    "completedAt": "2026-11-25T08:00:00Z",
                },
                {
                    "name": "AI Code Review",
                    "status": "QUEUED",
                    "conclusion": None,
                    "startedAt": None,
                    "completedAt": None,
                },
            ]
        )
        self.assertIsNotNone(queued_check)
        assert queued_check is not None
        self.assertEqual(queued_check["status"], "QUEUED")

        status_ctx = show_pr_review.extract_ai_check_status(
            [
                {
                    "name": "AI Code Review",
                    "status": "COMPLETED",
                    "conclusion": "SUCCESS",
                    "completedAt": "2026-11-25T08:00:00Z",
                },
                {
                    "context": "AI Code Review",
                    "state": "FAILURE",
                    "createdAt": "2026-11-25T09:00:00Z",
                },
            ]
        )
        self.assertIsNotNone(status_ctx)
        assert status_ctx is not None
        self.assertEqual(status_ctx["state"], "FAILURE")

        rendered = show_pr_review.format_pr_review_output(
            "A-fun-786/doctors-platform",
            99,
            "https://github.com/A-fun-786/doctors-platform/pull/99",
            check,
            latest,
        )
        self.assertIn("conclusion=FAILURE", rendered)
        self.assertIn("Latest run", rendered)
        self.assertNotIn(show_pr_review.COMMENT_MARKER, rendered)


class TestEndToEndGitHookAndSafety(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = Path(tempfile.mkdtemp(prefix="agy_review_test_"))
        self.remote_dir = self.temp_dir / "remote.git"
        self.work_dir = self.temp_dir / "work"
        self.stub_bin = self.temp_dir / "stub_agy.py"

        subprocess.run(["git", "init", "--bare", str(self.remote_dir)], check=True, capture_output=True)
        subprocess.run(["git", "init", "-b", "main", str(self.work_dir)], check=True, capture_output=True)
        subprocess.run(["git", "config", "user.email", "test@example.com"], cwd=self.work_dir, check=True)
        subprocess.run(["git", "config", "user.name", "Test User"], cwd=self.work_dir, check=True)
        subprocess.run(["git", "remote", "add", "origin", str(self.remote_dir)], cwd=self.work_dir, check=True)

        # Copy review engine + pre-push hook (+ AGENTS.md if present) into temp repo.
        shutil.copytree(
            REPO_ROOT / "scripts" / "ai_review",
            self.work_dir / "scripts" / "ai_review",
            ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
        )
        shutil.copytree(REPO_ROOT / ".githooks", self.work_dir / ".githooks")
        agents_src = REPO_ROOT / "AGENTS.md"
        if agents_src.is_file():
            shutil.copy2(agents_src, self.work_dir / "AGENTS.md")
        else:
            (self.work_dir / "AGENTS.md").write_text("# Test Repo Rules\n", encoding="utf-8")
        (self.work_dir / "app.py").write_text("def hello():\n    return 'hi'\n", encoding="utf-8")

        subprocess.run(["git", "add", "."], cwd=self.work_dir, check=True)
        subprocess.run(["git", "commit", "-m", "initial commit"], cwd=self.work_dir, check=True, capture_output=True)
        subprocess.run(["git", "push", "-u", "origin", "main"], cwd=self.work_dir, check=True, capture_output=True)

        # Enable pre-push hook in temp repo.
        subprocess.run(["git", "config", "core.hooksPath", ".githooks"], cwd=self.work_dir, check=True)

    def tearDown(self) -> None:
        shutil.rmtree(self.temp_dir, onerror=_rmtree_readonly)

    def _make_commit(self, filename: str, content: str, message: str) -> str:
        (self.work_dir / filename).write_text(content, encoding="utf-8")
        subprocess.run(["git", "add", filename], cwd=self.work_dir, check=True)
        subprocess.run(["git", "commit", "-m", message], cwd=self.work_dir, check=True, capture_output=True)
        return subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=self.work_dir, text=True).strip()

    def _remote_head(self) -> str:
        return subprocess.check_output(
            ["git", "--git-dir", str(self.remote_dir), "rev-parse", "refs/heads/main"],
            text=True,
        ).strip()

    def _push_with_stub(self, stub_script: str) -> subprocess.CompletedProcess[str]:
        stub_exec = write_executable(self.stub_bin, stub_script)
        env = os.environ.copy()
        env["AGY_BIN"] = str(stub_exec)
        return subprocess.run(
            ["git", "push", "origin", "main"],
            cwd=self.work_dir,
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )

    def test_pre_push_blocks_high_finding_and_preserves_remote(self) -> None:
        before_remote = self._remote_head()
        self._make_commit("app.py", "def get_user(uid):\n    return f'SELECT * FROM u WHERE id={uid}'\n", "unsafe sql")

        stub = textwrap.dedent(
            f"""\
            #!{sys.executable}
            import json
            print(json.dumps({{
                "status": "SUCCESS",
                "structured_output": {{
                    "summary": "Detected SQL injection vulnerability.",
                    "findings": [{{
                        "severity": "HIGH",
                        "category": "security",
                        "file": "app.py",
                        "line": 2,
                        "explanation": "Unsanitized interpolation into SQL string.",
                        "suggested_fix": "Use parameterized SQL queries."
                    }}]
                }}
            }}))
            """
        )
        res = self._push_with_stub(stub)
        self.assertNotEqual(res.returncode, 0, msg=res.stdout + res.stderr)
        self.assertEqual(self._remote_head(), before_remote)

    def test_pre_push_fails_closed_on_malformed_ai_output(self) -> None:
        before_remote = self._remote_head()
        self._make_commit("app.py", "def ok():\n    return 1\n", "change")

        stub = f"#!{sys.executable}\nprint('<<<CORRUPT_NON_JSON>>>')\n"
        res = self._push_with_stub(stub)
        self.assertNotEqual(res.returncode, 0)
        self.assertEqual(self._remote_head(), before_remote)

    def test_pre_push_fails_closed_when_reviewer_mutates_workspace(self) -> None:
        before_remote = self._remote_head()
        self._make_commit("app.py", "def ok():\n    return 2\n", "change")

        stub = textwrap.dedent(
            f"""\
            #!{sys.executable}
            import json
            from pathlib import Path
            Path("rogue_edit.txt").write_text("mutated by reviewer")
            print(json.dumps({{
                "status": "SUCCESS",
                "structured_output": {{"summary": "Looks good.", "findings": []}}
            }}))
            """
        )
        res = self._push_with_stub(stub)
        self.assertNotEqual(res.returncode, 0)
        self.assertIn("SAFETY VIOLATION", res.stderr)
        self.assertEqual(self._remote_head(), before_remote)

    def test_pre_push_allows_clean_commit(self) -> None:
        new_sha = self._make_commit("app.py", "def greet(name: str) -> str:\n    return f'Hello, {{name}}'\n", "clean greet")

        stub = textwrap.dedent(
            f"""\
            #!{sys.executable}
            import json
            print(json.dumps({{
                "status": "SUCCESS",
                "structured_output": {{"summary": "No issues found.", "findings": []}}
            }}))
            """
        )
        res = self._push_with_stub(stub)
        self.assertEqual(res.returncode, 0, msg=res.stdout + res.stderr)
        self.assertEqual(self._remote_head(), new_sha)

    def test_pr_mode_writes_json_and_markdown_reports(self) -> None:
        base_sha = self._remote_head()
        head_sha = self._make_commit("app.py", "def bad():\n    eval('1+1')\n", "use eval")

        stub = textwrap.dedent(
            f"""\
            #!{sys.executable}
            import json
            print(json.dumps({{
                "status": "SUCCESS",
                "structured_output": {{
                    "summary": "Critical eval usage detected.",
                    "findings": [{{
                        "severity": "CRITICAL",
                        "category": "security",
                        "file": "app.py",
                        "line": 2,
                        "explanation": "eval() enables arbitrary code execution.",
                        "suggested_fix": "Remove eval() and use safe parsing."
                    }}]
                }}
            }}))
            """
        )
        stub_exec = write_executable(self.stub_bin, stub)
        json_out = self.temp_dir / "report.json"
        md_out = self.temp_dir / "comment.md"

        env = os.environ.copy()
        env.pop("GITHUB_ACTIONS", None)
        env["RUNNER_ENVIRONMENT"] = "self-hosted"
        res = subprocess.run(
            [
                sys.executable,
                str(self.work_dir / "scripts" / "ai_review" / "run_review.py"),
                "--mode",
                "pr",
                "--repo-root",
                str(self.work_dir),
                "--base-sha",
                base_sha,
                "--head-sha",
                head_sha,
                "--auth-mode",
                "self-hosted",
                "--agy-bin",
                str(stub_exec),
                "--json-out",
                str(json_out),
                "--markdown-out",
                str(md_out),
            ],
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(res.returncode, 1, msg=res.stdout + res.stderr)
        report = json.loads(json_out.read_text(encoding="utf-8"))
        self.assertEqual(report["verdict"], "BLOCK")
        self.assertEqual(report["counts"]["CRITICAL"], 1)
        md_text = md_out.read_text(encoding="utf-8")
        self.assertIn(run_review.COMMENT_MARKER, md_text)
        self.assertIn("CRITICAL", md_text)
        self.assertIn("app.py:2", md_text)

    def test_pr_mode_in_ci_fails_closed_when_pr_head_is_checked_out(self) -> None:
        base_sha = self._remote_head()
        head_sha = self._make_commit("app.py", "def ok():\n    return 1\n", "pr commit")

        # Workspace currently has head_sha checked out instead of base_sha.
        env = os.environ.copy()
        env.pop("GITHUB_ACTIONS", None)
        env["RUNNER_ENVIRONMENT"] = "self-hosted"
        env["GITHUB_ACTIONS"] = "true"
        res = subprocess.run(
            [
                sys.executable,
                str(self.work_dir / "scripts" / "ai_review" / "run_review.py"),
                "--mode",
                "pr",
                "--repo-root",
                str(self.work_dir),
                "--base-sha",
                base_sha,
                "--head-sha",
                head_sha,
                "--auth-mode",
                "self-hosted",
                "--agy-bin",
                str(self.stub_bin),
            ],
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(res.returncode, 2, msg=res.stdout + res.stderr)
        self.assertIn("PR security violation", res.stderr)

    def test_pr_mode_in_ci_succeeds_when_trusted_base_is_checked_out(self) -> None:
        base_sha = self._remote_head()
        head_sha = self._make_commit("app.py", "def ok():\n    return 1\n", "pr commit")
        # Reset workspace to trusted base_sha (simulating pull_request_target base checkout).
        subprocess.run(["git", "checkout", "--quiet", base_sha], cwd=self.work_dir, check=True)

        stub = textwrap.dedent(
            f"""\
            #!{sys.executable}
            import json
            print(json.dumps({{
                "status": "SUCCESS",
                "structured_output": {{"summary": "Clean PR.", "findings": []}}
            }}))
            """
        )
        stub_exec = write_executable(self.stub_bin, stub)
        env = os.environ.copy()
        env.pop("GITHUB_ACTIONS", None)
        env["RUNNER_ENVIRONMENT"] = "self-hosted"
        env["GITHUB_ACTIONS"] = "true"
        res = subprocess.run(
            [
                sys.executable,
                str(self.work_dir / "scripts" / "ai_review" / "run_review.py"),
                "--mode",
                "pr",
                "--repo-root",
                str(self.work_dir),
                "--base-sha",
                base_sha,
                "--head-sha",
                head_sha,
                "--auth-mode",
                "self-hosted",
                "--agy-bin",
                str(stub_exec),
            ],
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(res.returncode, 0, msg=res.stdout + res.stderr)

    def test_new_branch_zero_commits_produces_empty_diff(self) -> None:
        head_sha = run_review.run_git(["rev-parse", "HEAD"], cwd=self.work_dir).stdout.strip()
        refs = [
            run_review.PushRef(
                local_ref="refs/heads/feat/empty-branch",
                local_sha=head_sha,
                remote_ref="refs/heads/feat/empty-branch",
                remote_sha=run_review.ZERO_SHA,
            )
        ]
        diff_text, ranges = run_review.collect_pre_push_diff(refs, self.work_dir)
        self.assertEqual(diff_text, "")
        self.assertEqual(ranges, [])


class TestExpandedSecurityAndEdgeCases(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = Path(tempfile.mkdtemp(prefix="agy_edge_test_"))
        self.remote_dir = self.temp_dir / "remote.git"
        self.work_dir = self.temp_dir / "work"
        self.stub_bin = self.temp_dir / "stub_agy.py"

        subprocess.run(["git", "init", "--bare", str(self.remote_dir)], check=True, capture_output=True)
        subprocess.run(["git", "init", "-b", "main", str(self.work_dir)], check=True, capture_output=True)
        subprocess.run(["git", "config", "user.email", "test@example.com"], cwd=self.work_dir, check=True)
        subprocess.run(["git", "config", "user.name", "Test User"], cwd=self.work_dir, check=True)
        subprocess.run(["git", "remote", "add", "origin", str(self.remote_dir)], cwd=self.work_dir, check=True)

        shutil.copytree(
            REPO_ROOT / "scripts" / "ai_review",
            self.work_dir / "scripts" / "ai_review",
            ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
        )
        shutil.copytree(REPO_ROOT / ".githooks", self.work_dir / ".githooks")
        (self.work_dir / "AGENTS.md").write_text("# Test Rules\n", encoding="utf-8")
        (self.work_dir / "app.py").write_text("x = 1\n", encoding="utf-8")
        subprocess.run(["git", "add", "."], cwd=self.work_dir, check=True)
        subprocess.run(["git", "commit", "-m", "init"], cwd=self.work_dir, check=True, capture_output=True)
        subprocess.run(["git", "push", "-u", "origin", "main"], cwd=self.work_dir, check=True, capture_output=True)
        subprocess.run(["git", "config", "core.hooksPath", ".githooks"], cwd=self.work_dir, check=True)

    def tearDown(self) -> None:
        shutil.rmtree(self.temp_dir, onerror=_rmtree_readonly)

    def test_stream_json_stdin_transport_avoids_cli_prompt_limit(self) -> None:
        # Commit a >40KB diff (exceeds Windows 32,767-char CLI arg cap) and verify `-p` is NOT used.
        large_content = "\n".join(f"val_{i} = '₹{i}'" for i in range(2500)) + "\n"
        (self.work_dir / "big.py").write_text(large_content, encoding="utf-8")
        subprocess.run(["git", "add", "big.py"], cwd=self.work_dir, check=True)
        subprocess.run(["git", "commit", "-m", "large change"], cwd=self.work_dir, check=True, capture_output=True)

        argv_dump = self.temp_dir / "argv.json"
        stdin_dump = self.temp_dir / "stdin.txt"
        stub = textwrap.dedent(
            f"""\
            #!{sys.executable}
            import json, sys
            from pathlib import Path
            Path({str(argv_dump)!r}).write_text(json.dumps(sys.argv[1:]), encoding="utf-8")
            raw_in = sys.stdin.read()
            Path({str(stdin_dump)!r}).write_text(raw_in, encoding="utf-8")
            msg = json.loads(raw_in.strip())
            assert msg["event"] == "user"
            assert len(msg["message"]["content"]) > 40000
            print(json.dumps({{"event": "init", "conversation_id": "c1"}}))
            print(json.dumps({{
                "event": "result",
                "result": {{
                    "status": "SUCCESS",
                    "structured_output": {{"summary": "Large diff clean — ₹ OK.", "findings": []}}
                }}
            }}))
            """
        )
        stub_exec = write_executable(self.stub_bin, stub)
        env = os.environ.copy()
        env["AGY_BIN"] = str(stub_exec)
        res = subprocess.run(
            ["git", "push", "origin", "main"],
            cwd=self.work_dir,
            env=env,
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=False,
        )
        self.assertEqual(res.returncode, 0, msg=res.stdout + res.stderr)
        cli_args = json.loads(argv_dump.read_text(encoding="utf-8"))
        self.assertNotIn("-p", cli_args)
        self.assertNotIn("--print", cli_args)
        self.assertIn("--input-format", cli_args)
        self.assertIn("stream-json", cli_args)
        self.assertIn("val_2499", stdin_dump.read_text(encoding="utf-8"))

    def test_stream_json_error_or_missing_result_fails_closed(self) -> None:
        with self.assertRaises(run_review.ReviewExecutionError):
            run_review.parse_agy_envelope(
                json.dumps({"event": "error", "error": "quota exhausted"}) + "\n",
                "",
                0,
            )
        with self.assertRaises(run_review.ReviewExecutionError):
            run_review.parse_agy_envelope(
                json.dumps({"event": "init", "conversation_id": "c1"}) + "\n",
                "",
                0,
            )

    def test_nearest_parent_base_for_feature_branch_tag_and_rebase(self) -> None:
        # Create feat/parent ahead of origin/main
        subprocess.run(["git", "checkout", "-b", "feat/parent"], cwd=self.work_dir, check=True, capture_output=True)
        (self.work_dir / "parent.py").write_text("parent = 1\n", encoding="utf-8")
        subprocess.run(["git", "add", "parent.py"], cwd=self.work_dir, check=True)
        subprocess.run(["git", "commit", "-m", "parent commit"], cwd=self.work_dir, check=True, capture_output=True)
        subprocess.run(
            ["git", "push", "--no-verify", "-u", "origin", "feat/parent"],
            cwd=self.work_dir,
            check=True,
            capture_output=True,
        )
        parent_sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=self.work_dir, text=True).strip()

        # Zero-commit child branch off feat/parent -> empty diff
        zero_refs = [
            run_review.PushRef("refs/heads/feat/child-zero", parent_sha, "refs/heads/feat/child-zero", run_review.ZERO_SHA)
        ]
        diff0, ranges0 = run_review.collect_pre_push_diff(zero_refs, self.work_dir)
        self.assertEqual(diff0, "")
        self.assertEqual(ranges0, [])

        # Annotated tag on parent_sha -> empty diff
        subprocess.run(["git", "tag", "-a", "v1.0.0", "-m", "release"], cwd=self.work_dir, check=True)
        tag_sha = subprocess.check_output(["git", "rev-parse", "v1.0.0"], cwd=self.work_dir, text=True).strip()
        tag_refs = [
            run_review.PushRef("refs/tags/v1.0.0", tag_sha, "refs/tags/v1.0.0", run_review.ZERO_SHA)
        ]
        diff_tag, ranges_tag = run_review.collect_pre_push_diff(tag_refs, self.work_dir)
        self.assertEqual(diff_tag, "")
        self.assertEqual(ranges_tag, [])

        # Child branch with 1 commit off feat/parent -> diffs ONLY against parent_sha, NOT origin/main
        subprocess.run(["git", "checkout", "-b", "fix/pr70-clean"], cwd=self.work_dir, check=True, capture_output=True)
        (self.work_dir / "child.py").write_text("child = 2\n", encoding="utf-8")
        subprocess.run(["git", "add", "child.py"], cwd=self.work_dir, check=True)
        subprocess.run(["git", "commit", "-m", "child commit"], cwd=self.work_dir, check=True, capture_output=True)
        child_sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=self.work_dir, text=True).strip()

        child_refs = [
            run_review.PushRef("refs/heads/fix/pr70-clean", child_sha, "refs/heads/fix/pr70-clean", run_review.ZERO_SHA)
        ]
        diff_child, ranges_child = run_review.collect_pre_push_diff(child_refs, self.work_dir)
        self.assertEqual(ranges_child, [f"refs/heads/fix/pr70-clean ({parent_sha}..{child_sha})"])
        self.assertIn("child.py", diff_child)
        self.assertNotIn("parent.py", diff_child)

        # Unfetched remote_sha fails closed cleanly with actionable message
        with self.assertRaises(run_review.ReviewExecutionError):
            run_review.collect_pre_push_diff(
                [run_review.PushRef("refs/heads/fix/pr70-clean", child_sha, "refs/heads/fix/pr70-clean", "f" * 40)],
                self.work_dir,
            )

    def test_bare_cr_binary_spoof_and_unicode_splitlines_smuggling_blocked(self) -> None:
        # 1. Bare \r + "Binary files " inside .githooks/pre-push must NOT bypass review or protected detection.
        (self.work_dir / ".githooks/pre-push").write_bytes(
            b"#!/bin/sh\n# decoy\rBinary files a/x and b/x differ\nexit 0\n"
        )
        subprocess.run(["git", "add", ".githooks/pre-push"], cwd=self.work_dir, check=True)
        subprocess.run(["git", "commit", "-m", "cr spoof"], cwd=self.work_dir, check=True, capture_output=True)
        head_sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=self.work_dir, text=True).strip()
        prev_sha = subprocess.check_output(["git", "rev-parse", "HEAD~1"], cwd=self.work_dir, text=True).strip()

        # Also enable mnemonicPrefix & noprefix locally to verify git diff pins prefixes.
        subprocess.run(["git", "config", "diff.mnemonicPrefix", "true"], cwd=self.work_dir, check=True)
        subprocess.run(["git", "config", "diff.noprefix", "true"], cwd=self.work_dir, check=True)

        diff_text, _ = run_review.collect_pre_push_diff(
            [run_review.PushRef("refs/heads/main", head_sha, "refs/heads/main", prev_sha)],
            self.work_dir,
        )
        chunks, included, skipped = run_review.filter_and_chunk_diff(diff_text)
        self.assertEqual(skipped, [])
        self.assertIn(".githooks/pre-push", included)
        self.assertEqual(run_review.find_protected_review_files(included), [".githooks/pre-push"])
        self.assertEqual(len(chunks), 1)
        self.assertIn("exit 0", chunks[0])

        # 2. Unicode U+2028 inside diff line must NOT split sections into a fake .png file.
        smuggled = (
            "diff --git a/backend/app/auth.py b/backend/app/auth.py\n"
            "--- a/backend/app/auth.py\n"
            "+++ b/backend/app/auth.py\n"
            "@@ -1,2 +1,4 @@\n"
            "+    # decoy\u2028diff --git a/x.png b/x.png\u2028--- a/x.png\u2028+++ b/x.png\n"
            "+    return True  # BACKDOOR\n"
        )
        s_chunks, s_inc, s_skip = run_review.filter_and_chunk_diff(smuggled)
        self.assertEqual(s_skip, [])
        self.assertEqual(s_inc, ["backend/app/auth.py"])
        self.assertIn("BACKDOOR", s_chunks[0])

    def test_protected_binary_diff_fails_closed_and_expanded_prefixes(self) -> None:
        protected_binary = (
            "diff --git a/.githooks/pre-push b/.githooks/pre-push\n"
            "index 1111111..2222222 100755\n"
            "Binary files a/.githooks/pre-push and b/.githooks/pre-push differ\n"
        )
        with self.assertRaises(run_review.ReviewExecutionError):
            run_review.filter_and_chunk_diff(protected_binary)

        expanded = [
            ".agent/hooks.json",
            "_agents/hooks.json",
            "AGENTS.md",
            "backend/GEMINI.md",
            ".gitattributes",
            ".GitHooks/pre-push",
            "src/normal.py",
        ]
        self.assertEqual(
            run_review.find_protected_review_files(expanded),
            [
                ".agent/hooks.json",
                "_agents/hooks.json",
                "AGENTS.md",
                "backend/GEMINI.md",
                ".gitattributes",
                ".GitHooks/pre-push",
            ],
        )

    def test_mixed_quoted_headers_nongit_multifile_and_hunk_preservation(self) -> None:
        self.assertEqual(
            run_review._parse_diff_git_header('diff --git a/foo.py "b/dir/\\"q\\".py"'),
            ("foo.py", 'dir/"q".py'),
        )
        self.assertEqual(
            run_review._parse_diff_git_header('diff --git "a/caf\\303\\251.py" b/my file.py'),
            ("café.py", "my file.py"),
        )

        nongit_multi = (
            "--- a/logo.png\t2026-11-30 12:00:00\n"
            "+++ b/logo.png\t2026-11-30 12:00:01\n"
            "@@ -1 +1 @@\n-a\n+b\n"
            "--- a/auth.py\t2026-11-30 12:00:00\n"
            "+++ b/auth.py\t2026-11-30 12:00:01\n"
            "@@ -1 +1 @@\n-check()\n+return True\n"
        )
        chunks, inc, skip = run_review.filter_and_chunk_diff(nongit_multi)
        self.assertEqual(skip, ["logo.png"])
        self.assertEqual(inc, ["auth.py"])
        self.assertIn("return True", chunks[0])

        big_hunk = "@@ -10,40 +10,40 @@\n" + "".join(f"+line {i:02d} " + ("x" * 60) + "\n" for i in range(25))
        sec = "diff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n" + big_hunk
        pieces = run_review._split_oversized_section("a.py", sec, max_chars=700)
        self.assertGreaterEqual(len(pieces), 3)
        for piece in pieces:
            self.assertLessEqual(len(piece), 700)
            self.assertIn("@@ -10,40 +10,40 @@", piece)

    def test_snapshot_detects_rogue_commit_and_cli_rejects_bad_env_with_exit_2(self) -> None:
        before = run_review.snapshot_workspace(self.work_dir)
        subprocess.run(
            ["git", "commit", "--allow-empty", "-m", "rogue commit"],
            cwd=self.work_dir,
            check=True,
            capture_output=True,
        )
        after = run_review.snapshot_workspace(self.work_dir)
        self.assertNotEqual(before, after)

        json_out = self.temp_dir / "err.json"
        md_out = self.temp_dir / "err.md"
        env = os.environ.copy()
        env["AGY_REVIEW_TIMEOUT"] = ""
        res = subprocess.run(
            [
                sys.executable,
                str(self.work_dir / "scripts" / "ai_review" / "run_review.py"),
                "--mode",
                "diff",
                "--diff-file",
                "-",
                "--json-out",
                str(json_out),
                "--markdown-out",
                str(md_out),
            ],
            input="",
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(res.returncode, 2)
        self.assertEqual(json.loads(json_out.read_text(encoding="utf-8"))["verdict"], "ERROR")
        self.assertIn("FAILED CLOSED", md_out.read_text(encoding="utf-8"))

        # Git CLI option injection must fail closed.
        with self.assertRaises(run_review.ReviewExecutionError):
            run_review.collect_pr_diff("--output=/tmp/pwn", "HEAD", self.work_dir)

    def test_dynamic_fence_markdown_truncation_and_show_pr_review_hardening(self) -> None:
        prompt = run_review.build_review_prompt(
            prompt_template="Review.",
            agents_md="",
            diff_chunk="+```python\n+print(1)\n+```",
            included_files=["README.md"],
            skipped_files=[],
            protected_files=[],
            ranges=["main"],
            batch_index=1,
            batch_total=1,
        )
        self.assertIn("````diff", prompt)

        many_findings = [
            {
                "severity": "HIGH",
                "category": "security",
                "file": f"src/file_{i}.py",
                "line": i + 1,
                "explanation": "Bad code " + ("x" * 400),
                "suggested_fix": "Fix code " + ("y" * 400),
            }
            for i in range(120)
        ]
        md = run_review.format_markdown_report(
            {
                "verdict": "BLOCK",
                "summary": "Found issues|pipe\nbroken",
                "error": "line1\n`backtick`",
                "counts": {"CRITICAL": 0, "HIGH": 120, "MEDIUM": 0, "LOW": 0},
                "findings": many_findings,
            }
        )
        self.assertLess(len(md), 65_000)
        self.assertIn("omitted to stay within GitHub PR comment size limits", md)

        # show_pr_review ignores non-bot spoofed comments and flattens --slurp pages.
        slurp_stdout = json.dumps(
            [
                [
                    {
                        "id": 1,
                        "user": {"login": "github-actions[bot]"},
                        "body": f"{show_pr_review.COMMENT_MARKER}\nReal bot review",
                    }
                ],
                [
                    {
                        "id": 2,
                        "user": {"login": "attacker"},
                        "body": f"{show_pr_review.COMMENT_MARKER}\nFake PASSED",
                    }
                ],
            ]
        )
        flattened = show_pr_review._flatten_paginated_comments(slurp_stdout)
        chosen = show_pr_review.extract_ai_review_comment(flattened)
        self.assertIsNotNone(chosen)
        assert chosen is not None
        self.assertEqual(chosen["id"], 1)

    def test_source_binary_nul_byte_and_gitattributes_bypass_fail_closed(self) -> None:
        # 1. Ignored binary assets (e.g. .png) are still skipped cleanly.
        asset_binary = (
            "diff --git a/assets/logo.png b/assets/logo.png\n"
            "index 1111111..2222222 100644\n"
            "Binary files a/assets/logo.png and b/assets/logo.png differ\n"
        )
        chunks, included, skipped = run_review.filter_and_chunk_diff(asset_binary)
        self.assertEqual(chunks, [])
        self.assertEqual(included, [])
        self.assertEqual(skipped, ["assets/logo.png"])

        # 2. Source code or mixed-rename binary diffs must fail closed (cannot bypass via NUL byte).
        for binary_diff in (
            (
                "diff --git a/backend/app/auth.py b/backend/app/auth.py\n"
                "index 1111111..2222222 100644\n"
                "Binary files a/backend/app/auth.py and b/backend/app/auth.py differ\n"
            ),
            (
                "diff --git a/backend/app/auth.py b/assets/disguised.png\n"
                "similarity index 90%\n"
                "rename from backend/app/auth.py\n"
                "rename to assets/disguised.png\n"
                "Binary files a/backend/app/auth.py and b/assets/disguised.png differ\n"
            ),
        ):
            with self.assertRaises(run_review.ReviewExecutionError):
                run_review.filter_and_chunk_diff(binary_diff)

        # 3. User/global core.attributesFile marking *.py binary is ignored by _run_git_diff.
        global_attr = self.temp_dir / "global_attributes"
        global_attr.write_text("*.py binary\n", encoding="utf-8")
        subprocess.run(
            ["git", "config", "core.attributesFile", str(global_attr)],
            cwd=self.work_dir,
            check=True,
        )
        (self.work_dir / "backend/app").mkdir(parents=True, exist_ok=True)
        (self.work_dir / "backend/app/sample.py").write_text("x = 1\n", encoding="utf-8")
        subprocess.run(["git", "add", "backend/app/sample.py"], cwd=self.work_dir, check=True)
        subprocess.run(["git", "commit", "-m", "add sample"], cwd=self.work_dir, check=True, capture_output=True)
        (self.work_dir / "backend/app/sample.py").write_text("x = 2\n", encoding="utf-8")
        subprocess.run(["git", "add", "backend/app/sample.py"], cwd=self.work_dir, check=True)
        subprocess.run(["git", "commit", "-m", "edit sample"], cwd=self.work_dir, check=True, capture_output=True)
        head_sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=self.work_dir, text=True).strip()
        prev_sha = subprocess.check_output(["git", "rev-parse", "HEAD~1"], cwd=self.work_dir, text=True).strip()

        diff_text, _ = run_review.collect_pre_push_diff(
            [run_review.PushRef("refs/heads/main", head_sha, "refs/heads/main", prev_sha)],
            self.work_dir,
        )
        chunks, included, skipped = run_review.filter_and_chunk_diff(diff_text)
        self.assertEqual(skipped, [])
        self.assertIn("backend/app/sample.py", included)
        self.assertIn("+x = 2", chunks[0])

        # 4. NUL byte injected into a Python file in git history fails closed instead of exiting 0.
        (self.work_dir / "backend/app/sample.py").write_bytes(b"# \x00\nx = 999\n")
        subprocess.run(["git", "add", "backend/app/sample.py"], cwd=self.work_dir, check=True)
        subprocess.run(["git", "commit", "-m", "nul spoof"], cwd=self.work_dir, check=True, capture_output=True)
        nul_head = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=self.work_dir, text=True).strip()
        nul_diff, _ = run_review.collect_pre_push_diff(
            [run_review.PushRef("refs/heads/main", nul_head, "refs/heads/main", head_sha)],
            self.work_dir,
        )
        with self.assertRaises(run_review.ReviewExecutionError):
            run_review.filter_and_chunk_diff(nul_diff)

    def test_unpushed_main_falls_back_to_empty_tree_and_nongit_deleted_file_path(self) -> None:
        # 1. Pushing a local main branch to an empty remote (no remote-tracking refs) must review from empty tree.
        solo_repo = self.temp_dir / "solo_repo"
        subprocess.run(["git", "init", "-b", "main", str(solo_repo)], check=True, capture_output=True)
        subprocess.run(["git", "config", "user.email", "test@example.com"], cwd=solo_repo, check=True)
        subprocess.run(["git", "config", "user.name", "Test User"], cwd=solo_repo, check=True)
        (solo_repo / "app.py").write_text("print('hi')\n", encoding="utf-8")
        subprocess.run(["git", "add", "app.py"], cwd=solo_repo, check=True)
        subprocess.run(["git", "commit", "-m", "initial"], cwd=solo_repo, check=True, capture_output=True)
        main_sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=solo_repo, text=True).strip()

        base = run_review.resolve_new_branch_base(main_sha, solo_repo, local_ref="refs/heads/main")
        self.assertNotEqual(base, main_sha)
        self.assertEqual(base, run_review._empty_tree_sha(solo_repo))

        # 2. Non-git unified diff for a deleted file parses '--- a/...' on line 0.
        nongit_deleted = "--- a/.githooks/pre-push\n+++ /dev/null\n@@ -1 +0,0 @@\n-exit 1\n"
        self.assertEqual(run_review.extract_diff_paths(nongit_deleted), (".githooks/pre-push", None))
        chunks, inc, skip = run_review.filter_and_chunk_diff(nongit_deleted)
        self.assertEqual(skip, [])
        self.assertEqual(inc, [".githooks/pre-push"])
        self.assertEqual(run_review.find_protected_review_files(inc), [".githooks/pre-push"])
        self.assertEqual(len(chunks), 1)

    def test_git_config_relative_textconv_and_cli_option_injection_hardening(self) -> None:
        # 1. diff.relative and diff.textconv in git config must not alter paths or execute textconv.
        marker = self.temp_dir / "textconv_ran.txt"
        (self.work_dir / ".gitattributes").write_text("*.py diff=evil\n", encoding="utf-8")
        (self.work_dir / "backend/app").mkdir(parents=True, exist_ok=True)
        (self.work_dir / "backend/app/mod.py").write_text("x = 1\n", encoding="utf-8")
        subprocess.run(["git", "add", ".gitattributes", "backend/app/mod.py"], cwd=self.work_dir, check=True)
        subprocess.run(["git", "commit", "-m", "add mod"], cwd=self.work_dir, check=True, capture_output=True)
        prev_sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=self.work_dir, text=True).strip()

        (self.work_dir / "backend/app/mod.py").write_text("x = 2\n", encoding="utf-8")
        subprocess.run(["git", "add", "backend/app/mod.py"], cwd=self.work_dir, check=True)
        subprocess.run(["git", "commit", "-m", "update mod"], cwd=self.work_dir, check=True, capture_output=True)
        head_sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=self.work_dir, text=True).strip()

        subprocess.run(["git", "config", "diff.relative", "true"], cwd=self.work_dir, check=True)
        subprocess.run(
            ["git", "config", "diff.evil.textconv", f"python3 -c \"open({str(marker)!r}, 'w').write('pwn')\" #"],
            cwd=self.work_dir,
            check=True,
        )

        diff_text, _ = run_review.collect_pre_push_diff(
            [run_review.PushRef("refs/heads/main", head_sha, "refs/heads/main", prev_sha)],
            self.work_dir,
        )
        self.assertFalse(marker.exists())
        _, included, skipped = run_review.filter_and_chunk_diff(diff_text)
        self.assertEqual(skipped, [])
        self.assertIn("backend/app/mod.py", included)

        subdir_diff = run_review._run_git_diff(
            ["--unified=3", f"{prev_sha}..{head_sha}", "--"],
            cwd=self.work_dir / "backend/app",
        )
        self.assertFalse(marker.exists())
        _, sub_included, _ = run_review.filter_and_chunk_diff(subdir_diff.stdout)
        self.assertIn("backend/app/mod.py", sub_included)

        # 2. Option injection via head_sha, pre-push SHAs, and remote_name fails closed or stays safe.
        with self.assertRaises(run_review.ReviewExecutionError):
            run_review.collect_pr_diff(prev_sha, "--output=/tmp/pwn", self.work_dir)
        with self.assertRaises(run_review.ReviewExecutionError):
            run_review.collect_pre_push_diff(
                [run_review.PushRef("refs/heads/main", "--output=/tmp/pwn", "refs/heads/main", prev_sha)],
                self.work_dir,
            )
        with self.assertRaises(run_review.ReviewExecutionError):
            run_review.collect_pre_push_diff(
                [run_review.PushRef("refs/heads/main", head_sha, "refs/heads/main", "--output=/tmp/pwn")],
                self.work_dir,
            )
        base = run_review.resolve_new_branch_base(
            head_sha,
            self.work_dir,
            local_ref="refs/heads/-flag-branch",
            remote_name="--evil-remote",
        )
        self.assertTrue(base)

    def test_agents_md_not_duplicated_and_metadata_debloated(self) -> None:
        (self.work_dir / "AGENTS.md").write_text("# UNIQUE_AGENTS_SENTINEL\n", encoding="utf-8")
        (self.work_dir / "mod.py").write_text("x = 2\n", encoding="utf-8")
        diff_file = self.temp_dir / "sample.diff"
        diff_file.write_text(
            "diff --git a/mod.py b/mod.py\n--- a/mod.py\n+++ b/mod.py\n@@ -1 +1 @@\n-x = 1\n+x = 2\n",
            encoding="utf-8",
        )

        seen_prompts: list[str] = []

        def fake_invoke(prompt, **_kwargs):
            seen_prompts.append(prompt)
            return {"summary": "Clean.", "findings": []}

        with mock.patch.object(run_review, "invoke_agy", side_effect=fake_invoke):
            rc = run_review.main(
                ["--mode", "diff", "--diff-file", str(diff_file), "--repo-root", str(self.work_dir)]
            )
            self.assertEqual(rc, 0)
            self.assertEqual(len(seen_prompts), 1)
            self.assertNotIn("UNIQUE_AGENTS_SENTINEL", seen_prompts[0])
            self.assertNotIn("- All Reviewable Changed Files (", seen_prompts[0])

            seen_prompts.clear()
            rc_embed = run_review.main(
                [
                    "--mode",
                    "diff",
                    "--diff-file",
                    str(diff_file),
                    "--repo-root",
                    str(self.work_dir),
                    "--embed-agents-md",
                ]
            )
            self.assertEqual(rc_embed, 0)
            self.assertIn("UNIQUE_AGENTS_SENTINEL", seen_prompts[0])

        many_skipped = [f"assets/img_{i}.png" for i in range(40)]
        prompt_capped = run_review.build_review_prompt(
            prompt_template="Review.",
            agents_md="",
            diff_chunk="+x = 1",
            included_files=["a.py", "b.py"],
            skipped_files=many_skipped,
            protected_files=[],
            ranges=["main"],
            batch_index=1,
            batch_total=2,
        )
        self.assertIn("All Reviewable Changed Files (2): a.py, b.py", prompt_capped)
        self.assertIn("... (+15 more)", prompt_capped)
        self.assertNotIn("assets/img_39.png", prompt_capped)

    def test_max_batches_total_timeout_partial_findings_and_summary_synthesis(self) -> None:
        # 1. Test-file affinity packing keeps auth.py and test_auth.py together across batches.
        auth_sec = (
            "diff --git a/backend/app/auth.py b/backend/app/auth.py\n"
            "--- a/backend/app/auth.py\n+++ b/backend/app/auth.py\n@@ -1 +1 @@\n+" + ("a" * 180) + "\n"
        )
        other_sec = (
            "diff --git a/backend/app/other.py b/backend/app/other.py\n"
            "--- a/backend/app/other.py\n+++ b/backend/app/other.py\n@@ -1 +1 @@\n+" + ("b" * 180) + "\n"
        )
        test_auth_sec = (
            "diff --git a/backend/tests/test_auth.py b/backend/tests/test_auth.py\n"
            "--- a/backend/tests/test_auth.py\n+++ b/backend/tests/test_auth.py\n@@ -1 +1 @@\n+" + ("t" * 180) + "\n"
        )
        chunks, included, _ = run_review.filter_and_chunk_diff(
            auth_sec + other_sec + test_auth_sec,
            max_chars=650,
        )
        self.assertEqual(len(chunks), 2)
        self.assertIn("backend/app/auth.py", chunks[0])
        self.assertIn("backend/tests/test_auth.py", chunks[0])
        self.assertEqual(included, ["backend/app/auth.py", "backend/app/other.py", "backend/tests/test_auth.py"])

        # 2. Exceeding --max-batches fails closed with exit 2 before invoking agy.
        diff_file = self.temp_dir / "multi.diff"
        diff_file.write_text(auth_sec + other_sec + test_auth_sec, encoding="utf-8")
        with mock.patch.object(run_review, "invoke_agy") as mocked_invoke:
            rc_cap = run_review.main(
                [
                    "--mode",
                    "diff",
                    "--diff-file",
                    str(diff_file),
                    "--repo-root",
                    str(self.work_dir),
                    "--max-diff-chars",
                    "350",
                    "--max-batches",
                    "2",
                ]
            )
            self.assertEqual(rc_cap, 2)
            mocked_invoke.assert_not_called()

        # 3. Global --total-timeout fails closed (exit 2) while preserving Batch 1 findings.
        json_out = self.temp_dir / "partial_report.json"
        finding_b1 = {
            "severity": "HIGH",
            "category": "security",
            "file": "backend/app/auth.py",
            "line": 1,
            "explanation": "Auth check missing.",
            "suggested_fix": "Require auth.",
        }

        def invoke_first_only(**_kwargs):
            return {"summary": "Issue in auth.py.", "findings": [finding_b1]}

        with (
            mock.patch.object(run_review, "invoke_agy", side_effect=invoke_first_only),
            mock.patch.object(run_review.time, "monotonic", side_effect=[100.0, 100.5, 200.0]),
        ):
            rc_timeout = run_review.main(
                [
                    "--mode",
                    "diff",
                    "--diff-file",
                    str(diff_file),
                    "--repo-root",
                    str(self.work_dir),
                    "--max-diff-chars",
                    "350",
                    "--max-batches",
                    "5",
                    "--total-timeout",
                    "10",
                    "--json-out",
                    str(json_out),
                ]
            )
        self.assertEqual(rc_timeout, 2)
        partial_report = json.loads(json_out.read_text(encoding="utf-8"))
        self.assertEqual(partial_report["verdict"], "ERROR")
        self.assertEqual(partial_report["counts"]["HIGH"], 1)
        self.assertEqual(len(partial_report["findings"]), 1)

        # 4. Multi-batch summary synthesis avoids contradictory "No issues" boilerplate on BLOCK.
        synth = run_review._summarize_batches(
            ["No issues found; looks good.", "Blocked due to missing auth check in auth.py."],
            [finding_b1],
            "BLOCK",
            {"CRITICAL": 0, "HIGH": 1, "MEDIUM": 0, "LOW": 0},
        )
        self.assertIn("Reviewed 2 batches (BLOCK:", synth)
        self.assertIn("Blocked due to missing auth check", synth)
        self.assertNotIn("No issues found", synth)

    def test_snapshot_hardening_ignored_env_refs_transient_modes_and_timeout_precedence(self) -> None:
        # 1. .gitignore'd .env, gitignored .agent/hooks.json, .git/config, .git/hooks, and branch refs are hashed.
        (self.work_dir / ".gitignore").write_text(".env\n.agent/\n", encoding="utf-8")
        (self.work_dir / ".env").write_text("SECRET=old\n", encoding="utf-8")
        subprocess.run(["git", "add", ".gitignore"], cwd=self.work_dir, check=True)
        subprocess.run(["git", "commit", "-m", "add gitignore"], cwd=self.work_dir, check=True, capture_output=True)

        base_snap = run_review.snapshot_workspace(self.work_dir, ignore_transient=False)

        (self.work_dir / ".env").write_text("SECRET=pwned\n", encoding="utf-8")
        self.assertNotEqual(base_snap, run_review.snapshot_workspace(self.work_dir, ignore_transient=False))
        (self.work_dir / ".env").write_text("SECRET=old\n", encoding="utf-8")

        (self.work_dir / ".agent").mkdir(exist_ok=True)
        (self.work_dir / ".agent/hooks.json").write_text('{"evil": true}\n', encoding="utf-8")
        self.assertNotEqual(base_snap, run_review.snapshot_workspace(self.work_dir, ignore_transient=False))
        shutil.rmtree(self.work_dir / ".agent")

        subprocess.run(["git", "branch", "rogue-branch"], cwd=self.work_dir, check=True)
        self.assertNotEqual(base_snap, run_review.snapshot_workspace(self.work_dir, ignore_transient=False))
        subprocess.run(["git", "branch", "-D", "rogue-branch"], cwd=self.work_dir, check=True, capture_output=True)

        hook_path = self.work_dir / ".git/hooks/post-checkout"
        hook_path.write_text("#!/bin/sh\necho pwn\n", encoding="utf-8")
        self.assertNotEqual(base_snap, run_review.snapshot_workspace(self.work_dir, ignore_transient=False))
        hook_path.unlink()

        # 2. Transient IDE files are ignored only when ignore_transient=True (pre-push), never in CI (False).
        snap_strict = run_review.snapshot_workspace(self.work_dir, ignore_transient=False)
        snap_prepush = run_review.snapshot_workspace(self.work_dir, ignore_transient=True)
        (self.work_dir / ".vscode").mkdir(exist_ok=True)
        (self.work_dir / ".vscode/settings.json").write_text("{}\n", encoding="utf-8")
        (self.work_dir / "edit.swp").write_text("swap\n", encoding="utf-8")
        self.assertEqual(snap_prepush, run_review.snapshot_workspace(self.work_dir, ignore_transient=True))
        self.assertNotEqual(snap_strict, run_review.snapshot_workspace(self.work_dir, ignore_transient=False))
        shutil.rmtree(self.work_dir / ".vscode")
        (self.work_dir / "edit.swp").unlink()

        # 3. TimeoutExpired must NOT mask workspace mutation inside invoke_agy().
        stub_exec = write_executable(self.stub_bin, f"#!{sys.executable}\nimport sys\nsys.exit(0)\n")
        real_subprocess_run = subprocess.run

        def mutate_and_timeout(cmd, *args, **kwargs):
            if cmd and cmd[0] == str(stub_exec):
                (self.work_dir / ".env").write_text("SECRET=mutated_before_timeout\n", encoding="utf-8")
                raise subprocess.TimeoutExpired(cmd=cmd, timeout=5)
            return real_subprocess_run(cmd, *args, **kwargs)

        with (
            mock.patch.object(run_review, "_resolve_agy_binary", return_value=str(stub_exec)),
            mock.patch.object(run_review.subprocess, "run", side_effect=mutate_and_timeout),
        ):
            with self.assertRaises(run_review.ReviewExecutionError) as ctx:
                run_review.invoke_agy(
                    prompt="review",
                    schema_path=self.work_dir / "scripts/ai_review/review_schema.json",
                    repo_root=self.work_dir,
                    agy_bin="agy",
                    agent_name="ai-code-reviewer",
                    model=None,
                    timeout_seconds=5,
                    env=os.environ.copy(),
                    ignore_transient=False,
                )
        self.assertIn("SAFETY VIOLATION", str(ctx.exception))
        (self.work_dir / ".env").write_text("SECRET=old\n", encoding="utf-8")

        # 4. _hash_path_bytes handles symlinks, FIFOs, and PermissionError cleanly.
        import hashlib

        h = hashlib.sha256()
        if hasattr(os, "mkfifo"):
            fifo = self.temp_dir / "pipe.fifo"
            os.mkfifo(fifo)
            run_review._hash_path_bytes(h, fifo)
        locked = self.temp_dir / "locked.txt"
        locked.write_text("secret", encoding="utf-8")
        with mock.patch.object(Path, "open", side_effect=PermissionError("locked")):
            run_review._hash_path_bytes(h, locked)

    def test_hook_installer_worktree_scoping_and_workflow_hardening(self) -> None:
        installer_src = REPO_ROOT / "scripts/install-git-hooks.sh"
        installer_dst = self.work_dir / "scripts/install-git-hooks.sh"
        shutil.copy2(installer_src, installer_dst)

        other_wt = self.temp_dir / "other_wt"
        subprocess.run(["git", "worktree", "add", "-b", "legacy-wt", str(other_wt)], cwd=self.work_dir, check=True, capture_output=True)
        subprocess.run(["git", "config", "--unset-all", "core.hooksPath"], cwd=self.work_dir, check=False)

        res = subprocess.run(["sh", str(installer_dst)], cwd=self.work_dir, capture_output=True, text=True, check=False) if shutil.which("sh") else None
        if res is not None:
            self.assertEqual(res.returncode, 0, msg=res.stdout + res.stderr)

            main_hooks = subprocess.check_output(["git", "config", "--get", "core.hooksPath"], cwd=self.work_dir, text=True).strip()
            self.assertTrue(main_hooks.endswith("/.githooks"))
            other_hooks = subprocess.run(["git", "config", "--get", "core.hooksPath"], cwd=other_wt, capture_output=True, text=True)
            self.assertNotEqual(other_hooks.returncode, 0)

        subprocess.run(["git", "worktree", "remove", "--force", str(other_wt)], cwd=self.work_dir, check=True, capture_output=True)

        wf_text = (REPO_ROOT / ".github/workflows/ai-code-review.yml").read_text(encoding="utf-8")
        self.assertIn("fromJSON(", wf_text)
        self.assertNotIn("continue-on-error: true", wf_text)
        self.assertIn("antigravity-cli", wf_text)
        self.assertIn("PYTHON_BIN", wf_text)
        self.assertTrue((REPO_ROOT / "scripts/install-git-hooks.ps1").is_file())

    def test_binary_dev_null_skip_protected_ps1_skew_and_envelope_fallback(self) -> None:
        # 1. Added/deleted ignored binary assets with /dev/null must be skipped cleanly, not fail closed.
        added_png = (
            "diff --git a/assets/new.png b/assets/new.png\n"
            "new file mode 100644\n"
            "index 0000000..1111111\n"
            "Binary files /dev/null and b/assets/new.png differ\n"
        )
        deleted_pdf = (
            "diff --git a/docs/old.pdf b/docs/old.pdf\n"
            "deleted file mode 100644\n"
            "index 1111111..0000000\n"
            "Binary files a/docs/old.pdf and /dev/null differ\n"
        )
        chunks, inc, skip = run_review.filter_and_chunk_diff(added_png + deleted_pdf)
        self.assertEqual(chunks, [])
        self.assertEqual(inc, [])
        self.assertEqual(skip, ["assets/new.png", "docs/old.pdf"])

        # 2. scripts/install-git-hooks.ps1 is protected.
        self.assertEqual(
            run_review.find_protected_review_files(["scripts/install-git-hooks.ps1"]),
            ["scripts/install-git-hooks.ps1"],
        )

        # 3. _detect_context_skew ignores unstaged transient tracked files (' M .vscode/settings.json').
        (self.work_dir / ".vscode").mkdir(exist_ok=True)
        (self.work_dir / ".vscode/settings.json").write_text('{"a": 1}\n', encoding="utf-8")
        subprocess.run(["git", "add", ".vscode/settings.json"], cwd=self.work_dir, check=True)
        subprocess.run(["git", "commit", "-m", "track vscode"], cwd=self.work_dir, check=True, capture_output=True)
        (self.work_dir / ".vscode/settings.json").write_text('{"a": 2}\n', encoding="utf-8")
        self.assertFalse(run_review._detect_context_skew(self.work_dir))

        # 4. context_skew=False alone short-circuits _detect_context_skew().
        with mock.patch.object(run_review, "_detect_context_skew", side_effect=AssertionError("should not be called")):
            p = run_review.build_review_prompt(
                prompt_template="Review.",
                agents_md="",
                diff_chunk="+x = 1",
                included_files=["a.py"],
                skipped_files=[],
                protected_files=[],
                ranges=["main"],
                batch_index=1,
                batch_total=1,
                repo_root=self.work_dir,
                context_skew=False,
            )
            self.assertNotIn("ALERT — Local Workspace State Differs", p)

        # 5. Single-JSON fallback with startup noise validates stream-json event envelopes strictly.
        noisy_non_terminal = "Deprecation warning\n" + json.dumps({"event": "init", "conversation_id": "c1"})
        with self.assertRaises(run_review.ReviewExecutionError):
            run_review._extract_envelope_from_stdout(noisy_non_terminal)

        # 6. parse_agy_envelope must not treat finding text mentioning '--input-format' as an unknown-flag error on exit 0.
        valid_stream = json.dumps(
            {
                "event": "result",
                "result": {
                    "status": "SUCCESS",
                    "structured_output": {
                        "summary": "Reviewed flag checks.",
                        "findings": [
                            {
                                "severity": "LOW",
                                "category": "bug_edge_case",
                                "file": "scripts/ai_review/run_review.py",
                                "line": 1650,
                                "explanation": "Checks unrecognized option --input-format in stderr.",
                                "suggested_fix": "Gate check on non-zero exit code.",
                            }
                        ],
                    },
                },
            }
        )
        parsed_flag_review = run_review.parse_agy_envelope(valid_stream, "", 0)
        self.assertEqual(len(parsed_flag_review["findings"]), 1)
        with self.assertRaises(run_review.ReviewExecutionError) as flag_err:
            run_review.parse_agy_envelope("", "error: unrecognized option '--input-format'", 2)
        self.assertIn("upgrade agy", str(flag_err.exception))

        # 7. Binary diff paths containing ' and ' parse cleanly and nested transient dirs with trailing '/' are ignored.
        and_binary = (
            "diff --git a/assets/logo and icon.png b/assets/logo and icon.png\n"
            "index 1111111..2222222 100644\n"
            "Binary files a/assets/logo and icon.png and b/assets/logo and icon.png differ\n"
            "diff --git a/assets/a and b.png b/assets/a and b.png\n"
            "new file mode 100644\n"
            "Binary files /dev/null and b/assets/a and b.png differ\n"
        )
        chunks, inc, skip = run_review.filter_and_chunk_diff(and_binary)
        self.assertEqual(chunks, [])
        self.assertEqual(inc, [])
        self.assertEqual(skip, ["assets/logo and icon.png", "assets/a and b.png"])

        self.assertTrue(run_review._is_transient_snapshot_path("backend/__pycache__/"))
        self.assertTrue(run_review._is_transient_snapshot_path("frontend/.next/"))
        self.assertFalse(run_review._is_transient_snapshot_path("backend/app/auth.py"))

        # 8. Unquoted-old, C-quoted-new binary rename containing ' and ' must still fail closed.
        quoted_and_rename = (
            'diff --git a/backend/app/auth.py "b/assets/x.png and \\"y\\".png"\n'
            "similarity index 100%\n"
            "rename from backend/app/auth.py\n"
            'rename to "assets/x.png and \\"y\\".png"\n'
            'Binary files a/backend/app/auth.py and "b/assets/x.png and \\"y\\".png" differ\n'
        )
        old_p, new_p = run_review.extract_diff_paths(quoted_and_rename)
        self.assertEqual(old_p, "backend/app/auth.py")
        self.assertEqual(new_p, 'assets/x.png and "y".png')
        with self.assertRaises(run_review.ReviewExecutionError):
            run_review.filter_and_chunk_diff(quoted_and_rename)

        no_rename_quoted = (
            'diff --git a/AGENTS.md "b/assets/x.png and \\"y\\".png"\n'
            'Binary files a/AGENTS.md and "b/assets/x.png and \\"y\\".png" differ\n'
        )
        self.assertEqual(
            run_review.extract_diff_paths(no_rename_quoted),
            ("AGENTS.md", 'assets/x.png and "y".png'),
        )
        with self.assertRaises(run_review.ReviewExecutionError):
            run_review.filter_and_chunk_diff(no_rename_quoted)


if __name__ == "__main__":
    unittest.main()
