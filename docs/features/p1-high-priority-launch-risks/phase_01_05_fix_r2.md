# Phase 1 QA Fix Run Log (Round 2)

**Feature Slug:** `p1-high-priority-launch-risks`  
**Phase:** `01` — Backend Proxy Hop Default (`TRUSTED_PROXY_COUNT=2`) & XFF Hop Observability  
**Date:** 2026-12-14  

---

## 1. Issues Addressed & Root Causes

- **`[LOW] (P1-QA-R2-001)` & `[HIGH] (p1-r2-failed-test-cc52116c)` — `COOKIE_DOMAIN` (and any unenumerated `Settings` field) leaking from `os.environ` into `Settings(_env_file=None, ...)`:**
  - **Root Cause:** `test_request_logs_emit_xff_hop_count_and_low_proxy_warning` (and sibling `Settings` tests) cleared only an explicit subset of 15 `os.environ` keys. When `COOKIE_DOMAIN=example.com` (or `FRONTEND_URL=http://localhost:3000`, etc.) was exported in the shell environment, `pydantic-settings` picked it up from `os.environ`, causing `Settings.validate_production_settings()` to raise `ValidationError: COOKIE_DOMAIN must be empty in production and staging`.

---

## 2. Code Changes

Replaced hardcoded env-key deletion lists with dynamic `Settings.model_fields`-driven case-insensitive `os.environ` clearing (`if key.upper() in set(Settings.model_fields.keys()): monkeypatch.delenv(key, raising=False)`) across all Phase 1 `Settings` tests:
- `backend/tests/core/test_rate_limit_and_logging.py` (`test_request_logs_emit_xff_hop_count_and_low_proxy_warning`)
- `backend/tests/core/test_health_and_models.py` (`test_trusted_proxy_count_defaults_to_two_in_prod_and_staging` and `test_production_settings_validation`)
- `backend/tests/core/test_proxy_and_security_headers.py` (`test_production_cors_validation`)

No production code or Phase 1 contracts changed, so `docs/features/p1-high-priority-launch-risks/p1-high-priority-launch-risks_summary.md` required no contract edits.

---

## 3. Verification & Test Results

| Run | Command | Method | Observed Outcome |
|---|---|---|---|
| Pre-fix reproduction | `COOKIE_DOMAIN=example.com ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_rate_limit_and_logging.py::test_request_logs_emit_xff_hop_count_and_low_proxy_warning -v` | `mock` | Reproduced `FAILED` (`ValidationError: COOKIE_DOMAIN must be empty in production and staging`) |
| Post-fix (polluted shell env) | `COOKIE_DOMAIN=example.com TRUSTED_PROXY_COUNT=1 INTERNAL_MAINTENANCE_SECRET=leaked FRONTEND_URL=http://localhost:3000 ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_proxy_and_security_headers.py backend/tests/core/test_health_and_models.py backend/tests/core/test_rate_limit_and_logging.py -v` | `unit`/`integration`/`mock` | **25 passed in 0.56s** |
| Post-fix (default env) | `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_proxy_and_security_headers.py backend/tests/core/test_health_and_models.py backend/tests/core/test_rate_limit_and_logging.py -v` | `unit`/`integration`/`mock` | **25 passed in 0.57s** |

---

## Run Telemetry & Verification (`p1_fix_r2`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `dda4a8af-6a8b-4864-8205-16ff21df516d`
- **Status:** `success`
- **Duration:** `71.61s`
- **Tokens:** input=266295, output=44069, thinking=17364, cache_read=3166120

### Tool Call Timeline

