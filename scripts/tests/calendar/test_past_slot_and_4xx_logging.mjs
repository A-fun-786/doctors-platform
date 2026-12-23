#!/usr/bin/env node

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..", "..", "..");

let total = 0;
let passed = 0;
let failed = 0;

async function test(name, fn) {
  total++;
  try {
    await fn();
    passed++;
    console.log(`  ✅ [PASS] ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ [FAIL] ${name}`);
    console.error(`     Error: ${err instanceof Error ? err.stack || err.message : String(err)}`);
  }
}

function transpileToDataUri(source) {
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return "data:text/javascript;base64," + Buffer.from(js).toString("base64");
}

// 1. Load calendarUtils.ts
const calendarUtilsRaw = fs.readFileSync(
  path.join(projectRoot, "components/dashboard/calendar/calendarUtils.ts"),
  "utf-8"
);
const calendarUtilsClean = calendarUtilsRaw
  .replace(/import\s*\{\s*CalendarEvent\s*\}\s*from\s*"@\/lib\/api";/, "")
  .replace(/import\s*\{\s*logger\s*\}\s*from\s*"@\/lib\/logger";/, "const logger = { error: () => {}, warn: () => {}, info: () => {}, debug: () => {} };")
  .replace(/import\s*\{[^}]*\}\s*from\s*"\.\/types";/, "")
  .replace(
    /import\s*\{[^}]*\}\s*from\s*"\.\/constants";/,
    'const DAY_NAMES = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];\nconst BREAK_TIME_LABEL = "Break Time";'
  );
const calendarUtils = await import(transpileToDataUri(calendarUtilsClean));

// 2. Load logger.ts and api.ts
const mockBrandConfig =
  'const BRAND_CONFIG = { storage: { authTokenKey: "dp_auth_token" }, assets: { emblem: "/emblem.png", logo: "/logo.png" } };';

const loggerRaw = fs.readFileSync(path.join(projectRoot, "lib/logger.ts"), "utf-8");
const loggerClean = loggerRaw
  .replace(/import\s*\{\s*BRAND_CONFIG\s*\}\s*from\s*"@\/config\/brand\.config";/, mockBrandConfig)
  .replace(/if\s*\(typeof window !== "undefined"\)\s*\{[\s\S]*?\.catch\(\(\)\s*=>\s*\{\}\);\s*\}/, "");
const loggerUri = transpileToDataUri(loggerClean);
const loggerMod = await import(loggerUri);

const apiRaw = fs.readFileSync(path.join(projectRoot, "lib/api.ts"), "utf-8");
const apiClean = apiRaw
  .replace(/import\s*\{\s*logger\s*\}\s*from\s*"\.\/logger";/, `import { logger } from "${loggerUri}";`)
  .replace(/import\s*\{\s*BRAND_CONFIG\s*\}\s*from\s*"@\/config\/brand\.config";/, mockBrandConfig);
const apiMod = await import(transpileToDataUri(apiClean));

console.log("\n============================================================");
console.log("Past-Slot Validation & 4xx API Logging Verification Suite");
console.log("============================================================");

await test("isSlotInPast detects past dates relative to local now", () => {
  const now = new Date(2026, 11, 6, 11, 15, 0); // Dec 6, 2026 11:15 local
  const res = calendarUtils.isSlotInPast("2026-12-05", "16:00", now);
  assert.deepEqual(res, { isPastDate: true, isElapsedSlot: false, isPast: true });
});

await test("isSlotInPast detects elapsed slot on today (endTime <= now)", () => {
  const now = new Date(2026, 11, 6, 11, 30, 0);
  assert.deepEqual(calendarUtils.isSlotInPast("2026-12-06", "11:30", now), {
    isPastDate: false,
    isElapsedSlot: true,
    isPast: true,
  });
  assert.deepEqual(calendarUtils.isSlotInPast("2026-12-06", "11:00", now), {
    isPastDate: false,
    isElapsedSlot: true,
    isPast: true,
  });
});

await test("isSlotInPast allows future slots on today and future dates", () => {
  const now = new Date(2026, 11, 6, 11, 29, 0);
  assert.deepEqual(calendarUtils.isSlotInPast("2026-12-06", "11:30", now), {
    isPastDate: false,
    isElapsedSlot: false,
    isPast: false,
  });
  assert.deepEqual(calendarUtils.isSlotInPast("2026-12-07", "09:00", now), {
    isPastDate: false,
    isElapsedSlot: false,
    isPast: false,
  });
});

await test("isSlotInPast safely handles empty or malformed inputs", () => {
  const now = new Date(2026, 11, 6, 11, 30, 0);
  assert.deepEqual(calendarUtils.isSlotInPast("", "10:00", now), {
    isPastDate: false,
    isElapsedSlot: false,
    isPast: false,
  });
  assert.deepEqual(calendarUtils.isSlotInPast("invalid", "10:00", now), {
    isPastDate: false,
    isElapsedSlot: false,
    isPast: false,
  });
});

