import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import http from "node:http";
import * as nodeCrypto from "node:crypto";
import ts from "typescript";

const root = process.cwd();

function loadRevalidateRoute(mockNextCache) {
  const routeSource = fs.readFileSync(path.join(root, "app/api/revalidate/route.ts"), "utf8");
  const { outputText } = ts.transpileModule(routeSource, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });

  const mod = { exports: {} };
  const fakeNextServer = {
    NextResponse: {
      json(body, init = {}) {
        return {
          status: init.status || 200,
          body,
          async json() {
            return body;
          },
        };
      },
    },
  };

  const purgedHosts = [];
  let purgeReturnValue = { backend: "memory", purged: 0, ok: true };
  const fakeTenantEdge = {
    buildTenantHostname: (s) => `${s}.gosmartclinic.com`,
    purgeTenantEdgeCache: async (hosts) => {
      purgedHosts.push(...hosts);
      return typeof purgeReturnValue === "function" ? purgeReturnValue(hosts) : purgeReturnValue;
    },
  };

  const sandboxRequire = (id) => {
    if (id === "node:crypto") return nodeCrypto;
    if (id === "next/cache") return mockNextCache;
    if (id === "next/server") return fakeNextServer;
    if (id === "@/lib/tenant-edge") return fakeTenantEdge;
    throw new Error(`Unexpected import in revalidate test sandbox: ${id}`);
  };

  const fn = new Function("exports", "require", "module", outputText);
  fn(mod.exports, sandboxRequire, mod);
  return {
    route: mod.exports,
    purgedHosts,
    setPurgeReturn: (val) => {
      purgeReturnValue = val;
    },
  };
}

function loadTsWithMocks(relPath, mocks) {
  const src = fs.readFileSync(path.join(root, relPath), "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const sandboxRequire = (id) => {
    if (id in mocks) return mocks[id];
    throw new Error(`Unexpected import in ${relPath} sandbox: ${id}`);
  };
  const fn = new Function("exports", "require", "module", outputText);
  fn(mod.exports, sandboxRequire, mod);
  return mod.exports;
}

function loadSlugPageModule() {
  const pageSource = fs.readFileSync(path.join(root, "app/tenant-site/[slug]/page.tsx"), "utf8");
  const { outputText } = ts.transpileModule(pageSource, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  });

  const mod = { exports: {} };
  const fakeJsxRuntime = {
    jsx: (type, props) => ({ type, props }),
    jsxs: (type, props) => ({ type, props }),
    Fragment: Symbol.for("react.fragment"),
  };
  const fakeNextNavigation = {
    notFound() {
      const err = new Error("NEXT_NOT_FOUND");
      err.digest = "NEXT_NOT_FOUND";
      throw err;
    },
  };
  const FakePublicClinicPortal = function PublicClinicPortal(props) {
    return props;
  };
  const fakeBrand = {
    BRAND_CONFIG: {
      name: "GoSmartClinic",
      description: "Digital Healthcare Platform",
      formatMetaTitle: () => "GoSmartClinic",
    },
  };

  const fakeSeo = {
    getServerApiUrl: () =>
      (process.env.API_URL || process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000").replace(/\/+$/, ""),
    getTenantPublicUrl: (s) => `https://${s}.gosmartclinic.com`,
    isStagingDomain: () => false,
  };

  const sandboxRequire = (id) => {
    if (id === "react/jsx-runtime") return fakeJsxRuntime;
    if (id === "next/navigation") return fakeNextNavigation;
    if (id === "@/components/public-booking/PublicClinicPortal") {
      return { __esModule: true, default: FakePublicClinicPortal };
    }
    if (id === "@/config/brand.config") return fakeBrand;
    if (id === "@/lib/seo") return fakeSeo;
    throw new Error(`Unexpected import in slug page test sandbox: ${id}`);
  };

  const fn = new Function("exports", "require", "module", outputText);
  fn(mod.exports, sandboxRequire, mod);
  return { mod: mod.exports, FakePublicClinicPortal };
}

function makeRequest({ secret, body, invalidJson = false }) {
  return {
    headers: {
      get(name) {
        if (name.toLowerCase() === "x-revalidate-secret") {
          return secret ?? null;
        }
        return null;
      },
    },
    async json() {
      if (invalidJson) {
        throw new SyntaxError("Unexpected token");
      }
      return body;
    },
  };
}

