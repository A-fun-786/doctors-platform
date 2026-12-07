import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import vm from "node:vm";
import ts from "typescript";

const root = process.cwd();
const apiTsSource = fs.readFileSync(path.join(root, "lib/api.ts"), "utf8");

function loadApiModule() {
  const { outputText } = ts.transpileModule(apiTsSource, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });

  const mod = { exports: {} };
  const fakeLogger = {
    api: () => {},
    warn: () => {},
    error: () => {},
    info: () => {},
    debug: () => {},
    getSessionId: () => "test-session",
  };
  const fakeBrand = {
    BRAND_CONFIG: {
      storage: { authTokenKey: "test_auth_token", legacyAuthTokenKey: "doctor_token" },
      assets: { emblem: "/emblem.png", logo: "/logo.png" },
    },
  };

  const sandboxRequire = (id) => {
    if (id === "./logger") return { logger: fakeLogger };
    if (id === "@/config/brand.config") return fakeBrand;
    throw new Error(`Unexpected import in test sandbox: ${id}`);
  };

  const fn = new Function("exports", "require", "module", outputText);
  fn(mod.exports, sandboxRequire, mod);
  return mod.exports;
}

const api = loadApiModule();

async function runTests() {
  const originalFetch = globalThis.fetch;
  let passed = 0;

  async function testCase(name, fn) {
    try {
      await fn();
      console.log(`  [PASS] ${name}`);
      passed++;
    } catch (err) {
      console.error(`  [FAIL] ${name}: ${err.message}`);
      process.exitCode = 1;
    }
  }

  console.log("============================================================");
  console.log("Frontend apiFetch Timeout & Retry Resilience Verification");
  console.log("============================================================");

  try {
    await testCase("GET retries transient 503 responses and succeeds", async () => {
      let calls = 0;
      globalThis.fetch = async (_url, init) => {
        calls++;
        assert.ok(init.signal instanceof AbortSignal, "fetch must receive an AbortSignal");
        if (calls < 3) {
          return new Response(JSON.stringify({ detail: "Upstream unavailable" }), {
            status: 503,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      };

      const res = await api.apiFetch("/api/v1/health", {
        method: "GET",
        retryDelayMs: 5,
      });
      assert.deepEqual(res, { ok: true });
      assert.equal(calls, 3);
    });

    await testCase("POST does NOT retry on 503 (non-idempotent safety)", async () => {
      let calls = 0;
      globalThis.fetch = async () => {
        calls++;
        return new Response(JSON.stringify({ detail: "Service unavailable" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        });
      };

      await assert.rejects(
        () =>
          api.apiFetch("/api/v1/doctor/appointments", {
            method: "POST",
            body: { patient_name: "Test" },
            retryDelayMs: 5,
          }),
        (err) => err instanceof api.ApiError && err.status === 503
      );
      assert.equal(calls, 1);
    });

    await testCase("Request aborts on timeoutMs and throws clear timeout error", async () => {
      globalThis.fetch = (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () => {
            reject(new DOMException("The operation was aborted.", "AbortError"));
          });
        });

      await assert.rejects(
        () =>
          api.apiFetch("/api/v1/health", {
            method: "GET",
            timeoutMs: 25,
            retries: 0,
          }),
        /Request timed out/
      );
    });
  } finally {
    globalThis.fetch = originalFetch;
  }

  console.log(`Scorecard: ${passed}/3 checks passed`);
}

runTests();
