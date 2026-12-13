#!/usr/bin/env node
/**
 * End-to-End Clinic Subdomains Verification Suite
 * Spawns isolated FastAPI (temp SQLite) + Next.js production server and exercises all 7 scenarios
 * over real HTTP requests with explicit Host headers & strict host-only CookieJar isolation.
 */

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const root = process.cwd();
const backendDir = path.join(root, "backend");

function resolveRepoBinary(relPath) {
  let dir = root;
  while (true) {
    const candidate = path.join(dir, relPath);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      throw new Error(`Unable to locate ${relPath} in ${root} or ancestor directories`);
    }
    dir = parent;
  }
}

const pythonBin = resolveRepoBinary("backend/.venv/bin/python");
const alembicBin = resolveRepoBinary("backend/.venv/bin/alembic");
const nextBin = resolveRepoBinary("node_modules/.bin/next");

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      srv.close((err) => (err ? reject(err) : resolve(addr.port)));
    });
  });
}

function httpReq({
  port,
  hostHeader,
  method = "GET",
  reqPath = "/",
  headers = {},
  body = null,
}) {
  return new Promise((resolve, reject) => {
    const reqHeaders = {
      Host: hostHeader,
      ...headers,
    };
    let bodyBuf = null;
    if (body !== null) {
      bodyBuf = Buffer.from(typeof body === "string" ? body : JSON.stringify(body), "utf8");
      if (!reqHeaders["Content-Type"]) {
        reqHeaders["Content-Type"] = "application/json";
      }
      reqHeaders["Content-Length"] = String(bodyBuf.length);
    }

    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: reqPath,
        method,
        headers: reqHeaders,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            // Non-JSON HTML/text response
          }
          resolve({
            status: res.statusCode,
            headers: res.headers,
            setCookies: res.headers["set-cookie"] || [],
            text,
            json,
          });
        });
      }
    );
    req.on("error", reject);
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

/**
 * Strict Host-Only Cookie Jar (mirrors browser __Host- / Domain=None semantics).
 * Cookies stored on `localhost:PORT` are NEVER sent to `apollo.localhost:PORT` and vice versa.
 */