async function runTests() {
  let failed = false;
  const origSecret = process.env.REVALIDATE_SECRET;

  async function testCase(name, fn) {
    try {
      await fn();
      console.log(`  [PASS] ${name}`);
    } catch (err) {
      console.error(`  [FAIL] ${name}: ${err.message}`);
      failed = true;
    }
  }

  console.log("============================================================");
  console.log("Public Clinic ISR & On-Demand Revalidate Verification");
  console.log("============================================================");

  try {
    await testCase("app/tenant-site/[slug]/page.tsx is ISR and legacy app/[slug]/page.tsx + app/dr/[slug]/page.tsx redirect cleanly", async () => {
      const tenantSlugPage = fs.readFileSync(path.join(root, "app/tenant-site/[slug]/page.tsx"), "utf8");
      const legacySlugPage = fs.readFileSync(path.join(root, "app/[slug]/page.tsx"), "utf8");
      const drSlugPage = fs.readFileSync(path.join(root, "app/dr/[slug]/page.tsx"), "utf8");
      const portalComponent = fs.readFileSync(
        path.join(root, "components/public-booking/PublicClinicPortal.tsx"),
        "utf8"
      );

      assert.ok(!tenantSlugPage.trimStart().startsWith('"use client"'), "app/tenant-site/[slug]/page.tsx must not use 'use client'");
      assert.ok(/export\s+const\s+revalidate\s*=\s*60\s*;/.test(tenantSlugPage), "app/tenant-site/[slug]/page.tsx must export revalidate = 60");
      assert.ok(/export\s+async\s+function\s+generateMetadata/.test(tenantSlugPage), "app/tenant-site/[slug]/page.tsx must export generateMetadata");
      assert.ok(tenantSlugPage.includes("tags: [`clinic-${slug}`]"), "app/tenant-site/[slug]/page.tsx must attach clinic-${slug} fetch tag");
      assert.ok(tenantSlugPage.includes("notFound()"), "app/tenant-site/[slug]/page.tsx must invoke notFound() on 404");
      assert.ok(tenantSlugPage.includes("throw new Error"), "app/tenant-site/[slug]/page.tsx must throw on 5xx for stale-while-revalidate safety");

      assert.ok(legacySlugPage.includes("permanentRedirect"), "app/[slug]/page.tsx must provide legacy permanentRedirect fallback");
      assert.ok(drSlugPage.includes("../../[slug]/page"), "app/dr/[slug]/page.tsx must delegate to legacy redirect page");

      assert.ok(portalComponent.trimStart().startsWith('"use client"'), "PublicClinicPortal.tsx must be a Client Component");
      assert.ok(portalComponent.includes("initialDoctor"), "PublicClinicPortal must accept initialDoctor prop");
    });

    await testCase("POST /api/revalidate rejects missing or invalid secret with 401", async () => {
      const calls = [];
      const { route } = loadRevalidateRoute({
        revalidateTag: (t) => calls.push(["tag", t]),
        revalidatePath: (p) => calls.push(["path", p]),
      });

      process.env.REVALIDATE_SECRET = "correct-secret-123";

      const resMissing = await route.POST(makeRequest({ body: { slug: "dr-jane-doe" } }));
      assert.equal(resMissing.status, 401);

      const resWrong = await route.POST(makeRequest({ secret: "wrong-secret-999", body: { slug: "dr-jane-doe" } }));
      assert.equal(resWrong.status, 401);

      process.env.REVALIDATE_SECRET = "";
      const resUnconfigured = await route.POST(makeRequest({ secret: "anything", body: { slug: "dr-jane-doe" } }));
      assert.equal(resUnconfigured.status, 401);

      assert.deepEqual(calls, []);
    });

    await testCase("POST /api/revalidate validates slug, revalidates tag/paths, and purges edge hosts with 200", async () => {
      const calls = [];
      const { route, purgedHosts, setPurgeReturn } = loadRevalidateRoute({
        revalidateTag: (t) => calls.push(["tag", t]),
        revalidatePath: (p) => calls.push(["path", p]),
      });

      process.env.REVALIDATE_SECRET = "correct-secret-123";

      const resBadSlug = await route.POST(makeRequest({ secret: "correct-secret-123", body: { slug: "../etc/passwd" } }));
      assert.equal(resBadSlug.status, 400);

      setPurgeReturn((hosts) => ({ backend: "kv", purged: hosts.length, ok: true }));
      const resOk = await route.POST(
        makeRequest({
          secret: "correct-secret-123",
          body: { slug: "Dr-Jane-Doe", old_slug: "old-jane", hosts: ["old-jane.gosmartclinic.com"] },
        })
      );
      assert.equal(resOk.status, 200);
      assert.equal(resOk.body.revalidated, true);
      assert.equal(resOk.body.slug, "dr-jane-doe");
      assert.equal(resOk.body.old_slug, "old-jane");
      assert.equal(resOk.body.tag, "clinic-dr-jane-doe");
      assert.equal(resOk.body.edge_cache_backend, "kv");
      assert.equal(resOk.body.kv_purged, true);
      assert.ok(purgedHosts.includes("dr-jane-doe.gosmartclinic.com"));
      assert.ok(purgedHosts.includes("old-jane.gosmartclinic.com"));
      assert.ok(calls.some(([k, v]) => k === "tag" && v === "clinic-dr-jane-doe"));
      assert.ok(calls.some(([k, v]) => k === "path" && v === "/tenant-site/dr-jane-doe"));
      assert.ok(calls.some(([k, v]) => k === "path" && v === "/tenant-site/old-jane"));

      setPurgeReturn({ backend: "memory", purged: 0, ok: true });
      const resMem = await route.POST(
        makeRequest({ secret: "correct-secret-123", body: { slug: "dr-jane-doe" } })
      );
      assert.equal(resMem.status, 200);
      assert.equal(resMem.body.edge_cache_backend, "memory");
      assert.equal(resMem.body.kv_purged, false);
    });

    await testCase("test_manifest_sitemap_and_legacy_page_handle_backend_unavailable", async () => {
      let currentResolution = { found: false, backendUnavailable: true, statusCode: 503 };
      const fakeTenantEdge = {
        classifyEdgeHostname: () => ({ kind: "subdomain", normalizedHost: "apollo.gosmartclinic.com", slug: "apollo" }),
        isStagingEnvironment: () => false,
        buildHostOrigin: (h) => `https://${h}`,
        resolveEdgeTenant: async () => currentResolution,
      };
      const fakeNextServer = {
        NextResponse: {
          json(body, init = {}) {
            return { status: init.status || 200, headers: init.headers || {}, body };
          },
        },
      };
      const fakeBrand = {
        BRAND_CONFIG: {
          name: "GoSmartClinic",
          description: "Digital Healthcare Platform",
          assets: { icon192: "/icon-192.png", icon512: "/icon-512.png" },
        },
      };
      const fakeTheme = {
        HOSPITAL_THEME_COLORS: {
          hospital: { cardBg: "#ffffff" },
          brand: { 600: "#0d9488" },
        },
      };

      const manifestMod = loadTsWithMocks("app/manifest.webmanifest/route.ts", {
        "next/server": fakeNextServer,
        "@/config/brand.config": fakeBrand,
        "@/config/theme.config": fakeTheme,
        "@/lib/tenant-edge": fakeTenantEdge,
      });
      const manifestRes = await manifestMod.GET({
        headers: { get: (k) => (k.toLowerCase() === "host" ? "apollo.gosmartclinic.com" : null) },
        nextUrl: { host: "apollo.gosmartclinic.com" },
      });
      assert.equal(manifestRes.status, 503);
      assert.equal(manifestRes.headers["Retry-After"], "15");
      assert.equal(manifestRes.headers["Cache-Control"], "no-store");

      const sitemapMod = loadTsWithMocks("app/sitemap.ts", {
        "next/headers": { headers: async () => ({ get: () => "apollo.gosmartclinic.com" }) },
        "@/lib/seo": {
          getSiteUrl: () => "https://gosmartclinic.com",
          getTenantPublicUrl: (s) => `https://${s}.gosmartclinic.com`,
        },
        "@/lib/tenant-edge": fakeTenantEdge,
      });
      await assert.rejects(
        () => sitemapMod.default(),
        (err) => err instanceof Error && err.message.includes("503")
      );

      const fakeNextNav = {
        notFound() {
          const err = new Error("NEXT_NOT_FOUND");
          err.digest = "NEXT_NOT_FOUND";
          throw err;
        },
        permanentRedirect(url) {
          const err = new Error(`NEXT_REDIRECT:${url}`);
          err.digest = "NEXT_REDIRECT";
          throw err;
        },
      };
      const legacySlugMod = loadTsWithMocks("app/[slug]/page.tsx", {
        "next/navigation": fakeNextNav,
        "@/lib/seo": {
          getTenantBaseDomain: () => "gosmartclinic.com",
          getTenantPublicUrl: (s) => `https://${s}.gosmartclinic.com`,
        },
        "@/lib/tenant-edge": fakeTenantEdge,
      });
      await assert.rejects(
        () => legacySlugMod.default({ params: Promise.resolve({ slug: "apollo" }) }),
        (err) => err instanceof Error && err.message.includes("503") && err.digest !== "NEXT_NOT_FOUND"
      );

      currentResolution = { found: false, statusCode: 404 };
      await assert.rejects(
        () => legacySlugMod.default({ params: Promise.resolve({ slug: "missing" }) }),
        (err) => err && err.digest === "NEXT_NOT_FOUND"
      );
    });

    await testCase("app/[slug]/page.tsx SSR and generateMetadata execute against live HTTP backend (200 / 404 / 500)", async () => {
      const server = http.createServer((req, res) => {
        if (req.url === "/api/v1/public/tenants/dr-jane-doe") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              full_name: "Dr. Jane Doe",
              clinic_name: "Jane Doe Medical Center",
              speciality: "Cardiology",
              bio: "Board-certified cardiologist providing comprehensive heart care.",
              slug: "dr-jane-doe",
              services: { appointment: true, video_consultation: true },
            })
          );
          return;
        }
        if (req.url === "/api/v1/public/tenants/dr-jane-doe/practitioners") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify([
              { id: "11111111-1111-1111-1111-111111111111", full_name: "Dr. Jane Doe", role: "Doctor" },
            ])
          );
          return;
        }
        if (req.url === "/api/v1/public/tenants/missing-clinic") {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ detail: "Not found" }));
          return;
        }
        if (req.url === "/api/v1/public/tenants/backend-down") {
          res.writeHead(503, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ detail: "Service unavailable" }));
          return;
        }
        res.writeHead(404);
        res.end();
      });

      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      const { port } = server.address();
      const origApiUrl = process.env.API_URL;
      const origFetch = globalThis.fetch;
      const recordedFetchOptions = [];

      process.env.API_URL = `http://127.0.0.1:${port}`;
      globalThis.fetch = (url, init) => {
        recordedFetchOptions.push({ url: String(url), next: init?.next });
        return origFetch(url, init);
      };

      try {
        const { mod: slugPageMod, FakePublicClinicPortal } = loadSlugPageModule();
        assert.equal(slugPageMod.revalidate, 60);

        const element = await slugPageMod.default({
          params: Promise.resolve({ slug: "Dr-Jane-Doe" }),
        });
        assert.equal(element.type, FakePublicClinicPortal);
        assert.equal(element.props.slug, "dr-jane-doe");
        assert.equal(element.props.initialDoctor.full_name, "Dr. Jane Doe");
        assert.equal(element.props.initialPractitioners.length, 1);
        assert.deepEqual(recordedFetchOptions[0].next, {
          revalidate: 60,
          tags: ["clinic-dr-jane-doe"],
        });

        const meta = await slugPageMod.generateMetadata({
          params: Promise.resolve({ slug: "Dr-Jane-Doe" }),
        });
        assert.equal(meta.title, "Jane Doe Medical Center | GoSmartClinic");
        assert.ok(meta.description.includes("Board-certified cardiologist"));

        await assert.rejects(
          () => slugPageMod.default({ params: Promise.resolve({ slug: "missing-clinic" }) }),
          (err) => err && err.digest === "NEXT_NOT_FOUND"
        );

        await assert.rejects(
          () => slugPageMod.default({ params: Promise.resolve({ slug: "backend-down" }) }),
          (err) => err instanceof Error && err.message.includes("HTTP 503")
        );

        // Metadata gracefully falls back on 503 without throwing
        const fallbackMeta = await slugPageMod.generateMetadata({
          params: Promise.resolve({ slug: "backend-down" }),
        });
        assert.equal(fallbackMeta.title, "GoSmartClinic");
      } finally {
        globalThis.fetch = origFetch;
        if (origApiUrl === undefined) {
          delete process.env.API_URL;
        } else {
          process.env.API_URL = origApiUrl;
        }
        await new Promise((resolve) => server.close(resolve));
      }
    });
  } finally {
    if (origSecret === undefined) {
      delete process.env.REVALIDATE_SECRET;
    } else {
      process.env.REVALIDATE_SECRET = origSecret;
    }
  }

  if (failed) {
    process.exit(1);
  }
}

runTests();
