import type {
  AppointmentEntry,
  InventoryItem,
  InventorySummaryResponse,
  StaffMember,
} from "@/lib/api";
import { isDoctorRole } from "@/lib/api";
import { format12Hour, formatDateToYYYYMMDD } from "../calendar/calendarUtils";

export interface DailyVolumePoint {
  dateStr: string;
  dayLabel: string;
  count: number;
  isToday: boolean;
}

export interface StatusBreakdownMetrics {
  total: number;
  booked: number;
  completed: number;
  cancelled: number;
}

export interface DoctorLoadRow {
  id: string;
  name: string;
  speciality: string;
  count: number;
  /** Share of today's active (non-cancelled) visits handled by this doctor, 0-100. */
  sharePct: number;
  totalActive: number;
}

export interface OverviewKpiSummary {
  todayTotal: number;
  todayBooked: number;
  todayCompleted: number;
  todayCancelled: number;
  todayRemaining: number;
  upcomingBooked: number;
  totalCompleted: number;
  completionRatePct: number | null;
  nextAppointmentLabel: string | null;
  activeStaffCount: number;
  totalStaffCount: number;
  activeDoctorCount: number;
  onLeaveStaffCount: number;
  inventoryTotalUnits: number | null;
  inventoryLowCount: number;
  inventoryOutCount: number;
}

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

function padTime12(time24?: string): string {
  const formatted = format12Hour(time24 || "");
  return /^\d:/.test(formatted) ? `0${formatted}` : formatted;
}

export function formatSlotWindow12Hour(start?: string, end?: string): string {
  const s = padTime12(start);
  const e = padTime12(end);
  if (s && e) return `${s} - ${e}`;
  if (s) return s;
  if (start && end) return `${start} - ${end}`;
  return start || "Scheduled";
}

