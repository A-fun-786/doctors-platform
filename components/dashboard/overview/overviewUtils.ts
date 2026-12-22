import {
  AppointmentEntry,
  canDispatchInventory,
  DoctorMeResponse,
  DoctorWorkingHoursResponse,
  hasInventoryAccess,
  InventoryItem,
  InventorySummaryResponse,
  isDoctorRole,
  isPharmacistRole,
  Practitioner,
} from "@/lib/api";
import { format12Hour } from "../calendar/calendarUtils";
import { OverviewPermissions, OverviewQueueStage, OverviewRole } from "./types";

const SHORT_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SHORT_MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

export function resolveOverviewRole(
  doctor: Pick<DoctorMeResponse, "user_type" | "role">
): OverviewRole {
  if (doctor.user_type !== "staff") {
    return "Admin";
  }
  if (isDoctorRole(doctor.role)) {
    return "Doctor";
  }
  if (isPharmacistRole(doctor.role)) {
    return "Pharmacist";
  }
  const normalized = (doctor.role || "").trim().toLowerCase();
  if (normalized.includes("nurse")) {
    return "Nurse";
  }
  if (
    normalized.includes("reception") ||
    normalized.includes("front desk") ||
    normalized.includes("frontdesk")
  ) {
    return "Receptionist";
  }
  return "Other";
}

/**
 * Derive exact UI capabilities and visible modules from both the user's role
 * and their granted permission flags (`can_manage_inventory`, `can_manage_staff`, `user_type`).
 */
export function resolveOverviewPermissions(
  doctor: Pick<
    DoctorMeResponse,
    "user_type" | "role" | "can_manage_staff" | "can_manage_inventory" | "scope"
  >
): OverviewPermissions {
  const role = resolveOverviewRole(doctor);
  const isOwner = doctor.user_type !== "staff";
  const isStaffDoctor = !isOwner && role === "Doctor";

  const canViewAppointments = role !== "Pharmacist";
  const canBookAppointments = canViewAppointments && !isStaffDoctor;
  const canCompleteAppointments = isStaffDoctor;
  const canViewInventory = hasInventoryAccess(doctor);
  const canDispatch = canDispatchInventory(doctor);
  const canManageStaff = doctor.can_manage_staff !== false;
  const canManageSettings = isOwner;

  const accessibleModules: string[] = [];
  if (canViewAppointments) accessibleModules.push("Appointments");
  if (canViewInventory) {
    accessibleModules.push(canDispatch ? "Inventory & Dispatch" : "Inventory (View)");
  }
  if (canManageStaff) accessibleModules.push("Manage Staff");
  if (canManageSettings) accessibleModules.push("Settings");

  return {
    role,
    isOwner,
    canViewAppointments,
    canBookAppointments,
    canCompleteAppointments,
    canViewInventory,
    canDispatchInventory: canDispatch,
    canManageStaff,
    canManageSettings,
    accessibleModules,
  };
}

export function getRoleSubtitleLabel(
  role: OverviewRole,
  rawRole?: string | null
): string {
  if (role === "Admin") return "Clinic owner";
  return rawRole?.trim() || role;
}

export function getTimeGreeting(now: Date = new Date()): string {
  const h = now.getHours();
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}

export function formatOverviewDate(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return `${SHORT_WEEKDAYS[dt.getDay()]}, ${dt.getDate()} ${SHORT_MONTHS[dt.getMonth()]} ${dt.getFullYear()}`;
}

export function formatOverviewInr(amountRupees: number): string {
  return `\u20b9${Math.round(amountRupees).toLocaleString("en-IN")}`;
}

export function formatOverviewTxTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function resolveAppointmentStage(
  appt: AppointmentEntry,
  stageOverrides: Record<string, "Checked in" | "With doctor">
): OverviewQueueStage {
  if (appt.status === "COMPLETED") return "Done";
  if (appt.status === "CANCELLED") return "Cancelled";
  if (stageOverrides[appt.id]) {
    return stageOverrides[appt.id];
  }
  if (appt.notes) {
    if (appt.notes.includes("[stage:Consult]")) return "With doctor";
    if (appt.notes.includes("[stage:Waiting]")) return "Checked in";
  }
  return "Booked";
}

export function getStageTagVariant(stage: OverviewQueueStage): "g" | "w" | "b" | "" {
  if (stage === "Done") return "g";
  if (stage === "With doctor") return "w";
  if (stage === "Checked in") return "b";
  return "";
}

export function sortAppointmentsByTime(appointments: AppointmentEntry[]): AppointmentEntry[] {
  return appointments
    .filter((a) => a.status !== "CANCELLED")
    .slice()
    .sort((a, b) => a.start_time.localeCompare(b.start_time));
}

/** O(N) lookup map from appointment ID to 1-based queue token number. */
export function buildTokenMap(sortedAppointments: AppointmentEntry[]): Map<string, number> {
  const map = new Map<string, number>();
  sortedAppointments.forEach((appt, idx) => {
    map.set(appt.id, idx + 1);
  });
  return map;
}

export interface AppointmentStageCounts {
  booked: number;
  checkedIn: number;
  withDoctor: number;
  done: number;
}

