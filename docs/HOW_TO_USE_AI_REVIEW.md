# How to Use the AI Code Reviewer (`agy`)

This repository includes a local, read-only AI code reviewer powered by the **Antigravity CLI (`agy`)**. Each developer runs it locally using their own `agy` installation and Antigravity subscription before code is pushed.

For architecture and security details, see [`docs/AI_CODE_REVIEW.md`](./AI_CODE_REVIEW.md).

---

## 1. Prerequisites

- `git`
- `python3`
- Antigravity CLI (`agy`) installed and signed in with your account

---

## 2. One-Time Setup (Per Clone)

1. Pull the latest `main` branch:
   ```sh
   git pull origin main
   ```

2. Install `agy` and sign in (skip if already done):
   ```sh
   curl -fsSL https://antigravity.google/cli/install.sh | bash
   agy
   ```

3. Enable the repository Git `pre-push` hook:
   ```sh
   ./scripts/install-git-hooks.sh
   ```
   This configures `core.hooksPath` to `.githooks` for this clone.

---

## 3. Daily Usage

### Automatic Review on `git push`
Run `git push` as usual. Before commits are sent to GitHub, `.githooks/pre-push` runs `scripts/ai_review/run_review.py --mode pre-push` against your outgoing commits and prints a report in your terminal:

- **`PASS` (exit `0`)**: No `CRITICAL` or `HIGH` issues found. Your push proceeds. (`MEDIUM` and `LOW` findings are printed as non-blocking advisories.)
- **`BLOCK` (exit `1`)**: One or more `CRITICAL` or `HIGH` issues found. Your push is aborted with `file:line`, explanation, and suggested fix so you can resolve them first.
- **`ERROR` (exit `2`)**: `agy` is missing, not signed in, timed out, returned invalid JSON, or workspace files changed during review. Fails closed and aborts the push.

### Review Local Changes Before Committing
Test your uncommitted changes anytime without pushing:
```sh
git diff | python3 scripts/ai_review/run_review.py --mode diff --diff-file -
```

For staged changes:
```sh
git diff --cached | python3 scripts/ai_review/run_review.py --mode diff --diff-file -
```

### Emergency Local Bypass
If you must push urgently and `agy` is unavailable:
```sh
AGY_SKIP_REVIEW=1 git push
```

---

## 4. Optional Configuration

Set any of these environment variables in your shell or per command:

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `AGY_MODEL` | *(agent default)* | Override the model (e.g. `AGY_MODEL=gemini-4-hydrogen-high`). |
| `AGY_REVIEW_TIMEOUT` | `180` | Timeout in seconds per diff batch. |
| `AGY_MAX_DIFF_CHARS` | `80000` | Maximum diff characters per review batch. |
| `AGY_BIN` | `agy` | Custom path to the `agy` executable. |

---

## 5. GitHub Pull Request Checks (If Enabled)

If a self-hosted runner labeled `agy-reviewer` is registered on GitHub (`.github/workflows/ai-code-review.yml`), GitHub automatically posts/updates a `<!-- agy-ai-code-review -->` summary comment on each PR.

To view a PR's AI review status and findings from the terminal (requires `gh` CLI):
```sh
python3 scripts/ai_review/show_pr_review.py <pr-number>
```

---

## 6. Running the Reviewer Test Suite

Verify the hook and review scripts locally (runs safely in temporary directories):
```sh
python3 -m unittest discover -s scripts/ai_review -p "test_*.py" -v
```

---

## 7. Troubleshooting

- **`agy` not found during `git push`**: Confirm `which agy` works in your terminal, or pass `AGY_BIN=/opt/homebrew/bin/agy git push`. Note that GUI Git apps may not load your shell `PATH`; pushing from a terminal ensures `agy` is in `PATH`.
- **Authentication error / fail closed (exit `2`)**: Run `agy` in your terminal to refresh your sign-in session, then retry `git push`.
- **Large diff timeout**: Increase the per-batch timeout, e.g. `AGY_REVIEW_TIMEOUT=300 git push`.