async function withMockedConsoleAndFetch(mockFetchImpl, fn) {
  const origError = console.error;
  const origWarn = console.warn;
  const origLog = console.log;
  const origFetch = globalThis.fetch;
  const calls = { error: [], warn: [], log: [] };

  console.error = (...args) => calls.error.push(args);
  console.warn = (...args) => calls.warn.push(args);
  console.log = (...args) => calls.log.push(args);
  globalThis.fetch = mockFetchImpl;

  try {
    await fn(calls);
  } finally {
    console.error = origError;
    console.warn = origWarn;
    console.log = origLog;
    globalThis.fetch = origFetch;
  }
}

await test("logger.api logs 4xx at WARN even if an Error object is passed", async () => {
  await withMockedConsoleAndFetch(globalThis.fetch, (calls) => {
    const entry = loggerMod.logger.api(
      "ApiClient",
      "API Error 400 POST /appointments",
      { status: 400, method: "POST", url: "/appointments" },
      new Error("Cannot create an appointment on a past date")
    );
    assert.equal(entry.level, "WARN");
    assert.equal(calls.error.length, 0);
    assert.equal(calls.warn.length, 1);
  });
});

await test("apiFetch 400 throws ApiError, logs WARN once, and never calls console.error", async () => {
  await withMockedConsoleAndFetch(
    async () =>
      new Response(JSON.stringify({ detail: "Cannot create an appointment on a past date" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      }),
    async (calls) => {
      await assert.rejects(
        () =>
          apiMod.apiFetch("/api/v1/appointments", {
            method: "POST",
            body: JSON.stringify({}),
          }),
        (err) => {
          assert.ok(err instanceof apiMod.ApiError);
          assert.equal(err.status, 400);
          assert.equal(err.message, "Cannot create an appointment on a past date");
          return true;
        }
      );
      assert.equal(calls.error.length, 0, "4xx ApiError must never invoke console.error");
      assert.equal(calls.warn.length, 1, "4xx ApiError must log exactly one WARN entry");
    }
  );
});

await test("apiFetch 500 logs ERROR once (not twice) and throws ApiError", async () => {
  await withMockedConsoleAndFetch(
    async () =>
      new Response(JSON.stringify({ detail: "Internal server error" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      }),
    async (calls) => {
      await assert.rejects(
        () => apiMod.apiFetch("/api/v1/appointments", { method: "POST", body: "{}" }),
        (err) => err instanceof apiMod.ApiError && err.status === 500
      );
      assert.equal(calls.error.length, 1, "5xx ApiError must invoke console.error exactly once");
    }
  );
});

await test("apiFetch network failure logs ERROR once via catch block", async () => {
  await withMockedConsoleAndFetch(
    async () => {
      throw new TypeError("Failed to fetch");
    },
    async (calls) => {
      await assert.rejects(
        () => apiMod.apiFetch("/api/v1/appointments", { method: "GET" }),
        (err) => err instanceof TypeError
      );
      assert.equal(calls.error.length, 1, "Network failure must invoke console.error once");
    }
  );
});

await test("Calendar modals and hook remove 2026-10-19 and enforce isSlotInPast guards", () => {
  const hookSrc = fs.readFileSync(
    path.join(projectRoot, "components/dashboard/calendar/hooks/useCalendarModals.ts"),
    "utf-8"
  );
  const addModalSrc = fs.readFileSync(
    path.join(projectRoot, "components/dashboard/calendar/modals/AddAppointmentModal.tsx"),
    "utf-8"
  );
  const slotModalSrc = fs.readFileSync(
    path.join(projectRoot, "components/dashboard/calendar/modals/SlotActionModal.tsx"),
    "utf-8"
  );

  assert.equal(hookSrc.includes("2026-10-19"), false, "useCalendarModals must not hardcode 2026-10-19");
  assert.ok(hookSrc.includes("isSlotInPast(modalDate, modalEndTime)"), "useCalendarModals must guard submissions");
  assert.ok(addModalSrc.includes("min={todayStr}"), "AddAppointmentModal must set min={todayStr}");
  assert.ok(addModalSrc.includes("isSlotInPast(date, endTime"), "AddAppointmentModal must evaluate isSlotInPast");
  assert.ok(slotModalSrc.includes("min={todayStr}"), "SlotActionModal must set min={todayStr}");
  assert.ok(slotModalSrc.includes("isSlotInPast(slotDate, slotEndTime"), "SlotActionModal must evaluate isSlotInPast");
  assert.ok(slotModalSrc.includes("!isPast"), "SlotActionModal booking validation must reject past slots");
});

console.log(`\nSummary: ${passed}/${total} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
