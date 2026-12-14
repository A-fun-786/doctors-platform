# P1 High-Priority Launch Risks

Approved plan: `docs/features/p1-high-priority-launch-risks/00_execution_plan.md`

## Phase 1: Backend Proxy Hop Default (`TRUSTED_PROXY_COUNT=2`) & XFF Hop Observability
- **Settings Contract (`backend/app/core/config.py`):**
  - `Settings.validate_production_settings()` defaults `TRUSTED_PROXY_COUNT = 2` whenever `ENVIRONMENT.lower().strip() in {"production", "staging"}` and `"TRUSTED_PROXY_COUNT" not in self.model_fields_set and self.TRUSTED_PROXY_COUNT == 0`.
  - Explicit `TRUSTED_PROXY_COUNT` overrides (`0`, `1`, `3`, etc.) are preserved; `development` and `test` remain `0` unless explicitly set.
- **XFF Parsing & Client IP Resolution (`backend/app/core/rate_limit.py`):**
  - `parse_xff_hops(request: Request) -> list[str]` extracts stripped non-empty `X-Forwarded-For` hops left-to-right (supporting both comma-joined and multi-header `getlist` values).
  - `get_client_ip(request: Request) -> str` reuses `parse_xff_hops(request)` and selects `hops[max(0, len(hops) - trusted_count)]` when `TRUSTED_PROXY_COUNT > 0`, falling back to `X-Real-IP`, `request.client.host`, then `"127.0.0.1"`.
- **Observability & Startup Warnings (`backend/app/main.py`):**
  - `request_lifecycle_middleware` emits integer `xff_hop_count=len(parse_xff_hops(request))` in `http_request_*` log events (including `http_request_server_error` and `http_request_unhandled_exception`, never logging raw `X-Forwarded-For` strings).
  - `lifespan()` calls `get_settings()` and logs non-fatal warnings in `production`/`staging`: `production_low_trusted_proxy_count` if `TRUSTED_PROXY_COUNT < 2` and `production_maintenance_secret_missing` if `INTERNAL_MAINTENANCE_SECRET` is blank.
- **Env Template (`backend/.env.example`):**
  - Documents `RATE_LIMIT_STAFF_RESET=5/minute`, `# TRUSTED_PROXY_COUNT=2`, `# REDIS_URL=...`, and `# UVICORN_WORKERS=2`.
- **Verification:** `25 passed` in both default and polluted (`TRUSTED_PROXY_COUNT=1 INTERNAL_MAINTENANCE_SECRET=leaked`) shell environments across `backend/tests/core/{test_proxy_and_security_headers,test_health_and_models,test_rate_limit_and_logging}.py`. Run logs: `phase_01_01_implement.md`, `phase_01_03_fix_r1.md`.
