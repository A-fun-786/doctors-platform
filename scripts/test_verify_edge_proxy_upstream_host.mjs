#!/usr/bin/env node
/**
 * Integration tests for `scripts/verify_edge_proxy_upstream_host.mjs` against
 * local HTTP fixtures simulating healthy Edge->Railway->FastAPI routing as well
 * as Railway `404 Application not found` upstream Host rejections, Edge block
 * regressions, Vary: Host omissions, CLI validation, and timeouts.
 */

import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";

const SCRIPT_PATH = path.resolve(process.cwd(), "scripts/verify_edge_proxy_upstream_host.mjs");

let passed = 0;
let failed = 0;

async function testCase(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL: ${name}`);
    console.error(err instanceof Error ? err.stack || err.message : String(err));
  }
}

function runCli(args, envOverrides = {}, { isolateEnv = true } = {}) {
  const cleanEnv = { ...process.env };
  if (isolateEnv) {
    for (const key of [
      "VERIFY_APEX_URL",
      "VERIFY_TENANT_URL",
      "VERIFY_VERCEL_BYPASS_SECRET",
      "VERCEL_AUTOMATION_BYPASS_SECRET",
      "VERIFY_TIMEOUT_MS",
    ]) {
      delete cleanEnv[key];
    }
  }
  for (const [k, v] of Object.entries(envOverrides)) {
    if (v === undefined || v === null) delete cleanEnv[k];
    else cleanEnv[k] = String(v);
  }
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT_PATH, ...args], {
      env: cleanEnv,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`Child CLI timed out after 15000ms\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    }, 15000);
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ status: code, stdout, stderr });
    });
  });
}

async function withMockServers(handler, fn) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    return await fn(baseUrl);
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
}

await testCase("CLI exits non-zero with usage guidance when target URLs are missing", async () => {
  const res = await runCli([]);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /Missing required --apex-url/);
  assert.match(res.stderr, /Usage: node scripts\/verify_edge_proxy_upstream_host\.mjs/);
});

await testCase("CLI validates --help, unknown flags, invalid URLs, and invalid timeout", async () => {
  const helpRes = await runCli(["--help"]);
  assert.equal(helpRes.status, 0);
  assert.match(helpRes.stdout, /--apex-url/);

  const unknownRes = await runCli(["--apex-url", "https://example.com", "--bogus"]);
  assert.equal(unknownRes.status, 2);
  assert.match(unknownRes.stderr, /Unknown argument/);

  const badUrlRes = await runCli(["--apex-url", "ftp://example.com"]);
  assert.equal(badUrlRes.status, 2);
  assert.match(badUrlRes.stderr, /Unsupported protocol/);

  const pathUrlRes = await runCli(["--apex-url", "https://example.com/portal"]);
  assert.equal(pathUrlRes.status, 2);
  assert.match(pathUrlRes.stderr, /must be an origin URL/);

  const badTimeoutRes = await runCli(["--apex-url", "https://example.com", "--timeout-ms", "0"]);
  assert.equal(badTimeoutRes.status, 2);
  assert.match(badTimeoutRes.stderr, /Invalid --timeout-ms/);
});

await testCase("Healthy mock Edge + FastAPI fixture passes all 7 apex + tenant checks and sends bypass header without leaking secret", async () => {
  const seenRequests = [];
  const bypassSecret = "super-secret-bypass-token-123";

  await withMockServers((req, res) => {
    seenRequests.push({
      url: req.url,
      bypass: req.headers["x-vercel-protection-bypass"],
      host: req.headers.host,
    });
    const host = req.headers.host || "";
    const isTenant = host.startsWith("localhost:");

    if (req.url === "/api/v1/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          status: "healthy",
          service: "doctor-platform-api",
          environment: "staging",
        })
      );
      return;
    }
    if (req.url === "/api/v1/public/tenant-branding" && isTenant) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          slug: "apollo",
          status: "active",
          clinic_name: "Apollo Clinic",
        })
      );
      return;
    }
    if (req.url === "/api/v1/internal/tenant-resolve") {
      res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<html><body>Not Found</body></html>");
      return;
    }
    if (req.url === "/") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        Vary: "RSC, Host",
      });
      res.end("<html><body>OK</body></html>");
      return;
    }
    res.writeHead(404);
    res.end("Unexpected route");
  }, async (apexBaseUrl) => {
    const port = new URL(apexBaseUrl).port;
    const tenantBaseUrl = `http://localhost:${port}`;
    const res = await runCli([
      "--apex-url",
      apexBaseUrl,
      "--tenant-url",
      tenantBaseUrl,
      "--vercel-bypass-secret",
      bypassSecret,
    ]);
    assert.equal(res.status, 0, `Expected exit 0, got ${res.status}:\n${res.stdout}\n${res.stderr}`);
    assert.match(res.stdout, /Scorecard: 7\/7 checks passed/);
    assert.equal(seenRequests.length, 7);
    for (const r of seenRequests) {
      assert.equal(r.bypass, bypassSecret);
    }
    assert.equal(res.stdout.includes(bypassSecret), false, "Secret must not appear in stdout");
    assert.equal(res.stderr.includes(bypassSecret), false, "Secret must not appear in stderr");
  });
});

