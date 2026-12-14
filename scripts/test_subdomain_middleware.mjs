#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import http from "node:http";
import ts from "typescript";

const root = process.cwd();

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

let passed = 0;
let failed = 0;

async function testCase(name, fn) {
  try {
    await fn();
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
  });

  await testCase("Edge tenant cache hits on second lookup and clears via purgeTenantEdgeCache", async () => {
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

  await testCase("test_apex_privacy_and_terms_bypass_legacy_slug_resolution", async () => {
    edgeMod.clearLocalTenantEdgeCache();
    const before = resolveCalls;
    for (const reqCase of [
      { rawHost: "gosmartclinic.com", pathname: "/privacy", search: "", expectedTarget: "/privacy" },
      { rawHost: "gosmartclinic.com", pathname: "/privacy/", search: "", expectedTarget: "/privacy/" },
      { rawHost: "www.gosmartclinic.com", pathname: "//terms/", search: "", expectedTarget: "//terms/" },
      { rawHost: "gosmartclinic.com", pathname: "/terms", search: "?src=oauth", expectedTarget: "/terms?src=oauth" },
      { rawHost: "gosmartclinic.com", pathname: "/Privacy", search: "", expectedTarget: "/Privacy" },
      { rawHost: "www.gosmartclinic.com", pathname: "/TERMS/", search: "?src=oauth", expectedTarget: "/TERMS/?src=oauth" },
    ]) {
      const res = await edgeMod.evaluateEdgeRequest(
        { rawHost: reqCase.rawHost, pathname: reqCase.pathname, search: reqCase.search, protocol: "https" },
        mockOpts
      );
      assert.equal(res.action, "next");
      assert.equal(res.target, reqCase.expectedTarget);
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
  await new Promise((resolve) => mockServer.close(resolve));
}

console.log(`\nScorecard: ${passed}/${passed + failed} checks passed`);
if (failed > 0) process.exit(1);
