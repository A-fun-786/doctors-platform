# Phase 1 QA Fix Run Log (Round 1)

**Feature Slug:** `p1-high-priority-launch-risks`  
**Phase:** `01` — Backend Proxy Hop Default (`TRUSTED_PROXY_COUNT=2`) & XFF Hop Observability  
**Date:** 2026-12-14  

---

## 1. Issues Addressed & Root Causes

1. **`[LOW] (qa-p1-env-leak / P1-QA-001)` & `[HIGH] (p1-r1-failed-test-cc52116c)` — Shell `os.environ` leak in `test_request_logs_emit_xff_hop_count_and_low_proxy_warning`:**
   - **Root Cause:** Passing `_env_file=None` to `Settings(...)` prevents reading `.env` files, but `pydantic-settings` still reads exported shell environment variables (`os.environ`). When `TRUSTED_PROXY_COUNT=1` was exported in the shell, `Settings(_env_file=None, ...)` received `TRUSTED_PROXY_COUNT=1` from `os.environ`, adding `"TRUSTED_PROXY_COUNT"` to `model_fields_set` and failing `assert healthy_prod_settings.TRUSTED_PROXY_COUNT == 2`.
2. **`[LOW] (qa-p1-coverage-gaps / P1-QA-002)` — Coverage gaps in `lifespan()` staging warnings and 5xx/unhandled exception `xff_hop_count` logging:**
   - **Root Cause:** `test_request_logs_emit_xff_hop_count_and_low_proxy_warning` only exercised `ENVIRONMENT="production"` in `lifespan()` and `http_request_success` (`200`), leaving `ENVIRONMENT="staging"` `lifespan()` warnings and `request_lifecycle_middleware` 5xx (`http_request_server_error`) / unhandled exception (`http_request_unhandled_exception`) `xff_hop_count` logging unverified by automated tests.

---

## 2. Code Changes

- Modified `backend/tests/core/test_rate_limit_and_logging.py` (`test_request_logs_emit_xff_hop_count_and_low_proxy_warning`):
  - Added explicit `monkeypatch.delenv(..., raising=False)` for `TRUSTED_PROXY_COUNT`, `ENVIRONMENT`, `INTERNAL_MAINTENANCE_SECRET`, `STORAGE_BACKEND`, `REDIS_URL`, `SENTRY_DSN`, `JWT_SECRET_KEY`, `ALLOW_MOCK_AUTH`, `GOOGLE_CLIENT_ID`, `DATABASE_URL`, `CORS_ORIGINS`, `EMAIL_BACKEND`, `RESEND_API_KEY`, `EMAIL_FROM`, and `PROXY_SHARED_SECRET` prior to `get_settings.cache_clear()`.
  - Added automated verification for `request_lifecycle_middleware`'s `http_request_server_error` (HTTP `503` via failing `get_db` dependency override on `/api/v1/health/database`) and `http_request_unhandled_exception` (direct `asyncio.run(main_module.request_lifecycle_middleware(...))` with raising `call_next`), asserting integer `xff_hop_count`, resolved `client_ip`, and absence of raw XFF proxy/spoofed IP strings.
  - Added `ENVIRONMENT="staging"` `lifespan()` assertions verifying both `production_low_trusted_proxy_count` (`environment="staging"`, `trusted_proxy_count=1`) and `production_maintenance_secret_missing` (`environment="staging"`) are emitted when misconfigured, and that neither warning is emitted in `production` or `staging` when `TRUSTED_PROXY_COUNT` is unset (defaults to `2`) and `INTERNAL_MAINTENANCE_SECRET` is set.
- No production code contracts changed, so `docs/features/p1-high-priority-launch-risks/p1-high-priority-launch-risks_summary.md` required no contract edits.

---

## 3. Verification & Test Results

