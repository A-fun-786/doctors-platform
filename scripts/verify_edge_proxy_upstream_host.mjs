#!/usr/bin/env node
/**
 * Repeatable, non-destructive end-to-end verification script for Vercel Edge -> Railway
 * backend proxy routing (`p0-2-edge-middleware-forwards-client`).
 *
 * Verifies that:
 * 1. Proxied `/api/v1/*` requests succeed with FastAPI JSON responses (and do NOT trigger
 *    Railway `404 Application not found` / `x-railway-fallback` upstream Host rejections),
 * 2. Edge `/api/v1/internal/*` blocking still returns Next.js `404` (without Railway fallback),
 * 3. Non-proxy HTML routes (`GET /`) still return `200` HTML with `Vary: Host`.
 *
 * Usage:
 *   node scripts/verify_edge_proxy_upstream_host.mjs \
 *     --apex-url https://staging.gosmartclinic.com \
 *     --tenant-url https://apollo.staging.gosmartclinic.com \
 *     [--vercel-bypass-secret <secret>] \
 *     [--timeout-ms 10000]
 */

import { pathToFileURL } from "node:url";

const DEFAULT_TIMEOUT_MS = 10000;

export function formatUsage() {
  return [
    "Usage: node scripts/verify_edge_proxy_upstream_host.mjs --apex-url <url> [options]",
    "",
    "Options:",
    "  --apex-url <url>              Apex or Vercel Preview URL (or set VERIFY_APEX_URL)",
    "  --tenant-url <url>            Optional tenant subdomain URL (or set VERIFY_TENANT_URL)",
    "  --vercel-bypass-secret <sec>  Optional x-vercel-protection-bypass secret",
    "                                (or set VERIFY_VERCEL_BYPASS_SECRET / VERCEL_AUTOMATION_BYPASS_SECRET)",
    "  --timeout-ms <ms>             Per-request timeout in ms (default: 10000, or VERIFY_TIMEOUT_MS)",
    "  -h, --help                    Show this help message",
  ].join("\n");
}

export function normalizeBaseUrl(rawUrl, flagName) {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) {
    throw new Error(`Missing required ${flagName}.`);
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid URL for ${flagName}: "${trimmed}"`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported protocol for ${flagName}: "${parsed.protocol}" (expected http: or https:)`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`Credentials are not permitted in ${flagName} URL.`);
  }
  if ((parsed.pathname && parsed.pathname !== "/") || parsed.search || parsed.hash) {
    throw new Error(
      `${flagName} must be an origin URL without path, query, or hash (got "${trimmed}").`
    );
  }
  return parsed.origin;
}

export function parseArgs(argv = process.argv.slice(2), env = process.env) {
  let apexUrlRaw = env.VERIFY_APEX_URL || "";
  let tenantUrlRaw = env.VERIFY_TENANT_URL || "";
  let vercelBypassSecret =
    env.VERIFY_VERCEL_BYPASS_SECRET || env.VERCEL_AUTOMATION_BYPASS_SECRET || "";
  let timeoutRaw = env.VERIFY_TIMEOUT_MS || "";
  let help = false;

  const takeValue = (idx, flag) => {
    if (idx + 1 >= argv.length) {
      throw new Error(`Flag ${flag} requires a value.`);
    }
    const next = argv[idx + 1];
    if (next.startsWith("-")) {
      throw new Error(`Flag ${flag} requires a value (got "${next}").`);
    }
    return next;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      help = true;
    } else if (arg === "--apex-url") {
      apexUrlRaw = takeValue(i, arg);
      i += 1;
    } else if (arg.startsWith("--apex-url=")) {
      apexUrlRaw = arg.slice("--apex-url=".length);
    } else if (arg === "--tenant-url") {
      tenantUrlRaw = takeValue(i, arg);
      i += 1;
    } else if (arg.startsWith("--tenant-url=")) {
      tenantUrlRaw = arg.slice("--tenant-url=".length);
    } else if (arg === "--vercel-bypass-secret") {
      vercelBypassSecret = takeValue(i, arg);
      i += 1;
    } else if (arg.startsWith("--vercel-bypass-secret=")) {
      vercelBypassSecret = arg.slice("--vercel-bypass-secret=".length);
    } else if (arg === "--timeout-ms") {
      timeoutRaw = takeValue(i, arg);
      i += 1;
    } else if (arg.startsWith("--timeout-ms=")) {
      timeoutRaw = arg.slice("--timeout-ms=".length);
    } else {
      throw new Error(`Unknown argument: "${arg}"`);
    }
  }

  if (help) {
    return { help: true };
  }

  const apexUrl = normalizeBaseUrl(apexUrlRaw, "--apex-url / VERIFY_APEX_URL");
  const tenantUrl = tenantUrlRaw.trim()
    ? normalizeBaseUrl(tenantUrlRaw, "--tenant-url / VERIFY_TENANT_URL")
    : null;

  let timeoutMs = DEFAULT_TIMEOUT_MS;
  if (timeoutRaw.trim()) {
    const parsedTimeout = Number(timeoutRaw);
    if (!Number.isInteger(parsedTimeout) || parsedTimeout <= 0) {
      throw new Error(`Invalid --timeout-ms value: "${timeoutRaw}" (expected positive integer).`);
    }
    timeoutMs = parsedTimeout;
  }

  return {
    help: false,
    apexUrl,
    tenantUrl,
    vercelBypassSecret: vercelBypassSecret.trim() || null,
    timeoutMs,
  };
}