1. `read_file` (0.75s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/tests/core/test_rate_limit_and_logging.py`
2. `read_file` (0.57s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/tests/core/test_health_and_models.py`
3. `run_command` (2.44s) — `COOKIE_DOMAIN=example.com ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_rate_limit_and_logging.py::test_request_logs_emit_xff_hop_count_and_low_proxy_warning -v`
4. `edit_file` (1.60s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/tests/core/test_rate_limit_and_logging.py`
5. `edit_file` (0.63s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/tests/core/test_health_and_models.py`
6. `run_command` (3.34s) — `COOKIE_DOMAIN=example.com TRUSTED_PROXY_COUNT=1 INTERNAL_MAINTENANCE_SECRET=leaked FRONTEND_URL=http://localhost:3000 ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_proxy_and_security_head...`
7. `run_command` (4.91s) — `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_proxy_and_security_headers.py backend/tests/core/test_health_and_models.py backend/tests/core/test_rate_limit_and_logging.py -v`
8. `edit_file` (1.37s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/tests/core/test_proxy_and_security_headers.py`
9. `edit_file` (0.61s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/tests/core/test_health_and_models.py`
10. `run_command` (5.59s) — `COOKIE_DOMAIN=example.com TRUSTED_PROXY_COUNT=1 INTERNAL_MAINTENANCE_SECRET=leaked FRONTEND_URL=http://localhost:3000 ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_proxy_and_security_head...`
11. `run_command` (7.01s) — `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_proxy_and_security_headers.py backend/tests/core/test_health_and_models.py backend/tests/core/test_rate_limit_and_logging.py -v`
12. `write_file` (0.51s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/phase_01_05_fix_r2.md`
13. `run_command` (0.55s) — `git status --short`

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `tests/core/test_rate_limit_and_logging.py::test_request_logs_emit_xff_hop_count_and_low_proxy_warning` | HTTP logs emit integer xff_hop_count without raw XFF IP values, and lifespan warns on low TRUSTED_PROXY_COUNT. | `pytest` | `failed` | 0.094 | - |
| `tests/core/test_proxy_and_security_headers.py::test_production_cors_validation` | Verify production settings validate and protect CORS_ORIGINS. | `pytest` | `failed` | 0.092 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_resolution` | Verify get_client_ip accurately parses trusted proxy headers. | `pytest` | `passed` | 0.006 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_ignores_spoofed_headers_when_untrusted` | When TRUSTED_PROXY_COUNT <= 0, X-Forwarded-For and X-Real-IP headers are ignored. | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_proxy_and_security_headers.py::test_limiter_uses_moving_window_strategy` | Rate limiter must use moving-window strategy to prevent boundary burst exploits. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_trusted_proxy_count_anti_spoofing` | When TRUSTED_PROXY_COUNT=1 (single-proxy deployment), client-spoofed leftmost XFF hops are ignored. | `pytest` | `passed` | 0.006 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_two_hop_edge_chain_and_spoof_resistance` | Under TRUSTED_PROXY_COUNT=2, distinct clients behind a shared Edge hop stay isolated and spoofing fails. | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_proxy_and_security_headers.py::test_cors_preflight_and_access_control` | Verify CORS headers for authorized origins and rejection of unauthorized origins. | `pytest` | `passed` | 0.011 | - |
| `tests/core/test_proxy_and_security_headers.py::test_proxy_and_tls_artifacts_exist` | Ensure production proxy files, templates, and certificates are present. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_health_and_models.py::test_root_health` |  | `pytest` | `passed` | 0.041 | - |
| `tests/core/test_health_and_models.py::test_api_v1_health` |  | `pytest` | `passed` | 0.009 | - |
| `tests/core/test_health_and_models.py::test_api_v1_health_database_connected` |  | `pytest` | `passed` | 0.009 | - |
| `tests/core/test_health_and_models.py::test_api_v1_health_database_disconnected` |  | `pytest` | `passed` | 0.009 | - |
| `tests/core/test_health_and_models.py::test_cors_headers` |  | `pytest` | `passed` | 0.008 | - |
| `tests/core/test_health_and_models.py::test_openapi_schema_contains_expected_routes` |  | `pytest` | `passed` | 0.152 | - |
| `tests/core/test_health_and_models.py::test_doctor_tenant_relationship` |  | `pytest` | `passed` | 0.016 | - |
| `tests/core/test_health_and_models.py::test_production_settings_validation` |  | `pytest` | `failed` | 0.016 | - |
| `tests/core/test_health_and_models.py::test_trusted_proxy_count_defaults_to_two_in_prod_and_staging` | TRUSTED_PROXY_COUNT defaults to 2 in production/staging when unset, 0 in dev/test, and preserves explicit overrides. | `pytest` | `passed` | 0.015 | - |
| `tests/core/test_rate_limit_and_logging.py::test_health_check_observability_fields` |  | `pytest` | `passed` | 0.009 | - |
| `tests/core/test_rate_limit_and_logging.py::test_auth_login_rate_limiting_triggers_429` |  | `pytest` | `passed` | 0.031 | - |
| `tests/core/test_rate_limit_and_logging.py::test_sentry_init_with_empty_dsn` | Ensure init_sentry returns False and does not raise exception when DSN is empty. | `pytest` | `passed` | 0.006 | - |
| `tests/core/test_rate_limit_and_logging.py::test_logger_setup_and_levels` | Ensure setup_logging and get_logger configure and return bound structlog loggers. | `pytest` | `passed` | 0.006 | - |
| `tests/core/test_rate_limit_and_logging.py::test_request_logs_include_actor_context_and_clear_after_request` | Ensure authenticated requests bind actor_type/actor_id/actor_role to HTTP logs and clear context afterwards. | `pytest` | `passed` | 0.026 | - |
| `tests/core/test_rate_limit_and_logging.py::test_sentry_scrubs_phi_and_credentials_and_validates_sample_rates` | Verify Sentry hooks strip credentials/PHI and Settings validates sample rates. | `pytest` | `passed` | 0.003 | - |
| `tests/core/test_rate_limit_and_logging.py::test_auth_rate_limit_separate_buckets_behind_shared_edge_hop` | With TRUSTED_PROXY_COUNT=2, two users sharing the same Edge hop get independent auth rate-limit buckets. | `pytest` | `passed` | 0.051 | - |
| `tests/core/test_rate_limit_and_logging.py::test_request_logs_emit_xff_hop_count_and_low_proxy_warning` | HTTP logs emit integer xff_hop_count without raw XFF IP values, and lifespan warns on low TRUSTED_PROXY_COUNT. | `pytest` | `passed` | 0.03 | - |
| `tests/core/test_proxy_and_security_headers.py::test_production_cors_validation` | Verify production settings validate and protect CORS_ORIGINS. | `pytest` | `passed` | 0.013 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_resolution` | Verify get_client_ip accurately parses trusted proxy headers. | `pytest` | `passed` | 0.006 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_ignores_spoofed_headers_when_untrusted` | When TRUSTED_PROXY_COUNT <= 0, X-Forwarded-For and X-Real-IP headers are ignored. | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_proxy_and_security_headers.py::test_limiter_uses_moving_window_strategy` | Rate limiter must use moving-window strategy to prevent boundary burst exploits. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_trusted_proxy_count_anti_spoofing` | When TRUSTED_PROXY_COUNT=1 (single-proxy deployment), client-spoofed leftmost XFF hops are ignored. | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_two_hop_edge_chain_and_spoof_resistance` | Under TRUSTED_PROXY_COUNT=2, distinct clients behind a shared Edge hop stay isolated and spoofing fails. | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_proxy_and_security_headers.py::test_cors_preflight_and_access_control` | Verify CORS headers for authorized origins and rejection of unauthorized origins. | `pytest` | `passed` | 0.008 | - |
| `tests/core/test_proxy_and_security_headers.py::test_proxy_and_tls_artifacts_exist` | Ensure production proxy files, templates, and certificates are present. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_health_and_models.py::test_root_health` |  | `pytest` | `passed` | 0.039 | - |
| `tests/core/test_health_and_models.py::test_api_v1_health` |  | `pytest` | `passed` | 0.009 | - |
| `tests/core/test_health_and_models.py::test_api_v1_health_database_connected` |  | `pytest` | `passed` | 0.008 | - |
| `tests/core/test_health_and_models.py::test_api_v1_health_database_disconnected` |  | `pytest` | `passed` | 0.008 | - |
| `tests/core/test_health_and_models.py::test_cors_headers` |  | `pytest` | `passed` | 0.008 | - |
| `tests/core/test_health_and_models.py::test_openapi_schema_contains_expected_routes` |  | `pytest` | `passed` | 0.169 | - |
| `tests/core/test_health_and_models.py::test_doctor_tenant_relationship` |  | `pytest` | `passed` | 0.015 | - |
| `tests/core/test_health_and_models.py::test_production_settings_validation` |  | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_health_and_models.py::test_trusted_proxy_count_defaults_to_two_in_prod_and_staging` | TRUSTED_PROXY_COUNT defaults to 2 in production/staging when unset, 0 in dev/test, and preserves explicit overrides. | `pytest` | `passed` | 0.014 | - |
| `tests/core/test_rate_limit_and_logging.py::test_health_check_observability_fields` |  | `pytest` | `passed` | 0.008 | - |
| `tests/core/test_rate_limit_and_logging.py::test_auth_login_rate_limiting_triggers_429` |  | `pytest` | `passed` | 0.028 | - |
| `tests/core/test_rate_limit_and_logging.py::test_sentry_init_with_empty_dsn` | Ensure init_sentry returns False and does not raise exception when DSN is empty. | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_rate_limit_and_logging.py::test_logger_setup_and_levels` | Ensure setup_logging and get_logger configure and return bound structlog loggers. | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_rate_limit_and_logging.py::test_request_logs_include_actor_context_and_clear_after_request` | Ensure authenticated requests bind actor_type/actor_id/actor_role to HTTP logs and clear context afterwards. | `pytest` | `passed` | 0.024 | - |
| `tests/core/test_rate_limit_and_logging.py::test_sentry_scrubs_phi_and_credentials_and_validates_sample_rates` | Verify Sentry hooks strip credentials/PHI and Settings validates sample rates. | `pytest` | `passed` | 0.003 | - |
| `tests/core/test_rate_limit_and_logging.py::test_auth_rate_limit_separate_buckets_behind_shared_edge_hop` | With TRUSTED_PROXY_COUNT=2, two users sharing the same Edge hop get independent auth rate-limit buckets. | `pytest` | `passed` | 0.046 | - |
| `tests/core/test_rate_limit_and_logging.py::test_request_logs_emit_xff_hop_count_and_low_proxy_warning` | HTTP logs emit integer xff_hop_count without raw XFF IP values, and lifespan warns on low TRUSTED_PROXY_COUNT. | `pytest` | `passed` | 0.025 | - |
| `tests/core/test_proxy_and_security_headers.py::test_production_cors_validation` | Verify production settings validate and protect CORS_ORIGINS. | `pytest` | `passed` | 0.012 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_resolution` | Verify get_client_ip accurately parses trusted proxy headers. | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_ignores_spoofed_headers_when_untrusted` | When TRUSTED_PROXY_COUNT <= 0, X-Forwarded-For and X-Real-IP headers are ignored. | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_proxy_and_security_headers.py::test_limiter_uses_moving_window_strategy` | Rate limiter must use moving-window strategy to prevent boundary burst exploits. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_trusted_proxy_count_anti_spoofing` | When TRUSTED_PROXY_COUNT=1 (single-proxy deployment), client-spoofed leftmost XFF hops are ignored. | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_two_hop_edge_chain_and_spoof_resistance` | Under TRUSTED_PROXY_COUNT=2, distinct clients behind a shared Edge hop stay isolated and spoofing fails. | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_proxy_and_security_headers.py::test_cors_preflight_and_access_control` | Verify CORS headers for authorized origins and rejection of unauthorized origins. | `pytest` | `passed` | 0.008 | - |
| `tests/core/test_proxy_and_security_headers.py::test_proxy_and_tls_artifacts_exist` | Ensure production proxy files, templates, and certificates are present. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_health_and_models.py::test_root_health` |  | `pytest` | `passed` | 0.065 | - |
| `tests/core/test_health_and_models.py::test_api_v1_health` |  | `pytest` | `passed` | 0.009 | - |
| `tests/core/test_health_and_models.py::test_api_v1_health_database_connected` |  | `pytest` | `passed` | 0.009 | - |
| `tests/core/test_health_and_models.py::test_api_v1_health_database_disconnected` |  | `pytest` | `passed` | 0.008 | - |
| `tests/core/test_health_and_models.py::test_cors_headers` |  | `pytest` | `passed` | 0.008 | - |
| `tests/core/test_health_and_models.py::test_openapi_schema_contains_expected_routes` |  | `pytest` | `passed` | 0.177 | - |
| `tests/core/test_health_and_models.py::test_doctor_tenant_relationship` |  | `pytest` | `passed` | 0.016 | - |
| `tests/core/test_health_and_models.py::test_production_settings_validation` |  | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_health_and_models.py::test_trusted_proxy_count_defaults_to_two_in_prod_and_staging` | TRUSTED_PROXY_COUNT defaults to 2 in production/staging when unset, 0 in dev/test, and preserves explicit overrides. | `pytest` | `passed` | 0.015 | - |
| `tests/core/test_rate_limit_and_logging.py::test_health_check_observability_fields` |  | `pytest` | `passed` | 0.009 | - |
| `tests/core/test_rate_limit_and_logging.py::test_auth_login_rate_limiting_triggers_429` |  | `pytest` | `passed` | 0.03 | - |
| `tests/core/test_rate_limit_and_logging.py::test_sentry_init_with_empty_dsn` | Ensure init_sentry returns False and does not raise exception when DSN is empty. | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_rate_limit_and_logging.py::test_logger_setup_and_levels` | Ensure setup_logging and get_logger configure and return bound structlog loggers. | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_rate_limit_and_logging.py::test_request_logs_include_actor_context_and_clear_after_request` | Ensure authenticated requests bind actor_type/actor_id/actor_role to HTTP logs and clear context afterwards. | `pytest` | `passed` | 0.025 | - |
| `tests/core/test_rate_limit_and_logging.py::test_sentry_scrubs_phi_and_credentials_and_validates_sample_rates` | Verify Sentry hooks strip credentials/PHI and Settings validates sample rates. | `pytest` | `passed` | 0.003 | - |
| `tests/core/test_rate_limit_and_logging.py::test_auth_rate_limit_separate_buckets_behind_shared_edge_hop` | With TRUSTED_PROXY_COUNT=2, two users sharing the same Edge hop get independent auth rate-limit buckets. | `pytest` | `passed` | 0.046 | - |
| `tests/core/test_rate_limit_and_logging.py::test_request_logs_emit_xff_hop_count_and_low_proxy_warning` | HTTP logs emit integer xff_hop_count without raw XFF IP values, and lifespan warns on low TRUSTED_PROXY_COUNT. | `pytest` | `passed` | 0.026 | - |
| `tests/core/test_proxy_and_security_headers.py::test_production_cors_validation` | Verify production settings validate and protect CORS_ORIGINS. | `pytest` | `passed` | 0.014 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_resolution` | Verify get_client_ip accurately parses trusted proxy headers. | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_ignores_spoofed_headers_when_untrusted` | When TRUSTED_PROXY_COUNT <= 0, X-Forwarded-For and X-Real-IP headers are ignored. | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_proxy_and_security_headers.py::test_limiter_uses_moving_window_strategy` | Rate limiter must use moving-window strategy to prevent boundary burst exploits. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_trusted_proxy_count_anti_spoofing` | When TRUSTED_PROXY_COUNT=1 (single-proxy deployment), client-spoofed leftmost XFF hops are ignored. | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_two_hop_edge_chain_and_spoof_resistance` | Under TRUSTED_PROXY_COUNT=2, distinct clients behind a shared Edge hop stay isolated and spoofing fails. | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_proxy_and_security_headers.py::test_cors_preflight_and_access_control` | Verify CORS headers for authorized origins and rejection of unauthorized origins. | `pytest` | `passed` | 0.008 | - |
| `tests/core/test_proxy_and_security_headers.py::test_proxy_and_tls_artifacts_exist` | Ensure production proxy files, templates, and certificates are present. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_health_and_models.py::test_root_health` |  | `pytest` | `passed` | 0.038 | - |
| `tests/core/test_health_and_models.py::test_api_v1_health` |  | `pytest` | `passed` | 0.009 | - |
| `tests/core/test_health_and_models.py::test_api_v1_health_database_connected` |  | `pytest` | `passed` | 0.009 | - |
| `tests/core/test_health_and_models.py::test_api_v1_health_database_disconnected` |  | `pytest` | `passed` | 0.008 | - |
| `tests/core/test_health_and_models.py::test_cors_headers` |  | `pytest` | `passed` | 0.009 | - |
| `tests/core/test_health_and_models.py::test_openapi_schema_contains_expected_routes` |  | `pytest` | `passed` | 0.185 | - |
| `tests/core/test_health_and_models.py::test_doctor_tenant_relationship` |  | `pytest` | `passed` | 0.021 | - |
| `tests/core/test_health_and_models.py::test_production_settings_validation` |  | `pytest` | `passed` | 0.019 | - |
| `tests/core/test_health_and_models.py::test_trusted_proxy_count_defaults_to_two_in_prod_and_staging` | TRUSTED_PROXY_COUNT defaults to 2 in production/staging when unset, 0 in dev/test, and preserves explicit overrides. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_rate_limit_and_logging.py::test_health_check_observability_fields` |  | `pytest` | `passed` | 0.011 | - |
| `tests/core/test_rate_limit_and_logging.py::test_auth_login_rate_limiting_triggers_429` |  | `pytest` | `passed` | 0.031 | - |
| `tests/core/test_rate_limit_and_logging.py::test_sentry_init_with_empty_dsn` | Ensure init_sentry returns False and does not raise exception when DSN is empty. | `pytest` | `passed` | 0.006 | - |
| `tests/core/test_rate_limit_and_logging.py::test_logger_setup_and_levels` | Ensure setup_logging and get_logger configure and return bound structlog loggers. | `pytest` | `passed` | 0.006 | - |
| `tests/core/test_rate_limit_and_logging.py::test_request_logs_include_actor_context_and_clear_after_request` | Ensure authenticated requests bind actor_type/actor_id/actor_role to HTTP logs and clear context afterwards. | `pytest` | `passed` | 0.026 | - |
| `tests/core/test_rate_limit_and_logging.py::test_sentry_scrubs_phi_and_credentials_and_validates_sample_rates` | Verify Sentry hooks strip credentials/PHI and Settings validates sample rates. | `pytest` | `passed` | 0.003 | - |
| `tests/core/test_rate_limit_and_logging.py::test_auth_rate_limit_separate_buckets_behind_shared_edge_hop` | With TRUSTED_PROXY_COUNT=2, two users sharing the same Edge hop get independent auth rate-limit buckets. | `pytest` | `passed` | 0.063 | - |
| `tests/core/test_rate_limit_and_logging.py::test_request_logs_emit_xff_hop_count_and_low_proxy_warning` | HTTP logs emit integer xff_hop_count without raw XFF IP values, and lifespan warns on low TRUSTED_PROXY_COUNT. | `pytest` | `passed` | 0.043 | - |

### Git Diff Stat

```text
backend/.env.example                               |   9 +
 backend/app/core/config.py                         |   5 +-
 backend/app/core/rate_limit.py                     |  32 ++-
 backend/app/main.py                                |  41 ++-
 backend/tests/core/test_health_and_models.py       |  64 ++++-
 .../tests/core/test_proxy_and_security_headers.py  | 111 +++++++-
 backend/tests/core/test_rate_limit_and_logging.py  | 285 +++++++++++++++++++++
 .../p1-high-priority-launch-risks_summary.md       |  14 +
 .../p1-high-priority-launch-risks/testing.md       |  32 +++
 9 files changed, 567 insertions(+), 26 deletions(-)
```