await testCase("Env-var configuration works cleanly for VERIFY_APEX_URL and VERIFY_TENANT_URL", async () => {
  await withMockServers((req, res) => {
    if (req.url === "/api/v1/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "healthy", service: "doctor-platform-api" }));
      return;
    }
    if (req.url === "/api/v1/internal/tenant-resolve") {
      res.writeHead(404, { "Content-Type": "text/html" });
      res.end("Not found");
      return;
    }
    if (req.url === "/") {
      res.writeHead(200, { "Content-Type": "text/html", Vary: "Host" });
      res.end("<html></html>");
      return;
    }
    res.writeHead(404);
    res.end();
  }, async (apexBaseUrl) => {
    const res = await runCli([], { VERIFY_APEX_URL: apexBaseUrl });
    assert.equal(res.status, 0, res.stderr || res.stdout);
    assert.match(res.stdout, /Scorecard: 3\/3 checks passed/);
  });
});

await testCase("Railway 404 Application not found on subdomain /api/v1/health fails loudly", async () => {
  await withMockServers((req, res) => {
    const isTenant = (req.headers.host || "").startsWith("localhost:");
    if (req.url === "/api/v1/health" && isTenant) {
      res.writeHead(404, {
        "Content-Type": "application/json",
        "x-railway-fallback": "true",
      });
      res.end(
        JSON.stringify({
          status: "error",
          code: 404,
          message: "Application not found",
        })
      );
      return;
    }
    if (req.url === "/api/v1/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "healthy", service: "doctor-platform-api" }));
      return;
    }
    if (req.url === "/api/v1/public/tenant-branding") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ slug: "apollo", status: "active", clinic_name: "Apollo" }));
      return;
    }
    if (req.url === "/api/v1/internal/tenant-resolve") {
      res.writeHead(404, { "Content-Type": "text/html" });
      res.end("Edge blocked");
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html", Vary: "Host" });
    res.end("<html></html>");
  }, async (apexBaseUrl) => {
    const port = new URL(apexBaseUrl).port;
    const res = await runCli([
      "--apex-url",
      apexBaseUrl,
      "--tenant-url",
      `http://localhost:${port}`,
    ]);
    assert.equal(res.status, 1);
    assert.match(res.stdout, /\[FAIL\] tenant_health .*Suspected Railway upstream Host routing failure/);
    assert.match(res.stdout, /Scorecard: 6\/7 checks passed/);
  });
});

await testCase("Railway fallback 404 on /api/v1/internal/tenant-resolve is rejected (does not false-pass as Edge block)", async () => {
  await withMockServers((req, res) => {
    if (req.url === "/api/v1/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "healthy", service: "doctor-platform-api" }));
      return;
    }
    if (req.url === "/api/v1/internal/tenant-resolve") {
      res.writeHead(404, { "Content-Type": "text/plain", "x-railway-fallback": "true" });
      res.end("Application not found");
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html", Vary: "Host" });
    res.end("<html></html>");
  }, async (apexBaseUrl) => {
    const res = await runCli(["--apex-url", apexBaseUrl]);
    assert.equal(res.status, 1);
    assert.match(res.stdout, /\[FAIL\] apex_internal_blocked .*Received Railway upstream fallback/);
  });
});

await testCase("Missing Vary: Host on GET / fails verification", async () => {
  await withMockServers((req, res) => {
    if (req.url === "/api/v1/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "healthy", service: "doctor-platform-api" }));
      return;
    }
    if (req.url === "/api/v1/internal/tenant-resolve") {
      res.writeHead(404, { "Content-Type": "text/html" });
      res.end("Blocked");
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end("<html></html>");
  }, async (apexBaseUrl) => {
    const res = await runCli(["--apex-url", apexBaseUrl]);
    assert.equal(res.status, 1);
    assert.match(res.stdout, /\[FAIL\] apex_root_html .*Expected Vary header to include "Host"/);
  });
});

await testCase("Request timeout aborts hanging endpoint cleanly", async () => {
  const sockets = new Set();
  await withMockServers((req, res) => {
    sockets.add(res.socket);
    // Intentionally hang on /api/v1/health
    if (req.url !== "/api/v1/health") {
      if (req.url === "/api/v1/internal/tenant-resolve") {
        res.writeHead(404, { "Content-Type": "text/html" });
        res.end("Blocked");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html", Vary: "Host" });
      res.end("<html></html>");
    }
  }, async (apexBaseUrl) => {
    try {
      const res = await runCli(["--apex-url", apexBaseUrl, "--timeout-ms", "100"]);
      assert.equal(res.status, 1);
      assert.match(res.stdout, /\[FAIL\] apex_health .*timed out after 100ms/);
    } finally {
      for (const s of sockets) {
        s?.destroy();
      }
    }
  });
});

console.log(`\nScorecard: ${passed}/${passed + failed} checks passed`);
if (failed > 0) process.exit(1);