export function detectRailwayFallback(headers, bodyText) {
  const railwayFallbackHeader = (headers.get("x-railway-fallback") || "").trim();
  const bodyLower = (bodyText || "").toLowerCase();
  const hasAppNotFoundMarker = bodyLower.includes("application not found");

  if (railwayFallbackHeader || hasAppNotFoundMarker) {
    const reasons = [];
    if (railwayFallbackHeader) {
      reasons.push(`x-railway-fallback=${railwayFallbackHeader}`);
    }
    if (hasAppNotFoundMarker) {
      reasons.push('body contains "Application not found"');
    }
    return {
      isRailwayFallback: true,
      reason: reasons.join("; "),
    };
  }
  return { isRailwayFallback: false, reason: null };
}

export function hasVaryHost(headers) {
  const vary = headers.get("vary") || "";
  return vary
    .split(",")
    .map((token) => token.trim().toLowerCase())
    .includes("host");
}

function tryParseJson(bodyText) {
  try {
    return { ok: true, value: JSON.parse(bodyText) };
  } catch {
    return { ok: false, value: null };
  }
}

async function fetchEndpoint(url, { timeoutMs, vercelBypassSecret, fetchImpl = fetch }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const headers = {
    Accept: "application/json, text/html;q=0.9, */*;q=0.8",
  };
  if (vercelBypassSecret) {
    headers["x-vercel-protection-bypass"] = vercelBypassSecret;
  }

  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers,
      redirect: "manual",
      signal: controller.signal,
    });
    const bodyText = await response.text();
    return {
      status: response.status,
      headers: response.headers,
      bodyText,
    };
  } finally {
    clearTimeout(timer);
  }
}

function makeHealthCheck(id, url, label) {
  return {
    id,
    url,
    validate(res) {
      const railway = detectRailwayFallback(res.headers, res.bodyText);
      if (railway.isRailwayFallback) {
        return {
          ok: false,
          detail: `Suspected Railway upstream Host routing failure on ${label} (${railway.reason}) at status ${res.status}.`,
        };
      }
      const contentType = (res.headers.get("content-type") || "").toLowerCase();
      if (res.status !== 200) {
        return {
          ok: false,
          detail: `Expected HTTP 200 JSON from ${label} /api/v1/health, got HTTP ${res.status} (content-type: ${contentType || "none"}).`,
        };
      }
      if (!contentType.includes("application/json")) {
        return {
          ok: false,
          detail: `Expected application/json content-type on ${label} /api/v1/health, got "${contentType || "none"}".`,
        };
      }
      const parsed = tryParseJson(res.bodyText);
      if (
        !parsed.ok ||
        !parsed.value ||
        parsed.value.status !== "healthy" ||
        parsed.value.service !== "doctor-platform-api"
      ) {
        return {
          ok: false,
          detail: `Unexpected ${label} /api/v1/health JSON payload: ${res.bodyText.slice(0, 200)}`,
        };
      }
      return {
        ok: true,
        detail: `HTTP 200 JSON (service=${parsed.value.service}, env=${parsed.value.environment || "unknown"})`,
      };
    },
  };
}

function makeInternalBlockedCheck(id, url, label) {
  return {
    id,
    url,
    validate(res) {
      const railway = detectRailwayFallback(res.headers, res.bodyText);
      if (railway.isRailwayFallback) {
        return {
          ok: false,
          detail: `Received Railway upstream fallback on ${label} (${railway.reason}) instead of Edge internal-route 404 block.`,
        };
      }
      if (res.status !== 404) {
        return {
          ok: false,
          detail: `Expected Edge internal-route block HTTP 404 on ${label}, got HTTP ${res.status}.`,
        };
      }
      return { ok: true, detail: "HTTP 404 (Edge internal-route block active)" };
    },
  };
}

function makeRootHtmlCheck(id, url, label) {
  return {
    id,
    url,
    validate(res) {
      const contentType = (res.headers.get("content-type") || "").toLowerCase();
      if (res.status !== 200) {
        return {
          ok: false,
          detail: `Expected HTTP 200 HTML for ${label} /, got HTTP ${res.status}.`,
        };
      }
      if (!contentType.includes("text/html")) {
        return {
          ok: false,
          detail: `Expected text/html content-type for ${label} /, got "${contentType || "none"}".`,
        };
      }
      if (!hasVaryHost(res.headers)) {
        return {
          ok: false,
          detail: `Expected Vary header to include "Host" on ${label} /, got "${res.headers.get("vary") || "none"}".`,
        };
      }
      return { ok: true, detail: `HTTP 200 text/html (Vary: ${res.headers.get("vary")})` };
    },
  };
}

