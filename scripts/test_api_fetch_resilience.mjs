import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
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

    await testCase("Caller AbortSignal aborts without retrying or misreporting timeout", async () => {
      let calls = 0;
      const callerController = new AbortController();

      globalThis.fetch = (_url, init) =>
        new Promise((_resolve, reject) => {
          calls++;
          init.signal.addEventListener("abort", () => {
            reject(new DOMException("Caller cancelled", "AbortError"));
          });
        });

      setTimeout(() => callerController.abort(), 15);

      await assert.rejects(
        () =>
          api.apiFetch("/api/v1/health", {
            method: "GET",
            signal: callerController.signal,
            timeoutMs: 5000,
            retries: 2,
            retryDelayMs: 5,
          }),
        (err) => err.name === "AbortError" && !/Request timed out/.test(err.message)
      );
      assert.equal(calls, 1);
    });

    await testCase("GET retries transient network errors and succeeds", async () => {
      let calls = 0;
      globalThis.fetch = async () => {
        calls++;
        if (calls === 1) {
          throw new TypeError("fetch failed");
        }
        return new Response(JSON.stringify({ recovered: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      };

      const res = await api.apiFetch("/api/v1/health", {
        method: "GET",
        retryDelayMs: 0,
      });
      assert.deepEqual(res, { recovered: true });
      assert.equal(calls, 2);
    });

    await testCase("GET exhausting retries on 503 throws ApiError(503)", async () => {
      let calls = 0;
      globalThis.fetch = async () => {
        calls++;
        return new Response(JSON.stringify({ detail: "Still unavailable" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        });
      };

      await assert.rejects(
        () =>
          api.apiFetch("/api/v1/health", {
            method: "GET",
            retries: 2,
            retryDelayMs: 0,
          }),
        (err) => err instanceof api.ApiError && err.status === 503
      );
      assert.equal(calls, 3);
    });

    await testCase("Caller AbortSignal cancels immediately during retry backoff", async () => {
      let calls = 0;
      const callerController = new AbortController();

      globalThis.fetch = async () => {
        calls++;
        setTimeout(() => callerController.abort(), 15);
        return new Response(JSON.stringify({ detail: "Upstream unavailable" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        });
      };

      const started = performance.now();
      await assert.rejects(
        () =>
          api.apiFetch("/api/v1/health", {
            method: "GET",
            signal: callerController.signal,
            retries: 2,
            retryDelayMs: 2000,
          }),
        (err) => err.name === "AbortError"
      );
      const elapsed = performance.now() - started;
      assert.equal(calls, 1);
      assert.ok(elapsed < 500, `Expected immediate backoff abort, took ${elapsed}ms`);
    });
  } finally {
    globalThis.fetch = originalFetch;
  }

  console.log(`Scorecard: ${passed}/7 checks passed`);
}

runTests();