| Run | Command | Method | Observed Outcome |
|---|---|---|---|
| Pre-fix reproduction | `TRUSTED_PROXY_COUNT=1 ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_rate_limit_and_logging.py -v` | `unit`/`integration`/`mock` | Reproduced `FAILED ...::test_request_logs_emit_xff_hop_count_and_low_proxy_warning` (`7 passed, 1 failed`) |
| Post-fix (polluted shell env) | `TRUSTED_PROXY_COUNT=1 INTERNAL_MAINTENANCE_SECRET=leaked ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_proxy_and_security_headers.py backend/tests/core/test_health_and_models.py backend/tests/core/test_rate_limit_and_logging.py -v` | `unit`/`integration`/`mock` | **25 passed in 0.61s** |
| Post-fix (default env) | `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_proxy_and_security_headers.py backend/tests/core/test_health_and_models.py backend/tests/core/test_rate_limit_and_logging.py -v` | `unit`/`integration`/`mock` | **25 passed in 0.60s** |

---

## Run Telemetry & Verification (`p1_fix_r1`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `dda4a8af-6a8b-4864-8205-16ff21df516d`
- **Status:** `success`
- **Duration:** `94.31s`
- **Tokens:** input=240415, output=37848, thinking=15153, cache_read=2180433

### Tool Call Timeline

