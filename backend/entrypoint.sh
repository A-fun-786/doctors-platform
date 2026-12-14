#!/usr/bin/env sh
set -eu

normalize_lower_trim() {
    printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//'
}

run_migrations="$(normalize_lower_trim "${RUN_MIGRATIONS_ON_STARTUP:-false}")"
if [ -z "${run_migrations}" ]; then
    run_migrations="false"
fi

case "${run_migrations}" in
    true|false)
        ;;
    *)
        printf 'ERROR: Invalid RUN_MIGRATIONS_ON_STARTUP=%s (expected "true" or "false").\n' "${RUN_MIGRATIONS_ON_STARTUP:-}" >&2
        exit 1
        ;;
esac

if [ "${run_migrations}" = "true" ]; then
    env_name="$(normalize_lower_trim "${ENVIRONMENT:-development}")"
    if [ "${env_name}" = "production" ] || [ "${env_name}" = "staging" ]; then
        migration_url_trimmed="$(printf '%s' "${MIGRATION_DATABASE_URL:-}" | tr -d '[:space:]')"
        if [ -z "${migration_url_trimmed}" ]; then
            printf 'ERROR: RUN_MIGRATIONS_ON_STARTUP=true in ENVIRONMENT=%s requires MIGRATION_DATABASE_URL (direct owner role) to be set.\n' "${env_name}" >&2
            printf 'Hint: Keep RUN_MIGRATIONS_ON_STARTUP=false on runtime app containers and run Alembic out-of-band via MIGRATION_DATABASE_URL.\n' >&2
            exit 1
        fi
    fi

    alembic upgrade head
fi

port_val="$(normalize_lower_trim "${PORT:-}")"
if [ -z "${port_val}" ]; then
    port_val="8000"
fi

workers_val="$(normalize_lower_trim "${UVICORN_WORKERS:-}")"
if [ -z "${workers_val}" ]; then
    workers_val="1"
fi

exec uvicorn app.main:app \
    --host 0.0.0.0 \
    --port "${port_val}" \
    --workers "${workers_val}" \
    --proxy-headers \
    --forwarded-allow-ips='*'
