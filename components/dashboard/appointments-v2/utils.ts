import {
  AvailableSlot,
  CalendarEvent,
  DoctorWorkingHoursResponse,
  Practitioner,
} from "@/lib/api";
import { MatrixColumn, MatrixSummaryCounts, QueueStage, SlotRow } from "./types";

const SHORT_MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

export const FULL_MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const SHORT_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function getTodayLocalStr(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function parseLocalDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDaysLocal(dateStr: string, delta: number): string {
  const dt = parseLocalDate(dateStr);
  dt.setDate(dt.getDate() + delta);
  return getTodayLocalStr(dt);
}

export function formatDateChipLabel(dateStr: string, todayStr: string): string {
  const dt = parseLocalDate(dateStr);
  const prefix = dateStr === todayStr ? "Today, " : `${SHORT_WEEKDAYS[dt.getDay()]}, `;
  return `${prefix}${dt.getDate()} ${SHORT_MONTHS[dt.getMonth()]}`;
}

export function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function minutesToHHMM(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function formatCompact12Hour(hhmm: string): string {
  const [hRaw, mRaw] = hhmm.split(":").map(Number);
  const h = hRaw || 0;
  const m = mRaw || 0;
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, "0")}`;
}

export function formatFull12Hour(hhmm: string): string {
  const [hRaw, mRaw] = hhmm.split(":").map(Number);
  const h = hRaw || 0;
  const m = mRaw || 0;
  const period = h >= 12 ? "PM" : "AM";
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, "0")} ${period}`;
}

export function isSlotElapsed(
  dateStr: string,
  endHHMM: string,
  now: Date = new Date()
): boolean {
  const todayStr = getTodayLocalStr(now);
  if (dateStr < todayStr) return true;
  if (dateStr > todayStr) return false;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  return timeToMinutes(endHHMM) <= nowMinutes;
}

export function getClosedDayReason(
  dateStr: string,
  workingHours: DoctorWorkingHoursResponse | null,
  events: CalendarEvent[]
): string {
  const holiday = events.find((e) => e.type === "HOLIDAY");
  if (holiday) {
    return holiday.reason ? `Clinic closed: ${holiday.reason}` : "Clinic closed (Holiday)";
  }

  const dt = parseLocalDate(dateStr);
  // Backend schema convention matches JS getDay(): 0=Sun, 1=Mon ... 6=Sat
  const jsDay = dt.getDay();

  if (workingHours?.closed_days?.includes(jsDay)) {
    return `Clinic closed on ${SHORT_WEEKDAYS[jsDay]}s`;
  }

  if (!workingHours && jsDay === 0) {
    return "Clinic closed on Sundays";
  }

  return "";
}

export function findNextOpenDate(
  startDate: string,
  maxDate: string,
  workingHours: DoctorWorkingHoursResponse | null,
  maxLookaheadDays: number = 14
): string {
  let candidate = startDate;
  for (let i = 0; i < maxLookaheadDays && candidate <= maxDate; i++) {
    if (!getClosedDayReason(candidate, workingHours, [])) {
      return candidate;
    }
    candidate = addDaysLocal(candidate, 1);
  }
  return startDate;
}

/**
 * Build 30-minute time slot rows from the clinic's working hours for the selected day.
 * Includes any appointment start times outside the configured shifts so real bookings are never hidden.
 */
export function buildDailySlotRows(
  dateStr: string,
  workingHours: DoctorWorkingHoursResponse | null,
  events: CalendarEvent[]
): SlotRow[] {
  const dt = parseLocalDate(dateStr);
  // Backend schema convention matches JS getDay(): 0=Sun, 1=Mon ... 6=Sat
  const dayKey = String(dt.getDay());
  const rawShifts =
    workingHours?.day_schedules?.[dayKey] ??
    workingHours?.shifts ?? [
      { id: "morning", label: "Morning", start: "09:00", end: "13:00", enabled: true },
      { id: "evening", label: "Evening", start: "14:00", end: "18:00", enabled: true },
    ];

  const enabledShifts = rawShifts
    .filter((s) => s.enabled && timeToMinutes(s.end) > timeToMinutes(s.start))
    .sort((a, b) => timeToMinutes(a.start) - timeToMinutes(b.start));

  const slotMap = new Map<string, SlotRow>();

  if (enabledShifts.length > 0) {
    const minStart = timeToMinutes(enabledShifts[0].start);
    const maxEnd = Math.max(...enabledShifts.map((s) => timeToMinutes(s.end)));

    for (let t = minStart; t + 30 <= maxEnd; t += 30) {
      const start = minutesToHHMM(t);
      const end = minutesToHHMM(t + 30);
      const inShift = enabledShifts.some(
        (s) => t >= timeToMinutes(s.start) && t + 30 <= timeToMinutes(s.end)
      );
      slotMap.set(start, {
        start,
        end,
        label: formatCompact12Hour(start),
        isBreak: !inShift,
      });
    }
  }

  for (const ev of events) {
    if (ev.type !== "APPOINTMENT") continue;
    const start = ev.start.slice(0, 5);
    if (!slotMap.has(start)) {
      const end = ev.end ? ev.end.slice(0, 5) : minutesToHHMM(timeToMinutes(start) + 30);
      slotMap.set(start, {
        start,
        end,
        label: formatCompact12Hour(start),
        isBreak: false,
      });
    }
  }

  return Array.from(slotMap.values()).sort(
    (a, b) => timeToMinutes(a.start) - timeToMinutes(b.start)
  );
}