1. `read_file` (1.06s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/tests/core/test_rate_limit_and_logging.py`
2. `run_command` (2.66s) — `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_rate_limit_and_logging.py -v`
3. `run_command` (4.20s) — `TRUSTED_PROXY_COUNT=1 ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_rate_limit_and_logging.py -v`
4. `read_file` (0.60s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/app/core/exceptions.py`
5. `read_file` (0.48s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/app/core/exceptions.py`
6. `edit_file` (0.51s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/tests/core/test_rate_limit_and_logging.py`
7. `run_command` (5.94s) — `TRUSTED_PROXY_COUNT=1 INTERNAL_MAINTENANCE_SECRET=leaked ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_proxy_and_security_headers.py backend/tests/core/test_health_and_models.py backend/t...`
8. `run_command` (7.34s) — `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_proxy_and_security_headers.py backend/tests/core/test_health_and_models.py backend/tests/core/test_rate_limit_and_logging.py -v`
9. `write_file` (0.69s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/phase_01_03_fix_r1.md`
10. `run_command` (0.63s) — `git status --short`
11. `read_file` (0.51s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/p1-high-priority-launch-risks_summary.md`
12. `edit_file` (0.75s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/p1-high-priority-launch-risks_summary.md`

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `tests/core/test_rate_limit_and_logging.py::test_health_check_observability_fields` |  | `pytest` | `passed` | 0.026 | - |
| `tests/core/test_rate_limit_and_logging.py::test_auth_login_rate_limiting_triggers_429` |  | `pytest` | `passed` | 0.064 | - |
| `tests/core/test_rate_limit_and_logging.py::test_sentry_init_with_empty_dsn` | Ensure init_sentry returns False and does not raise exception when DSN is empty. | `pytest` | `passed` | 0.006 | - |
| `tests/core/test_rate_limit_and_logging.py::test_logger_setup_and_levels` | Ensure setup_logging and get_logger configure and return bound structlog loggers. | `pytest` | `passed` | 0.006 | - |
| `tests/core/test_rate_limit_and_logging.py::test_request_logs_include_actor_context_and_clear_after_request` | Ensure authenticated requests bind actor_type/actor_id/actor_role to HTTP logs and clear context afterwards. | `pytest` | `passed` | 0.082 | - |
| `tests/core/test_rate_limit_and_logging.py::test_sentry_scrubs_phi_and_credentials_and_validates_sample_rates` | Verify Sentry hooks strip credentials/PHI and Settings validates sample rates. | `pytest` | `passed` | 0.004 | - |
| `tests/core/test_rate_limit_and_logging.py::test_auth_rate_limit_separate_buckets_behind_shared_edge_hop` | With TRUSTED_PROXY_COUNT=2, two users sharing the same Edge hop get independent auth rate-limit buckets. | `pytest` | `passed` | 0.101 | - |
| `tests/core/test_rate_limit_and_logging.py::test_request_logs_emit_xff_hop_count_and_low_proxy_warning` | HTTP logs emit integer xff_hop_count without raw XFF IP values, and lifespan warns on low TRUSTED_PROXY_COUNT. | `pytest` | `passed` | 0.026 | - |
| `tests/core/test_rate_limit_and_logging.py::test_health_check_observability_fields` |  | `pytest` | `passed` | 0.022 | - |
| `tests/core/test_rate_limit_and_logging.py::test_auth_login_rate_limiting_triggers_429` |  | `pytest` | `passed` | 0.055 | - |
| `tests/core/test_rate_limit_and_logging.py::test_sentry_init_with_empty_dsn` | Ensure init_sentry returns False and does not raise exception when DSN is empty. | `pytest` | `passed` | 0.007 | - |
| `tests/core/test_rate_limit_and_logging.py::test_logger_setup_and_levels` | Ensure setup_logging and get_logger configure and return bound structlog loggers. | `pytest` | `passed` | 0.007 | - |
| `tests/core/test_rate_limit_and_logging.py::test_request_logs_include_actor_context_and_clear_after_request` | Ensure authenticated requests bind actor_type/actor_id/actor_role to HTTP logs and clear context afterwards. | `pytest` | `passed` | 0.054 | - |
| `tests/core/test_rate_limit_and_logging.py::test_sentry_scrubs_phi_and_credentials_and_validates_sample_rates` | Verify Sentry hooks strip credentials/PHI and Settings validates sample rates. | `pytest` | `passed` | 0.004 | - |
| `tests/core/test_rate_limit_and_logging.py::test_auth_rate_limit_separate_buckets_behind_shared_edge_hop` | With TRUSTED_PROXY_COUNT=2, two users sharing the same Edge hop get independent auth rate-limit buckets. | `pytest` | `passed` | 0.113 | - |
| `tests/core/test_rate_limit_and_logging.py::test_request_logs_emit_xff_hop_count_and_low_proxy_warning` | HTTP logs emit integer xff_hop_count without raw XFF IP values, and lifespan warns on low TRUSTED_PROXY_COUNT. | `pytest` | `failed` | 0.077 | - |
| `tests/core/test_proxy_and_security_headers.py::test_production_cors_validation` | Verify production settings validate and protect CORS_ORIGINS. | `pytest` | `passed` | 0.019 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_resolution` | Verify get_client_ip accurately parses trusted proxy headers. | `pytest` | `passed` | 0.006 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_ignores_spoofed_headers_when_untrusted` | When TRUSTED_PROXY_COUNT <= 0, X-Forwarded-For and X-Real-IP headers are ignored. | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_proxy_and_security_headers.py::test_limiter_uses_moving_window_strategy` | Rate limiter must use moving-window strategy to prevent boundary burst exploits. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_trusted_proxy_count_anti_spoofing` | When TRUSTED_PROXY_COUNT=1 (single-proxy deployment), client-spoofed leftmost XFF hops are ignored. | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_two_hop_edge_chain_and_spoof_resistance` | Under TRUSTED_PROXY_COUNT=2, distinct clients behind a shared Edge hop stay isolated and spoofing fails. | `pytest` | `passed` | 0.006 | - |
| `tests/core/test_proxy_and_security_headers.py::test_cors_preflight_and_access_control` | Verify CORS headers for authorized origins and rejection of unauthorized origins. | `pytest` | `passed` | 0.009 | - |
| `tests/core/test_proxy_and_security_headers.py::test_proxy_and_tls_artifacts_exist` | Ensure production proxy files, templates, and certificates are present. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_health_and_models.py::test_root_health` |  | `pytest` | `passed` | 0.07 | - |
| `tests/core/test_health_and_models.py::test_api_v1_health` |  | `pytest` | `passed` | 0.009 | - |
| `tests/core/test_health_and_models.py::test_api_v1_health_database_connected` |  | `pytest` | `passed` | 0.01 | - |
| `tests/core/test_health_and_models.py::test_api_v1_health_database_disconnected` |  | `pytest` | `passed` | 0.009 | - |
| `tests/core/test_health_and_models.py::test_cors_headers` |  | `pytest` | `passed` | 0.009 | - |
| `tests/core/test_health_and_models.py::test_openapi_schema_contains_expected_routes` |  | `pytest` | `passed` | 0.16 | - |
| `tests/core/test_health_and_models.py::test_doctor_tenant_relationship` |  | `pytest` | `passed` | 0.017 | - |
| `tests/core/test_health_and_models.py::test_production_settings_validation` |  | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_health_and_models.py::test_trusted_proxy_count_defaults_to_two_in_prod_and_staging` | TRUSTED_PROXY_COUNT defaults to 2 in production/staging when unset, 0 in dev/test, and preserves explicit overrides. | `pytest` | `passed` | 0.016 | - |
| `tests/core/test_rate_limit_and_logging.py::test_health_check_observability_fields` |  | `pytest` | `passed` | 0.009 | - |
| `tests/core/test_rate_limit_and_logging.py::test_auth_login_rate_limiting_triggers_429` |  | `pytest` | `passed` | 0.034 | - |
| `tests/core/test_rate_limit_and_logging.py::test_sentry_init_with_empty_dsn` | Ensure init_sentry returns False and does not raise exception when DSN is empty. | `pytest` | `passed` | 0.008 | - |
| `tests/core/test_rate_limit_and_logging.py::test_logger_setup_and_levels` | Ensure setup_logging and get_logger configure and return bound structlog loggers. | `pytest` | `passed` | 0.013 | - |
| `tests/core/test_rate_limit_and_logging.py::test_request_logs_include_actor_context_and_clear_after_request` | Ensure authenticated requests bind actor_type/actor_id/actor_role to HTTP logs and clear context afterwards. | `pytest` | `passed` | 0.047 | - |
| `tests/core/test_rate_limit_and_logging.py::test_sentry_scrubs_phi_and_credentials_and_validates_sample_rates` | Verify Sentry hooks strip credentials/PHI and Settings validates sample rates. | `pytest` | `passed` | 0.003 | - |
| `tests/core/test_rate_limit_and_logging.py::test_auth_rate_limit_separate_buckets_behind_shared_edge_hop` | With TRUSTED_PROXY_COUNT=2, two users sharing the same Edge hop get independent auth rate-limit buckets. | `pytest` | `passed` | 0.048 | - |
| `tests/core/test_rate_limit_and_logging.py::test_request_logs_emit_xff_hop_count_and_low_proxy_warning` | HTTP logs emit integer xff_hop_count without raw XFF IP values, and lifespan warns on low TRUSTED_PROXY_COUNT. | `pytest` | `passed` | 0.027 | - |
| `tests/core/test_proxy_and_security_headers.py::test_production_cors_validation` | Verify production settings validate and protect CORS_ORIGINS. | `pytest` | `passed` | 0.022 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_resolution` | Verify get_client_ip accurately parses trusted proxy headers. | `pytest` | `passed` | 0.009 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_ignores_spoofed_headers_when_untrusted` | When TRUSTED_PROXY_COUNT <= 0, X-Forwarded-For and X-Real-IP headers are ignored. | `pytest` | `passed` | 0.007 | - |
| `tests/core/test_proxy_and_security_headers.py::test_limiter_uses_moving_window_strategy` | Rate limiter must use moving-window strategy to prevent boundary burst exploits. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_trusted_proxy_count_anti_spoofing` | When TRUSTED_PROXY_COUNT=1 (single-proxy deployment), client-spoofed leftmost XFF hops are ignored. | `pytest` | `passed` | 0.006 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_two_hop_edge_chain_and_spoof_resistance` | Under TRUSTED_PROXY_COUNT=2, distinct clients behind a shared Edge hop stay isolated and spoofing fails. | `pytest` | `passed` | 0.008 | - |
| `tests/core/test_proxy_and_security_headers.py::test_cors_preflight_and_access_control` | Verify CORS headers for authorized origins and rejection of unauthorized origins. | `pytest` | `passed` | 0.013 | - |
| `tests/core/test_proxy_and_security_headers.py::test_proxy_and_tls_artifacts_exist` | Ensure production proxy files, templates, and certificates are present. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_health_and_models.py::test_root_health` |  | `pytest` | `passed` | 0.045 | - |
| `tests/core/test_health_and_models.py::test_api_v1_health` |  | `pytest` | `passed` | 0.01 | - |
| `tests/core/test_health_and_models.py::test_api_v1_health_database_connected` |  | `pytest` | `passed` | 0.01 | - |
| `tests/core/test_health_and_models.py::test_api_v1_health_database_disconnected` |  | `pytest` | `passed` | 0.009 | - |
| `tests/core/test_health_and_models.py::test_cors_headers` |  | `pytest` | `passed` | 0.009 | - |
| `tests/core/test_health_and_models.py::test_openapi_schema_contains_expected_routes` |  | `pytest` | `passed` | 0.195 | - |
| `tests/core/test_health_and_models.py::test_doctor_tenant_relationship` |  | `pytest` | `passed` | 0.019 | - |
| `tests/core/test_health_and_models.py::test_production_settings_validation` |  | `pytest` | `passed` | 0.019 | - |
| `tests/core/test_health_and_models.py::test_trusted_proxy_count_defaults_to_two_in_prod_and_staging` | TRUSTED_PROXY_COUNT defaults to 2 in production/staging when unset, 0 in dev/test, and preserves explicit overrides. | `pytest` | `passed` | 0.016 | - |
| `tests/core/test_rate_limit_and_logging.py::test_health_check_observability_fields` |  | `pytest` | `passed` | 0.01 | - |
| `tests/core/test_rate_limit_and_logging.py::test_auth_login_rate_limiting_triggers_429` |  | `pytest` | `passed` | 0.033 | - |
| `tests/core/test_rate_limit_and_logging.py::test_sentry_init_with_empty_dsn` | Ensure init_sentry returns False and does not raise exception when DSN is empty. | `pytest` | `passed` | 0.006 | - |
| `tests/core/test_rate_limit_and_logging.py::test_logger_setup_and_levels` | Ensure setup_logging and get_logger configure and return bound structlog loggers. | `pytest` | `passed` | 0.006 | - |
| `tests/core/test_rate_limit_and_logging.py::test_request_logs_include_actor_context_and_clear_after_request` | Ensure authenticated requests bind actor_type/actor_id/actor_role to HTTP logs and clear context afterwards. | `pytest` | `passed` | 0.028 | - |
| `tests/core/test_rate_limit_and_logging.py::test_sentry_scrubs_phi_and_credentials_and_validates_sample_rates` | Verify Sentry hooks strip credentials/PHI and Settings validates sample rates. | `pytest` | `passed` | 0.004 | - |
| `tests/core/test_rate_limit_and_logging.py::test_auth_rate_limit_separate_buckets_behind_shared_edge_hop` | With TRUSTED_PROXY_COUNT=2, two users sharing the same Edge hop get independent auth rate-limit buckets. | `pytest` | `passed` | 0.054 | - |
| `tests/core/test_rate_limit_and_logging.py::test_request_logs_emit_xff_hop_count_and_low_proxy_warning` | HTTP logs emit integer xff_hop_count without raw XFF IP values, and lifespan warns on low TRUSTED_PROXY_COUNT. | `pytest` | `passed` | 0.031 | - |

### Git Diff Stat

```text
backend/.env.example                               |   9 +
 backend/app/core/config.py                         |   5 +-
 backend/app/core/rate_limit.py                     |  32 ++-
 backend/app/main.py                                |  41 ++-
 backend/tests/core/test_health_and_models.py       |  64 +++++
 .../tests/core/test_proxy_and_security_headers.py  | 102 ++++++-
 backend/tests/core/test_rate_limit_and_logging.py  | 298 +++++++++++++++++++++
 .../p1-high-priority-launch-risks_summary.md       |  14 +
 .../p1-high-priority-launch-risks/testing.md       |  17 ++
 9 files changed, 562 insertions(+), 20 deletions(-)
```
