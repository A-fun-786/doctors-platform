#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="${REPO_DIR:-.}"
DEVELOP_REF="${DEVELOP_REF:-}"
MAIN_REF="${MAIN_REF:-}"
PRODUCTION_REF="${PRODUCTION_REF:-}"
VERIFY_RECONCILED=0

usage() {
  cat <<'EOF'
Usage: check_release_branches.sh [OPTIONS]

Inspects release branch alignment, common merge-base existence, and ahead/behind
commit counts across develop, main, and production.

Options:
  --repo <path>          Git repository path (default: .)
  --develop <ref>        Develop git ref (default: origin/develop or develop)
  --main <ref>           Main git ref (default: origin/main or main)
  --production <ref>     Production git ref (default: origin/production or production)
  --verify-reconciled    Exit non-zero unless develop is an ancestor of main AND
                         main is an ancestor of production (or all three match)
  -h, --help             Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo)
      [[ $# -ge 2 ]] || { echo "Missing argument for --repo" >&2; exit 2; }
      REPO_DIR="$2"
      shift 2
      ;;
    --develop)
      [[ $# -ge 2 ]] || { echo "Missing argument for --develop" >&2; exit 2; }
      DEVELOP_REF="$2"
      shift 2
      ;;
    --main)
      [[ $# -ge 2 ]] || { echo "Missing argument for --main" >&2; exit 2; }
      MAIN_REF="$2"
      shift 2
      ;;
    --production)
      [[ $# -ge 2 ]] || { echo "Missing argument for --production" >&2; exit 2; }
      PRODUCTION_REF="$2"
      shift 2
      ;;
    --verify-reconciled)
      VERIFY_RECONCILED=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

resolve_default_ref() {
  local branch="$1"
  if git -C "${REPO_DIR}" rev-parse --verify --quiet "refs/remotes/origin/${branch}^{commit}" >/dev/null 2>&1; then
    printf '%s\n' "origin/${branch}"
  elif git -C "${REPO_DIR}" rev-parse --verify --quiet "refs/heads/${branch}^{commit}" >/dev/null 2>&1; then
    printf '%s\n' "${branch}"
  else
    printf '%s\n' "origin/${branch}"
  fi
}

if [[ -z "${DEVELOP_REF}" ]]; then
  DEVELOP_REF="$(resolve_default_ref develop)"
fi
if [[ -z "${MAIN_REF}" ]]; then
  MAIN_REF="$(resolve_default_ref main)"
fi
if [[ -z "${PRODUCTION_REF}" ]]; then
  PRODUCTION_REF="$(resolve_default_ref production)"
fi

verify_ref_exists() {
  local label="$1"
  local ref="$2"
  if ! git -C "${REPO_DIR}" rev-parse --verify --quiet "${ref}^{commit}" >/dev/null 2>&1; then
    echo "[ERROR] ${label} ref '${ref}' does not exist in '${REPO_DIR}'." >&2
    exit 2
  fi
}

verify_ref_exists "develop" "${DEVELOP_REF}"
verify_ref_exists "main" "${MAIN_REF}"
verify_ref_exists "production" "${PRODUCTION_REF}"

print_ref_summary() {
  local label="$1"
  local ref="$2"
  local sha roots
  sha="$(git -C "${REPO_DIR}" rev-parse --short "${ref}^{commit}")"
  roots="$(git -C "${REPO_DIR}" rev-list --max-parents=0 --abbrev-commit "${ref}" | paste -sd ',' -)"
  printf '  %-10s %-24s sha=%s roots=%s\n' "${label}" "(${ref})" "${sha}" "${roots}"
}

inspect_pair() {
  local label_a="$1"
  local ref_a="$2"
  local label_b="$3"
  local ref_b="$4"
  local merge_base=""

  if merge_base="$(git -C "${REPO_DIR}" merge-base "${ref_a}" "${ref_b}" 2>/dev/null)"; then
    local base_short counts ahead_a ahead_b
    base_short="$(git -C "${REPO_DIR}" rev-parse --short "${merge_base}")"
    counts="$(git -C "${REPO_DIR}" rev-list --left-right --count "${ref_a}...${ref_b}")"
    read -r ahead_a ahead_b <<< "${counts}"
    printf '  %s vs %s: merge-base=%s | %s ahead=%s | %s ahead=%s\n' \
      "${label_a}" "${label_b}" "${base_short}" "${label_a}" "${ahead_a}" "${label_b}" "${ahead_b}"
  else
    local count_a count_b
    count_a="$(git -C "${REPO_DIR}" rev-list --count "${ref_a}")"
    count_b="$(git -C "${REPO_DIR}" rev-list --count "${ref_b}")"
    printf '  %s vs %s: DISJOINT HISTORIES (no common merge-base; %s=%s commits, %s=%s commits)\n' \
      "${label_a}" "${label_b}" "${label_a}" "${count_a}" "${label_b}" "${count_b}"
  fi
}

echo "Release Branch Refs:"
print_ref_summary "develop" "${DEVELOP_REF}"
print_ref_summary "main" "${MAIN_REF}"
print_ref_summary "production" "${PRODUCTION_REF}"

echo "Pairwise Alignment:"
inspect_pair "develop" "${DEVELOP_REF}" "main" "${MAIN_REF}"
inspect_pair "main" "${MAIN_REF}" "production" "${PRODUCTION_REF}"
inspect_pair "develop" "${DEVELOP_REF}" "production" "${PRODUCTION_REF}"

if [[ "${VERIFY_RECONCILED}" -eq 1 ]]; then
  failed=0
  if ! git -C "${REPO_DIR}" merge-base --is-ancestor "${DEVELOP_REF}" "${MAIN_REF}" 2>/dev/null; then
    echo "[FAIL] '${DEVELOP_REF}' is NOT an ancestor of '${MAIN_REF}' (develop has unpromoted commits or disjoint history)." >&2
    failed=1
  fi
  if ! git -C "${REPO_DIR}" merge-base --is-ancestor "${MAIN_REF}" "${PRODUCTION_REF}" 2>/dev/null; then
    echo "[FAIL] '${MAIN_REF}' is NOT an ancestor of '${PRODUCTION_REF}' (main has unpromoted commits or disjoint history)." >&2
    failed=1
  fi
  if [[ "${failed}" -ne 0 ]]; then
    exit 1
  fi
  echo "[OK] Release branches are linearly reconciled (develop -> main -> production)."
fi
