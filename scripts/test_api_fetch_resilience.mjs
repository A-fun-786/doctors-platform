import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import ts from "typescript";

const root = process.cwd();
const apiTsSource = fs.readFileSync(path.join(root, "lib/api.ts"), "utf8");

function loadApiModule(mockGlobals = {}) {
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

  const prevWindow = globalThis.window;
  const prevBroadcast = globalThis.BroadcastChannel;
  const prevCustomEvent = globalThis.CustomEvent;
  const { navigator: mockNavigator, ...restGlobals } = mockGlobals;

  Object.assign(globalThis, restGlobals);
  try {
    const fn = new Function("exports", "require", "module", "navigator", outputText);
    fn(mod.exports, sandboxRequire, mod, mockNavigator ?? globalThis.navigator);
    return mod.exports;
  } finally {
    globalThis.window = prevWindow;
    globalThis.BroadcastChannel = prevBroadcast;
    globalThis.CustomEvent = prevCustomEvent;
  }
}

const api = loadApiModule();

async function runTests() {
  const originalFetch = globalThis.fetch;
  let passed = 0;
  let total = 0;

  async function testCase(name, fn) {
    total++;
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

    await testCase("Concurrent 401s trigger single-flight POST /api/v1/auth/refresh and replay requests", async () => {
      let refreshCalls = 0;
      let endpointCalls = 0;
      let refreshed = false;

      globalThis.fetch = async (url, init) => {
        assert.equal(init.credentials, "include", "apiFetch and refresh must send credentials: include");
        if (String(url).endsWith("/api/v1/auth/refresh")) {
          refreshCalls++;
          assert.equal(init.headers["X-Requested-With"], "XMLHttpRequest");
          await new Promise((r) => setTimeout(r, 20));
          refreshed = true;
          return new Response(JSON.stringify({ refreshed: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        endpointCalls++;
        if (!refreshed) {
          return new Response(JSON.stringify({ detail: "Access token expired" }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ ok: true, url: String(url) }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      };

      const [resA, resB, resC] = await Promise.all([
        api.apiFetch("/api/v1/auth/me", { method: "GET", requireAuth: true }),
        api.apiFetch("/api/v1/doctor/profile", { method: "GET", requireAuth: true }),
        api.apiFetch("/api/v1/doctor/appointments", { method: "GET", requireAuth: true }),
      ]);

      assert.equal(refreshCalls, 1, "Concurrent 401s must share one single-flight refresh call");
      assert.equal(endpointCalls, 6, "Each of 3 requests should execute once before refresh and once after");
      assert.equal(resA.ok, true);
      assert.equal(resB.ok, true);
      assert.equal(resC.ok, true);
    });

    await testCase("Failed refresh on 401 throws Session expired without infinite refresh loop", async () => {
      let refreshCalls = 0;
      globalThis.fetch = async (url) => {
        if (String(url).endsWith("/api/v1/auth/refresh")) {
          refreshCalls++;
          return new Response(JSON.stringify({ detail: "Refresh token revoked" }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ detail: "Unauthorized" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        });
      };

      await assert.rejects(
        () => api.apiFetch("/api/v1/auth/me", { method: "GET", requireAuth: true }),
        /Session expired\. Please log in again\./
      );
      assert.equal(refreshCalls, 1);
    });

    await testCase("Login 401 does NOT call /api/v1/auth/refresh", async () => {
      let refreshCalls = 0;
      globalThis.fetch = async (url) => {
        if (String(url).endsWith("/api/v1/auth/refresh")) {
          refreshCalls++;
        }
        return new Response(JSON.stringify({ detail: "Invalid credentials" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        });
      };

      await assert.rejects(
        () =>
          api.apiFetch("/api/v1/auth/login", {
            method: "POST",
            requireAuth: false,
            body: { email: "a@b.com", password: "bad" },
          }),
        (err) => err instanceof api.ApiError && err.status === 401
      );
      assert.equal(refreshCalls, 0);
    });

    await testCase("P5-QA-001: Cross-tab concurrent 401s serialize via Web Locks + BroadcastChannel without replaying RT1", async () => {
      const channelPeers = new Set();
      class SharedBroadcastChannel {
        constructor(name) {
          this.name = name;
          this.onmessage = null;
          this.closed = false;
          channelPeers.add(this);
        }
        postMessage(data) {
          for (const peer of channelPeers) {
            if (peer !== this && !peer.closed && peer.name === this.name && typeof peer.onmessage === "function") {
              peer.onmessage({ data });
            }
          }
        }
        close() {
          this.closed = true;
          channelPeers.delete(this);
        }
      }

      let lockChain = Promise.resolve();
      const sharedNavigator = {
        locks: {
          request(_name, cb) {
            const next = lockChain.then(() => cb());
            lockChain = next.catch(() => {});
            return next;
          },
        },
      };
      const sharedWindow = {
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent() {
          return true;
        },
      };
      class SharedCustomEvent {
        constructor(type) {
          this.type = type;
        }
      }

      const prevWindow = globalThis.window;
      const prevBroadcast = globalThis.BroadcastChannel;
      const prevCustomEvent = globalThis.CustomEvent;

      globalThis.window = sharedWindow;
      globalThis.BroadcastChannel = SharedBroadcastChannel;
      globalThis.CustomEvent = SharedCustomEvent;

      try {
        const tabA = loadApiModule({
          window: sharedWindow,
          BroadcastChannel: SharedBroadcastChannel,
          navigator: sharedNavigator,
          CustomEvent: SharedCustomEvent,
        });
        const tabB = loadApiModule({
          window: sharedWindow,
          BroadcastChannel: SharedBroadcastChannel,
          navigator: sharedNavigator,
          CustomEvent: SharedCustomEvent,
        });

        let activeAccess = "AT1";
        let activeRefresh = "RT1";
        let familyRevoked = false;
        let refreshCalls = 0;
        let replayDetected = false;

        globalThis.fetch = async (url) => {
          const urlStr = String(url);
          if (urlStr.endsWith("/api/v1/auth/refresh")) {
            refreshCalls++;
            const sentRefresh = activeRefresh;
            await new Promise((r) => setTimeout(r, 20));
            if (familyRevoked || sentRefresh !== "RT1") {
              replayDetected = true;
              familyRevoked = true;
              return new Response(JSON.stringify({ detail: "Replay detected" }), {
                status: 401,
                headers: { "Content-Type": "application/json" },
              });
            }
            activeAccess = "AT2";
            activeRefresh = "RT2";
            return new Response(JSON.stringify({ refreshed: true }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            });
          }

          if (activeAccess !== "AT2") {
            return new Response(JSON.stringify({ detail: "Expired" }), {
              status: 401,
              headers: { "Content-Type": "application/json" },
            });
          }
          return new Response(JSON.stringify({ ok: true, url: urlStr }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        };

        const [resA, resB] = await Promise.all([
          tabA.apiFetch("/api/v1/auth/me", { method: "GET", requireAuth: true }),
          tabB.apiFetch("/api/v1/doctor/profile", { method: "GET", requireAuth: true }),
        ]);

        assert.equal(replayDetected, false, "Cross-tab concurrent 401 must never trigger refresh replay");
        assert.equal(refreshCalls, 1, "Only one tab may call POST /api/v1/auth/refresh");
        assert.equal(resA.ok, true);
        assert.equal(resB.ok, true);
      } finally {
        for (const ch of channelPeers) ch.close();
        globalThis.window = prevWindow;
        globalThis.BroadcastChannel = prevBroadcast;
        globalThis.CustomEvent = prevCustomEvent;
      }
    });

    await testCase("Same-millisecond sequential 401 after refresh still invokes /api/v1/auth/refresh", async () => {
      const prevDateNow = Date.now;
      Date.now = () => 1765282900123;
      let refreshCalls = 0;
      let allowRefresh = true;
      let accessValid = false;

      try {
        globalThis.fetch = async (url) => {
          if (String(url).endsWith("/api/v1/auth/refresh")) {
            refreshCalls++;
            if (allowRefresh) {
              accessValid = true;
              return new Response(JSON.stringify({ refreshed: true }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
              });
            }
            return new Response(JSON.stringify({ detail: "Refresh token revoked" }), {
              status: 401,
              headers: { "Content-Type": "application/json" },
            });
          }
          if (accessValid) {
            return new Response(JSON.stringify({ ok: true }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            });
          }
          return new Response(JSON.stringify({ detail: "Unauthorized" }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          });
        };

        const okRes = await api.apiFetch("/api/v1/auth/me", { method: "GET", requireAuth: true });
        assert.equal(okRes.ok, true);
        assert.equal(refreshCalls, 1);

        // Immediately start a new request in the exact same millisecond with revoked session
        accessValid = false;
        allowRefresh = false;
        await assert.rejects(
          () => api.apiFetch("/api/v1/auth/me", { method: "GET", requireAuth: true }),
          /Session expired\. Please log in again\./
        );
        assert.equal(refreshCalls, 2, "Subsequent 401 in same 1ms tick must still attempt /auth/refresh");
      } finally {
        Date.now = prevDateNow;
      }
    });

    await testCase("Same-tab async BroadcastChannel delivery does not suppress subsequent refresh", async () => {
      const channelPeers = new Set();
      class AsyncSameTabBroadcastChannel {
        constructor(name) {
          this.name = name;
          this.onmessage = null;
          this.closed = false;
          channelPeers.add(this);
        }
        postMessage(data) {
          for (const peer of channelPeers) {
            if (peer !== this && !peer.closed && peer.name === this.name && typeof peer.onmessage === "function") {
              setTimeout(() => {
                if (!peer.closed && typeof peer.onmessage === "function") {
                  peer.onmessage({ data });
                }
              }, 0);
            }
          }
        }
        close() {
          this.closed = true;
          channelPeers.delete(this);
        }
      }

      const prevDateNow = Date.now;
      const prevWindow = globalThis.window;
      const prevBroadcast = globalThis.BroadcastChannel;
      const prevCustomEvent = globalThis.CustomEvent;
      Date.now = () => 1765282900456;
      const mockWindow = {
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent() {
          return true;
        },
      };
      class MockCustomEvent {
        constructor(type) {
          this.type = type;
        }
      }

      globalThis.window = mockWindow;
      globalThis.BroadcastChannel = AsyncSameTabBroadcastChannel;
      globalThis.CustomEvent = MockCustomEvent;

      try {
        const sameTabApi = loadApiModule({
          window: mockWindow,
          BroadcastChannel: AsyncSameTabBroadcastChannel,
          CustomEvent: MockCustomEvent,
        });

        let refreshCalls = 0;
        let accessValid = false;
        let allowRefresh = true;

        globalThis.fetch = async (url) => {
          if (String(url).endsWith("/api/v1/auth/refresh")) {
            refreshCalls++;
            if (allowRefresh) {
              accessValid = true;
              return new Response(JSON.stringify({ refreshed: true }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
              });
            }
            return new Response(JSON.stringify({ detail: "Refresh token revoked" }), {
              status: 401,
              headers: { "Content-Type": "application/json" },
            });
          }
          if (accessValid) {
            return new Response(JSON.stringify({ ok: true }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            });
          }
          return new Response(JSON.stringify({ detail: "Unauthorized" }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          });
        };

        const firstRes = await sameTabApi.apiFetch("/api/v1/auth/me", { method: "GET", requireAuth: true });
        assert.equal(firstRes.ok, true);
        assert.equal(refreshCalls, 1);

        // Start next request immediately before async BroadcastChannel macrotask flushes
        accessValid = false;
        allowRefresh = false;
        await assert.rejects(
          () => sameTabApi.apiFetch("/api/v1/auth/me", { method: "GET", requireAuth: true }),
          /Session expired\. Please log in again\./
        );
        assert.equal(refreshCalls, 2, "Same-tab async BroadcastChannel message must not skip refresh");
      } finally {
        for (const ch of channelPeers) ch.close();
        Date.now = prevDateNow;
        globalThis.window = prevWindow;
        globalThis.BroadcastChannel = prevBroadcast;
        globalThis.CustomEvent = prevCustomEvent;
      }
    });

    await testCase("200 OK with empty response body returns undefined safely", async () => {
      globalThis.fetch = async () => new Response("", { status: 200 });
      const res = await api.apiFetch("/api/v1/health", { method: "GET" });
      assert.equal(res, undefined);
    });

    await testCase("HandoffRedeemView uses handoffPromiseRef for StrictMode safety", async () => {
      const src = fs.readFileSync(path.join(root, "components/auth/HandoffRedeemView.tsx"), "utf8");
      assert.ok(src.includes("handoffPromiseRef"), "HandoffRedeemView must use handoffPromiseRef");
      assert.ok(!src.includes("startedRef"), "HandoffRedeemView must not use StrictMode-breaking startedRef");
    });

    await testCase("useCalendarData guards stale fetches and fetches month range in month view", async () => {
      const src = fs.readFileSync(
        path.join(root, "components/dashboard/calendar/hooks/useCalendarData.ts"),
        "utf8"
      );
      assert.ok(src.includes("fetchSeqRef"), "useCalendarData must guard out-of-order responses with fetchSeqRef");
      assert.ok(src.includes('viewMode === "month"'), "useCalendarData must fetch full month range in month view");
      assert.ok(src.includes("toastTimerRef"), "useCalendarData must clean up toast timers");
    });

    await testCase("Dashboard page guards ?tab=staff when can_manage_staff is false", async () => {
      const src = fs.readFileSync(path.join(root, "app/dashboard/page.tsx"), "utf8");
      assert.ok(
        src.includes('activeTab === "staff" && doctor.can_manage_staff === false'),
        "Dashboard page must redirect unauthorized ?tab=staff"
      );
      assert.ok(
        src.includes('activeTab === "staff" && doctor.can_manage_staff !== false'),
        "Dashboard page must not mount StaffTab when can_manage_staff is false"
      );
    });
  } finally {
    globalThis.fetch = originalFetch;
  }

  console.log(`Scorecard: ${passed}/${total} checks passed`);
}

runTests();