/** Parses "HH:MM" / "HH:MM:SS" into minutes since midnight; null when malformed or out of range. */
export function toMinutes(time24?: string | null): number | null {
  if (!time24) return null;
  const [hStr, mStr] = time24.split(":");
  const h = parseInt(hStr, 10);
  const m = parseInt(mStr ?? "0", 10);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

/**
 * Builds the "Morning session • 09:30 AM – 01:00 PM" subtitle from today's
 * appointments (earliest start to latest end). Returns null when empty.
 */
export function buildSessionWindowLabel(appointments: AppointmentEntry[]): string | null {
  let first: AppointmentEntry | null = null;
  let last: AppointmentEntry | null = null;
  for (const appt of appointments) {
    // Cancelled visits must not stretch the session window.
    if (appt.status === "CANCELLED") continue;
    const startMins = toMinutes(appt.start_time);
    const endMins = toMinutes(appt.end_time || appt.start_time);
    if (startMins === null || endMins === null) continue;
    if (!first || startMins < (toMinutes(first.start_time) ?? Infinity)) first = appt;
    if (!last || endMins > (toMinutes(last.end_time || last.start_time) ?? -Infinity)) last = appt;
  }
  if (!first || !last) return null;
  const startMins = toMinutes(first.start_time) ?? 0;
  const session =
    startMins < 12 * 60
      ? "Morning session"
      : startMins < 17 * 60
        ? "Afternoon session"
        : "Evening session";
  return `${session} • ${padTime12(first.start_time)} – ${padTime12(last.end_time || last.start_time)}`;
}

export function countRemainingToday(
  todayAppointments: AppointmentEntry[],
  now: Date = new Date()
): number {
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  return todayAppointments.filter((appt) => {
    if (appt.status !== "BOOKED") return false;
    const mins = toMinutes(appt.start_time);
    return mins !== null && mins >= nowMinutes;
  }).length;
}

export function buildWeeklyVolumeSeries(
  appointments: AppointmentEntry[],
  referenceDate: Date = new Date()
): {
  points: DailyVolumePoint[];
  totalWeekVisits: number;
  trendLabel: string | null;
} {
  const countsByDate = new Map<string, number>();
  for (const appt of appointments) {
    if (!appt.date || appt.status === "CANCELLED") continue;
    countsByDate.set(appt.date, (countsByDate.get(appt.date) || 0) + 1);
  }

  const points: DailyVolumePoint[] = [];
  const todayStr = formatDateToYYYYMMDD(referenceDate);

  for (let offset = 6; offset >= 0; offset--) {
    const d = new Date(
      referenceDate.getFullYear(),
      referenceDate.getMonth(),
      referenceDate.getDate() - offset
    );
    const dateStr = formatDateToYYYYMMDD(d);
    points.push({
      dateStr,
      dayLabel: WEEKDAY_SHORT[d.getDay()],
      count: countsByDate.get(dateStr) || 0,
      isToday: dateStr === todayStr,
    });
  }

  const totalWeekVisits = points.reduce((sum, p) => sum + p.count, 0);
  const firstHalf = points.slice(0, 3).reduce((sum, p) => sum + p.count, 0);
  const secondHalf = points.slice(4, 7).reduce((sum, p) => sum + p.count, 0);

  let trendLabel: string | null = null;
  if (firstHalf > 0) {
    const diffPct = Math.round(((secondHalf - firstHalf) / firstHalf) * 100);
    trendLabel = `${diffPct >= 0 ? "+" : ""}${diffPct}%`;
  } else if (secondHalf > 0) {
    trendLabel = `${secondHalf} recent`;
  }

  return { points, totalWeekVisits, trendLabel };
}

export function buildAreaChartGeometry(points: DailyVolumePoint[]): {
  coords: Array<{ x: number; y: number; point: DailyVolumePoint }>;
  linePath: string;
  areaPath: string;
} {
  const minX = 24;
  const maxX = 396;
  const baseY = 122;
  const topY = 22;
  const spanX = points.length > 1 ? (maxX - minX) / (points.length - 1) : 0;
  const maxCount = Math.max(...points.map((p) => p.count), 1);

  const coords = points.map((point, idx) => {
    const x = Math.round((minX + idx * spanX) * 10) / 10;
    const ratio = point.count / maxCount;
    const y =
      point.count === 0
        ? baseY
        : Math.round((baseY - ratio * (baseY - topY)) * 10) / 10;
    return { x, y, point };
  });

  if (coords.length === 0) {
    return { coords: [], linePath: "", areaPath: "" };
  }

  if (coords.length === 1) {
    const { x, y } = coords[0];
    return {
      coords,
      linePath: `M ${x} ${y}`,
      areaPath: `M ${x} ${y} L ${x} ${baseY} Z`,
    };
  }

  let linePath = `M ${coords[0].x} ${coords[0].y}`;
  for (let i = 1; i < coords.length; i++) {
    const prev = coords[i - 1];
    const curr = coords[i];
    const midX = Math.round(((prev.x + curr.x) / 2) * 10) / 10;
    linePath += ` C ${midX} ${prev.y}, ${midX} ${curr.y}, ${curr.x} ${curr.y}`;
  }

  const last = coords[coords.length - 1];
  const first = coords[0];
  const areaPath = `${linePath} L ${last.x} ${baseY} L ${first.x} ${baseY} Z`;

  return { coords, linePath, areaPath };
}

export function buildDoctorLoadRows(
  staff: StaffMember[],
  todayAppointments: AppointmentEntry[]
): DoctorLoadRow[] {
  const activeDoctors = staff.filter(
    (s) => s.status?.toLowerCase() === "active" && isDoctorRole(s.role)
  );

  const countByStaffId = new Map<string, number>();
  // Name matching is only a fallback for legacy rows that carry no staff_id, so a
  // visit explicitly assigned to one doctor is never attributed to a namesake.
  const countByUnassignedName = new Map<string, number>();
  let totalActive = 0;
  for (const appt of todayAppointments) {
    if (appt.status === "CANCELLED") continue;
    totalActive += 1;
    if (appt.staff_id) {
      countByStaffId.set(
        appt.staff_id,
        (countByStaffId.get(appt.staff_id) || 0) + 1
      );
      continue;
    }
    const nameKey = (appt.staff_name || appt.doctor_name || "").trim().toLowerCase();
    if (nameKey) {
      countByUnassignedName.set(nameKey, (countByUnassignedName.get(nameKey) || 0) + 1);
    }
  }

  const rows = activeDoctors.map((doc) => {
    const fullName = (doc.full_name || "").trim();
    const byId = countByStaffId.get(doc.id) ?? 0;
    const byName = fullName ? countByUnassignedName.get(fullName.toLowerCase()) ?? 0 : 0;
    const count = byId + byName;
    return {
      id: doc.id,
      name: fullName || "Doctor",
      speciality: doc.speciality?.trim() || doc.role || "Doctor",
      count,
      sharePct: totalActive > 0 ? Math.round((count / totalActive) * 100) : 0,
      totalActive,
    };
  });

  return rows
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 3);
}

