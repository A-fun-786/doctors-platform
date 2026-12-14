#!/usr/bin/env bash
# ==============================================================================
# Disaster Recovery (DR) Backup & Restore Verification Script (#93 R6)
#
# Performs a full logical restore verification cycle:
#   1. Creates a custom-format pg_dump (--format=custom --no-owner) from
#      SOURCE_DATABASE_URL (or verifies an existing --dump-file).
#   2. Validates the archive TOC via pg_restore --list.
#   3. Creates an ephemeral PostgreSQL database on TARGET_ADMIN_URL.
#   4. Restores the dump via pg_restore --no-owner --no-privileges --exit-on-error.
#   5. Runs `alembic current` against the restored database.
#   6. Verifies core table presence and row counts (`alembic_version`, `doctors`,
#      `tenants`, `staff_members`, `appointments`, `schedule_entries`, `refresh_tokens`).
#   7. Asserts total restore + verification time <= RTO threshold (default: 900s / 15m).
#   8. Always cleans up temporary files and ephemeral database via `trap EXIT`.
#
# Usage:
#   ./scripts/verify_dr_restore.sh --source-url "$DATABASE_URL"
#   ./scripts/verify_dr_restore.sh --dump-file ./backup.dump --target-admin-url "$ADMIN_URL"
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

SOURCE_URL="${SOURCE_DATABASE_URL:-${DATABASE_URL:-}}"
TARGET_ADMIN_URL="${TARGET_ADMIN_URL:-}"
DUMP_FILE=""
BACKEND_DIR="${REPO_ROOT}/backend"
ALEMBIC_BIN="${ALEMBIC_BIN:-}"
RTO_THRESHOLD_SECONDS="${RTO_THRESHOLD_SECONDS:-900}"
KEEP_DUMP=false

TEMP_DIR=""
CREATED_TEMP_DUMP=false
EPHEMERAL_DB=""
ADMIN_LIBPQ_URL=""

usage() {
  cat <<'EOF'
Usage: verify_dr_restore.sh [OPTIONS]

Options:
  --source-url <url>             Source PostgreSQL URL for pg_dump (env: SOURCE_DATABASE_URL or DATABASE_URL)
  --target-admin-url <url>       Admin PostgreSQL URL to create/drop ephemeral DB (env: TARGET_ADMIN_URL)
  --dump-file <path>             Existing pg_dump custom-format file to restore instead of running pg_dump
  --backend-dir <path>           Backend directory containing alembic.ini (default: ./backend)
  --alembic-bin <path>           Path to alembic CLI binary (auto-detected if omitted)
  --rto-threshold-seconds <int>  Maximum allowed restore+verify seconds (default: 900)
  --keep-dump                    Keep generated dump file after verification
  -h, --help                     Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --source-url)
      SOURCE_URL="${2:-}"
      shift 2
      ;;
    --target-admin-url)
      TARGET_ADMIN_URL="${2:-}"
      shift 2
      ;;
    --dump-file)
      DUMP_FILE="${2:-}"
      shift 2
      ;;
    --backend-dir)
      BACKEND_DIR="${2:-}"
      shift 2
      ;;
    --alembic-bin)
      ALEMBIC_BIN="${2:-}"
      shift 2
      ;;
    --rto-threshold-seconds)
      RTO_THRESHOLD_SECONDS="${2:-}"
      shift 2
      ;;
    --keep-dump)
      KEEP_DUMP=true
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "ERROR: Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if ! [[ "${RTO_THRESHOLD_SECONDS}" =~ ^[0-9]+$ ]] || [[ "${RTO_THRESHOLD_SECONDS}" -le 0 ]]; then
  echo "ERROR: --rto-threshold-seconds must be a positive integer, got '${RTO_THRESHOLD_SECONDS}'." >&2
  exit 2
fi

to_libpq_url() {
  local url="$1"
  case "${url}" in
    postgresql+psycopg://*) url="postgresql://${url#postgresql+psycopg://}" ;;
    postgresql+asyncpg://*) url="postgresql://${url#postgresql+asyncpg://}" ;;
    postgres://*) url="postgresql://${url#postgres://}" ;;
  esac
  printf '%s' "${url}"
}

to_sqlalchemy_url() {
  local url
  url="$(to_libpq_url "$1")"
  case "${url}" in
    postgresql://*) url="postgresql+psycopg://${url#postgresql://}" ;;
  esac
  printf '%s' "${url}"
}

