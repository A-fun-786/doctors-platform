#!/usr/bin/env node

/**
 * Dashboard Overview - Edge Case Verification Suite
 *
 * Exercises the pure data helpers behind the redesigned Overview tab
 * (components/dashboard/overview/overviewTypes.ts) against the real
 * implementations of calendarUtils and the canonical isDoctorRole classifier:
 *   - time parsing boundaries (malformed / out-of-range / seconds)
 *   - midnight, empty and all-cancelled days
 *   - doctor load attribution (no namesake double counting)
 *   - inventory alert ranking and numeric coercion
 *   - weekly series across month / year / DST boundaries
 *   - keyset cursor pagination (dedupe, loops, caps, failures)
 *   - static wiring checks for OverviewTab and DashboardSidebar
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..", "..", "..");

const stats = { total: 0, passed: 0, failed: 0 };
const pending = [];

function test(name, fn) {
  pending.push({ name, fn });
}

async function runAll() {
  for (const { name, fn } of pending) {
    stats.total++;
    try {
      await fn();
      stats.passed++;
      console.log(`  [PASS] ${name}`);
    } catch (err) {
      stats.failed++;
      console.error(`  [FAIL] ${name}`);
      console.error(`     ${err.message}`);
    }
  }
}

function toDataUri(tsSource) {
  const js = ts.transpileModule(tsSource, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  return "data:text/javascript;base64," + Buffer.from(js).toString("base64");
}

const read = (...p) => fs.readFileSync(path.join(projectRoot, ...p), "utf-8");

// --- Load real calendarUtils (stubbing its non-pure imports) -----------------
const calendarSrc = read("components", "dashboard", "calendar", "calendarUtils.ts")
  .replace(/import\s*\{\s*CalendarEvent\s*\}\s*from\s*"@\/lib\/api";/, "")
  .replace(
    /import\s*\{\s*logger\s*\}\s*from\s*"@\/lib\/logger";/,
    "const logger = { error() {}, warn() {}, info() {}, debug() {} };"
  )
  .replace(/import\s*\{[^}]*\}\s*from\s*"\.\/types";/, "")
  .replace(
    /import\s*\{[^}]*\}\s*from\s*"\.\/constants";/,
    'const DAY_NAMES = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"]; const BREAK_TIME_LABEL = "Break Time";'
  );
const calendarUri = toDataUri(calendarSrc);

// --- Extract the canonical isDoctorRole classifier from lib/api.ts ------------
const apiSrc = read("lib", "api.ts");
const grab = (re, label) => {
  const m = apiSrc.match(re);
  if (!m) throw new Error(`Could not extract ${label} from lib/api.ts`);
  return m[0];
};
const roleModuleSrc = [
  grab(/export const DOCTOR_ROLE_KEYWORDS = \[[^\]]*\][^;\n]*;/, "DOCTOR_ROLE_KEYWORDS"),
  grab(/export const NON_DOCTOR_ROLE_KEYWORDS = \[[^\]]*\][^;\n]*;/, "NON_DOCTOR_ROLE_KEYWORDS"),
  grab(/export function isDoctorRole\([\s\S]*?\r?\n\}/, "isDoctorRole"),
].join("\n");
const roleUri = toDataUri(roleModuleSrc);

// --- Load overviewTypes.ts with rewired imports ------------------------------
const overviewSrc = read("components", "dashboard", "overview", "overviewTypes.ts")
  .replace(/import\s+type\s*\{[^}]*\}\s*from\s*"@\/lib\/api";/, "")
  .replace(/import\s*\{\s*isDoctorRole\s*\}\s*from\s*"@\/lib\/api";/, `import { isDoctorRole } from "${roleUri}";`)
  .replace(/from\s*"\.\.\/calendar\/calendarUtils";/, `from "${calendarUri}";`);
const ov = await import(toDataUri(overviewSrc));

// --- Fixtures ----------------------------------------------------------------
let seq = 0;
const appt = (over = {}) => ({
  id: `a-${++seq}`,
  date: "2026-12-19",
  start_time: "10:00",
  end_time: "10:30",
  status: "BOOKED",
  patient_name: "Patient",
  staff_id: null,
  staff_name: null,
  doctor_name: "Dr. Owner",
  ...over,
});
const staff = (over = {}) => ({
  id: `s-${++seq}`,
  full_name: "Dr. Staff",
  role: "Doctor",
  status: "active",
  speciality: "General Physician",
  ...over,
});
const at = (h, m = 0) => new Date(2026, 11, 19, h, m);

console.log("\n=== Dashboard Overview Edge Cases ===");

// ============================================================================
// Time parsing & "now" boundaries
// ============================================================================
test("toMinutes rejects malformed and out-of-range times, accepts HH:MM:SS", () => {
  assert.equal(ov.toMinutes("00:00"), 0);
  assert.equal(ov.toMinutes("23:59"), 23 * 60 + 59);
  assert.equal(ov.toMinutes("09:30:00"), 570);
  assert.equal(ov.toMinutes("9"), 540);
  for (const bad of ["", null, undefined, "abc", "24:00", "25:99", "12:60", "-1:00", ":30"]) {
    assert.equal(ov.toMinutes(bad), null, `expected null for ${JSON.stringify(bad)}`);
  }
});

test("countRemainingToday: inclusive at the exact minute, ignores non-BOOKED and malformed times", () => {
  const list = [
    appt({ start_time: "10:00" }),
    appt({ start_time: "09:59" }),
    appt({ start_time: "10:00", status: "COMPLETED" }),
    appt({ start_time: "11:00", status: "CANCELLED" }),
    appt({ start_time: "garbage" }),
    appt({ start_time: "25:00" }),
  ];
  assert.equal(ov.countRemainingToday(list, at(10, 0)), 1);
  assert.equal(ov.countRemainingToday(list, at(23, 59)), 0);
  assert.equal(ov.countRemainingToday([], at(0, 0)), 0);
});

test("computeNextUpcomingLabel never treats malformed times as midnight", () => {
  const list = [appt({ start_time: "oops" }), appt({ start_time: "" })];
  assert.equal(ov.computeNextUpcomingLabel(list, at(0, 0)), null);
});

test("computeNextUpcomingLabel picks earliest future BOOKED slot regardless of input order", () => {
  const list = [
    appt({ start_time: "15:30" }),
    appt({ start_time: "09:00" }),
    appt({ start_time: "11:15" }),
    appt({ start_time: "10:00", status: "CANCELLED" }),
  ];
  assert.equal(ov.computeNextUpcomingLabel(list, at(9, 1)), "11:15 AM");
  assert.equal(ov.computeNextUpcomingLabel(list, at(0, 0)), "9:00 AM");
  assert.equal(ov.computeNextUpcomingLabel(list, at(15, 31)), null);
});

test("formatSlotWindow12Hour handles missing/invalid start & end gracefully", () => {
  assert.equal(ov.formatSlotWindow12Hour("09:00", "09:30"), "09:00 AM - 09:30 AM");
  assert.equal(ov.formatSlotWindow12Hour("12:00", "00:30"), "12:00 PM - 12:30 AM");
  assert.equal(ov.formatSlotWindow12Hour("09:00", undefined), "09:00 AM");
  assert.equal(ov.formatSlotWindow12Hour(undefined, undefined), "Scheduled");
  assert.equal(ov.formatSlotWindow12Hour("xx", "yy"), "xx - yy");
});

// ============================================================================
// Session window label
// ============================================================================
test("buildSessionWindowLabel: empty, all-cancelled and malformed days return null", () => {
  assert.equal(ov.buildSessionWindowLabel([]), null);
  assert.equal(ov.buildSessionWindowLabel([appt({ status: "CANCELLED" })]), null);
  assert.equal(ov.buildSessionWindowLabel([appt({ start_time: "bad", end_time: "bad" })]), null);
});

test("buildSessionWindowLabel excludes cancelled visits and classifies session boundaries", () => {
  const label = ov.buildSessionWindowLabel([
    appt({ start_time: "07:00", end_time: "07:30", status: "CANCELLED" }),
    appt({ start_time: "11:59", end_time: "12:30" }),
    appt({ start_time: "13:00", end_time: "13:30", status: "COMPLETED" }),
    appt({ start_time: "20:00", end_time: "20:30", status: "CANCELLED" }),
  ]);
  assert.equal(label, "Morning session • 11:59 AM – 01:30 PM");
  assert.match(ov.buildSessionWindowLabel([appt({ start_time: "12:00", end_time: null })]), /^Afternoon session/);
  assert.match(ov.buildSessionWindowLabel([appt({ start_time: "17:00", end_time: "17:30" })]), /^Evening session/);
});

// ============================================================================
// Status breakdown & completion rate
// ============================================================================
test("buildStatusBreakdown totals always reconcile with its parts", () => {
  const b = ov.buildStatusBreakdown([
    appt({ status: "BOOKED" }),
    appt({ status: "COMPLETED" }),
    appt({ status: "CANCELLED" }),
    appt({ status: "CANCELLED" }),
  ]);
  assert.deepEqual(b, { total: 4, booked: 1, completed: 1, cancelled: 2 });
  assert.deepEqual(ov.buildStatusBreakdown([]), { total: 0, booked: 0, completed: 0, cancelled: 0 });
});

test("computeCompletionRate: zero-division guard, rounding, and 100% bound", () => {
  assert.equal(ov.computeCompletionRate(0, 0), null);
  assert.equal(ov.computeCompletionRate(-1, 0), null);
  assert.equal(ov.computeCompletionRate(1, 2), 33.3);
  assert.equal(ov.computeCompletionRate(2, 1), 66.7);
  assert.equal(ov.computeCompletionRate(5, 0), 100);
  assert.equal(ov.computeCompletionRate(0, 5), 0);
});

// ============================================================================
// Doctor load attribution
// ============================================================================
test("buildDoctorLoadRows never double-attributes a visit to a namesake doctor", () => {
  const a = staff({ id: "doc-a", full_name: "Dr. Rao" });
  const b = staff({ id: "doc-b", full_name: "Dr. Rao" });
  const rows = ov.buildDoctorLoadRows(
    [a, b],
    [appt({ staff_id: "doc-a", staff_name: "Dr. Rao" }), appt({ staff_id: "doc-a", staff_name: "Dr. Rao" })]
  );
  const byId = Object.fromEntries(rows.map((r) => [r.id, r.count]));
  assert.equal(byId["doc-a"], 2);
  assert.equal(byId["doc-b"], 0, "namesake without assigned visits must stay at 0");
  assert.ok(rows.reduce((s, r) => s + r.sharePct, 0) <= 100, "shares can never exceed 100%");
});

test("buildDoctorLoadRows combines id matches with unassigned name-fallback rows", () => {
  const owner = staff({ id: "owner-row", full_name: "Dr. Owner" });
  const rows = ov.buildDoctorLoadRows(
    [owner],
    [
      appt({ staff_id: "owner-row" }),
      appt({ staff_id: null, staff_name: null, doctor_name: " dr. owner " }),
      appt({ staff_id: null, doctor_name: "Dr. Owner", status: "CANCELLED" }),
    ]
  );
  assert.equal(rows[0].count, 2);
  assert.equal(rows[0].totalActive, 2);
  assert.equal(rows[0].sharePct, 100);
});

test("buildDoctorLoadRows filters inactive / non-doctor staff, survives null names, caps at 3", () => {
  const roster = [
    staff({ full_name: "Dr. A" }),
    staff({ full_name: "Dr. B", status: "ACTIVE" }),
    staff({ full_name: "Dr. C", status: "on_leave" }),
    staff({ full_name: "Nurse Joy", role: "Nurse" }),
    staff({ full_name: "Rita", role: "Receptionist" }),
    staff({ full_name: null }),
    staff({ full_name: "Dr. D", speciality: "  " }),
  ];
  const rows = ov.buildDoctorLoadRows(roster, []);
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => !["Nurse Joy", "Rita", "Dr. C"].includes(r.name)));
  assert.ok(rows.every((r) => r.sharePct === 0 && r.totalActive === 0));
  const d = ov.buildDoctorLoadRows([staff({ full_name: "Dr. D", speciality: "  " })], [])[0];
  assert.equal(d.speciality, "Doctor");
  assert.equal(ov.buildDoctorLoadRows([staff({ full_name: null })], [])[0].name, "Doctor");
});

// ============================================================================
// Inventory helpers
// ============================================================================
test("formatNumericStock coerces strings, nulls, NaN and Infinity safely", () => {
  assert.equal(ov.formatNumericStock("12.6"), 13);
  assert.equal(ov.formatNumericStock(null), 0);
  assert.equal(ov.formatNumericStock(undefined), 0);
  assert.equal(ov.formatNumericStock("abc"), 0);
  assert.equal(ov.formatNumericStock(Infinity), 0);
  assert.equal(ov.formatNumericStock("-3"), -3);
});

test("selectInventoryAlertItems: OUT before LOW, lowest stock first, inactive excluded, max 3", () => {
  const item = (id, stock_status, usable_quantity, is_active = true) => ({ id, stock_status, usable_quantity, is_active });
  const out = ov.selectInventoryAlertItems([
    item("low-5", "LOW_STOCK", "5"),
    item("ok", "IN_STOCK", "100"),
    item("out-inactive", "OUT_OF_STOCK", "0", false),
    item("low-2", "LOW_STOCK", "2.000"),
    item("out", "OUT_OF_STOCK", "0"),
    item("low-nan", "LOW_STOCK", null),
  ]);
  assert.deepEqual(out.map((i) => i.id), ["out", "low-nan", "low-2"]);
  assert.deepEqual(ov.selectInventoryAlertItems([]), []);
});

test("summarizeInventoryUnits returns null without a summary and coerces decimal strings", () => {
  assert.equal(ov.summarizeInventoryUnits(null), null);
  assert.equal(ov.summarizeInventoryUnits({ total_available_stock: "1500.40" }), 1500);
});

// ============================================================================
// Weekly series & chart geometry
// ============================================================================
test("buildWeeklyVolumeSeries spans month/year boundaries with 7 unique local days", () => {
  const { points } = ov.buildWeeklyVolumeSeries([], new Date(2027, 0, 2, 0, 5));
  assert.equal(points.length, 7);
  assert.equal(points[0].dateStr, "2026-12-27");
  assert.equal(points[6].dateStr, "2027-01-02");
  assert.equal(new Set(points.map((p) => p.dateStr)).size, 7);
  assert.deepEqual(points.map((p) => p.isToday), [false, false, false, false, false, false, true]);
});

test("buildWeeklyVolumeSeries handles leap day and ignores cancelled / out-of-window / dateless rows", () => {
  const ref = new Date(2028, 2, 1, 23, 59);
  const { points, totalWeekVisits } = ov.buildWeeklyVolumeSeries(
    [
      appt({ date: "2028-02-29" }),
      appt({ date: "2028-02-29", status: "CANCELLED" }),
      appt({ date: "2028-02-22" }),
      appt({ date: null }),
      appt({ date: "2028-03-01", status: "COMPLETED" }),
    ],
    ref
  );
  assert.ok(points.some((p) => p.dateStr === "2028-02-29" && p.count === 1));
  assert.equal(totalWeekVisits, 2);
});

test("buildWeeklyVolumeSeries trend label: empty → null, from-zero → 'N recent', negative %", () => {
  const ref = new Date(2026, 11, 19);
  assert.equal(ov.buildWeeklyVolumeSeries([], ref).trendLabel, null);
  assert.equal(ov.buildWeeklyVolumeSeries([appt({ date: "2026-12-19" })], ref).trendLabel, "1 recent");
  const down = ov.buildWeeklyVolumeSeries(
    [appt({ date: "2026-12-13" }), appt({ date: "2026-12-13" }), appt({ date: "2026-12-18" })],
    ref
  );
  assert.equal(down.trendLabel, "-50%");
});

test("buildAreaChartGeometry: empty, single point and all-zero series produce valid SVG paths", () => {
  assert.deepEqual(ov.buildAreaChartGeometry([]), { coords: [], linePath: "", areaPath: "" });
  const one = ov.buildAreaChartGeometry([{ dateStr: "d", dayLabel: "Mon", count: 4, isToday: true }]);
  assert.equal(one.coords.length, 1);
  assert.match(one.areaPath, /Z$/);
  const zeros = ov.buildWeeklyVolumeSeries([], new Date(2026, 11, 19)).points;
  const geo = ov.buildAreaChartGeometry(zeros);
  assert.ok(geo.coords.every((c) => c.y === 122 && Number.isFinite(c.x)));
  assert.ok(!/NaN|Infinity/.test(geo.linePath + geo.areaPath));
});

// ============================================================================
// Keyset cursor pagination
// ============================================================================
test("collectAppointmentPages follows cursors past the 100-row server cap", async () => {
  const all = Array.from({ length: 250 }, (_, i) => appt({ id: `p-${i}` }));
  const calls = [];
  const res = await ov.collectAppointmentPages(async (cursor) => {
    calls.push(cursor);
    const start = cursor ? Number(cursor) : 0;
    const items = all.slice(start, start + 100);
    const nextStart = start + 100;
    return { items, total: 250, has_more: nextStart < 250, next_cursor: nextStart < 250 ? String(nextStart) : null };
  });
  assert.equal(res.items.length, 250);
  assert.equal(res.total, 250);
  assert.equal(res.truncated, false);
  assert.deepEqual(calls, [undefined, "100", "200"]);
});

test("collectAppointmentPages dedupes overlapping pages and stops on a repeated cursor", async () => {
  let n = 0;
  const res = await ov.collectAppointmentPages(async () => {
    n++;
    return { items: [appt({ id: "dup" })], total: 1, has_more: true, next_cursor: "same" };
  });
  assert.equal(n, 2, "must stop as soon as the server repeats a cursor");
  assert.equal(res.items.length, 1);
});

test("collectAppointmentPages caps runaway pagination and reports truncation", async () => {
  let n = 0;
  const res = await ov.collectAppointmentPages(async () => {
    n++;
    return { items: [appt()], total: 9999, has_more: true, next_cursor: `c${n}` };
  }, 3);
  assert.equal(n, 3);
  assert.equal(res.truncated, true);
  assert.equal(res.total, 9999);
});

test("collectAppointmentPages tolerates missing fields and propagates fetch failures", async () => {
  const empty = await ov.collectAppointmentPages(async () => ({ items: null }));
  assert.deepEqual(empty, { items: [], total: 0, truncated: false });
  const noTotal = await ov.collectAppointmentPages(async () => ({ items: [appt(), appt()] }));
  assert.equal(noTotal.total, 2, "total falls back to loaded count");
  await assert.rejects(
    ov.collectAppointmentPages(async (c) => {
      if (c) throw new Error("network down");
      return { items: [appt()], total: 2, has_more: true, next_cursor: "x" };
    }),
    /network down/
  );
});

// ============================================================================
// Static wiring checks (UI components)
// ============================================================================
const overviewTabSrc = read("components", "dashboard", "OverviewTab.tsx");
const sidebarSrc = read("components", "dashboard", "DashboardSidebar.tsx");
const pageSrc = read("app", "dashboard", "page.tsx");

test("OverviewTab paginates today/weekly lists and keeps O(1) KPI counts", () => {
  assert.equal((overviewTabSrc.match(/collectAppointmentPages\(/g) || []).length, 2);
  assert.match(overviewTabSrc, /status: "BOOKED", page_size: 1/);
  assert.match(overviewTabSrc, /status: "COMPLETED", page_size: 1/);
  assert.match(overviewTabSrc, /Promise\.allSettled/);
  assert.match(overviewTabSrc, /isMounted = false/, "unmount guard prevents setState on unmounted component");
  assert.doesNotMatch(overviewTabSrc, /console\.(log|warn)/);
});

test("DashboardSidebar badges: hidden at 0, dot when collapsed, accessible navigation", () => {
  assert.match(sidebarSrc, /badge > 0/);
  assert.match(sidebarSrc, /aria-current=\{isActive \? "page" : undefined\}/);
  assert.match(sidebarSrc, /aria-label=\{collapsed \? "Expand sidebar" : "Collapse sidebar"\}/);
  assert.match(sidebarSrc, /disabled=\{openingPortal\}/, "Owner Portal guards double-click");
  assert.doesNotMatch(sidebarSrc, /\b(emerald|teal|cyan|sky|blue|indigo)-\d/);
  assert.doesNotMatch(sidebarSrc, /#[0-9a-fA-F]{3,6}\b/);
});

test("Dashboard badge fetch is blocked during mandatory password change and uses local date", () => {
  assert.match(pageSrc, /badgeBlocked = !doctor \|\| Boolean\(doctor\.must_change_password\)/);
  assert.match(pageSrc, /now\.getFullYear\(\)/);
  assert.match(pageSrc, /status: "BOOKED", page_size: 1/);
});

await runAll();
console.log(`\nOverview edge cases: ${stats.passed}/${stats.total} passed`);
if (stats.failed > 0) process.exit(1);