/** Single-pass O(N) stage counter for today's active appointments. */
export function summarizeAppointments(
  sortedAppointments: AppointmentEntry[],
  stageOverrides: Record<string, "Checked in" | "With doctor">
): AppointmentStageCounts {
  const counts: AppointmentStageCounts = {
    booked: 0,
    checkedIn: 0,
    withDoctor: 0,
    done: 0,
  };
  for (const appt of sortedAppointments) {
    const stage = resolveAppointmentStage(appt, stageOverrides);
    if (stage === "Done") counts.done++;
    else if (stage === "With doctor") counts.withDoctor++;
    else if (stage === "Checked in") counts.checkedIn++;
    else if (stage === "Booked") counts.booked++;
  }
  return counts;
}

export interface DoctorProgressItem {
  id: string;
  name: string;
  seen: number;
  total: number;
  percent: number;
}

/** O(P + A) per-doctor consultation progress calculation. */
export function computeDoctorProgress(
  practitioners: Practitioner[],
  appointments: AppointmentEntry[]
): DoctorProgressItem[] {
  const totals = new Map<string, { seen: number; total: number }>();
  for (const appt of appointments) {
    if (appt.status === "CANCELLED" || !appt.staff_id) continue;
    const entry = totals.get(appt.staff_id) || { seen: 0, total: 0 };
    entry.total += 1;
    if (appt.status === "COMPLETED") {
      entry.seen += 1;
    }
    totals.set(appt.staff_id, entry);
  }

  return practitioners.map((p) => {
    const stat = totals.get(p.id) || { seen: 0, total: 0 };
    return {
      id: p.id,
      name: p.name,
      seen: stat.seen,
      total: stat.total,
      percent: stat.total > 0 ? Math.round((stat.seen / stat.total) * 100) : 0,
    };
  });
}

export function getLowOrOutStockCount(
  summary: InventorySummaryResponse | null
): number {
  if (!summary) return 0;
  return (summary.low_stock_count ?? 0) + (summary.out_of_stock_count ?? 0);
}

export interface StockAlertRow {
  id: string;
  name: string;
  badge: string;
}

export function buildStockAlerts(items: InventoryItem[]): StockAlertRow[] {
  return items
    .filter(
      (item) =>
        item.stock_status === "OUT_OF_STOCK" ||
        item.stock_status === "LOW_STOCK" ||
        Number(item.expiring_soon_quantity) > 0 ||
        Number(item.expired_quantity) > 0
    )
    .slice(0, 6)
    .map((item) => {
      let badge = `${item.usable_quantity} left`;
      if (item.stock_status === "OUT_OF_STOCK") {
        badge = "Out of stock";
      } else if (Number(item.expired_quantity) > 0) {
        badge = `${item.expired_quantity} expired`;
      } else if (Number(item.expiring_soon_quantity) > 0 && item.nearest_expiry_date) {
        badge = `Exp ${item.nearest_expiry_date.slice(0, 7)}`;
      }
      return {
        id: item.id,
        name: item.name,
        badge,
      };
    });
}

export interface ShiftSessionRow {
  label: string;
  range: string;
  isBreak?: boolean;
}

export function buildTodaySessions(
  dateStr: string,
  workingHours: DoctorWorkingHoursResponse | null
): ShiftSessionRow[] {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dayKey = String(new Date(y, (m || 1) - 1, d || 1).getDay());
  const rawShifts = workingHours?.day_schedules?.[dayKey] ?? workingHours?.shifts ?? [];
  const enabled = rawShifts
    .filter((s) => s.enabled)
    .sort((a, b) => a.start.localeCompare(b.start));

  if (enabled.length === 0) return [];

  const rows: ShiftSessionRow[] = enabled.map((s) => ({
    label: s.label || "Shift",
    range: `${format12Hour(s.start)} – ${format12Hour(s.end)}`,
  }));

  if (enabled.length >= 2 && enabled[1].start > enabled[0].end) {
    rows.push({
      label: "Break",
      range: `${format12Hour(enabled[0].end)} – ${format12Hour(enabled[1].start)}`,
      isBreak: true,
    });
  }

  return rows;
}

export interface PharmacySaleLineInput {
  name: string;
  qty: number;
  rateRupees: number;
  availableStock: number;
}

export interface PharmacySaleTotals {
  subtotal: number;
  discountRupees: number;
  gstRupees: number;
  totalRupees: number;
}

export function computePharmacySaleTotals(
  lines: Pick<PharmacySaleLineInput, "qty" | "rateRupees">[],
  discountPct: number | string
): PharmacySaleTotals {
  const subtotal = lines.reduce(
    (sum, line) => sum + Math.max(0, line.qty) * Math.max(0, line.rateRupees),
    0
  );
  const clampedDiscount = Math.min(100, Math.max(0, Number(discountPct) || 0));
  const totalRupees = Math.round(subtotal * (1 - clampedDiscount / 100));
  const discountRupees = subtotal - totalRupees;
  const gstRupees = totalRupees - totalRupees / 1.05;
  return { subtotal, discountRupees, gstRupees, totalRupees };
}

export function validatePharmacySale(
  customerName: string,
  lines: PharmacySaleLineInput[]
): string | null {
  if (!customerName.trim()) {
    return "Enter a patient or customer name at the top.";
  }
  if (lines.length === 0) {
    return "Add at least one medicine.";
  }
  const overStock = lines.find(
    (line) => line.qty <= 0 || line.qty > line.availableStock
  );
  if (overStock) {
    return `Quantity for ${overStock.name} exceeds available stock.`;
  }
  return null;
}
