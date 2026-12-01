#!/usr/bin/env sh
# Activates repository-managed Git hooks (including .githooks/pre-push).

set -eu

REPO_ROOT="$(git rev-parse --show-toplevel)"
if command -v cygpath >/dev/null 2>&1; then
  REPO_ROOT="$(cygpath -m "$REPO_ROOT")"
fi
HOOKS_PATH="$REPO_ROOT/.githooks"

chmod +x "$HOOKS_PATH/pre-push" "$REPO_ROOT/scripts/ai_review/run_review.py"

if git -C "$REPO_ROOT" config extensions.worktreeConfig true >/dev/null 2>&1 \
  && git -C "$REPO_ROOT" config --worktree core.hooksPath "$HOOKS_PATH" >/dev/null 2>&1; then
  echo "Configured worktree-scoped core.hooksPath=$HOOKS_PATH for $REPO_ROOT"
else
  git -C "$REPO_ROOT" config core.hooksPath "$HOOKS_PATH"
  echo "Configured core.hooksPath=$HOOKS_PATH for $REPO_ROOT"
fi

if ! command -v agy >/dev/null 2>&1; then
  if [ -z "${LOCALAPPDATA:-}" ] || [ ! -x "$LOCALAPPDATA/agy/bin/agy.EXE" ]; then
    echo "WARNING: 'agy' CLI not found in PATH. Install Antigravity CLI before pushing:" >&2
    echo "  curl -fsSL https://antigravity.google/cli/install.sh | bash" >&2
  fi
fi