export function formatNumericStock(value: string | number | null | undefined): number {
  const parsed = typeof value === "number" ? value : Number(value ?? 0);
  if (!Number.isFinite(parsed)) return 0;
  return Math.round(parsed);
}

export function buildStatusBreakdown(
  appointments: AppointmentEntry[]
): StatusBreakdownMetrics {
  let booked = 0;
  let completed = 0;
  let cancelled = 0;
  for (const appt of appointments) {
    if (appt.status === "COMPLETED") completed += 1;
    else if (appt.status === "CANCELLED") cancelled += 1;
    else booked += 1;
  }
  return {
    total: booked + completed + cancelled,
    booked,
    completed,
    cancelled,
  };
}

export function selectInventoryAlertItems(items: InventoryItem[]): InventoryItem[] {
  const rank = (status: InventoryItem["stock_status"]) =>
    status === "OUT_OF_STOCK" ? 0 : status === "LOW_STOCK" ? 1 : 2;
  return items
    .filter(
      (item) =>
        item.is_active &&
        (item.stock_status === "OUT_OF_STOCK" || item.stock_status === "LOW_STOCK")
    )
    .sort(
      (a, b) =>
        rank(a.stock_status) - rank(b.stock_status) ||
        formatNumericStock(a.usable_quantity) - formatNumericStock(b.usable_quantity)
    )
    .slice(0, 3);
}

export function computeCompletionRate(
  completed: number,
  booked: number
): number | null {
  const activeTotal = completed + booked;
  if (activeTotal <= 0) return null;
  return Math.round((completed / activeTotal) * 1000) / 10;
}

export function computeNextUpcomingLabel(
  todayAppointments: AppointmentEntry[],
  now: Date = new Date()
): string | null {
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const upcoming = todayAppointments
    .filter((appt) => appt.status === "BOOKED")
    .map((appt) => ({ appt, mins: toMinutes(appt.start_time) }))
    .filter(
      (entry): entry is { appt: AppointmentEntry; mins: number } =>
        entry.mins !== null && entry.mins >= nowMinutes
    )
    .sort((a, b) => a.mins - b.mins);

  if (upcoming.length === 0) return null;
  return format12Hour(upcoming[0].appt.start_time) || upcoming[0].appt.start_time;
}

export function summarizeInventoryUnits(
  summary: InventorySummaryResponse | null
): number | null {
  if (!summary) return null;
  return formatNumericStock(summary.total_available_stock);
}

export interface AppointmentPageLike {
  items?: AppointmentEntry[] | null;
  total?: number | null;
  next_cursor?: string | null;
  has_more?: boolean | null;
}

/**
 * Follows keyset `next_cursor` pages (server caps page_size at 100) so busy
 * clinics are never silently truncated. De-duplicates by id, stops on a
 * repeated cursor, and caps work at `maxPages` (reporting `truncated`).
 */
export async function collectAppointmentPages(
  fetchPage: (cursor?: string) => Promise<AppointmentPageLike>,
  maxPages = 10
): Promise<{ items: AppointmentEntry[]; total: number; truncated: boolean }> {
  const items: AppointmentEntry[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  let total = 0;

  for (let pageNo = 1; pageNo <= Math.max(1, maxPages); pageNo++) {
    const page = await fetchPage(cursor);
    for (const item of page.items || []) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      items.push(item);
    }
    if (pageNo === 1 && typeof page.total === "number") total = page.total;
    const next = page.has_more ? page.next_cursor : null;
    if (!next || next === cursor) {
      return { items, total: Math.max(total, items.length), truncated: false };
    }
    cursor = next;
  }
  return { items, total: Math.max(total, items.length), truncated: true };
}