function makeTenantBrandingCheck(url) {
  return {
    id: "tenant_branding",
    url,
    validate(res) {
      const railway = detectRailwayFallback(res.headers, res.bodyText);
      if (railway.isRailwayFallback) {
        return {
          ok: false,
          detail: `Suspected Railway upstream Host routing failure on subdomain branding (${railway.reason}) at status ${res.status}.`,
        };
      }
      const contentType = (res.headers.get("content-type") || "").toLowerCase();
      if (res.status !== 200) {
        return {
          ok: false,
          detail: `Expected HTTP 200 JSON from /api/v1/public/tenant-branding, got HTTP ${res.status} (content-type: ${contentType || "none"}).`,
        };
      }
      if (!contentType.includes("application/json")) {
        return {
          ok: false,
          detail: `Expected application/json on /api/v1/public/tenant-branding, got "${contentType || "none"}".`,
        };
      }
      const parsed = tryParseJson(res.bodyText);
      if (
        !parsed.ok ||
        !parsed.value ||
        typeof parsed.value.slug !== "string" ||
        !parsed.value.slug.trim() ||
        !["active", "suspended"].includes(parsed.value.status) ||
        typeof parsed.value.clinic_name !== "string"
      ) {
        return {
          ok: false,
          detail: `Unexpected /api/v1/public/tenant-branding payload: ${res.bodyText.slice(0, 200)}`,
        };
      }
      return {
        ok: true,
        detail: `HTTP 200 JSON (slug=${parsed.value.slug}, status=${parsed.value.status})`,
      };
    },
  };
}

function buildChecks({ apexUrl, tenantUrl }) {
  const checks = [
    makeHealthCheck("apex_health", `${apexUrl}/api/v1/health`, "apex"),
    makeInternalBlockedCheck(
      "apex_internal_blocked",
      `${apexUrl}/api/v1/internal/tenant-resolve`,
      "apex"
    ),
    makeRootHtmlCheck("apex_root_html", `${apexUrl}/`, "apex"),
  ];

  if (tenantUrl) {
    checks.push(
      makeHealthCheck("tenant_health", `${tenantUrl}/api/v1/health`, "tenant"),
      makeTenantBrandingCheck(`${tenantUrl}/api/v1/public/tenant-branding`),
      makeInternalBlockedCheck(
        "tenant_internal_blocked",
        `${tenantUrl}/api/v1/internal/tenant-resolve`,
        "tenant"
      ),
      makeRootHtmlCheck("tenant_root_html", `${tenantUrl}/`, "tenant")
    );
  }

  return checks;
}

export async function verifyEdgeProxyUpstreamHost({
  apexUrl,
  tenantUrl = null,
  vercelBypassSecret = null,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = fetch,
  log = console.log,
}) {
  const checks = buildChecks({ apexUrl, tenantUrl });
  const results = [];
  let passed = 0;
  let failed = 0;

  for (const check of checks) {
    try {
      const res = await fetchEndpoint(check.url, {
        timeoutMs,
        vercelBypassSecret,
        fetchImpl,
      });
      const outcome = check.validate(res);
      results.push({ id: check.id, url: check.url, status: res.status, ...outcome });
      if (outcome.ok) {
        passed += 1;
        log(`[PASS] ${check.id} (${check.url}): ${outcome.detail}`);
      } else {
        failed += 1;
        log(`[FAIL] ${check.id} (${check.url}): ${outcome.detail}`);
      }
    } catch (err) {
      failed += 1;
      const reason =
        err?.name === "AbortError"
          ? `Request timed out after ${timeoutMs}ms`
          : err instanceof Error
            ? err.message
            : String(err);
      results.push({ id: check.id, url: check.url, status: null, ok: false, detail: reason });
      log(`[FAIL] ${check.id} (${check.url}): ${reason}`);
    }
  }

  return { passed, failed, total: checks.length, results };
}

async function main() {
  let config;
  try {
    config = parseArgs(process.argv.slice(2), process.env);
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    console.error(formatUsage());
    process.exit(2);
  }

  if (config.help) {
    console.log(formatUsage());
    process.exit(0);
  }

  console.log(`Verifying Edge proxy -> upstream Host routing:`);
  console.log(`  Apex URL:   ${config.apexUrl}`);
  if (config.tenantUrl) {
    console.log(`  Tenant URL: ${config.tenantUrl}`);
  }
  console.log(`  Bypass hdr: ${config.vercelBypassSecret ? "configured" : "none"}`);
  console.log(`  Timeout:    ${config.timeoutMs}ms\n`);

  const summary = await verifyEdgeProxyUpstreamHost(config);
  console.log(`\nScorecard: ${summary.passed}/${summary.total} checks passed`);
  if (summary.failed > 0) {
    process.exit(1);
  }
}

const isEntrypoint =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  main().catch((err) => {
    console.error(`Fatal verification error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