replace_db_in_url() {
  local url="$1"
  local new_db="$2"
  local base_no_query="${url%%\?*}"
  local query=""
  if [[ "${url}" == *\?* ]]; then
    query="?${url#*\?}"
  fi
  local scheme=""
  local rest="${base_no_query}"
  if [[ "${base_no_query}" == *://* ]]; then
    scheme="${base_no_query%%://*}://"
    rest="${base_no_query#*://}"
  fi
  local authority="${rest%%/*}"
  printf '%s%s/%s%s' "${scheme}" "${authority}" "${new_db}" "${query}"
}

resolve_alembic_bin() {
  if [[ -n "${ALEMBIC_BIN}" ]]; then
    if [[ -x "${ALEMBIC_BIN}" ]]; then
      printf '%s' "${ALEMBIC_BIN}"
      return 0
    fi
    echo "ERROR: Specified --alembic-bin is not executable: ${ALEMBIC_BIN}" >&2
    return 1
  fi
  if command -v alembic >/dev/null 2>&1; then
    command -v alembic
    return 0
  fi
  local candidates=(
    "${BACKEND_DIR}/.venv/bin/alembic"
    "${REPO_ROOT}/../../backend/.venv/bin/alembic"
  )
  for cand in "${candidates[@]}"; do
    if [[ -x "${cand}" ]]; then
      printf '%s' "${cand}"
      return 0
    fi
  done
  echo "ERROR: Could not locate 'alembic' CLI. Pass --alembic-bin or add it to PATH." >&2
  return 1
}

cleanup() {
  local exit_code=$?
  set +e
  if [[ -n "${EPHEMERAL_DB}" && -n "${ADMIN_LIBPQ_URL}" ]] && command -v psql >/dev/null 2>&1; then
    echo "Cleaning up ephemeral database '${EPHEMERAL_DB}'..."
    psql "${ADMIN_LIBPQ_URL}" -v ON_ERROR_STOP=0 -c \
      "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${EPHEMERAL_DB}' AND pid <> pg_backend_pid();" \
      >/dev/null 2>&1 || true
    psql "${ADMIN_LIBPQ_URL}" -v ON_ERROR_STOP=0 -c \
      "DROP DATABASE IF EXISTS \"${EPHEMERAL_DB}\";" \
      >/dev/null 2>&1 || true
  fi
  if [[ "${CREATED_TEMP_DUMP}" == "true" && "${KEEP_DUMP}" == "false" && -n "${DUMP_FILE}" && -f "${DUMP_FILE}" ]]; then
    rm -f "${DUMP_FILE}"
  fi
  if [[ -n "${TEMP_DIR}" && -d "${TEMP_DIR}" ]]; then
    rm -rf "${TEMP_DIR}"
  fi
  exit "${exit_code}"
}
trap cleanup EXIT

for tool in pg_restore psql; do
  if ! command -v "${tool}" >/dev/null 2>&1; then
    echo "ERROR: Required PostgreSQL client tool '${tool}' not found in PATH." >&2
    exit 1
  fi
done

if [[ -z "${DUMP_FILE}" ]]; then
  if [[ -z "${SOURCE_URL}" ]]; then
    echo "ERROR: Either --dump-file or --source-url (or SOURCE_DATABASE_URL / DATABASE_URL) is required." >&2
    exit 2
  fi
  if ! command -v pg_dump >/dev/null 2>&1; then
    echo "ERROR: Required tool 'pg_dump' not found in PATH." >&2
    exit 1
  fi
fi

if [[ ! -f "${BACKEND_DIR}/alembic.ini" ]]; then
  echo "ERROR: alembic.ini not found in backend directory '${BACKEND_DIR}'." >&2
  exit 1
fi

ALEMBIC_BIN="$(resolve_alembic_bin)"

if [[ -z "${TARGET_ADMIN_URL}" ]]; then
  if [[ -n "${SOURCE_URL}" ]]; then
    TARGET_ADMIN_URL="$(replace_db_in_url "$(to_libpq_url "${SOURCE_URL}")" "postgres")"
  else
    echo "ERROR: --target-admin-url (or TARGET_ADMIN_URL) is required when using --dump-file without --source-url." >&2
    exit 2
  fi
fi

ADMIN_LIBPQ_URL="$(to_libpq_url "${TARGET_ADMIN_URL}")"
TEMP_DIR="$(mktemp -d)"

if [[ -z "${DUMP_FILE}" ]]; then
  SOURCE_LIBPQ_URL="$(to_libpq_url "${SOURCE_URL}")"
  DUMP_FILE="${TEMP_DIR}/dr_backup_$(date -u +%Y%m%dT%H%M%SZ).dump"
  CREATED_TEMP_DUMP=true
  echo "1/5 Creating custom-format PostgreSQL backup..."
  pg_dump \
    --format=custom \
    --compress=9 \
    --no-owner \
    --no-privileges \
    --file="${DUMP_FILE}" \
    "${SOURCE_LIBPQ_URL}"
else
  if [[ ! -s "${DUMP_FILE}" ]]; then
    echo "ERROR: Dump file does not exist or is empty: ${DUMP_FILE}" >&2
    exit 1
  fi
  echo "1/5 Using existing backup file: ${DUMP_FILE}"
fi

echo "2/5 Verifying backup archive table of contents..."
pg_restore --list "${DUMP_FILE}" >/dev/null

RESTORE_START_EPOCH="$(date +%s)"
EPHEMERAL_DB="dr_verify_$(date -u +%Y%m%d_%H%M%S)_$$"
EPHEMERAL_LIBPQ_URL="$(replace_db_in_url "${ADMIN_LIBPQ_URL}" "${EPHEMERAL_DB}")"
EPHEMERAL_SA_URL="$(to_sqlalchemy_url "${EPHEMERAL_LIBPQ_URL}")"

echo "3/5 Creating ephemeral restore database '${EPHEMERAL_DB}' and restoring dump..."
psql "${ADMIN_LIBPQ_URL}" -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"${EPHEMERAL_DB}\";" >/dev/null
pg_restore \
  --no-owner \
  --no-privileges \
  --exit-on-error \
  --dbname="${EPHEMERAL_LIBPQ_URL}" \
  "${DUMP_FILE}"

echo "4/5 Checking Alembic revision in restored database..."
ALEMBIC_REV="$(
  cd "${BACKEND_DIR}" && \
  MIGRATION_DATABASE_URL="${EPHEMERAL_SA_URL}" DATABASE_URL="${EPHEMERAL_SA_URL}" "${ALEMBIC_BIN}" current
)"
if [[ -z "${ALEMBIC_REV}" ]]; then
  echo "ERROR: 'alembic current' returned empty output on restored database." >&2
  exit 1
fi
echo "Alembic current revision: ${ALEMBIC_REV}"

echo "5/5 Running core table existence & row count sanity checks..."
REQUIRED_TABLES=(
  "alembic_version"
  "doctors"
  "tenants"
  "staff_members"
  "appointments"
  "schedule_entries"
  "refresh_tokens"
)

for tbl in "${REQUIRED_TABLES[@]}"; do
  ROW_COUNT="$(psql "${EPHEMERAL_LIBPQ_URL}" -t -A -v ON_ERROR_STOP=1 -c "SELECT COUNT(*) FROM \"${tbl}\";")"
  ROW_COUNT="$(printf '%s' "${ROW_COUNT}" | tr -d '[:space:]')"
  if ! [[ "${ROW_COUNT}" =~ ^[0-9]+$ ]]; then
    echo "ERROR: Failed to read row count for table '${tbl}' (got '${ROW_COUNT}')." >&2
    exit 1
  fi
  if [[ "${tbl}" == "alembic_version" && "${ROW_COUNT}" -lt 1 ]]; then
    echo "ERROR: Restored 'alembic_version' table is empty." >&2
    exit 1
  fi
  echo "  - ${tbl}: ${ROW_COUNT} row(s)"
done

RESTORE_END_EPOCH="$(date +%s)"
ELAPSED_SECONDS="$((RESTORE_END_EPOCH - RESTORE_START_EPOCH))"

echo "Restore verification completed in ${ELAPSED_SECONDS}s (RTO threshold: ${RTO_THRESHOLD_SECONDS}s)."
if [[ "${ELAPSED_SECONDS}" -gt "${RTO_THRESHOLD_SECONDS}" ]]; then
  echo "ERROR: Restore verification exceeded RTO threshold (${ELAPSED_SECONDS}s > ${RTO_THRESHOLD_SECONDS}s)." >&2
  exit 1
fi

echo "PASS: DR backup & restore verification succeeded."
