/**
 * Test Suite: Issue #99 - Remove Primary Doctor Concept
 *
 * Verifies:
 * 1. CalendarTab restricts Mark Completed to Staff Doctors (canCompleteAppointment = isStaffDoctor)
 * 2. DashboardShell & OverviewTab do not auto-prefix "Dr." for Clinic Admin
 * 3. EmailAuthForm labels owner login as Clinic Administrator
 * 4. AddAppointmentModal & SlotActionModal disable booking when no active staff doctors exist
 * 5. CalendarHeader, AgendaView, DayView, AppointmentDetailsPanel, and lib/api.ts remove PRIMARY/is_primary
 */

import fs from "fs";
import path from "path";
import assert from "assert";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

let passed = 0;
let failed = 0;

function it(desc, fn) {
  try {
    fn();
    console.log(`  ✅ [PASS] ${desc}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${desc}`);
    console.error(`     Error: ${err.message}`);
    failed++;
  }
}

function readRel(relPath) {
  return fs.readFileSync(path.join(projectRoot, relPath), "utf-8");
}

console.log("🧪 SUITE: Issue #99 - Remove Primary Doctor Concept");
console.log("============================================================");

it("1.1 CalendarTab restricts canCompleteAppointment strictly to isStaffDoctor", () => {
  const src = readRel("components/dashboard/CalendarTab.tsx");
  assert.ok(src.includes("const canCompleteAppointment = isStaffDoctor;"));
  assert.ok(!src.includes('practitionerFilter === "PRIMARY"'));
});

it("1.2 DashboardShell labels Clinic Admin without auto-prefixing Dr.", () => {
  const shellSrc = readRel("components/dashboard/DashboardShell.tsx");
  const identitySrc = readRel("components/dashboard/profileIdentity.ts");
  assert.ok(shellSrc.includes("resolveProfileIdentity("));
  assert.ok(identitySrc.includes('"Clinic Admin"'));
  assert.ok(identitySrc.includes("const isStaffDoctor = isStaff && isDoctorRole(doctor.role);"));
});

it("1.3 OverviewTab removes Primary Doctor fallback and only prefixes Dr. for isStaffDoctor", () => {
  const src = readRel("components/dashboard/OverviewTab.tsx");
  assert.ok(!src.includes("Primary Doctor"));
  assert.ok(src.includes("if (!isStaffDoctor) return name;"));
});

it("1.4 EmailAuthForm labels admin portal as Clinic Administrator", () => {
  const src = readRel("components/auth/EmailAuthForm.tsx");
  assert.ok(src.includes("Clinic Administrator"));
  assert.ok(!src.includes("Practice Owner / Lead Doctor"));
});

it("1.5 lib/api.ts removes is_primary and PRIMARY sentinel", () => {
  const src = readRel("lib/api.ts");
  assert.ok(!src.includes("is_primary"));
  assert.ok(!src.includes("primary_only"));
  assert.ok(!src.includes('staffId === "PRIMARY"'));
});

it("1.6 AddAppointmentModal & SlotActionModal show empty-roster warning and require staffId", () => {
  const addSrc = readRel("components/dashboard/calendar/modals/AddAppointmentModal.tsx");
  const slotSrc = readRel("components/dashboard/calendar/modals/SlotActionModal.tsx");
  assert.ok(addSrc.includes("No active doctors in clinic roster"));
  assert.ok(slotSrc.includes("No active doctors in clinic roster"));
  assert.ok(!addSrc.includes("is_primary"));
  assert.ok(!slotSrc.includes("is_primary"));
});

it("1.7 Calendar views & details panel have no Primary Doctor or Practice Owner fallbacks", () => {
  const headerSrc = readRel("components/dashboard/calendar/views/CalendarHeader.tsx");
  const agendaSrc = readRel("components/dashboard/calendar/views/AgendaView.tsx");
  const daySrc = readRel("components/dashboard/calendar/views/DayView.tsx");
  const detailsSrc = readRel("components/dashboard/calendar/panels/AppointmentDetailsPanel.tsx");

  for (const [name, src] of [
    ["CalendarHeader", headerSrc],
    ["AgendaView", agendaSrc],
    ["DayView", daySrc],
    ["AppointmentDetailsPanel", detailsSrc],
  ]) {
    assert.ok(!src.includes("Primary Doctor"), `${name} should not contain 'Primary Doctor'`);
    assert.ok(!src.includes('"PRIMARY"'), `${name} should not contain '"PRIMARY"'`);
    assert.ok(!src.includes("is_primary"), `${name} should not contain 'is_primary'`);
  }
  assert.ok(!headerSrc.includes("Practice Owner"));
});

console.log("============================================================");
console.log(`🏁 SCORECARD: ${passed} / ${passed + failed} Tests Passed (${Math.round((passed / (passed + failed)) * 100)}%)`);
console.log("============================================================");

if (failed > 0) {
  process.exit(1);
}
