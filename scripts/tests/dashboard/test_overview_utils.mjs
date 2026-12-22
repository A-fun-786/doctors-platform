#!/usr/bin/env node
/**
 * Unit tests for components/dashboard/overview/overviewUtils.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..", "..", "..");

function loadTsModule(relPath, mocks = {}) {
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
  fn(mod.exports, (id) => mocks[id] || {}, mod);
  return mod.exports;
}

const utils = loadTsModule("components/dashboard/overview/overviewUtils.ts", {
  "@/lib/api": {
    isDoctorRole: (role) => {
      const r = (role || "").trim().toLowerCase();
      return r === "doctor" || r === "specialist" || r === "consultant";
    },
    isPharmacistRole: (role) => (role || "").trim().toLowerCase().includes("pharmacist"),
    hasInventoryAccess: (doctor) => {
      if (doctor.user_type !== "staff") return true;
      return Boolean(doctor.can_manage_inventory);
    },
    canDispatchInventory: (doctor) => {
      if (doctor.user_type !== "staff") return true;
      return (
        Boolean(doctor.can_manage_inventory) &&
        (doctor.role || "").trim().toLowerCase().includes("pharmacist")
      );
    },
  },
  "../calendar/calendarUtils": {
    format12Hour: (hhmm) => {
      const [h, m] = hhmm.split(":").map(Number);
      const p = h >= 12 ? "PM" : "AM";
      const hr = h % 12 === 0 ? 12 : h % 12;
      return `${hr}:${String(m).padStart(2, "0")} ${p}`;
    },
  },
});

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
console.log("🧪 SUITE: Role-Based Overview Utils Unit Tests");
console.log("============================================================");

test("resolveOverviewRole maps owner, doctor, nurse, pharmacist, receptionist, and custom Other roles", () => {
  assert.equal(utils.resolveOverviewRole({ user_type: "doctor", role: "Clinic Admin" }), "Admin");
  assert.equal(utils.resolveOverviewRole({ user_type: "staff", role: "Doctor" }), "Doctor");
  assert.equal(utils.resolveOverviewRole({ user_type: "staff", role: "Specialist" }), "Doctor");
  assert.equal(utils.resolveOverviewRole({ user_type: "staff", role: "Senior Nurse" }), "Nurse");
  assert.equal(utils.resolveOverviewRole({ user_type: "staff", role: "Pharmacist" }), "Pharmacist");
  assert.equal(utils.resolveOverviewRole({ user_type: "staff", role: "Receptionist" }), "Receptionist");
  assert.equal(utils.resolveOverviewRole({ user_type: "staff", role: "Front Desk" }), "Receptionist");
  assert.equal(utils.resolveOverviewRole({ user_type: "staff", role: "Technician" }), "Other");
  assert.equal(utils.resolveOverviewRole({ user_type: "staff", role: "Lab Assistant" }), "Other");
});

test("resolveOverviewPermissions enforces role and permission boundaries across staff configurations", () => {
  const owner = utils.resolveOverviewPermissions({
    user_type: "doctor",
    role: "Clinic Admin",
    can_manage_staff: true,
    can_manage_inventory: true,
  });
  assert.equal(owner.role, "Admin");
  assert.equal(owner.isOwner, true);
  assert.equal(owner.canBookAppointments, true);
  assert.equal(owner.canCompleteAppointments, false);
  assert.equal(owner.canViewInventory, true);
  assert.equal(owner.canDispatchInventory, true);
  assert.equal(owner.canManageStaff, true);
  assert.equal(owner.canManageSettings, true);

  const staffDocWithInv = utils.resolveOverviewPermissions({
    user_type: "staff",
    role: "Doctor",
    can_manage_staff: false,
    can_manage_inventory: true,
  });
  assert.equal(staffDocWithInv.role, "Doctor");
  assert.equal(staffDocWithInv.canBookAppointments, false);
  assert.equal(staffDocWithInv.canCompleteAppointments, true);
  assert.equal(staffDocWithInv.canViewInventory, true);
  assert.equal(staffDocWithInv.canDispatchInventory, false);
  assert.equal(staffDocWithInv.canManageStaff, false);

  const pharmWithInv = utils.resolveOverviewPermissions({
    user_type: "staff",
    role: "Pharmacist",
    can_manage_staff: false,
    can_manage_inventory: true,
  });
  assert.equal(pharmWithInv.role, "Pharmacist");
  assert.equal(pharmWithInv.canViewAppointments, false);
  assert.equal(pharmWithInv.canViewInventory, true);
  assert.equal(pharmWithInv.canDispatchInventory, true);

  const pharmNoInv = utils.resolveOverviewPermissions({
    user_type: "staff",
    role: "Pharmacist",
    can_manage_staff: false,
    can_manage_inventory: false,
  });
  assert.equal(pharmNoInv.canViewInventory, false);
  assert.equal(pharmNoInv.canDispatchInventory, false);
  assert.deepStrictEqual(pharmNoInv.accessibleModules, []);

  const nurseWithInv = utils.resolveOverviewPermissions({
    user_type: "staff",
    role: "Nurse",
    can_manage_staff: false,
    can_manage_inventory: true,
  });
  assert.equal(nurseWithInv.canViewAppointments, true);
  assert.equal(nurseWithInv.canViewInventory, true);
  assert.equal(nurseWithInv.canDispatchInventory, false);

  const tech = utils.resolveOverviewPermissions({
    user_type: "staff",
    role: "Technician",
    can_manage_staff: false,
    can_manage_inventory: false,
  });
  assert.equal(tech.role, "Other");
  assert.equal(tech.canViewAppointments, true);
  assert.equal(tech.canViewInventory, false);
  assert.equal(tech.canManageStaff, false);
});

test("getTimeGreeting returns morning/afternoon/evening by local hour", () => {
  assert.equal(utils.getTimeGreeting(new Date(2026, 11, 22, 9, 0)), "Good morning");
  assert.equal(utils.getTimeGreeting(new Date(2026, 11, 22, 14, 0)), "Good afternoon");
  assert.equal(utils.getTimeGreeting(new Date(2026, 11, 22, 19, 0)), "Good evening");
});

test("resolveAppointmentStage handles status, overrides, and persisted stage notes", () => {
  assert.equal(utils.resolveAppointmentStage({ id: "1", status: "COMPLETED" }, {}), "Done");
  assert.equal(utils.resolveAppointmentStage({ id: "2", status: "BOOKED", notes: "[stage:Waiting]" }, {}), "Checked in");
  assert.equal(utils.resolveAppointmentStage({ id: "3", status: "BOOKED", notes: "[stage:Consult]" }, {}), "With doctor");
  assert.equal(utils.resolveAppointmentStage({ id: "4", status: "BOOKED" }, { "4": "Checked in" }), "Checked in");
  assert.equal(utils.resolveAppointmentStage({ id: "5", status: "BOOKED" }, {}), "Booked");
});

test("computeDoctorProgress aggregates seen/total/percent in O(P + A) ignoring CANCELLED", () => {
  const docs = [
    { id: "d1", name: "Dr. A", role: "Doctor" },
    { id: "d2", name: "Dr. B", role: "Doctor" },
  ];
  const appts = [
    { id: "a1", staff_id: "d1", status: "COMPLETED", start_time: "10:00" },
    { id: "a2", staff_id: "d1", status: "BOOKED", start_time: "10:30" },
    { id: "a3", staff_id: "d1", status: "CANCELLED", start_time: "11:00" },
  ];
  assert.deepStrictEqual(utils.computeDoctorProgress(docs, appts), [
    { id: "d1", name: "Dr. A", seen: 1, total: 2, percent: 50 },
    { id: "d2", name: "Dr. B", seen: 0, total: 0, percent: 0 },
  ]);
});

test("buildTokenMap and summarizeAppointments work in single O(N) passes", () => {
  const sorted = [
    { id: "a1", status: "COMPLETED", start_time: "10:00" },
    { id: "a2", status: "BOOKED", start_time: "10:30", notes: "[stage:Consult]" },
    { id: "a3", status: "BOOKED", start_time: "11:00" },
  ];
  const tokens = utils.buildTokenMap(sorted);
  assert.equal(tokens.get("a1"), 1);
  assert.equal(tokens.get("a2"), 2);
  assert.equal(tokens.get("a3"), 3);

  assert.deepStrictEqual(utils.summarizeAppointments(sorted, { a3: "Checked in" }), {
    booked: 0,
    checkedIn: 1,
    withDoctor: 1,
    done: 1,
  });
});

test("buildStockAlerts prioritizes Out of stock, expired, expiring soon, and low stock", () => {
  const alerts = utils.buildStockAlerts([
    { id: "1", name: "Syringes", stock_status: "OUT_OF_STOCK", usable_quantity: 0, expired_quantity: 0, expiring_soon_quantity: 0 },
    { id: "2", name: "Paracetamol", stock_status: "LOW_STOCK", usable_quantity: 8, expired_quantity: 0, expiring_soon_quantity: 0 },
    { id: "3", name: "Nitroglycerin", stock_status: "IN_STOCK", usable_quantity: 20, expired_quantity: 0, expiring_soon_quantity: 6, nearest_expiry_date: "2027-01-15" },
    { id: "4", name: "Healthy Med", stock_status: "IN_STOCK", usable_quantity: 200, expired_quantity: 0, expiring_soon_quantity: 0 },
  ]);
  assert.deepStrictEqual(alerts, [
    { id: "1", name: "Syringes", badge: "Out of stock" },
    { id: "2", name: "Paracetamol", badge: "8 left" },
    { id: "3", name: "Nitroglycerin", badge: "Exp 2027-01" },
  ]);
});

test("buildTodaySessions formats shifts and inter-shift break", () => {
  const wh = {
    shifts: [
      { id: "m", label: "Morning", start: "10:00", end: "13:00", enabled: true },
      { id: "e", label: "Evening", start: "16:00", end: "20:00", enabled: true },
    ],
    closed_days: [],
  };
  assert.deepStrictEqual(utils.buildTodaySessions("2026-12-22", wh), [
    { label: "Morning", range: "10:00 AM – 1:00 PM" },
    { label: "Evening", range: "4:00 PM – 8:00 PM" },
    { label: "Break", range: "1:00 PM – 4:00 PM", isBreak: true },
  ]);
});

test("computePharmacySaleTotals clamps discounts and calculates subtotal, GST, and total", () => {
  const res = utils.computePharmacySaleTotals(
    [
      { qty: 2, rateRupees: 100 },
      { qty: 1, rateRupees: 50 },
    ],
    10
  );
  assert.equal(res.subtotal, 250);
  assert.equal(res.totalRupees, 225);
  assert.equal(res.discountRupees, 25);
  assert.ok(Math.abs(res.gstRupees - (225 - 225 / 1.05)) < 1e-6);

  const clamped = utils.computePharmacySaleTotals([{ qty: 1, rateRupees: 100 }], 150);
  assert.equal(clamped.totalRupees, 0);
  assert.equal(clamped.discountRupees, 100);
});

test("validatePharmacySale enforces customer name, non-empty cart, and stock bounds", () => {
  assert.equal(
    utils.validatePharmacySale("  ", [{ name: "Paracetamol", qty: 1, rateRupees: 10, availableStock: 5 }]),
    "Enter a patient or customer name at the top."
  );
  assert.equal(
    utils.validatePharmacySale("Rahul Mehta", []),
    "Add at least one medicine."
  );
  assert.equal(
    utils.validatePharmacySale("Rahul Mehta", [{ name: "Paracetamol", qty: 6, rateRupees: 10, availableStock: 5 }]),
    "Quantity for Paracetamol exceeds available stock."
  );
  assert.equal(
    utils.validatePharmacySale("Rahul Mehta", [{ name: "Paracetamol", qty: 2, rateRupees: 10, availableStock: 5 }]),
    null
  );
});

console.log(`\n🏁 Overview Utils Scorecard: ${passed}/${passed + failed} passed\n`);
if (failed > 0) process.exit(1);
