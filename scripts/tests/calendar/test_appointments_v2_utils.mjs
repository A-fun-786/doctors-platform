#!/usr/bin/env node
/**
 * Unit tests for components/dashboard/appointments-v2/utils.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..", "..", "..");

function loadTsModule(relPath) {
  const src = fs.readFileSync(path.join(projectRoot, relPath), "utf-8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const fn = new Function("exports", "require", "module", outputText);
  fn(mod.exports, () => ({}), mod);
  return mod.exports;
}

const utils = loadTsModule("components/dashboard/appointments-v2/utils.ts");

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✅ [PASS] ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ [FAIL] ${name}: ${err.message}`);
  }
}

console.log("\n============================================================");
console.log("🧪 SUITE: Appointments-v2 Utils Unit Tests");
console.log("============================================================");

test("resolveMatrixColumns returns [] on empty roster (no synthetic primary doctor)", () => {
  assert.deepStrictEqual(utils.resolveMatrixColumns([], null), []);
  assert.deepStrictEqual(utils.resolveMatrixColumns([], "some-id"), []);
});

test("resolveMatrixColumns filters by selectedDoctorId when present", () => {
  const docs = [
    { id: "d1", name: "Dr. A", role: "Doctor" },
    { id: "d2", name: "Dr. B", role: "Specialist" },
  ];
  assert.equal(utils.resolveMatrixColumns(docs, null).length, 2);
  assert.deepStrictEqual(utils.resolveMatrixColumns(docs, "d2"), [
    { id: "d2", name: "Dr. B", role: "Specialist" },
  ]);
});

test("getClosedDayReason uses JS getDay() convention (0=Sun..6=Sat) matching backend", () => {
  const wh = { shifts: [], closed_days: [0] }; // Sunday closed
  // 2026-12-20 is Sunday, 2026-12-21 is Monday
  assert.equal(utils.getClosedDayReason("2026-12-20", wh, []), "Clinic closed on Suns");
  assert.equal(utils.getClosedDayReason("2026-12-21", wh, []), "");
  assert.equal(
    utils.getClosedDayReason("2026-12-25", wh, [{ type: "HOLIDAY", start: "00:00", end: "23:59", reason: "Christmas" }]),
    "Clinic closed: Christmas"
  );
});

test("buildDailySlotRows marks inter-shift gap as Break and preserves out-of-shift bookings", () => {
  const wh = {
    shifts: [
      { id: "m", label: "Morning", start: "10:00", end: "11:00", enabled: true },
      { id: "e", label: "Evening", start: "12:00", end: "12:30", enabled: true },
    ],
    closed_days: [],
  };
  const events = [
    { type: "APPOINTMENT", start: "13:00", end: "13:30", staff_id: "d1", status: "BOOKED" },
  ];
  const rows = utils.buildDailySlotRows("2026-12-22", wh, events);
  assert.deepStrictEqual(
    rows.map((r) => [r.start, !!r.isBreak]),
    [
      ["10:00", false],
      ["10:30", false],
      ["11:00", true],
      ["11:30", true],
      ["12:00", false],
      ["13:00", false],
    ]
  );
});

test("buildCellEventMap prefers active booking over CANCELLED on same slot", () => {
  const map = utils.buildCellEventMap([
    { type: "APPOINTMENT", staff_id: "d1", start: "10:00:00", end: "10:30:00", status: "CANCELLED", patient_name: "Old" },
    { type: "APPOINTMENT", staff_id: "d1", start: "10:00:00", end: "10:30:00", status: "BOOKED", patient_name: "New" },
  ]);
  assert.equal(map.get("d1|10:00")?.patient_name, "New");
});

test("resolveQueueStage & stripStageTag handle persisted stage markers and overrides", () => {
  const ev = { type: "APPOINTMENT", appointment_id: "a1", status: "BOOKED", notes: "Visit: New [stage:Waiting]" };
  assert.equal(utils.resolveQueueStage(ev, {}), "Waiting");
  assert.equal(utils.resolveQueueStage(ev, { a1: "Consult" }), "Consult");
  assert.equal(utils.stripStageTag(ev.notes), "Visit: New");
  assert.equal(utils.resolveQueueStage({ ...ev, status: "COMPLETED" }, { a1: "Consult" }), "Completed");
});

test("computeSummaryCounts excludes elapsed slots from Free count", () => {
  const columns = [{ id: "d1", name: "Dr. A", role: "Doctor" }];
  const slotRows = [
    { start: "10:00", end: "10:30", label: "10:00", isBreak: false },
    { start: "10:30", end: "11:00", label: "10:30", isBreak: false },
    { start: "11:00", end: "11:30", label: "11:00", isBreak: true },
    { start: "11:30", end: "12:00", label: "11:30", isBreak: false },
  ];
  const events = [
    { type: "APPOINTMENT", staff_id: "d1", start: "10:30", end: "11:00", status: "BOOKED" },
  ];
  // Current time 10:45 on 2026-12-22: 10:00-10:30 is elapsed, 10:30-11:00 is booked, 11:00-11:30 is break, 11:30-12:00 is free
  const now = new Date(2026, 11, 22, 10, 45, 0);
  const counts = utils.computeSummaryCounts(events, columns, slotRows, "d1", "", "2026-12-22", {}, now);
  assert.deepStrictEqual(counts, {
    booked: 1,
    waiting: 0,
    consult: 0,
    completed: 0,
    free: 1,
  });
});

test("findNextOpenDate skips closed days and respects maxDate", () => {
  // 2026-12-27 is Sunday (0), 2026-12-28 is Monday (1)
  const wh = { shifts: [], closed_days: [0] };
  assert.equal(utils.findNextOpenDate("2026-12-27", "2027-01-10", wh), "2026-12-28");
  assert.equal(utils.findNextOpenDate("2026-12-26", "2027-01-10", wh), "2026-12-26");
  // When all days are closed, falls back safely to startDate
  const allClosed = { shifts: [], closed_days: [0, 1, 2, 3, 4, 5, 6] };
  assert.equal(utils.findNextOpenDate("2026-12-27", "2027-01-10", allClosed), "2026-12-27");
});

console.log(`\n🏁 Appointments-v2 Utils Scorecard: ${passed}/${passed + failed} passed\n`);
if (failed > 0) process.exit(1);
