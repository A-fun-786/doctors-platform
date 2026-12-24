#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadTsModule(relPath, customRequire = () => { throw new Error("Unexpected import"); }) {
  const src = fs.readFileSync(path.join(root, relPath), "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const fn = new Function("exports", "require", "module", outputText);
  fn(mod.exports, customRequire, mod);
  return mod.exports;
}

const edgeMod = loadTsModule("lib/tenant-edge.ts");

const ISOLATED_ENV_KEYS = [
  "BACKEND_INTERNAL_URL",
  "API_URL",
  "NEXT_PUBLIC_API_URL",
  "PROXY_SHARED_SECRET",
  "TENANT_BASE_DOMAIN",
  "NEXT_PUBLIC_TENANT_BASE_DOMAIN",
  "NEXT_PUBLIC_BRAND_NAME",
  "NODE_ENV",
  "VERCEL_ENV",
  "REVALIDATE_SECRET",
  "KV_REST_API_URL",
  "KV_REST_API_TOKEN",
  "UPSTASH_REDIS_REST_URL",
  "UPSTASH_REDIS_REST_TOKEN",
];

async function withIsolatedEnv(overrides, fn) {
  const snapshot = {};
  for (const key of ISOLATED_ENV_KEYS) {
    snapshot[key] = process.env[key];
    delete process.env[key];
  }
  for (const [key, val] of Object.entries(overrides || {})) {
    if (!(key in snapshot)) {
      snapshot[key] = process.env[key];
    }
    if (val === undefined || val === null) {
      delete process.env[key];
    } else {
      process.env[key] = String(val);
    }
  }
  try {
    return await fn();
  } finally {
    for (const [key, val] of Object.entries(snapshot)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  }
}

function makeCloneableNextUrl(urlStr) {
  const url = new URL(urlStr);
  url.clone = () => makeCloneableNextUrl(url.toString());
  return url;
}

function makeMockNextRequest(urlStr, { method = "GET", headers = {}, body = null } = {}) {
  const nextUrl = makeCloneableNextUrl(urlStr);
  const hdrs = new Headers(headers);
  return {
    url: nextUrl.toString(),
    nextUrl,
    method,
    headers: hdrs,
    clone() {
      return {
        async json() {
          return JSON.parse(body || "{}");
        },
      };
    },
  };
}

function loadMiddlewareWithMockNext() {
  const fakeNextServer = {
    NextRequest: class MockNextRequest {},
    NextResponse: {
      rewrite(dest, init = {}) {
        return {
          action: "rewrite",
          dest: dest instanceof URL ? dest.toString() : String(dest),
          status: init.status,
          forwardedRequestHeaders: init.request?.headers,
          headers: new Headers(),
        };
      },
      next(init = {}) {
        return {
          action: "next",
          forwardedRequestHeaders: init.request?.headers,
          headers: new Headers(),
        };
      },
      redirect(dest, init = {}) {
        return {
          action: "redirect",
          dest: dest instanceof URL ? dest.toString() : String(dest),
          status: init.status || 307,
          headers: new Headers(),
        };
      },
    },
  };
  return loadTsModule("middleware.ts", (id) => {
    if (id === "next/server") return fakeNextServer;
    if (id === "@/lib/tenant-edge") return edgeMod;
    throw new Error(`Unexpected import in middleware mock sandbox: ${id}`);
  });
}

function loadMiddlewareWithRealNext() {
  const realNextServer = require("next/server");
  const mod = loadTsModule("middleware.ts", (id) => {
    if (id === "next/server") return realNextServer;
    if (id === "@/lib/tenant-edge") return edgeMod;
    throw new Error(`Unexpected import in middleware real sandbox: ${id}`);
  });
  return { middleware: mod.middleware, ...realNextServer };
}

let passed = 0;
let failed = 0;

async function testCase(name, fn) {
  try {
    await withIsolatedEnv({}, fn);
    console.log(`  ✅ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}: ${err.message}`);
    failed++;
  }
}

console.log("============================================================");
console.log("Subdomain Edge Middleware, Host Classification & SEO Suite");
console.log("============================================================");

// Mock internal tenant-resolve backend
let resolveCalls = 0;
const mockServer = http.createServer((req, res) => {
  res.setHeader("Connection", "close");
  if (!req.url?.startsWith("/api/v1/internal/tenant-resolve")) {
    res.writeHead(404);
    res.end();
    return;
  }
  resolveCalls++;
  const secret = req.headers["x-gsc-proxy-secret"];
  if (secret !== "edge-secret-123") {
    res.writeHead(401);
    res.end(JSON.stringify({ detail: "Unauthorized" }));
    return;
  }

  const parsed = new URL(req.url, "http://127.0.0.1");
  const host = (parsed.searchParams.get("host") || "").toLowerCase();

  if (host === "apollo.gosmartclinic.com") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        tenant_id: "11111111-1111-1111-1111-111111111111",
        slug: "apollo",
        status: "active",
        host_type: "primary",
        redirect_to_host: null,
        branding: { clinic_name: "Apollo Clinic", clinic_logo_url: null, clinic_phone: "+911234567890" },
      })
    );
    return;
  }

  if (host === "old-apollo.gosmartclinic.com") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        tenant_id: "11111111-1111-1111-1111-111111111111",
        slug: "apollo",
        status: "active",
        host_type: "redirect",
        redirect_to_host: "apollo.gosmartclinic.com",
        branding: { clinic_name: "Apollo Clinic", clinic_logo_url: null, clinic_phone: null },
      })
    );
    return;
  }

  if (host === "paused.gosmartclinic.com") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        tenant_id: "22222222-2222-2222-2222-222222222222",
        slug: "paused",
        status: "suspended",
        host_type: "primary",
        redirect_to_host: null,
        branding: { clinic_name: "Paused Care", clinic_logo_url: null, clinic_phone: "+919999888877" },
      })
    );
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ detail: "Not found" }));
});

  await new Promise((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
const { port } = mockServer.address();
const mockOpts = {
  backendUrl: `http://127.0.0.1:${port}`,
  proxySecret: "edge-secret-123",
  baseDomain: "gosmartclinic.com",
};

// Dynamic backend behavior for 503 / timeout / bad-JSON / recovery tests
let flakyMode = "503";
const flakyMockServer = http.createServer((req, res) => {
  res.setHeader("Connection", "close");
  if (!req.url?.startsWith("/api/v1/internal/tenant-resolve")) {
    res.writeHead(404);
    res.end();
    return;
  }
  const parsed = new URL(req.url, "http://127.0.0.1");
  const host = (parsed.searchParams.get("host") || "").toLowerCase();
  if (host === "confirmed-missing.gosmartclinic.com") {
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ detail: "Not found" }));
    return;
  }
  if (flakyMode === "503") {
    res.writeHead(503, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ detail: "Service unavailable" }));
    return;
  }
  if (flakyMode === "500") {
    res.writeHead(500, { "Content-Type": "text/plain" });
    res.end("Internal Server Error");
    return;
  }
  if (flakyMode === "401") {
    res.writeHead(401, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ detail: "Invalid secret" }));
    return;
  }
  if (flakyMode === "bad-json") {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end("<html><body>502 Bad Gateway</body></html>");
    return;
  }
  if (flakyMode === "missing-slug") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  if (flakyMode === "timeout") {
    const timer = setTimeout(() => {
      if (!res.writableEnded) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ slug: "flaky", status: "active", host_type: "primary" }));
      }
    }, 500);
    timer.unref?.();
    return;
  }
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(
    JSON.stringify({
      tenant_id: "33333333-3333-3333-3333-333333333333",
      slug: "flaky",
      status: "active",
      host_type: "primary",
      redirect_to_host: null,
      branding: { clinic_name: "Flaky Clinic", clinic_logo_url: null, clinic_phone: null },
    })
  );
});
await new Promise((resolve) => flakyMockServer.listen(0, "127.0.0.1", resolve));
const { port: flakyPort } = flakyMockServer.address();
const flakyOpts = {
  backendUrl: `http://127.0.0.1:${flakyPort}`,
  proxySecret: "edge-secret-123",
  baseDomain: "gosmartclinic.com",
  timeoutMs: 200,
};