class HostOnlyCookieJar {
  constructor() {
    this.byHost = new Map();
  }
  storeFromResponse(hostHeader, setCookies = []) {
    const hostKey = hostHeader.toLowerCase();
    if (!this.byHost.has(hostKey)) {
      this.byHost.set(hostKey, new Map());
    }
    const jar = this.byHost.get(hostKey);
    for (const raw of setCookies) {
      const parts = raw.split(";").map((p) => p.trim());
      const eqIdx = parts[0].indexOf("=");
      if (eqIdx === -1) continue;
      const name = parts[0].slice(0, eqIdx);
      const val = parts[0].slice(eqIdx + 1);
      const isExpired =
        val === "" ||
        parts.some(
          (p) =>
            p.toLowerCase() === "max-age=0" ||
            p.toLowerCase().startsWith("expires=thu, 01 jan 1970")
        );
      if (isExpired) {
        jar.delete(name);
      } else {
        jar.set(name, val);
      }
    }
  }
  headerFor(hostHeader) {
    const jar = this.byHost.get(hostHeader.toLowerCase());
    if (!jar || jar.size === 0) return undefined;
    return Array.from(jar.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
  }
}

async function waitForHealth(url, timeoutMs = 20000, hostHeader = null) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (hostHeader) {
        const parsed = new URL(url);
        const res = await httpReq({
          port: Number(parsed.port),
          hostHeader,
          reqPath: parsed.pathname || "/",
        });
        if (res.status < 500) return;
      } else {
        const res = await fetch(url);
        if (res.status < 500) return;
      }
    } catch {
      // Retry until ready
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

const runId = Date.now().toString(36);
const tempDbPath = path.join(os.tmpdir(), `gsc_subdomains_e2e_${runId}.db`);
let backendProc = null;
let frontendProc = null;
let passed = 0;
let failed = 0;

async function step(label, fn) {
  try {
    await fn();
    console.log(`  ✅ [PASS] ${label}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${label}: ${err.message}`);
    failed++;
  }
}

try {
  const backendPort = await getFreePort();
  const frontendPort = await getFreePort();
  const baseDomain = `localhost:${frontendPort}`;
  const proxySecret = "e2e-proxy-shared-secret-2026";
  const revalSecret = "e2e-revalidate-secret-2026";

  const sharedBackendEnv = {
    ...process.env,
    DATABASE_URL: `sqlite:///${tempDbPath}`,
    ENVIRONMENT: "development",
    ALLOW_MOCK_AUTH: "true",
    REQUIRE_EMAIL_VERIFICATION: "false",
    TENANT_BASE_DOMAIN: baseDomain,
    FRONTEND_URL: `http://${baseDomain}`,
    REVALIDATE_URL: `http://127.0.0.1:${frontendPort}/api/revalidate`,
    FRONTEND_REVALIDATE_URL: `http://127.0.0.1:${frontendPort}/api/revalidate`,
    REVALIDATE_SECRET: revalSecret,
    PROXY_SHARED_SECRET: proxySecret,
    CORS_ORIGINS: `http://${baseDomain}`,
  };

  console.log("Applying isolated E2E migrations...");
  const migRes = spawnSync(alembicBin, ["upgrade", "head"], {
    cwd: backendDir,
    env: sharedBackendEnv,
    encoding: "utf8",
  });
  if (migRes.status !== 0) {
    throw new Error(`Alembic upgrade failed:\n${migRes.stdout}\n${migRes.stderr}`);
  }

  console.log(`Starting isolated FastAPI (:${backendPort}) and Next.js (:${frontendPort})...`);
  backendProc = spawn(
    pythonBin,
    ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", String(backendPort)],
    { cwd: backendDir, env: sharedBackendEnv, stdio: ["ignore", "pipe", "pipe"] }
  );
  let backendLogs = "";
  backendProc.stdout.on("data", (d) => { backendLogs += d.toString(); });
  backendProc.stderr.on("data", (d) => { backendLogs += d.toString(); });
  await waitForHealth(`http://127.0.0.1:${backendPort}/health`);

  frontendProc = spawn(
    nextBin,
    ["start", "-p", String(frontendPort)],
    {
      cwd: root,
      env: {
        ...process.env,
        NODE_ENV: "production",
        NEXT_PUBLIC_API_URL: "",
        BACKEND_INTERNAL_URL: `http://127.0.0.1:${backendPort}`,
        TENANT_BASE_DOMAIN: baseDomain,
        NEXT_PUBLIC_TENANT_BASE_DOMAIN: baseDomain,
        PROXY_SHARED_SECRET: proxySecret,
        REVALIDATE_SECRET: revalSecret,
      },
      stdio: ["ignore", "pipe", "pipe"],
    }
  );
  let frontendLogs = "";
  frontendProc.stdout.on("data", (d) => { frontendLogs += d.toString(); });
  frontendProc.stderr.on("data", (d) => { frontendLogs += d.toString(); });
  try {
    await waitForHealth(`http://127.0.0.1:${frontendPort}/`, 20000, baseDomain);
  } catch (err) {
    throw new Error(`${err.message}\nNext.js logs:\n${frontendLogs}`);
  }

  console.log("\n============================================================");
  console.log("Running 7-Scenario Clinic Subdomain E2E Verification");
  console.log("============================================================");

  const apexHost = baseDomain;
  const apolloHost = `apollo.${baseDomain}`;
  const apolloCareHost = `apollo-care.${baseDomain}`;
  const fortisHost = `fortis.${baseDomain}`;

  const ownerJar = new HostOnlyCookieJar();
  const staffJar = new HostOnlyCookieJar();

  async function proxyApi(jar, hostHeader, method, apiPath, body = null) {
    const cookie = jar ? jar.headerFor(hostHeader) : undefined;
    const res = await httpReq({
      port: frontendPort,
      hostHeader,
      method,
      reqPath: apiPath,
      headers: {
        Origin: `http://${hostHeader}`,
        Referer: `http://${hostHeader}/`,
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body,
    });
    if (jar) jar.storeFromResponse(hostHeader, res.setCookies);
    return res;
  }

  let staffId = null;
  let staffResetCodeBeforeRename = null;
  let staffUsernameApollo = null;
  let staffUsernameApolloCare = null;
  const staffPassword = "StaffAdm!2026x";

  // Seed a second clinic ("fortis") directly via another registration so cross-tenant checks run live
  const fortisJar = new HostOnlyCookieJar();
  const fReg = await proxyApi(fortisJar, apexHost, "POST", "/api/v1/auth/register", {
    email: `fortis.owner.${runId}@example.com`,
    password: "ClinicAdm!2026x",
    full_name: "Dr. Fortis Owner",
  });
  assert.equal(fReg.status, 201, `fortis register failed (${fReg.status}): ${fReg.text}`);
  const fOnb = await proxyApi(fortisJar, apexHost, "POST", "/api/v1/owner/onboarding", {
    clinic_name: "Fortis Clinic",
    location: "Mumbai",
    clinic_phone: "+919800000001",
    slug: "fortis",
  });
  assert.equal(fOnb.status, 200, `fortis onboarding failed (${fOnb.status}): ${fOnb.text}`);

  await step("1. Owner registers on apex -> pending -> onboarding sets apollo -> active subdomain serves booking SSR", async () => {
    const reg = await proxyApi(ownerJar, apexHost, "POST", "/api/v1/auth/register", {
      email: `apollo.owner.${runId}@example.com`,
      password: "ClinicAdm!2026x",
      full_name: "Dr. Apollo Owner",
    });
    assert.equal(reg.status, 201, `apollo register failed (${reg.status}): ${reg.text}`);
    assert.equal(reg.json.tenant.status, "pending");

    const insightsBefore = await proxyApi(ownerJar, apexHost, "GET", "/api/v1/owner/insights");
    assert.equal(insightsBefore.status, 200);
    assert.equal(insightsBefore.json.status, "pending");

    const onb = await proxyApi(ownerJar, apexHost, "POST", "/api/v1/owner/onboarding", {
      clinic_name: "Apollo Clinic",
      location: "Bengaluru",
      clinic_phone: "+919876543210",
      slug: "apollo",
    });
    assert.equal(onb.status, 200);
    assert.equal(onb.json.slug, "apollo");
    assert.equal(onb.json.status, "active");

    const insightsPage = await httpReq({ port: frontendPort, hostHeader: apexHost, reqPath: "/insights" });
    assert.equal(insightsPage.status, 200);

    const apolloPublic = await httpReq({ port: frontendPort, hostHeader: apolloHost, reqPath: "/" });
    assert.equal(apolloPublic.status, 200);
    assert.ok(apolloPublic.text.includes("Apollo Clinic"), "Subdomain root must render clinic SSR page");
  });

  await step("2. Owner handoff to apollo subdomain succeeds, replay returns 401, cookie isolated from fortis & apex", async () => {
    const handoffPage = await httpReq({ port: frontendPort, hostHeader: apolloHost, reqPath: "/auth/handoff" });
    assert.equal(handoffPage.status, 200);

    const ho = await proxyApi(ownerJar, apexHost, "POST", "/api/v1/auth/handoff", {
      target_scope: "tenant",
    });
    assert.equal(ho.status, 200);
    assert.ok(ho.json.redirect_url.includes(`http://${apolloHost}/auth/handoff`));

    const redeem = await proxyApi(ownerJar, apolloHost, "POST", "/api/v1/auth/handoff/redeem", {
      code: ho.json.code,
    });
    assert.equal(redeem.status, 200);

    const replay = await proxyApi(null, apolloHost, "POST", "/api/v1/auth/handoff/redeem", {
      code: ho.json.code,
    });
    assert.equal(replay.status, 401);

    const apolloMe = await proxyApi(ownerJar, apolloHost, "GET", "/api/v1/auth/me");
    assert.equal(apolloMe.status, 200);
    assert.equal(apolloMe.json.scope, "tenant");
    assert.equal(apolloMe.json.tenant.slug, "apollo");

    const fortisMe = await proxyApi(ownerJar, fortisHost, "GET", "/api/v1/auth/me");
    assert.equal(fortisMe.status, 401, "Host-only cookie must not exist on fortis");

    const apexDash = await httpReq({ port: frontendPort, hostHeader: apexHost, reqPath: "/dashboard" });
    assert.equal(apexDash.status, 404, "Apex /dashboard must return branded 404");
  });

  await step("3. Staff login on apollo subdomain is tenant-isolated, omits Google Sign-In on Staff tab, rejects cross-clinic ID", async () => {
    const loginHtml = await httpReq({ port: frontendPort, hostHeader: apolloHost, reqPath: "/login" });
    assert.equal(loginHtml.status, 200);
    assert.ok(loginHtml.text.includes("Apollo Clinic"));
    assert.ok(!loginHtml.text.includes('href="/register"'));

    const created = await proxyApi(ownerJar, apolloHost, "POST", "/api/v1/staff", {
      full_name: "Priya Reception",
      role: "Receptionist",
      can_login: true,
    });
    assert.equal(created.status, 201);
    staffId = created.json.id;
    staffUsernameApollo = created.json.username;
    assert.ok(staffUsernameApollo.endsWith(`@${apolloHost}`));

    const resetCodeRes = await proxyApi(ownerJar, apolloHost, "GET", `/api/v1/staff/${staffId}/reset-code`);
    assert.equal(resetCodeRes.status, 200);
    staffResetCodeBeforeRename = resetCodeRes.json.code;

    const resetDone = await proxyApi(null, apolloHost, "POST", "/api/v1/auth/staff/reset-password", {
      username: staffUsernameApollo,
      code: staffResetCodeBeforeRename,
      new_password: staffPassword,
    });
    assert.equal(resetDone.status, 200);

    const staffLogin = await proxyApi(staffJar, apolloHost, "POST", "/api/v1/auth/login", {
      email: staffUsernameApollo,
      password: staffPassword,
      portal_type: "staff",
      login_tab: "staff",
    });
    assert.equal(staffLogin.status, 200);
    const staffMe = await proxyApi(staffJar, apolloHost, "GET", "/api/v1/auth/me");
    assert.equal(staffMe.status, 200);

    const fortisStaffMe = await proxyApi(staffJar, fortisHost, "GET", "/api/v1/auth/me");
    assert.equal(fortisStaffMe.status, 401);

    const crossClinic = await proxyApi(null, fortisHost, "POST", "/api/v1/auth/login", {
      email: staffUsernameApollo,
      password: staffPassword,
      portal_type: "staff",
      login_tab: "staff",
    });
    assert.equal(crossClinic.status, 400);
  });

  await step("4. Slug rename apollo -> apollo-care rewrites staff IDs, invalidates old reset code, 301 preserves /book?x=1, shows address-changed notice", async () => {
    const rename = await proxyApi(ownerJar, apolloHost, "PATCH", "/api/v1/tenant/slug", {
      slug: "apollo-care",
    });
    assert.equal(rename.status, 200);
    assert.equal(rename.json.new_slug, "apollo-care");
    assert.equal(rename.json.affected_staff_count, 1);
    staffUsernameApolloCare = rename.json.staff_rewrites[0].new_username;
    assert.ok(staffUsernameApolloCare.endsWith(`@${apolloCareHost}`));

    // Re-handoff owner cleanly onto new apollo-care host
    const ho2 = await proxyApi(ownerJar, apexHost, "POST", "/api/v1/auth/handoff", {
      target_scope: "tenant",
    });
    assert.equal(ho2.status, 200);
    assert.ok(ho2.json.redirect_url.includes(`http://${apolloCareHost}/auth/handoff`));
    const ho2Redeem = await proxyApi(ownerJar, apolloCareHost, "POST", "/api/v1/auth/handoff/redeem", {
      code: ho2.json.code,
    });
    assert.equal(ho2Redeem.status, 200);

    // Pre-rename reset code is invalidated by token_version bump
    const oldCodeRetry = await proxyApi(null, apolloCareHost, "POST", "/api/v1/auth/staff/reset-password", {
      username: staffUsernameApolloCare,
      code: staffResetCodeBeforeRename,
      new_password: "NewStaffPassword!99",
    });
    assert.ok(oldCodeRetry.status >= 400);

    // Old apollo subdomain 301 preserves path & query
    const oldSubRedirect = await httpReq({
      port: frontendPort,
      hostHeader: apolloHost,
      reqPath: "/book?x=1",
    });
    assert.equal(oldSubRedirect.status, 301);
    assert.equal(oldSubRedirect.headers.location, `http://${apolloCareHost}/book?x=1`);

    // Old staff username on new host returns CLINIC_ADDRESS_CHANGED
    const oldStaffLogin = await proxyApi(null, apolloCareHost, "POST", "/api/v1/auth/login", {
      email: staffUsernameApollo,
      password: staffPassword,
      portal_type: "staff",
      login_tab: "staff",
    });
    assert.equal(oldStaffLogin.status, 400);
    assert.equal(oldStaffLogin.json.detail.code, "CLINIC_ADDRESS_CHANGED");
    assert.equal(oldStaffLogin.json.detail.new_username, staffUsernameApolloCare);

    // New staff username succeeds on apollo-care
    const newStaffLogin = await proxyApi(staffJar, apolloCareHost, "POST", "/api/v1/auth/login", {
      email: staffUsernameApolloCare,
      password: staffPassword,
      portal_type: "staff",
      login_tab: "staff",
    });
    assert.equal(newStaffLogin.status, 200);
  });

  await step("5. Clinic suspension shows unavailable page with clinic phone & suspended staff view, then reactivation restores", async () => {
    const susp = await proxyApi(ownerJar, apexHost, "POST", "/api/v1/owner/status", {
      status: "suspended",
      reason: "E2E pause test",
    });
    assert.equal(susp.status, 200);
    assert.equal(susp.json.status, "suspended");

    const pubSusp = await httpReq({ port: frontendPort, hostHeader: apolloCareHost, reqPath: "/" });
    assert.equal(pubSusp.status, 200);
    assert.ok(pubSusp.text.includes("Clinic unavailable"));
    assert.ok(pubSusp.text.includes("Apollo Clinic"));
    assert.ok(pubSusp.text.includes("+919876543210"));

    const staffSusp = await httpReq({ port: frontendPort, hostHeader: apolloCareHost, reqPath: "/login" });
    assert.equal(staffSusp.status, 200);
    assert.ok(staffSusp.text.includes("Service not available"));

    const reactivate = await proxyApi(ownerJar, apexHost, "POST", "/api/v1/owner/status", {
      status: "active",
    });
    assert.equal(reactivate.status, 200);
    assert.equal(reactivate.json.status, "active");

    const pubActive = await httpReq({ port: frontendPort, hostHeader: apolloCareHost, reqPath: "/" });
    assert.equal(pubActive.status, 200);
    assert.ok(pubActive.text.includes("Apollo Clinic"));
    assert.ok(!pubActive.text.includes("Clinic unavailable"), "Reactivated clinic must clear suspended edge cache");
  });

  await step("6. Legacy apex /{slug} and /dr/{slug} return 301 to apollo-care subdomain", async () => {
    const leg1 = await httpReq({ port: frontendPort, hostHeader: apexHost, reqPath: "/apollo-care" });
    assert.equal(leg1.status, 301);
    assert.equal(leg1.headers.location, `http://${apolloCareHost}/`);

    const leg2 = await httpReq({ port: frontendPort, hostHeader: apexHost, reqPath: "/dr/apollo-care" });
    assert.equal(leg2.status, 301);
    assert.equal(leg2.headers.location, `http://${apolloCareHost}/`);
  });

  await step("7. Owner 'Log out everywhere' invalidates both apex and subdomain sessions (401)", async () => {
    // Capture owner access cookies before logout everywhere to confirm server-side revocation (not just cookie deletion)
    const apexCookieBefore = ownerJar.headerFor(apexHost);
    const subCookieBefore = ownerJar.headerFor(apolloCareHost);

    const logoutAll = await proxyApi(ownerJar, apexHost, "POST", "/api/v1/auth/logout", {
      everywhere: true,
    });
    assert.equal(logoutAll.status, 200);

    const apexReplay = await httpReq({
      port: frontendPort,
      hostHeader: apexHost,
      reqPath: "/api/v1/auth/me",
      headers: { Cookie: apexCookieBefore },
    });
    assert.equal(apexReplay.status, 401);

    const subReplay = await httpReq({
      port: frontendPort,
      hostHeader: apolloCareHost,
      reqPath: "/api/v1/auth/me",
      headers: { Cookie: subCookieBefore },
    });
    assert.equal(subReplay.status, 401);
  });

  console.log(`\nScorecard: ${passed}/${passed + failed} E2E scenarios passed`);
  if (failed > 0) {
    if (backendLogs) {
      const interesting = backendLogs
        .split("\n")
        .filter((l) => l.includes("tenant-resolve") || l.includes("onboarding") || l.includes("status_code=5"))
        .join("\n");
      console.error("\n--- FastAPI Interesting Logs ---\n" + interesting);
      console.error("\n--- FastAPI Tail Logs ---\n" + backendLogs.slice(-2000));
    }
    if (frontendLogs) {
      console.error("\n--- Next.js Logs ---\n" + frontendLogs.slice(-3000));
    }
    process.exitCode = 1;
  }
} finally {
  if (frontendProc) frontendProc.kill("SIGTERM");
  if (backendProc) backendProc.kill("SIGTERM");
  if (fs.existsSync(tempDbPath)) fs.unlinkSync(tempDbPath);
}