/**
 * Resolve visible practitioner columns. Returns [] when the clinic has no active staff doctors
 * (never synthesizes a non-UUID "primary" practitioner, per Issue #99).
 */
export function resolveMatrixColumns(
  practitioners: Practitioner[],
  selectedDoctorId: string | null
): MatrixColumn[] {
  const base: MatrixColumn[] = practitioners.map((p) => ({
    id: p.id,
    name: p.name,
    role: p.role,
  }));

  if (selectedDoctorId && selectedDoctorId !== "ALL") {
    const match = base.find((c) => c.id === selectedDoctorId);
    return match ? [match] : base;
  }
  return base;
}

export function eventMatchesColumn(ev: CalendarEvent, colId: string): boolean {
  return ev.staff_id === colId;
}

/**
 * Pre-index appointment events by `${staffId}|${HH:MM}` for O(1) cell lookups.
 * Active BOOKED/COMPLETED bookings take priority over CANCELLED entries on the same slot.
 */
export function buildCellEventMap(
  events: CalendarEvent[]
): Map<string, CalendarEvent> {
  const map = new Map<string, CalendarEvent>();
  for (const ev of events) {
    if (ev.type !== "APPOINTMENT" || !ev.staff_id) continue;
    const key = `${ev.staff_id}|${ev.start.slice(0, 5)}`;
    const existing = map.get(key);
    if (!existing || (existing.status === "CANCELLED" && ev.status !== "CANCELLED")) {
      map.set(key, ev);
    }
  }
  return map;
}

export function filterLeaveEvents(events: CalendarEvent[]): CalendarEvent[] {
  return events.filter((ev) => ev.type === "LEAVE" || ev.type === "BLOCKED");
}

export function isDoctorOnLeaveAtSlot(
  leaveEvents: CalendarEvent[],
  colId: string,
  slotStart: string,
  slotEnd: string
): CalendarEvent | undefined {
  if (leaveEvents.length === 0) return undefined;
  const sMin = timeToMinutes(slotStart);
  const eMin = timeToMinutes(slotEnd);
  return leaveEvents.find((ev) => {
    if (ev.staff_id && ev.staff_id !== colId) return false;
    const evStart = timeToMinutes(ev.start.slice(0, 5));
    const evEnd = timeToMinutes(ev.end.slice(0, 5));
    return sMin < evEnd && eMin > evStart;
  });
}

export function stripStageTag(notes?: string): string {
  if (!notes) return "";
  return notes.replace(/\s*\[stage:(Waiting|Consult)\]\s*/g, " ").trim();
}

export function resolveQueueStage(
  ev: CalendarEvent,
  stageOverrides: Record<string, "Waiting" | "Consult">
): QueueStage {
  if (ev.status === "COMPLETED") return "Completed";
  if (ev.status === "CANCELLED") return "Cancelled";
  const key = ev.appointment_id || ev.id;
  if (key && stageOverrides[key]) {
    return stageOverrides[key];
  }
  if (ev.notes) {
    if (ev.notes.includes("[stage:Consult]")) return "Consult";
    if (ev.notes.includes("[stage:Waiting]")) return "Waiting";
  }
  return "Booked";
}

export function computeSummaryCounts(
  events: CalendarEvent[],
  columns: MatrixColumn[],
  slotRows: SlotRow[],
  selectedDoctorId: string | null,
  closedReason: string,
  dateStr: string,
  stageOverrides: Record<string, "Waiting" | "Consult"> = {},
  now: Date = new Date()
): MatrixSummaryCounts {
  let booked = 0;
  let waiting = 0;
  let consult = 0;
  let completed = 0;

  for (const ev of events) {
    if (ev.type !== "APPOINTMENT") continue;
    if (selectedDoctorId && selectedDoctorId !== "ALL" && !eventMatchesColumn(ev, selectedDoctorId)) {
      continue;
    }
    const stage = resolveQueueStage(ev, stageOverrides);
    if (stage === "Booked") booked++;
    else if (stage === "Waiting") waiting++;
    else if (stage === "Consult") consult++;
    else if (stage === "Completed") completed++;
  }

  let free: number | null = null;
  if (columns.length === 1) {
    if (closedReason) {
      free = 0;
    } else {
      const colId = columns[0].id;
      const cellMap = buildCellEventMap(events);
      const leaveEvents = filterLeaveEvents(events);
      free = slotRows.filter((row) => {
        if (row.isBreak) return false;
        if (isSlotElapsed(dateStr, row.end, now)) return false;
        const appt = cellMap.get(`${colId}|${row.start}`);
        if (appt && appt.status !== "CANCELLED") return false;
        if (isDoctorOnLeaveAtSlot(leaveEvents, colId, row.start, row.end)) return false;
        return true;
      }).length;
    }
  }

  return { booked, waiting, consult, completed, free };
}

export function filterAvailableSlotsForPicker(
  slots: AvailableSlot[],
  dateStr: string,
  now: Date = new Date()
): AvailableSlot[] {
  return slots.filter((s) => !isSlotElapsed(dateStr, s.end.slice(0, 5), now));
}