async function withKvEnv(overrides, fn) {
  const keys = [
    "KV_REST_API_URL",
    "KV_REST_API_TOKEN",
    "UPSTASH_REDIS_REST_URL",
    "UPSTASH_REDIS_REST_TOKEN",
  ];
  const prev = {};
  for (const k of keys) prev[k] = process.env[k];
  try {
    for (const k of keys) {
      if (overrides[k] === undefined) delete process.env[k];
      else process.env[k] = overrides[k];
    }
    return await fn();
  } finally {
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
}

const SUITE_ISOLATED_ENV_KEYS = [
  "KV_REST_API_URL",
  "KV_REST_API_TOKEN",
  "UPSTASH_REDIS_REST_URL",
  "UPSTASH_REDIS_REST_TOKEN",
  "TENANT_BASE_DOMAIN",
  "NEXT_PUBLIC_TENANT_BASE_DOMAIN",
  "BACKEND_INTERNAL_URL",
  "API_URL",
  "NEXT_PUBLIC_API_URL",
  "PROXY_SHARED_SECRET",
  "NEXT_PUBLIC_BRAND_NAME",
  "NODE_ENV",
  "VERCEL_ENV",
];

const suiteEnvSnapshot = Object.fromEntries(SUITE_ISOLATED_ENV_KEYS.map((k) => [k, process.env[k]]));
for (const k of SUITE_ISOLATED_ENV_KEYS) {
  delete process.env[k];
}
process.env.NODE_ENV = "test";

try {
  await testCase("getBackendInternalUrl falls back safely when NEXT_PUBLIC_API_URL is empty", () => {
    const prevBackend = process.env.BACKEND_INTERNAL_URL;
    const prevApi = process.env.API_URL;
    const prevPub = process.env.NEXT_PUBLIC_API_URL;
    try {
      process.env.BACKEND_INTERNAL_URL = "";
      process.env.API_URL = "";
      process.env.NEXT_PUBLIC_API_URL = "";
      assert.equal(edgeMod.getBackendInternalUrl(), "http://127.0.0.1:8000");

      process.env.BACKEND_INTERNAL_URL = "http://127.0.0.1:9000/";
      assert.equal(edgeMod.getBackendInternalUrl(), "http://127.0.0.1:9000");
      assert.equal(edgeMod.getBackendInternalUrl("http://127.0.0.1:8010/"), "http://127.0.0.1:8010");
    } finally {
      if (prevBackend === undefined) delete process.env.BACKEND_INTERNAL_URL;
      else process.env.BACKEND_INTERNAL_URL = prevBackend;
      if (prevApi === undefined) delete process.env.API_URL;
      else process.env.API_URL = prevApi;
      if (prevPub === undefined) delete process.env.NEXT_PUBLIC_API_URL;
      else process.env.NEXT_PUBLIC_API_URL = prevPub;
    }
  });

  await testCase("getConfiguredBaseDomain honors override, env vars, brand slug in prod, and localhost:3000 in dev", () => {
    const snapshot = {
      TENANT_BASE_DOMAIN: process.env.TENANT_BASE_DOMAIN,
      NEXT_PUBLIC_TENANT_BASE_DOMAIN: process.env.NEXT_PUBLIC_TENANT_BASE_DOMAIN,
      NEXT_PUBLIC_BRAND_NAME: process.env.NEXT_PUBLIC_BRAND_NAME,
      NODE_ENV: process.env.NODE_ENV,
    };
    try {
      delete process.env.TENANT_BASE_DOMAIN;
      delete process.env.NEXT_PUBLIC_TENANT_BASE_DOMAIN;
      delete process.env.NEXT_PUBLIC_BRAND_NAME;
      process.env.NODE_ENV = "development";
      assert.equal(edgeMod.getConfiguredBaseDomain(), "localhost:3000");

      process.env.NODE_ENV = "production";
      assert.equal(edgeMod.getConfiguredBaseDomain(), "gosmartclinic.com");

      process.env.NEXT_PUBLIC_BRAND_NAME = "Acme Health & Care!";
      assert.equal(edgeMod.getConfiguredBaseDomain(), "acmehealthcare.com");

      process.env.NEXT_PUBLIC_BRAND_NAME = "!!!";
      assert.equal(edgeMod.getConfiguredBaseDomain(), "gosmartclinic.com");

      process.env.NEXT_PUBLIC_TENANT_BASE_DOMAIN = "staging.acmehealthcare.com.";
      assert.equal(edgeMod.getConfiguredBaseDomain(), "staging.acmehealthcare.com");

      process.env.TENANT_BASE_DOMAIN = "app.acmehealthcare.com";
      assert.equal(edgeMod.getConfiguredBaseDomain(), "app.acmehealthcare.com");
      assert.equal(edgeMod.getConfiguredBaseDomain("override.clinic.io."), "override.clinic.io");
    } finally {
      for (const [key, val] of Object.entries(snapshot)) {
        if (val === undefined) delete process.env[key];
        else process.env[key] = val;
      }
    }
  });

  await testCase("classifyEdgeHostname distinguishes apex, www, subdomain, and unknown hosts", () => {
    assert.equal(edgeMod.classifyEdgeHostname("gosmartclinic.com", "gosmartclinic.com").kind, "apex");
    assert.equal(edgeMod.classifyEdgeHostname("www.gosmartclinic.com", "gosmartclinic.com").kind, "apex");
    const sub = edgeMod.classifyEdgeHostname("apollo.gosmartclinic.com", "gosmartclinic.com");
    assert.equal(sub.kind, "subdomain");
    assert.equal(sub.slug, "apollo");
    assert.equal(edgeMod.classifyEdgeHostname("a.b.gosmartclinic.com", "gosmartclinic.com").kind, "unknown");
    assert.equal(edgeMod.classifyEdgeHostname("api.gosmartclinic.com", "gosmartclinic.com").kind, "unknown");
    assert.equal(edgeMod.classifyEdgeHostname("evil.com", "gosmartclinic.com").kind, "unknown");
  });

  await testCase("strips spoofed X-GSC-* headers and injects trusted proxy headers on /api/v1/* (never /api/revalidate)", async () => {
    const apiDecision = await edgeMod.evaluateEdgeRequest(
      { rawHost: "apollo.gosmartclinic.com", pathname: "/api/v1/auth/login", search: "", protocol: "https" },
      mockOpts
    );
    assert.equal(apiDecision.action, "rewrite");
    assert.equal(apiDecision.isBackendProxy, true);
    assert.ok(apiDecision.stripRequestHeaders.includes("x-gsc-tenant-host"));
    assert.ok(apiDecision.stripRequestHeaders.includes("x-gsc-proxy-secret"));
    assert.equal(apiDecision.injectRequestHeaders["x-gsc-tenant-host"], "apollo.gosmartclinic.com");
    assert.equal(apiDecision.injectRequestHeaders["x-gsc-proxy-secret"], "edge-secret-123");

    const revalDecision = await edgeMod.evaluateEdgeRequest(
      { rawHost: "gosmartclinic.com", pathname: "/api/revalidate", search: "", protocol: "https" },
      mockOpts
    );
    assert.equal(revalDecision.action, "next");
    assert.equal(revalDecision.isBackendProxy, undefined);

    for (const internalPath of [
      "/api/v1/internal",
      "/api/v1/internal/tenant-resolve",
      "/api/v1/internal/maintenance/cleanup",
      "/api/v1//INTERNAL/tenant-resolve",
      "/api/v1/%69nternal/tenant-resolve",
      "/api/v1/%2569nternal/tenant-resolve",
      "/api/v1/public/../internal/tenant-resolve",
      "/api/v1/public/%2e%2e/internal/tenant-resolve",
      "/api/v1/%ZZ/tenant-resolve",
    ]) {
      const blockedInternal = await edgeMod.evaluateEdgeRequest(
        {
          rawHost: "gosmartclinic.com",
          pathname: internalPath,
          search: "?host=apollo.gosmartclinic.com",
          protocol: "https",
        },
        mockOpts
      );
      assert.equal(blockedInternal.action, "rewrite", `Expected rewrite for ${internalPath}`);
      assert.equal(blockedInternal.target, "/tenant-not-found");
      assert.equal(blockedInternal.status, 404);
      assert.equal(blockedInternal.isBackendProxy, undefined);
      assert.equal(blockedInternal.injectRequestHeaders, undefined);
      assert.ok(blockedInternal.stripRequestHeaders.includes("x-gsc-proxy-secret"));
    }
  });

  await testCase("apex /dashboard, /staff/reset-password -> 404, /onboarding -> /portal, legacy /{slug} & /dr/{slug} -> 301", async () => {
    edgeMod.clearLocalTenantEdgeCache();
    const dash = await edgeMod.evaluateEdgeRequest(
      { rawHost: "gosmartclinic.com", pathname: "/dashboard", protocol: "https" },
      mockOpts
    );
    assert.equal(dash.action, "rewrite");
    assert.equal(dash.target, "/apex-dashboard-not-found");
    assert.equal(dash.status, 404);

    const staffReset = await edgeMod.evaluateEdgeRequest(
      { rawHost: "gosmartclinic.com", pathname: "/staff/reset-password", protocol: "https" },
      mockOpts
    );
    assert.equal(staffReset.action, "rewrite");
    assert.equal(staffReset.status, 404);

    const onboarding = await edgeMod.evaluateEdgeRequest(
      { rawHost: "gosmartclinic.com", pathname: "/onboarding", protocol: "https" },
      mockOpts
    );
    assert.equal(onboarding.action, "redirect");
    assert.equal(onboarding.target, "/portal");

    const insights = await edgeMod.evaluateEdgeRequest(
      { rawHost: "gosmartclinic.com", pathname: "/insights", search: "?tab=setup", protocol: "https" },
      mockOpts
    );
    assert.equal(insights.action, "redirect");
    assert.equal(insights.status, 308);
    assert.equal(insights.target, "/portal?tab=setup");

    const insightsSub = await edgeMod.evaluateEdgeRequest(
      { rawHost: "gosmartclinic.com", pathname: "/insights/overview", protocol: "https" },
      mockOpts
    );
    assert.equal(insightsSub.action, "redirect");
    assert.equal(insightsSub.status, 308);
    assert.equal(insightsSub.target, "/portal");

    const legacySlug = await edgeMod.evaluateEdgeRequest(
      { rawHost: "gosmartclinic.com", pathname: "/apollo", protocol: "https" },
      mockOpts
    );
    assert.equal(legacySlug.action, "redirect");
    assert.equal(legacySlug.status, 301);
    assert.equal(legacySlug.target, "https://apollo.gosmartclinic.com/");

    const legacyDr = await edgeMod.evaluateEdgeRequest(
      { rawHost: "gosmartclinic.com", pathname: "/dr/old-apollo", protocol: "https" },
      mockOpts
    );
    assert.equal(legacyDr.action, "redirect");
    assert.equal(legacyDr.status, 301);
    assert.equal(legacyDr.target, "https://apollo.gosmartclinic.com/");
  });

  await testCase("unexpired subdomain redirect preserves path & query with 301 (AC #6)", async () => {
    edgeMod.clearLocalTenantEdgeCache();
    const redir = await edgeMod.evaluateEdgeRequest(
      { rawHost: "old-apollo.gosmartclinic.com", pathname: "/book", search: "?x=1", protocol: "https" },
      mockOpts
    );
    assert.equal(redir.action, "redirect");
    assert.equal(redir.status, 301);
    assert.equal(redir.target, "https://apollo.gosmartclinic.com/book?x=1");
  });

  await testCase("suspended subdomain rewrites /, /login, /staff/reset-password, and /dashboard cleanly", async () => {
    edgeMod.clearLocalTenantEdgeCache();
    const pub = await edgeMod.evaluateEdgeRequest(
      { rawHost: "paused.gosmartclinic.com", pathname: "/", protocol: "https" },
      mockOpts
    );
    assert.equal(pub.target, "/tenant-site/paused/unavailable");

    const staff = await edgeMod.evaluateEdgeRequest(
      { rawHost: "paused.gosmartclinic.com", pathname: "/login", protocol: "https" },
      mockOpts
    );
    assert.equal(staff.target, "/tenant-site/paused/suspended-staff");

    const dash = await edgeMod.evaluateEdgeRequest(
      { rawHost: "paused.gosmartclinic.com", pathname: "/dashboard", protocol: "https" },
      mockOpts
    );
    assert.equal(dash.target, "/tenant-site/paused/suspended-dashboard");
  });

  await testCase("unknown/deleted/pending subdomain returns branded 404, blocks internal paths, and sets Vary: Host", async () => {
    edgeMod.clearLocalTenantEdgeCache();
    const unknown = await edgeMod.evaluateEdgeRequest(
      { rawHost: "nonexistent.gosmartclinic.com", pathname: "/", protocol: "https" },
      mockOpts
    );
    assert.equal(unknown.action, "rewrite");
    assert.equal(unknown.target, "/tenant-not-found");
    assert.equal(unknown.status, 404);
    assert.equal(unknown.responseHeaders.Vary, "Host");

    const internalDirect = await edgeMod.evaluateEdgeRequest(
      { rawHost: "gosmartclinic.com", pathname: "/tenant-site/apollo", protocol: "https" },
      mockOpts
    );
    assert.equal(internalDirect.status, 404);
    assert.equal(internalDirect.target, "/tenant-not-found");

    const serviceUnavailableDirect = await edgeMod.evaluateEdgeRequest(
      { rawHost: "gosmartclinic.com", pathname: "/service-unavailable", protocol: "https" },
      mockOpts
    );
    assert.equal(serviceUnavailableDirect.status, 404);
    assert.equal(serviceUnavailableDirect.target, "/tenant-not-found");
  });

  await testCase("test_www_host_canonicalizes_to_apex_308_and_prevents_open_redirect", async () => {
    const cases = [
      { rawHost: "www.gosmartclinic.com", pathname: "/", search: "", expected: "https://gosmartclinic.com/" },
      { rawHost: "www.GoSmartClinic.com:443", pathname: "/portal", search: "?tab=setup", expected: "https://gosmartclinic.com/portal?tab=setup" },
      { rawHost: "www.gosmartclinic.com", pathname: "/robots.txt", search: "", expected: "https://gosmartclinic.com/robots.txt" },
      { rawHost: "www.gosmartclinic.com", pathname: "/sitemap.xml", search: "", expected: "https://gosmartclinic.com/sitemap.xml" },
      { rawHost: "www.gosmartclinic.com", pathname: "/apollo", search: "", expected: "https://gosmartclinic.com/apollo" },
      { rawHost: "www.gosmartclinic.com", pathname: "/api/v1/auth/login", search: "", expected: "https://gosmartclinic.com/api/v1/auth/login" },
      { rawHost: "www.gosmartclinic.com", pathname: "//evil.com", search: "", expected: "https://gosmartclinic.com/evil.com" },
      { rawHost: "www.gosmartclinic.com", pathname: "/%2f/evil.com", search: "", expected: "https://gosmartclinic.com/evil.com" },
    ];
    for (const c of cases) {
      const dec = await edgeMod.evaluateEdgeRequest(
        { rawHost: c.rawHost, pathname: c.pathname, search: c.search, protocol: "https" },
        mockOpts
      );
      assert.equal(dec.action, "redirect", `Expected redirect for ${c.rawHost}${c.pathname}`);
      assert.equal(dec.status, 308);
      assert.equal(dec.target, c.expected);
      assert.equal(dec.responseHeaders.Vary, "Host");
      assert.equal(dec.isBackendProxy, undefined);
    }

    const stagingWww = await edgeMod.evaluateEdgeRequest(
      { rawHost: "www.staging.gosmartclinic.com", pathname: "/login", search: "", protocol: "https" },
      { ...mockOpts, baseDomain: "staging.gosmartclinic.com" }
    );
    assert.equal(stagingWww.action, "redirect");
    assert.equal(stagingWww.status, 308);
    assert.equal(stagingWww.target, "https://staging.gosmartclinic.com/login");
    assert.equal(stagingWww.responseHeaders["X-Robots-Tag"], "noindex, nofollow");

    const wwwNext = await edgeMod.evaluateEdgeRequest(
      { rawHost: "www.gosmartclinic.com", pathname: "/_next/static/chunk.js", protocol: "https" },
      mockOpts
    );
    assert.equal(wwwNext.action, "next");

    const wwwReval = await edgeMod.evaluateEdgeRequest(
      { rawHost: "www.gosmartclinic.com", pathname: "/api/revalidate", protocol: "https" },
      mockOpts
    );
    assert.equal(wwwReval.action, "next");

    const wwwInternal = await edgeMod.evaluateEdgeRequest(
      { rawHost: "www.gosmartclinic.com", pathname: "/api/v1/internal/tenant-resolve", protocol: "https" },
      mockOpts
    );
    assert.equal(wwwInternal.action, "rewrite");
    assert.equal(wwwInternal.status, 404);
    assert.equal(wwwInternal.target, "/tenant-not-found");

    // Guard against infinite redirect when baseDomain itself starts with www.
    const selfWwwBase = await edgeMod.evaluateEdgeRequest(
      { rawHost: "www.gosmartclinic.com", pathname: "/login", protocol: "https" },
      { ...mockOpts, baseDomain: "www.gosmartclinic.com" }
    );
    assert.notEqual(selfWwwBase.action, "redirect");
  });

  await testCase("test_resolve_edge_tenant_503_on_backend_error_timeout_or_bad_json_and_recovers", async () => {
    await withKvEnv({}, async () => {
      for (const mode of ["503", "500", "401", "bad-json", "missing-slug", "timeout"]) {
        flakyMode = mode;
        edgeMod.clearLocalTenantEdgeCache();
        const res = await edgeMod.resolveEdgeTenant("flaky.gosmartclinic.com", flakyOpts);
        assert.equal(res.found, false, `Expected found=false in mode=${mode}`);
        assert.equal(res.backendUnavailable, true, `Expected backendUnavailable=true in mode=${mode}`);

        const subDecision = await edgeMod.evaluateEdgeRequest(
          { rawHost: "flaky.gosmartclinic.com", pathname: "/", protocol: "https" },
          flakyOpts
        );
        assert.equal(subDecision.action, "rewrite");
        assert.equal(subDecision.target, "/service-unavailable");
        assert.equal(subDecision.status, 503);
        assert.equal(subDecision.responseHeaders["Retry-After"], "15");
        assert.equal(subDecision.responseHeaders["Cache-Control"], "no-store");
        assert.equal(subDecision.responseHeaders["X-Robots-Tag"], "noindex, nofollow");
        assert.equal(subDecision.responseHeaders.Vary, "Host");

        const legacyDecision = await edgeMod.evaluateEdgeRequest(
          { rawHost: "gosmartclinic.com", pathname: "/flaky", protocol: "https" },
          flakyOpts
        );
        assert.equal(legacyDecision.action, "rewrite");
        assert.equal(legacyDecision.target, "/service-unavailable");
        assert.equal(legacyDecision.status, 503);
        assert.equal(legacyDecision.responseHeaders["Retry-After"], "15");
        assert.equal(legacyDecision.responseHeaders["Cache-Control"], "no-store");
      }

      // Confirmed 404 still caches and renders 404 /tenant-not-found
      const missingRes = await edgeMod.resolveEdgeTenant("confirmed-missing.gosmartclinic.com", flakyOpts);
      assert.equal(missingRes.found, false);
      assert.equal(missingRes.backendUnavailable, undefined);
      assert.equal(missingRes.statusCode, 404);
      const missingDec = await edgeMod.evaluateEdgeRequest(
        { rawHost: "confirmed-missing.gosmartclinic.com", pathname: "/", protocol: "https" },
        flakyOpts
      );
      assert.equal(missingDec.status, 404);
      assert.equal(missingDec.target, "/tenant-not-found");

      // Immediate recovery on next request once backend returns 200 (no poisoned cache)
      flakyMode = "ok";
      const recoveredOpts = { ...flakyOpts, timeoutMs: 1000 };
      const recoveredSub = await edgeMod.evaluateEdgeRequest(
        { rawHost: "flaky.gosmartclinic.com", pathname: "/", protocol: "https" },
        recoveredOpts
      );
      assert.equal(recoveredSub.action, "rewrite");
      assert.equal(recoveredSub.target, "/tenant-site/flaky");
      assert.equal(recoveredSub.status, undefined);

      const recoveredLegacy = await edgeMod.evaluateEdgeRequest(
        { rawHost: "gosmartclinic.com", pathname: "/dr/flaky", protocol: "https" },
        recoveredOpts
      );
      assert.equal(recoveredLegacy.action, "redirect");
      assert.equal(recoveredLegacy.status, 301);
      assert.equal(recoveredLegacy.target, "https://flaky.gosmartclinic.com/");
    });
  });

  await testCase("test_kv_rest_edge_cache_read_write_purge_and_timeout_fail_open", async () => {
    // 1. Partial KV config warns once per isolate and falls back cleanly to local memory
    const warnings = [];
    const origWarn = console.warn;
    console.warn = (...args) => warnings.push(args.join(" "));
    try {
      await withKvEnv({ KV_REST_API_URL: "http://127.0.0.1:9999" }, async () => {
        const freshEdgeMod = loadTsModule("lib/tenant-edge.ts");
        freshEdgeMod.clearLocalTenantEdgeCache();
        const r1 = await freshEdgeMod.resolveEdgeTenant("apollo.gosmartclinic.com", mockOpts);
        const r2 = await freshEdgeMod.resolveEdgeTenant("apollo.gosmartclinic.com", mockOpts);
        assert.equal(r1.found, true);
        assert.equal(r2.found, true);
        assert.equal(warnings.length, 1, "Expected partial KV config warning once per isolate");
      });
    } finally {
      console.warn = origWarn;
    }

    // 2. Mock Upstash KV REST server
    const kvStore = new Map();
    const kvCommands = [];
    let kvBehavior = "ok";

    const kvServer = http.createServer(async (req, res) => {
      if (req.headers.authorization !== "Bearer kv-token-123") {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }
      if (kvBehavior === "timeout") {
        const timer = setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ result: null }));
          }
        }, 500);
        timer.unref?.();
        return;
      }
      if (kvBehavior === "error") {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "KV down" }));
        return;
      }

      if (req.method === "GET" && req.url?.startsWith("/get/")) {
        const key = decodeURIComponent(req.url.slice("/get/".length));
        kvCommands.push(["GET", key]);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ result: kvStore.has(key) ? kvStore.get(key) : null }));
        return;
      }

      if (req.method === "POST" && req.url === "/") {
        const chunks = [];
        for await (const ch of req) chunks.push(ch);
        const cmd = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        kvCommands.push(cmd);
        if (cmd[0] === "SET") {
          const [, key, val, exFlag, ttl] = cmd;
          assert.equal(exFlag, "EX");
          assert.equal(ttl, 60);
          kvStore.set(key, val);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ result: "OK" }));
          return;
        }
        if (cmd[0] === "DEL") {
          let deleted = 0;
          for (const k of cmd.slice(1)) {
            if (kvStore.delete(k)) deleted++;
          }
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ result: deleted }));
          return;
        }
      }

      res.writeHead(400);
      res.end();
    });

    await new Promise((resolve) => kvServer.listen(0, "127.0.0.1", resolve));
    const { port: kvPort } = kvServer.address();

    try {
      await withKvEnv(
        {
          KV_REST_API_URL: `http://127.0.0.1:${kvPort}`,
          KV_REST_API_TOKEN: "kv-token-123",
        },
        async () => {
          edgeMod.clearLocalTenantEdgeCache();
          const beforeBackendCalls = resolveCalls;

          // First resolve misses KV, fetches backend, writes via POST / JSON ["SET", ...]
          const first = await edgeMod.resolveEdgeTenant("apollo.gosmartclinic.com", {
            ...mockOpts,
            kvTimeoutMs: 1000,
          });
          assert.equal(first.found, true);
          assert.equal(resolveCalls - beforeBackendCalls, 1);
          assert.ok(kvStore.has("tenant-host:apollo.gosmartclinic.com"));
          assert.ok(kvCommands.some((c) => c[0] === "SET" && c[1] === "tenant-host:apollo.gosmartclinic.com"));

          // Clear local memory cache and resolve again -> must hit KV with 0 backend calls
          edgeMod.clearLocalTenantEdgeCache();
          const second = await edgeMod.resolveEdgeTenant("apollo.gosmartclinic.com", {
            ...mockOpts,
            kvTimeoutMs: 1000,
          });
          assert.equal(second.found, true);
          assert.equal(second.branding?.clinic_name, "Apollo Clinic");
          assert.equal(resolveCalls - beforeBackendCalls, 1, "Second lookup should hit KV REST cache");

          // Batched DEL via purgeTenantEdgeCache
          const purgeRes = await edgeMod.purgeTenantEdgeCache(
            ["apollo.gosmartclinic.com", "old-apollo.gosmartclinic.com"],
            fetch,
            1000
          );
          assert.deepEqual(purgeRes, { backend: "kv", purged: 1, ok: true });
          assert.ok(!kvStore.has("tenant-host:apollo.gosmartclinic.com"));
          assert.ok(
            kvCommands.some(
              (c) =>
                c[0] === "DEL" &&
                c.includes("tenant-host:apollo.gosmartclinic.com") &&
                c.includes("tenant-host:old-apollo.gosmartclinic.com")
            )
          );

          // After KV purge, next resolve hits backend again
          await edgeMod.resolveEdgeTenant("apollo.gosmartclinic.com", {
            ...mockOpts,
            kvTimeoutMs: 1000,
          });
          assert.equal(resolveCalls - beforeBackendCalls, 2);

          // KV timeout and KV 500 fail open cleanly without throwing
          for (const failMode of ["timeout", "error"]) {
            kvBehavior = failMode;
            const res = await edgeMod.resolveEdgeTenant("apollo.gosmartclinic.com", {
              ...mockOpts,
              kvTimeoutMs: 100,
            });
            assert.equal(res.found, true, `Expected fail-open backend resolve when KV=${failMode}`);
            const failPurge = await edgeMod.purgeTenantEdgeCache(["apollo.gosmartclinic.com"], fetch, 100);
            assert.deepEqual(failPurge, { backend: "kv", purged: 0, ok: false });
          }
        }
      );
    } finally {
      await new Promise((resolve) => kvServer.close(resolve));
    }
  });

  await testCase("Edge tenant cache hits on second lookup and clears via purgeTenantEdgeCache", async () => {
    await withKvEnv({}, async () => {
      assert.equal(process.env.KV_REST_API_URL, undefined);
      assert.equal(process.env.KV_REST_API_TOKEN, undefined);
      assert.equal(process.env.UPSTASH_REDIS_REST_URL, undefined);
      assert.equal(process.env.UPSTASH_REDIS_REST_TOKEN, undefined);
      edgeMod.clearLocalTenantEdgeCache();
      const before = resolveCalls;
      await edgeMod.resolveEdgeTenant("apollo.gosmartclinic.com", mockOpts);
      await edgeMod.resolveEdgeTenant("apollo.gosmartclinic.com", mockOpts);
      assert.equal(resolveCalls - before, 1, "Second lookup should hit 60s edge cache");

      await edgeMod.purgeTenantEdgeCache(["apollo.gosmartclinic.com"]);
      await edgeMod.resolveEdgeTenant("apollo.gosmartclinic.com", mockOpts);
      assert.equal(resolveCalls - before, 2, "Purge should force fresh backend resolve");

      edgeMod.purgeLocalEdgeHostsFromRevalidatePayload({
        slug: "apollo-care",
        old_slug: "apollo",
        hosts: ["custom.apollo.gosmartclinic.com"],
      });
      assert.equal(edgeMod.constantTimeSecretMatch("sec-1", "sec-1"), true);
      assert.equal(edgeMod.constantTimeSecretMatch("sec-1", "sec-2"), false);
    });
  });

  await testCase("Staging domain sets X-Robots-Tag: noindex, nofollow and robots.ts/sitemap.ts are host-aware", async () => {
    const stagingRes = await edgeMod.evaluateEdgeRequest(
      { rawHost: "staging.gosmartclinic.com", pathname: "/", protocol: "https" },
      { ...mockOpts, baseDomain: "staging.gosmartclinic.com" }
    );
    assert.equal(stagingRes.responseHeaders["X-Robots-Tag"], "noindex, nofollow");

    let currentHost = "apollo.gosmartclinic.com";
    const fakeHeaders = async () => ({ get: (k) => (k.toLowerCase() === "host" ? currentHost : null) });
    const fakeSeo = {
      getSiteUrl: () => "https://gosmartclinic.com",
      getTenantPublicUrl: (slug) => `https://${slug}.gosmartclinic.com`,
    };
    const customReq = (id) => {
      if (id === "next/headers") return { headers: fakeHeaders };
      if (id === "@/lib/seo") return fakeSeo;
      if (id === "@/lib/tenant-edge") return edgeMod;
      throw new Error(`Unexpected import: ${id}`);
    };

    const origBase = process.env.TENANT_BASE_DOMAIN;
    const origPubBase = process.env.NEXT_PUBLIC_TENANT_BASE_DOMAIN;
    process.env.TENANT_BASE_DOMAIN = "gosmartclinic.com";
    process.env.NEXT_PUBLIC_TENANT_BASE_DOMAIN = "gosmartclinic.com";
    try {
      const robotsMod = loadTsModule("app/robots.ts", customReq);
      const subRobots = await robotsMod.default();
      assert.equal(subRobots.host, "https://apollo.gosmartclinic.com");
      assert.ok(subRobots.rules[0].disallow.includes("/login"));

      currentHost = "gosmartclinic.com";
      const apexRobots = await robotsMod.default();
      assert.equal(apexRobots.host, "https://gosmartclinic.com");
      assert.ok(apexRobots.rules[0].disallow.includes("/portal"));
    } finally {
      if (origBase === undefined) delete process.env.TENANT_BASE_DOMAIN;
      else process.env.TENANT_BASE_DOMAIN = origBase;
      if (origPubBase === undefined) delete process.env.NEXT_PUBLIC_TENANT_BASE_DOMAIN;
      else process.env.NEXT_PUBLIC_TENANT_BASE_DOMAIN = origPubBase;
    }
  });

  if (!process.env.SUBDOMAIN_MW_POLLUTED_CHILD) {
    await testCase("test_suite_env_isolation_against_partial_kv_and_vercel_preview_env", async () => {
      const childEnv = {
        ...process.env,
        SUBDOMAIN_MW_POLLUTED_CHILD: "1",
        KV_REST_API_URL: "http://127.0.0.1:9999",
        UPSTASH_REDIS_REST_URL: "http://127.0.0.1:9998",
        VERCEL_ENV: "preview",
        NODE_ENV: "production",
        TENANT_BASE_DOMAIN: "evil.example.com",
      };
      delete childEnv.KV_REST_API_TOKEN;
      delete childEnv.UPSTASH_REDIS_REST_TOKEN;
      const res = await new Promise((resolve, reject) => {
        const child = spawn(process.execPath, ["scripts/test_subdomain_middleware.mjs"], {
          cwd: root,
          env: childEnv,
        });
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (d) => { stdout += d; });
        child.stderr.on("data", (d) => { stderr += d; });
        child.on("error", reject);
        child.on("close", (status) => resolve({ status, stdout, stderr }));
      });
      assert.equal(
        res.status,
        0,
        `Polluted env child run failed (status=${res.status}):\n${res.stdout}\n${res.stderr}`
      );
    });
  }

  await testCase("test_evaluate_edge_request_strips_host_only_on_backend_proxy", async () => {
    edgeMod.clearLocalTenantEdgeCache();

    for (const [pathname, search] of [
      ["/api/v1", ""],
      ["/api/v1/auth/login", ""],
      ["/api/v1/appointments/", "?status=booked"],
    ]) {
      const proxyDecision = await edgeMod.evaluateEdgeRequest(
        { rawHost: "apollo.gosmartclinic.com", pathname, search, protocol: "https" },
        mockOpts
      );
      assert.equal(proxyDecision.action, "rewrite");
      assert.equal(proxyDecision.isBackendProxy, true);
      assert.ok(
        proxyDecision.stripRequestHeaders.includes("host"),
        `Expected 'host' in stripRequestHeaders for ${pathname}`
      );
    }

    const revalDecision = await edgeMod.evaluateEdgeRequest(
      { rawHost: "gosmartclinic.com", pathname: "/api/revalidate", search: "", protocol: "https" },
      mockOpts
    );
    assert.equal(revalDecision.isBackendProxy, undefined);
    assert.equal(revalDecision.stripRequestHeaders.includes("host"), false);

    for (const internalPath of [
      "/api/v1/internal/tenant-resolve",
      "/api/v1/%2569nternal/tenant-resolve",
      "/api/v1/public/../internal/tenant-resolve",
    ]) {
      const blocked = await edgeMod.evaluateEdgeRequest(
        { rawHost: "apollo.gosmartclinic.com", pathname: internalPath, search: "", protocol: "https" },
        mockOpts
      );
      assert.equal(blocked.status, 404);
      assert.equal(blocked.isBackendProxy, undefined);
      assert.equal(blocked.stripRequestHeaders.includes("host"), false);
    }

    const internalSubdomainRewrite = await edgeMod.evaluateEdgeRequest(
      { rawHost: "apollo.gosmartclinic.com", pathname: "/", search: "", protocol: "https" },
      mockOpts
    );
    assert.equal(internalSubdomainRewrite.action, "rewrite");
    assert.equal(internalSubdomainRewrite.target, "/tenant-site/apollo");
    assert.equal(internalSubdomainRewrite.stripRequestHeaders.includes("host"), false);

    const redirectDecision = await edgeMod.evaluateEdgeRequest(
      { rawHost: "old-apollo.gosmartclinic.com", pathname: "/book", search: "?x=1", protocol: "https" },
      mockOpts
    );
    assert.equal(redirectDecision.action, "redirect");
    assert.equal(redirectDecision.stripRequestHeaders.includes("host"), false);

    const apexNext = await edgeMod.evaluateEdgeRequest(
      { rawHost: "gosmartclinic.com", pathname: "/", search: "", protocol: "https" },
      mockOpts
    );
    assert.equal(apexNext.action, "next");
    assert.equal(apexNext.stripRequestHeaders.includes("host"), false);
  });

  await testCase("test_middleware_deletes_host_on_subdomain_and_apex_api_proxy", async () => {
    const { middleware } = loadMiddlewareWithMockNext();

    await withIsolatedEnv(
      {
        BACKEND_INTERNAL_URL: "https://api.gosmartclinic.com",
        PROXY_SHARED_SECRET: "edge-secret-123",
        TENANT_BASE_DOMAIN: "gosmartclinic.com",
        NODE_ENV: "production",
      },
      async () => {
        const preservedHeaders = {
          cookie: "gsc_session=sess-123; gsc_csrf=csrf-456",
          authorization: "Bearer jwt-token-abc",
          origin: "https://apollo.gosmartclinic.com",
          referer: "https://apollo.gosmartclinic.com/login",
          "content-type": "application/json",
          "x-requested-with": "XMLHttpRequest",
          "user-agent": "GoSmartClinic-Test/1.0",
        };

        for (const [host, urlPath] of [
          ["apollo.gosmartclinic.com", "/api/v1/auth/login"],
          ["apollo.gosmartclinic.com", "/api/v1"],
          ["apollo.gosmartclinic.com", "/api/v1/appointments/"],
          ["apollo.gosmartclinic.com", "/api/v1/public/available-slots?date=2026-12-15"],
          ["gosmartclinic.com", "/api/v1/auth/me"],
          ["gosmartclinic.com", "/api/v1/public/platform-stats"],
        ]) {
          const req = makeMockNextRequest(`https://${host}${urlPath}`, {
            headers: { host, ...preservedHeaders },
          });
          const res = await middleware(req);
          assert.equal(res.action, "rewrite");
          assert.equal(res.dest, `https://api.gosmartclinic.com${urlPath}`);
          assert.equal(res.forwardedRequestHeaders.has("host"), false, `host must be stripped for ${host}${urlPath}`);
          assert.equal(res.forwardedRequestHeaders.get("host"), null);
          assert.equal(res.forwardedRequestHeaders.get("x-gsc-tenant-host"), host);
          assert.equal(res.forwardedRequestHeaders.get("x-gsc-proxy-secret"), "edge-secret-123");
          for (const [k, v] of Object.entries(preservedHeaders)) {
            assert.equal(res.forwardedRequestHeaders.get(k), v, `Header ${k} must be preserved`);
          }
        }

        const wwwApiReq = makeMockNextRequest("https://www.gosmartclinic.com/api/v1/public/platform-stats", {
          headers: { host: "www.gosmartclinic.com", ...preservedHeaders },
        });
        const wwwApiRes = await middleware(wwwApiReq);
        assert.equal(wwwApiRes.action, "redirect");
        assert.equal(wwwApiRes.status, 308);
        assert.equal(wwwApiRes.dest, "https://gosmartclinic.com/api/v1/public/platform-stats");
      }
    );

    await withIsolatedEnv(
      {
        BACKEND_INTERNAL_URL: "https://backend-staging.up.railway.app",
        PROXY_SHARED_SECRET: "staging-secret-999",
        TENANT_BASE_DOMAIN: "staging.gosmartclinic.com",
        VERCEL_ENV: "preview",
        NODE_ENV: "production",
      },
      async () => {
        const req = makeMockNextRequest(
          "https://apollo.staging.gosmartclinic.com/api/v1/public/tenant-branding",
          {
            headers: {
              host: "apollo.staging.gosmartclinic.com",
              origin: "https://apollo.staging.gosmartclinic.com",
            },
          }
        );
        const res = await middleware(req);
        assert.equal(res.action, "rewrite");
        assert.equal(res.dest, "https://backend-staging.up.railway.app/api/v1/public/tenant-branding");
        assert.equal(res.forwardedRequestHeaders.has("host"), false);
        assert.equal(res.forwardedRequestHeaders.get("x-gsc-tenant-host"), "apollo.staging.gosmartclinic.com");
        assert.equal(res.forwardedRequestHeaders.get("x-gsc-proxy-secret"), "staging-secret-999");
        assert.equal(res.forwardedRequestHeaders.get("origin"), "https://apollo.staging.gosmartclinic.com");
      }
    );
  });

  await testCase("test_middleware_handles_case_variant_host_spoofed_headers_and_dev_mode", async () => {
    const { middleware } = loadMiddlewareWithMockNext();

    await withIsolatedEnv(
      {
        BACKEND_INTERNAL_URL: "https://api.gosmartclinic.com",
        PROXY_SHARED_SECRET: "edge-secret-123",
        TENANT_BASE_DOMAIN: "gosmartclinic.com",
        NODE_ENV: "production",
      },
      async () => {
        // Case-variant HOST + spoofed X-GSC-* headers
        const reqUpperHost = makeMockNextRequest(
          "https://apollo.gosmartclinic.com/api/v1/auth/login",
          {
            headers: [
              ["HOST", "apollo.gosmartclinic.com"],
              ["X-GSC-Tenant-Host", "evil.gosmartclinic.com"],
              ["X-GSC-Proxy-Secret", "wrong-secret"],
              ["Cookie", "sid=123"],
            ],
          }
        );
        const resUpper = await middleware(reqUpperHost);
        assert.equal(resUpper.action, "rewrite");
        assert.equal(resUpper.dest, "https://api.gosmartclinic.com/api/v1/auth/login");
        assert.equal(resUpper.forwardedRequestHeaders.has("host"), false);
        assert.equal(resUpper.forwardedRequestHeaders.has("HOST"), false);
        assert.equal(resUpper.forwardedRequestHeaders.get("x-gsc-tenant-host"), "apollo.gosmartclinic.com");
        assert.equal(resUpper.forwardedRequestHeaders.get("x-gsc-proxy-secret"), "edge-secret-123");
        assert.equal(resUpper.forwardedRequestHeaders.get("cookie"), "sid=123");

        // Host absent, x-forwarded-host present, trailing slash + query string
        const reqForwardedHost = makeMockNextRequest(
          "https://internal.local/api/v1/public/available-slots/?date=2026-12-15",
          {
            headers: {
              "x-forwarded-host": "apollo.gosmartclinic.com",
            },
          }
        );
        const resForwarded = await middleware(reqForwardedHost);
        assert.equal(resForwarded.action, "rewrite");
        assert.equal(
          resForwarded.dest,
          "https://api.gosmartclinic.com/api/v1/public/available-slots/?date=2026-12-15"
        );
        assert.equal(resForwarded.forwardedRequestHeaders.has("host"), false);
        assert.equal(resForwarded.forwardedRequestHeaders.get("x-gsc-tenant-host"), "apollo.gosmartclinic.com");
      }
    );

    // Dev/default mode with PROXY_SHARED_SECRET unset
    await withIsolatedEnv(
      {
        BACKEND_INTERNAL_URL: "http://127.0.0.1:8000",
        TENANT_BASE_DOMAIN: "gosmartclinic.com",
        NODE_ENV: "development",
      },
      async () => {
        const reqDev = makeMockNextRequest("http://apollo.gosmartclinic.com/api/v1/auth/me", {
          headers: {
            host: "apollo.gosmartclinic.com",
            "x-gsc-proxy-secret": "spoofed-dev-secret",
            "x-gsc-tenant-host": "evil.gosmartclinic.com",
          },
        });
        const resDev = await middleware(reqDev);
        assert.equal(resDev.action, "rewrite");
        assert.equal(resDev.dest, "http://127.0.0.1:8000/api/v1/auth/me");
        assert.equal(resDev.forwardedRequestHeaders.has("host"), false);
        assert.equal(resDev.forwardedRequestHeaders.get("x-gsc-tenant-host"), "apollo.gosmartclinic.com");
        assert.equal(resDev.forwardedRequestHeaders.has("x-gsc-proxy-secret"), false);
      }
    );
  });

  await testCase("test_middleware_preserves_host_on_internal_rewrites_and_next", async () => {
    const { middleware } = loadMiddlewareWithMockNext();
    edgeMod.clearLocalTenantEdgeCache();

    await withIsolatedEnv(
      {
        BACKEND_INTERNAL_URL: `http://127.0.0.1:${port}`,
        PROXY_SHARED_SECRET: "edge-secret-123",
        TENANT_BASE_DOMAIN: "gosmartclinic.com",
        NODE_ENV: "production",
      },
      async () => {
        // Subdomain / -> internal rewrite /tenant-site/apollo
        const subReq = makeMockNextRequest("https://apollo.gosmartclinic.com/", {
          headers: { host: "apollo.gosmartclinic.com" },
        });
        const subRes = await middleware(subReq);
        assert.equal(subRes.action, "rewrite");
        assert.equal(subRes.dest, "https://apollo.gosmartclinic.com/tenant-site/apollo");
        assert.equal(subRes.forwardedRequestHeaders.get("host"), "apollo.gosmartclinic.com");

        // Blocked internal API paths -> 404 rewrite to /tenant-not-found, host preserved
        for (const blockedPath of [
          "/api/v1/internal/tenant-resolve",
          "/api/v1/%2569nternal/tenant-resolve",
          "/api/v1/public/../internal/tenant-resolve",
        ]) {
          const blockedReq = makeMockNextRequest(`https://apollo.gosmartclinic.com${blockedPath}`, {
            headers: { host: "apollo.gosmartclinic.com" },
          });
          const blockedRes = await middleware(blockedReq);
          assert.equal(blockedRes.action, "rewrite");
          assert.equal(blockedRes.status, 404);
          assert.equal(blockedRes.dest, "https://apollo.gosmartclinic.com/tenant-not-found");
          assert.equal(blockedRes.forwardedRequestHeaders.get("host"), "apollo.gosmartclinic.com");
        }

        // Direct internal route & apex /dashboard -> 404 rewrite, host preserved
        const directInternal = await middleware(
          makeMockNextRequest("https://gosmartclinic.com/tenant-site/apollo", {
            headers: { host: "gosmartclinic.com" },
          })
        );
        assert.equal(directInternal.action, "rewrite");
        assert.equal(directInternal.status, 404);
        assert.equal(directInternal.forwardedRequestHeaders.get("host"), "gosmartclinic.com");

        const apexDash = await middleware(
          makeMockNextRequest("https://gosmartclinic.com/dashboard", {
            headers: { host: "gosmartclinic.com" },
          })
        );
        assert.equal(apexDash.action, "rewrite");
        assert.equal(apexDash.status, 404);
        assert.equal(apexDash.dest, "https://gosmartclinic.com/apex-dashboard-not-found");
        assert.equal(apexDash.forwardedRequestHeaders.get("host"), "gosmartclinic.com");

        // next() pass-through routes preserve host
        for (const [host, p] of [
          ["gosmartclinic.com", "/api/revalidate"],
          ["apollo.gosmartclinic.com", "/robots.txt"],
          ["gosmartclinic.com", "/"],
          ["gosmartclinic.com", "/portal"],
        ]) {
          const nextRes = await middleware(
            makeMockNextRequest(`https://${host}${p}`, {
              headers: { host },
            })
          );
          assert.equal(nextRes.action, "next");
          assert.equal(nextRes.forwardedRequestHeaders.get("host"), host);
        }
      }
    );
  });

  await testCase("test_middleware_real_next_response_wire_headers_omit_host", async () => {
    const { middleware, NextRequest } = loadMiddlewareWithRealNext();
    edgeMod.clearLocalTenantEdgeCache();

    // 1. External backend proxy rewrite must omit x-middleware-request-host & host override
    await withIsolatedEnv(
      {
        BACKEND_INTERNAL_URL: "https://api.gosmartclinic.com",
        PROXY_SHARED_SECRET: "edge-secret-123",
        TENANT_BASE_DOMAIN: "gosmartclinic.com",
        NODE_ENV: "production",
      },
      async () => {
        const req = new NextRequest(
          "https://apollo.gosmartclinic.com/api/v1/auth/login?next=%2Fdashboard",
          {
            headers: {
              host: "apollo.gosmartclinic.com",
              cookie: "gsc_session=abc",
              authorization: "Bearer tok",
              "x-gsc-tenant-host": "evil.gosmartclinic.com",
              "x-gsc-proxy-secret": "wrong",
            },
          }
        );
        const res = await middleware(req);
        assert.equal(
          res.headers.get("x-middleware-rewrite"),
          "https://api.gosmartclinic.com/api/v1/auth/login?next=%2Fdashboard"
        );
        assert.equal(res.headers.get("x-middleware-request-host"), null);
        const overrideHeaders = (res.headers.get("x-middleware-override-headers") || "")
          .split(",")
          .map((h) => h.trim().toLowerCase())
          .filter(Boolean);
        assert.equal(overrideHeaders.includes("host"), false);
        assert.equal(
          res.headers.get("x-middleware-request-x-gsc-tenant-host"),
          "apollo.gosmartclinic.com"
        );
        assert.equal(
          res.headers.get("x-middleware-request-x-gsc-proxy-secret"),
          "edge-secret-123"
        );
        assert.equal(res.headers.get("x-middleware-request-cookie"), "gsc_session=abc");
        assert.equal(res.headers.get("x-middleware-request-authorization"), "Bearer tok");

        // 1b. Uppercase HOST + spoofed X-GSC-* headers with real NextRequest/NextResponse
        const upperHostReq = new NextRequest(
          "https://apollo.gosmartclinic.com/api/v1/appointments/",
          {
            headers: [
              ["HOST", "apollo.gosmartclinic.com"],
              ["X-GSC-Tenant-Host", "evil.gosmartclinic.com"],
              ["X-GSC-Proxy-Secret", "wrong"],
            ],
          }
        );
        const upperHostRes = await middleware(upperHostReq);
        assert.equal(
          upperHostRes.headers.get("x-middleware-rewrite"),
          "https://api.gosmartclinic.com/api/v1/appointments/"
        );
        assert.equal(upperHostRes.headers.get("x-middleware-request-host"), null);
        const upperOverrides = (upperHostRes.headers.get("x-middleware-override-headers") || "")
          .split(",")
          .map((h) => h.trim().toLowerCase())
          .filter(Boolean);
        assert.equal(upperOverrides.includes("host"), false);
        assert.equal(
          upperHostRes.headers.get("x-middleware-request-x-gsc-tenant-host"),
          "apollo.gosmartclinic.com"
        );
        assert.equal(
          upperHostRes.headers.get("x-middleware-request-x-gsc-proxy-secret"),
          "edge-secret-123"
        );

        // 1c. Absent Host + x-forwarded-host fallback with real NextRequest/NextResponse
        const forwardedHostReq = new NextRequest(
          "https://internal.local/api/v1/public/available-slots/?date=2026-12-15",
          {
            headers: {
              "x-forwarded-host": "apollo.gosmartclinic.com",
            },
          }
        );
        const forwardedHostRes = await middleware(forwardedHostReq);
        assert.equal(
          forwardedHostRes.headers.get("x-middleware-rewrite"),
          "https://api.gosmartclinic.com/api/v1/public/available-slots/?date=2026-12-15"
        );
        assert.equal(forwardedHostRes.headers.get("x-middleware-request-host"), null);
        const forwardedOverrides = (
          forwardedHostRes.headers.get("x-middleware-override-headers") || ""
        )
          .split(",")
          .map((h) => h.trim().toLowerCase())
          .filter(Boolean);
        assert.equal(forwardedOverrides.includes("host"), false);
        assert.equal(
          forwardedHostRes.headers.get("x-middleware-request-x-gsc-tenant-host"),
          "apollo.gosmartclinic.com"
        );
      }
    );

    // 1d. Verify withIsolatedEnv clears and restores KV/Upstash env vars (qa-p1-001)
    const kvKeys = [
      "KV_REST_API_URL",
      "KV_REST_API_TOKEN",
      "UPSTASH_REDIS_REST_URL",
      "UPSTASH_REDIS_REST_TOKEN",
    ];
    const origKv = Object.fromEntries(kvKeys.map((k) => [k, process.env[k]]));
    try {
      for (const k of kvKeys) {
        process.env[k] = `https://sentinel-${k.toLowerCase()}.example.invalid`;
      }
      await withIsolatedEnv({}, async () => {
        for (const k of kvKeys) {
          assert.equal(process.env[k], undefined, `${k} must be cleared inside withIsolatedEnv`);
        }
      });
      for (const k of kvKeys) {
        assert.equal(
          process.env[k],
          `https://sentinel-${k.toLowerCase()}.example.invalid`,
          `${k} must be restored after withIsolatedEnv`
        );
      }
    } finally {
      for (const k of kvKeys) {
        if (origKv[k] === undefined) delete process.env[k];
        else process.env[k] = origKv[k];
      }
    }

    // 2. Internal rewrite MUST retain x-middleware-request-host for App Router Server Components
    await withIsolatedEnv(
      {
        BACKEND_INTERNAL_URL: `http://127.0.0.1:${port}`,
        PROXY_SHARED_SECRET: "edge-secret-123",
        TENANT_BASE_DOMAIN: "gosmartclinic.com",
        NODE_ENV: "production",
      },
      async () => {
        const internalReq = new NextRequest("https://apollo.gosmartclinic.com/", {
          headers: {
            host: "apollo.gosmartclinic.com",
          },
        });
        const internalRes = await middleware(internalReq);
        assert.equal(
          internalRes.headers.get("x-middleware-rewrite"),
          "https://apollo.gosmartclinic.com/tenant-site/apollo"
        );
        assert.equal(
          internalRes.headers.get("x-middleware-request-host"),
          "apollo.gosmartclinic.com"
        );
        const overrideHeaders = (internalRes.headers.get("x-middleware-override-headers") || "")
          .split(",")
          .map((h) => h.trim().toLowerCase())
          .filter(Boolean);
        assert.equal(overrideHeaders.includes("host"), true);
      }
    );
  });

  await testCase("test_apex_privacy_and_terms_bypass_legacy_slug_resolution", async () => {
    edgeMod.clearLocalTenantEdgeCache();
    const before = resolveCalls;
    for (const reqCase of [
      { rawHost: "gosmartclinic.com", pathname: "/privacy", search: "", expectedTarget: "/privacy" },
      { rawHost: "gosmartclinic.com", pathname: "/privacy/", search: "", expectedTarget: "/privacy/" },
      { rawHost: "gosmartclinic.com", pathname: "//terms/", search: "", expectedTarget: "//terms/" },
      { rawHost: "gosmartclinic.com", pathname: "/terms", search: "?src=oauth", expectedTarget: "/terms?src=oauth" },
      { rawHost: "gosmartclinic.com", pathname: "/Privacy", search: "", expectedTarget: "/Privacy" },
      { rawHost: "gosmartclinic.com", pathname: "/TERMS/", search: "?src=oauth", expectedTarget: "/TERMS/?src=oauth" },
    ]) {
      const res = await edgeMod.evaluateEdgeRequest(
        { rawHost: reqCase.rawHost, pathname: reqCase.pathname, search: reqCase.search, protocol: "https" },
        mockOpts
      );
      assert.equal(res.action, "next");
      assert.equal(res.target, reqCase.expectedTarget);
    }

    for (const wwwCase of [
      { pathname: "//terms/", search: "", expectedTarget: "https://gosmartclinic.com/terms/" },
      { pathname: "/TERMS/", search: "?src=oauth", expectedTarget: "https://gosmartclinic.com/TERMS/?src=oauth" },
    ]) {
      const wwwRes = await edgeMod.evaluateEdgeRequest(
        { rawHost: "www.gosmartclinic.com", pathname: wwwCase.pathname, search: wwwCase.search, protocol: "https" },
        mockOpts
      );
      assert.equal(wwwRes.action, "redirect");
      assert.equal(wwwRes.status, 308);
      assert.equal(wwwRes.target, wwwCase.expectedTarget);
    }
    assert.equal(resolveCalls, before, "Apex /privacy and /terms must issue 0 tenant-resolve calls");
  });

  await testCase("test_subdomain_privacy_and_terms_redirect_to_apex", async () => {
    edgeMod.clearLocalTenantEdgeCache();
    for (const host of ["apollo.gosmartclinic.com", "paused.gosmartclinic.com"]) {
      const priv = await edgeMod.evaluateEdgeRequest(
        { rawHost: host, pathname: "/privacy/", search: "", protocol: "https" },
        mockOpts
      );
      assert.equal(priv.action, "redirect");
      assert.equal(priv.status, 307);
      assert.equal(priv.target, "https://gosmartclinic.com/privacy");

      const terms = await edgeMod.evaluateEdgeRequest(
        { rawHost: host, pathname: "/terms", search: "?ref=clinic", protocol: "https" },
        mockOpts
      );
      assert.equal(terms.action, "redirect");
      assert.equal(terms.status, 307);
      assert.equal(terms.target, "https://gosmartclinic.com/terms?ref=clinic");

      const mixedPriv = await edgeMod.evaluateEdgeRequest(
        { rawHost: host, pathname: "/Privacy", search: "?ref=mixed", protocol: "https" },
        mockOpts
      );
      assert.equal(mixedPriv.action, "redirect");
      assert.equal(mixedPriv.status, 307);
      assert.equal(mixedPriv.target, "https://gosmartclinic.com/privacy?ref=mixed");

      const mixedTerms = await edgeMod.evaluateEdgeRequest(
        { rawHost: host, pathname: "/TERMS/", search: "", protocol: "https" },
        mockOpts
      );
      assert.equal(mixedTerms.action, "redirect");
      assert.equal(mixedTerms.status, 307);
      assert.equal(mixedTerms.target, "https://gosmartclinic.com/terms");
    }

    const unknownPriv = await edgeMod.evaluateEdgeRequest(
      { rawHost: "nonexistent.gosmartclinic.com", pathname: "/privacy", protocol: "https" },
      mockOpts
    );
    assert.equal(unknownPriv.action, "rewrite");
    assert.equal(unknownPriv.target, "/tenant-not-found");
    assert.equal(unknownPriv.status, 404);

    const stagingPriv = await edgeMod.evaluateEdgeRequest(
      { rawHost: "staging.gosmartclinic.com", pathname: "/privacy", protocol: "https" },
      { ...mockOpts, baseDomain: "staging.gosmartclinic.com" }
    );
    assert.equal(stagingPriv.action, "next");
    assert.equal(stagingPriv.responseHeaders["X-Robots-Tag"], "noindex, nofollow");
  });

  await testCase("test_sitemap_includes_privacy_and_terms_on_apex_only", async () => {
    edgeMod.clearLocalTenantEdgeCache();
    let currentHost = "gosmartclinic.com";
    const fakeHeaders = async () => ({ get: (k) => (k.toLowerCase() === "host" ? currentHost : null) });
    const fakeSeo = {
      getSiteUrl: () => "https://gosmartclinic.com",
      getTenantPublicUrl: (slug) => `https://${slug}.gosmartclinic.com`,
    };
    const customReq = (id) => {
      if (id === "next/headers") return { headers: fakeHeaders };
      if (id === "@/lib/seo") return fakeSeo;
      if (id === "@/lib/tenant-edge") return edgeMod;
      throw new Error(`Unexpected import: ${id}`);
    };

    const keys = [
      "TENANT_BASE_DOMAIN",
      "NEXT_PUBLIC_TENANT_BASE_DOMAIN",
      "BACKEND_INTERNAL_URL",
      "PROXY_SHARED_SECRET",
      "VERCEL_ENV",
    ];
    const snapshot = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    try {
      process.env.TENANT_BASE_DOMAIN = "gosmartclinic.com";
      process.env.NEXT_PUBLIC_TENANT_BASE_DOMAIN = "gosmartclinic.com";
      process.env.BACKEND_INTERNAL_URL = mockOpts.backendUrl;
      process.env.PROXY_SHARED_SECRET = mockOpts.proxySecret;
      delete process.env.VERCEL_ENV;

      const sitemapMod = loadTsModule("app/sitemap.ts", customReq);

      currentHost = "gosmartclinic.com";
      const apexEntries = await sitemapMod.default();
      const apexUrls = apexEntries.map((e) => e.url);
      assert.ok(apexUrls.includes("https://gosmartclinic.com/privacy"));
      assert.ok(apexUrls.includes("https://gosmartclinic.com/terms"));
      const privEntry = apexEntries.find((e) => e.url === "https://gosmartclinic.com/privacy");
      const termsEntry = apexEntries.find((e) => e.url === "https://gosmartclinic.com/terms");
      assert.equal(privEntry.changeFrequency, "yearly");
      assert.equal(privEntry.priority, 0.3);
      assert.equal(termsEntry.changeFrequency, "yearly");
      assert.equal(termsEntry.priority, 0.3);

      currentHost = "apollo.gosmartclinic.com";
      const subEntries = await sitemapMod.default();
      assert.deepEqual(
        subEntries.map((e) => e.url),
        ["https://apollo.gosmartclinic.com/"]
      );

      process.env.TENANT_BASE_DOMAIN = "staging.gosmartclinic.com";
      currentHost = "staging.gosmartclinic.com";
      const stagingEntries = await sitemapMod.default();
      assert.deepEqual(stagingEntries, []);
    } finally {
      for (const [k, v] of Object.entries(snapshot)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
} finally {
  for (const [k, v] of Object.entries(suiteEnvSnapshot)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  await new Promise((resolve) => mockServer.close(resolve));
  await new Promise((resolve) => flakyMockServer.close(resolve));
}

console.log(`\nScorecard: ${passed}/${passed + failed} checks passed`);
if (failed > 0) process.exit(1);
