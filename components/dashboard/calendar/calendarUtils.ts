import { CalendarEvent } from "@/lib/api";
import { logger } from "@/lib/logger";
import { WeekDayItem, MiniCalDayItem, DayStatusInfo } from "./types";
import { DAY_NAMES, BREAK_TIME_LABEL } from "./constants";

/**
 * Format 24-hour time "HH:MM" to 12-hour "h:MM AM/PM"
 */
export function format12Hour(time24: string): string {
  if (!time24) return "";
  const [hStr, mStr] = time24.split(":");
  let h = parseInt(hStr, 10);
  if (Number.isNaN(h) || h < 0 || h > 23) return "";
  const mNum = mStr !== undefined ? parseInt(mStr, 10) : 0;
  if (Number.isNaN(mNum) || mNum < 0 || mNum > 59) return "";
  const m = String(mNum).padStart(2, "0");
  const ampm = h >= 12 ? "PM" : "AM";
  h = h % 12;
  if (h === 0) h = 12;
  return `${h}:${m} ${ampm}`;
}

/**
 * Format 24-hour time "HH:MM" to compact 12-hour "hAM/PM" or "h:MMAM/PM" for tight mobile badges.
 */
export function formatCompact12Hour(time24: string): string {
  const full = format12Hour(time24);
  if (!full) return "";
  return full.replace(":00 ", " ").replace(/\s+(AM|PM)$/i, "$1");
}

/**
 * Convert 24-hour time "HH:MM" to minutes from midnight
 */
export function timeToMinutes(time24: string): number {
  if (!time24) return 0;
  const [hStr, mStr] = time24.split(":");
  const h = parseInt(hStr, 10) || 0;
  const m = parseInt(mStr, 10) || 0;
  return h * 60 + m;
}

/**
 * Convert minutes from midnight to 24-hour "HH:MM"
 */
export function minutesToTime24(minutes: number): string {
  const clamped = Math.min(23 * 60 + 59, Math.max(0, minutes));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${h.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")}`;
}

/**
 * Add minutes (default 30) to a 24-hour "HH:MM" string
 */
export function addMinutesToTime(time24: string, mins: number = 30): string {
  return minutesToTime24(timeToMinutes(time24) + mins);
}

/**
 * Match a slot start time (e.g. "10:30") to a 30-minute row label (e.g. "10:30 AM")
 */
export function getSlot30MinKey(time24: string): string {
  if (!time24) return "";
  return format12Hour(time24);
}

/**
 * Given a time row label (e.g. "9:30 AM"), return its 24-hour start and end bounds
 */
export function getTimeRowRange(timeRow: string): { start: string; end: string } {
  const [timePart, ampm] = timeRow.split(" ");
  const [hStr, mStr] = (timePart || "9:00").split(":");
  let h = parseInt(hStr, 10);
  const m = parseInt(mStr || "0", 10);
  if (ampm === "PM" && h !== 12) h += 12;
  if (ampm === "AM" && h === 12) h = 0;
  const start = `${h.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")}`;
  const end = addMinutesToTime(start, 30);
  return { start, end };
}

/**
 * Check if two time intervals [startA, endA) and [startB, endB) overlap
 */
export function isIntervalOverlapping(
  startA: string,
  endA: string,
  startB: string,
  endB: string
): boolean {
  const a1 = timeToMinutes(startA);
  let a2 = timeToMinutes(endA);
  if (a2 <= a1) a2 = 24 * 60; // handles full day or midnight
  const b1 = timeToMinutes(startB);
  let b2 = timeToMinutes(endB);
  if (b2 <= b1) b2 = 24 * 60;
  return a1 < b2 && a2 > b1;
}

/**
 * Check if a calendar event overlaps with a given 30-minute slot window
 */
export function doesEventOverlapSlot(
  event: CalendarEvent,
  slotStart: string,
  slotEnd: string
): boolean {
  return isIntervalOverlapping(event.start, event.end, slotStart, slotEnd);
}

/**
 * Find conflicting booked appointments or clinic-wide leaves/blocks that collide with a target window.
 * When targetStaffId is provided, only appointment conflicts for that selected doctor are returned,
 * allowing multiple doctors to have concurrent bookings. LEAVE, BLOCKED, and HOLIDAY apply clinic-wide.
 */
export function isBlockingScheduleEvent(ev: CalendarEvent): boolean {
  const evType = (ev.type || "").toUpperCase();
  return (
    evType !== "APPOINTMENT" &&
    evType !== "AVAILABLE" &&
    (ev.status || "").toUpperCase() !== "CANCELLED"
  );
}

export function findConflictingEvents(
  start: string,
  end: string,
  events: CalendarEvent[],
  targetStaffId?: string | null
): CalendarEvent[] {
  return events.filter((ev) => {
    if ((ev.status || "").toUpperCase() === "CANCELLED") return false;
    const evType = (ev.type || "").toUpperCase();
    if (evType === "AVAILABLE") return false;
    if (!isIntervalOverlapping(start, end, ev.start, ev.end)) return false;

    // If target doctor is specified, only flag appointment conflicts with that specific doctor
    if (targetStaffId !== undefined) {
      const target = targetStaffId || null;
      if (evType === "APPOINTMENT") {
        const evStaff = ev.staff_id || null;
        return evStaff === target;
      }
      // Clinic-wide Holiday, Leave, and Blocked windows apply to all doctors
      return true;
    }

    return true;
  });
}


/**
 * Safely format a local Date object into a "YYYY-MM-DD" string
 */
export function formatDateToYYYYMMDD(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Strictly validate a YYYY-MM-DD calendar date string (rejecting empty strings and rollover dates like 2026-02-31).
 */
export function isValidYYYYMMDD(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [y, m, d] = dateStr.split("-").map(Number);
  const parsed = new Date(y, m - 1, d);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.getFullYear() === y &&
    parsed.getMonth() === m - 1 &&
    parsed.getDate() === d
  );
}

export interface PastSlotStatus {
  isPastDate: boolean;
  isElapsedSlot: boolean;
  isPast: boolean;
}

/**
 * Determine whether a local calendar date or today's slot end time ("HH:MM") has already passed.
 * Mirrors backend _validate_slot_not_in_past (date < today, or date === today && end_time <= now).
 */
export function isSlotInPast(
  dateStr: string,
  endTime24?: string,
  now: Date = new Date()
): PastSlotStatus {
  if (!dateStr || !isValidYYYYMMDD(dateStr)) {
    return { isPastDate: false, isElapsedSlot: false, isPast: false };
  }

  const todayStr = formatDateToYYYYMMDD(now);
  if (dateStr < todayStr) {
    return { isPastDate: true, isElapsedSlot: false, isPast: true };
  }

  if (dateStr === todayStr && endTime24 && /^\d{1,2}:\d{2}$/.test(endTime24)) {
    const [hStr, mStr] = endTime24.split(":");
    const endMinutes = Number(hStr) * 60 + Number(mStr);
    const currentMinutes = now.getHours() * 60 + now.getMinutes();
    if (endMinutes <= currentMinutes) {
      return { isPastDate: false, isElapsedSlot: true, isPast: true };
    }
  }

  return { isPastDate: false, isElapsedSlot: false, isPast: false };
}

/**
 * Safely parse a "YYYY-MM-DD" string into a Date at local midnight
 */
export function parseYYYYMMDD(dateStr: string): Date {
  const [yearStr, monthStr, dayStr] = dateStr.split("-");
  const y = parseInt(yearStr, 10);
  const m = parseInt(monthStr, 10) - 1;
  const d = parseInt(dayStr, 10);
  return new Date(y, m, d);
}

/**
 * Compute the Monday of the given date (Monday starts the operational week)
 */
export function getMonday(d: Date): Date {
  const date = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const day = date.getDay();
  const diff = date.getDate() - day + (day === 0 ? -6 : 1);
  return new Date(date.getFullYear(), date.getMonth(), diff);
}

/**
 * Calculate the 7 days of the selected week (Monday to Sunday)
 */
export function generateWeekDays(selectedDate: string): WeekDayItem[] {
  const curDate = parseYYYYMMDD(selectedDate);
  const mon = getMonday(curDate);
  const todayStr = formatDateToYYYYMMDD(new Date());
  const days: WeekDayItem[] = [];

  for (let i = 0; i < 7; i++) {
    const d = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + i);
    const iso = formatDateToYYYYMMDD(d);
    days.push({
      dateStr: iso,
      dayName: DAY_NAMES[i],
      dayNum: d.getDate(),
      isSelected: iso === selectedDate,
      isToday: iso === todayStr,
    });
  }
  return days;
}

/**
 * Compute week range title e.g. "Oct 19 – 25, 2026"
 */
export function computeWeekRangeTitle(currentWeekDays: WeekDayItem[]): string {
  if (currentWeekDays.length === 0) return "";
  const start = parseYYYYMMDD(currentWeekDays[0].dateStr);
  const end = parseYYYYMMDD(currentWeekDays[6].dateStr);

  const startMonth = start.toLocaleDateString("en-US", { month: "short" });
  const endMonth = end.toLocaleDateString("en-US", { month: "short" });
  const startYear = start.getFullYear();
  const endYear = end.getFullYear();

  if (startMonth === endMonth && startYear === endYear) {
    return `${startMonth} ${start.getDate()} – ${end.getDate()}, ${startYear}`;
  }
  return `${startMonth} ${start.getDate()} – ${endMonth} ${end.getDate()}, ${endYear}`;
}

/**
 * Determine operational day badge status (Open, Closed, Holiday) dynamically.
 * Priority:
 * 1. Explicit calendar events: HOLIDAY type event takes highest precedence (Holiday)
 * 2. Full-day LEAVE event takes precedence (On Leave)
 * 3. Doctor's working hours closed_days configuration (Closed)
 * 4. Zero active shifts configured (Closed)
 * 5. Otherwise Clinic Open
 */
export function getDayStatus(
  dateStr: string,
  config?: WorkingHoursConfig,
  events?: CalendarEvent[]
): DayStatusInfo {
  const d = parseYYYYMMDD(dateStr);
  const dayOfWeek = Number.isNaN(d.getTime()) ? new Date().getDay() : d.getDay(); // 0 is Sunday, 1 is Monday, ..., 6 is Saturday

  // 1. Check for HOLIDAY or full-day LEAVE events on this date
  if (events && events.length > 0) {
    const holidayEvent = events.find(
      (ev) =>
        (ev.type || "").toUpperCase() === "HOLIDAY" &&
        (ev.status || "").toUpperCase() !== "CANCELLED"
    );
    if (holidayEvent) {
      return { text: "Holiday", color: "bg-red-50 text-red-600 border-red-200" };
    }

    const fullDayLeave = events.find(
      (ev) =>
        (ev.type || "").toUpperCase() === "LEAVE" &&
        (ev.status || "").toUpperCase() !== "CANCELLED" &&
        ((ev.start === "00:00" && (ev.end === "23:59" || ev.end === "24:00")) ||
          (!ev.start && !ev.end))
    );
    if (fullDayLeave) {
      return { text: "On Leave", color: "bg-amber-50 text-amber-700 border-amber-200" };
    }
  }

  // 2. Evaluate doctor's configured closed days & per-day shifts
  const dayShifts = getShiftsForDay(config, dayOfWeek);
  const enabledShifts = dayShifts.filter((s) => s.enabled);
  if (enabledShifts.length === 0) {
    return { text: "Closed", color: "bg-red-50 text-red-600 border-red-200" };
  }
  return { text: "Clinic Open", color: "bg-brand-50 text-brand-700 border-brand-200" };
}

/**
 * Generate 7xN grid cells for the mini calendar, matching Google Calendar layout & real dates
 */
export function generateMiniCalDays(
  miniCalMonth: Date,
  selectedDate: string,
  eventsGetter?: (dateStr: string) => CalendarEvent[]
): MiniCalDayItem[] {
  const year = miniCalMonth.getFullYear();
  const month = miniCalMonth.getMonth();
  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);

  const todayStr = formatDateToYYYYMMDD(new Date());

  const selDate = parseYYYYMMDD(selectedDate);
  const mon = getMonday(selDate);
  const weekStartStr = formatDateToYYYYMMDD(mon);
  const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6);
  const weekEndStr = formatDateToYYYYMMDD(sun);

  // Days in week: 0(Sun) -> 6(Sat). Monday first (0=Mon, 6=Sun)
  let startDayOfWeek = firstDay.getDay() - 1;
  if (startDayOfWeek === -1) startDayOfWeek = 6;

  const days: MiniCalDayItem[] = [];

  // Prev month trailing days
  const prevMonthLastDate = new Date(year, month, 0).getDate();
  for (let i = startDayOfWeek - 1; i >= 0; i--) {
    const num = prevMonthLastDate - i;
    const prevDate = new Date(year, month - 1, num);
    const iso = formatDateToYYYYMMDD(prevDate);
    days.push({
      dayNum: num,
      dateStr: iso,
      isCurrentMonth: false,
      isSelected: iso === selectedDate,
      isToday: iso === todayStr,
      isInCurrentWeek: iso >= weekStartStr && iso <= weekEndStr,
      hasEvents: eventsGetter ? (eventsGetter(iso)?.length || 0) > 0 : false,
    });
  }

  // Current month days
  for (let i = 1; i <= lastDay.getDate(); i++) {
    const curDate = new Date(year, month, i);
    const iso = formatDateToYYYYMMDD(curDate);
    days.push({
      dayNum: i,
      dateStr: iso,
      isCurrentMonth: true,
      isSelected: iso === selectedDate,
      isToday: iso === todayStr,
      isInCurrentWeek: iso >= weekStartStr && iso <= weekEndStr,
      hasEvents: eventsGetter ? (eventsGetter(iso)?.length || 0) > 0 : false,
    });
  }

  // Next month leading days to complete full Google Calendar grid (35 or 42 cells)
  const targetCount = days.length <= 35 ? 35 : 42;
  const remaining = targetCount - days.length;
  for (let i = 1; i <= remaining; i++) {
    const nextDate = new Date(year, month + 1, i);
    const iso = formatDateToYYYYMMDD(nextDate);
    days.push({
      dayNum: i,
      dateStr: iso,
      isCurrentMonth: false,
      isSelected: iso === selectedDate,
      isToday: iso === todayStr,
      isInCurrentWeek: iso >= weekStartStr && iso <= weekEndStr,
      hasEvents: eventsGetter ? (eventsGetter(iso)?.length || 0) > 0 : false,
    });
  }

  return days;
}


export interface WorkingHoursShift {
  id: string;
  label: string;
  start: string; // e.g. "10:00"
  end: string;   // e.g. "13:00"
  enabled: boolean;
}

export interface WorkingHoursBreak {
  enabled: boolean;
  start: string; // e.g. "13:00"
  end: string;   // e.g. "16:00"
  label?: string; // e.g. "Break Time"
}

export interface WorkingHoursConfig {
  shifts: WorkingHoursShift[];
  breakTime?: WorkingHoursBreak;
  closed_days?: number[];
  day_schedules?: Record<string, WorkingHoursShift[]> | null;
}

/**
 * Return configured shifts for a specific weekday (0=Sun..6=Sat), or [] if closed.
 * Falls back to default `config.shifts` when no per-day override exists.
 */
export function getShiftsForDay(
  config: WorkingHoursConfig | undefined,
  dayIndex: number
): WorkingHoursShift[] {
  const activeConfig = config || DEFAULT_WORKING_HOURS;
  const closedDays = activeConfig.closed_days ?? [];
  if (closedDays.includes(dayIndex)) return [];

  const dayKey = String(dayIndex);
  if (
    activeConfig.day_schedules &&
    Array.isArray(activeConfig.day_schedules[dayKey])
  ) {
    return activeConfig.day_schedules[dayKey];
  }
  return activeConfig.shifts || DEFAULT_WORKING_HOURS.shifts;
}

export interface BreakIntervalInfo {
  enabled: boolean;
  start: string;
  end: string;
  startLabel: string;
  endLabel: string;
  label: string;
  durationMinutes: number;
}

export const DEFAULT_WORKING_HOURS: WorkingHoursConfig = {
  shifts: [
    {
      id: "morning",
      label: "Morning Shift",
      start: "10:00",
      end: "13:00",
      enabled: true,
    },
    {
      id: "evening",
      label: "Evening Shift",
      start: "16:00",
      end: "20:00",
      enabled: true,
    },
  ],
  closed_days: [],
};

export const WORKING_HOURS_STORAGE_KEY = "doctor_calendar_working_hours";

/**
 * Returns the doctor's break interval based on working hours.
 * Uses explicit breakTime config if enabled, otherwise calculates
 * the gap between active shifts (e.g. morning shift end to evening shift start).
 */
export function getDoctorBreakInterval(
  _config?: WorkingHoursConfig
): BreakIntervalInfo | null {
  // Breaks removed: operating schedule follows start to end windows
  return null;
}

/**
 * Unified formatter for Break Time title string across DayView and WeekView.
 * e.g. "Break Time (1:00 PM – 4:00 PM)"
 */
export function formatBreakTimeTitle(startLabel: string, endLabel: string): string {
  return `${BREAK_TIME_LABEL} (${startLabel} – ${endLabel})`;
}

/**
 * Check if a slot interval [start, end) overlaps with the doctor's break interval.
 */
export function isSlotInBreak(
  _start: string,
  _end: string,
  _config?: WorkingHoursConfig
): boolean {
  return false;
}

/**
 * Calculate total 30-minute slot count for a given time window.
 */
export function calculateShiftSlotCount(start: string, end: string, stepMinutes = 30): number {
  const startM = timeToMinutes(start);
  const endM = timeToMinutes(end);
  if (endM <= startM) return 0;
  return Math.floor((endM - startM) / stepMinutes);
}

/**
 * Retrieve doctor working hours from localStorage or fallback to default.
 */
export function getDoctorWorkingHours(): WorkingHoursConfig {
  if (typeof window === "undefined") return DEFAULT_WORKING_HOURS;
  try {
    const raw = localStorage.getItem(WORKING_HOURS_STORAGE_KEY);
    if (!raw) return DEFAULT_WORKING_HOURS;
    const parsed = JSON.parse(raw) as WorkingHoursConfig;
    if (parsed && Array.isArray(parsed.shifts) && parsed.shifts.length > 0) {
      return parsed;
    }
  } catch (err) {
    logger.error("Error loading working hours:", err);
  }
  return DEFAULT_WORKING_HOURS;
}

export const getCachedDoctorWorkingHours = getDoctorWorkingHours;

/**
 * Persist doctor customized working hours to localStorage.
 */
export function saveDoctorWorkingHours(config: WorkingHoursConfig): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(WORKING_HOURS_STORAGE_KEY, JSON.stringify(config));
  } catch (err) {
    logger.error("Error saving working hours:", err);
  }
}

/**
 * Check if a time slot (start, end) falls within doctor's configured working hours.
 * Evaluates against doctor's active shifts and closed_days (defaulting to open 7 days when closed_days is empty).
 */
export function isSlotWithinWorkingHours(
  dateStr: string,
  slotStart: string,
  slotEnd: string,
  config?: WorkingHoursConfig
): boolean {
  if (!dateStr || !slotStart || !slotEnd) return false;
  const d = parseYYYYMMDD(dateStr);
  const dayShifts = getShiftsForDay(config, d.getDay());

  const startM = timeToMinutes(slotStart);
  const endM = timeToMinutes(slotEnd);

  return dayShifts.some((shift) => {
    if (!shift.enabled) return false;
    const shiftStartM = timeToMinutes(shift.start);
    const shiftEndM = timeToMinutes(shift.end);
    return startM >= shiftStartM && endM <= shiftEndM;
  });
}

export interface PatientVitalsData {
  gender?: string;
  age?: string | number;
  height?: string;
  weight?: string;
  bloodGroup?: string;
  address?: string;
  shortNotes?: string;
}

/**
 * Format patient details (vitals, address, notes) into structured clinical notes string.
 */
export function formatPatientClinicalNotes(data: PatientVitalsData): string {
  const vitals: string[] = [];
  if (data.gender) vitals.push(`Gender: ${data.gender}`);
  if (data.age) vitals.push(`Age: ${data.age}`);
  if (data.bloodGroup) vitals.push(`Blood Group: ${data.bloodGroup}`);
  if (data.height) vitals.push(`Height: ${data.height}`);
  if (data.weight) vitals.push(`Weight: ${data.weight}`);

  const sections: string[] = [];
  if (vitals.length > 0) {
    sections.push(`[Patient Vitals] ${vitals.join(" | ")}`);
  }
  if (data.address?.trim()) {
    sections.push(`[Address] ${data.address.trim()}`);
  }
  if (data.shortNotes?.trim()) {
    sections.push(`[Notes] ${data.shortNotes.trim()}`);
  }

  return sections.join("\n");
}

/**
 * Generate 30-minute time row labels (e.g. "10:00 AM", "10:30 AM") for all active working shifts.
 * Automatically incorporates any slots that contain scheduled events so no appointments are missed.
 */
export function getWorkingHoursTimeRows(
  config?: WorkingHoursConfig,
  additionalEvents?: CalendarEvent[],
  dayIndex?: number
): string[] {
  const activeConfig = config || DEFAULT_WORKING_HOURS;
  const timeMinutesSet = new Set<number>();

  const addShiftMinutes = (shifts: WorkingHoursShift[]) => {
    shifts.forEach((shift) => {
      if (!shift.enabled) return;
      const startM = timeToMinutes(shift.start);
      const endM = timeToMinutes(shift.end);
      for (let m = startM; m + 30 <= endM; m += 30) {
        timeMinutesSet.add(m);
      }
    });
  };

  if (dayIndex !== undefined) {
    addShiftMinutes(getShiftsForDay(activeConfig, dayIndex));
  } else if (activeConfig.day_schedules) {
    for (let d = 0; d < 7; d++) {
      addShiftMinutes(getShiftsForDay(activeConfig, d));
    }
  } else {
    addShiftMinutes(activeConfig.shifts);
  }

  // Also include any 30-minute slots containing scheduled events
  if (additionalEvents && Array.isArray(additionalEvents)) {
    additionalEvents.forEach((ev) => {
      if (
        (ev.status || "").toUpperCase() === "CANCELLED" ||
        (ev.type || "").toUpperCase() === "AVAILABLE" ||
        !ev.start
      ) {
        return;
      }
      const evStartM = timeToMinutes(ev.start);
      // Floor to nearest 30-min interval
      const slotM = Math.floor(evStartM / 30) * 30;
      timeMinutesSet.add(slotM);
    });
  }

  // Sort chronologically and convert to 12-hour labels
  const sortedMinutes = Array.from(timeMinutesSet).sort((a, b) => a - b);
  return sortedMinutes.map((m) => format12Hour(minutesToTime24(m)));
}



export interface ShiftThemeStyle {
  name: string;
  badgeLabel: string;
  pillBg: string;
  pillText: string;
  pillBorder: string;
  indicator: string;
  timeBg: string;
  timeText: string;
  bookedBorder: string;
  emptyCard: string;
  emptySlot: string;
  emptyTimeText: string;
  plusBtn: string;
  plusIcon: string;
  apptBorder: string;
}

export const SHIFT_THEME_PALETTES: ShiftThemeStyle[] = [
  // Shift 1: Warm Amber
  {
    name: 'Shift 1',
    badgeLabel: 'Schedule 1',
    pillBg: 'bg-amber-50',
    pillText: 'text-amber-900',
    pillBorder: 'border-amber-300',
    indicator: 'bg-amber-500',
    timeBg: 'bg-amber-50/50',
    timeText: 'text-amber-950 font-bold',
    bookedBorder: 'border-2 border-amber-400 bg-amber-50/20 hover:border-amber-500',
    emptyCard: 'border-2 border-dashed border-amber-300 bg-amber-50/15 hover:bg-amber-50/40 hover:border-amber-400',
    emptySlot: 'border-2 border-dashed border-amber-300 bg-amber-50/15 hover:bg-amber-50/40 hover:border-amber-400 text-amber-700',
    emptyTimeText: 'text-slate-700 group-hover:text-amber-950',
    plusBtn: 'border-amber-300 text-amber-600 group-hover:border-amber-500 group-hover:text-amber-700',
    plusIcon: 'text-amber-600 group-hover/slot:text-amber-700',
    apptBorder: 'border-l-[4px] border-l-amber-500 border-amber-300 bg-amber-50/40 hover:border-amber-400',
  },
  // Shift 2: Brand Primary
  {
    name: 'Shift 2',
    badgeLabel: 'Schedule 2',
    pillBg: 'bg-brand-50',
    pillText: 'text-brand-900',
    pillBorder: 'border-brand-300',
    indicator: 'bg-brand-500',
    timeBg: 'bg-brand-50/50',
    timeText: 'text-brand-950 font-bold',
    bookedBorder: 'border-2 border-brand-400 bg-brand-50/20 hover:border-brand-500',
    emptyCard: 'border-2 border-dashed border-brand-300 bg-brand-50/15 hover:bg-brand-50/40 hover:border-brand-400',
    emptySlot: 'border-2 border-dashed border-brand-300 bg-brand-50/15 hover:bg-brand-50/40 hover:border-brand-400 text-brand-700',
    emptyTimeText: 'text-slate-700 group-hover:text-brand-950',
    plusBtn: 'border-brand-300 text-brand-600 group-hover:border-brand-500 group-hover:text-brand-700',
    plusIcon: 'text-brand-600 group-hover/slot:text-brand-700',
    apptBorder: 'border-l-[4px] border-l-brand-500 border-brand-300 bg-brand-50/40 hover:border-brand-400',
  },
  // Shift 3: Neutral Slate
  {
    name: 'Shift 3',
    badgeLabel: 'Schedule 3',
    pillBg: 'bg-slate-100',
    pillText: 'text-slate-900',
    pillBorder: 'border-slate-300',
    indicator: 'bg-slate-500',
    timeBg: 'bg-slate-100/70',
    timeText: 'text-slate-900 font-bold',
    bookedBorder: 'border-2 border-slate-400 bg-slate-50/40 hover:border-slate-500',
    emptyCard: 'border-2 border-dashed border-slate-300 bg-slate-50/30 hover:bg-slate-100/60 hover:border-slate-400',
    emptySlot: 'border-2 border-dashed border-slate-300 bg-slate-50/30 hover:bg-slate-100/60 hover:border-slate-400 text-slate-700',
    emptyTimeText: 'text-slate-700 group-hover:text-slate-900',
    plusBtn: 'border-slate-300 text-slate-600 group-hover:border-slate-500 group-hover:text-slate-700',
    plusIcon: 'text-slate-600 group-hover/slot:text-slate-700',
    apptBorder: 'border-l-[4px] border-l-slate-500 border-slate-300 bg-slate-50/60 hover:border-slate-400',
  },
  // Shift 4: Royal Violet
  {
    name: 'Shift 4',
    badgeLabel: 'Schedule 4',
    pillBg: 'bg-purple-50',
    pillText: 'text-purple-900',
    pillBorder: 'border-purple-300',
    indicator: 'bg-purple-500',
    timeBg: 'bg-purple-50/50',
    timeText: 'text-purple-950 font-bold',
    bookedBorder: 'border-2 border-purple-400 bg-purple-50/20 hover:border-purple-500',
    emptyCard: 'border-2 border-dashed border-purple-300 bg-purple-50/15 hover:bg-purple-50/40 hover:border-purple-400',
    emptySlot: 'border-2 border-dashed border-purple-300 bg-purple-50/15 hover:bg-purple-50/40 hover:border-purple-400 text-purple-700',
    emptyTimeText: 'text-slate-700 group-hover:text-purple-950',
    plusBtn: 'border-purple-300 text-purple-600 group-hover:border-purple-500 group-hover:text-purple-700',
    plusIcon: 'text-purple-600 group-hover/slot:text-purple-700',
    apptBorder: 'border-l-[4px] border-l-purple-500 border-purple-300 bg-purple-50/40 hover:border-purple-400',
  },
];

/**
 * Dynamically resolves slot border & styling based on the specific shift schedule window it belongs to.
 */
export function getSlotShiftTheme(time24: string, config?: WorkingHoursConfig, dayIndex?: number): ShiftThemeStyle {
  const activeConfig = config || DEFAULT_WORKING_HOURS;
  const slotM = timeToMinutes(time24);
  const targetShifts = dayIndex !== undefined ? getShiftsForDay(activeConfig, dayIndex) : activeConfig.shifts;
  const enabledShifts = targetShifts.filter((s) => s.enabled);
  const matchedIndex = enabledShifts.findIndex((shift) => {
    const startM = timeToMinutes(shift.start);
    const endM = timeToMinutes(shift.end);
    return slotM >= startM && slotM < endM;
  });

  if (matchedIndex !== -1) {
    const palette = SHIFT_THEME_PALETTES[matchedIndex % SHIFT_THEME_PALETTES.length];
    return {
      ...palette,
      name: enabledShifts[matchedIndex].label || palette.name,
      badgeLabel: enabledShifts[matchedIndex].label || palette.badgeLabel,
    };
  }

  return SHIFT_THEME_PALETTES[0];
}

export interface ResolvedCellEvents {
  apptEvents: CalendarEvent[];
  apptEvent?: CalendarEvent;
  leaveEvents: CalendarEvent[];
  leaveEvent?: CalendarEvent;
  blockedEvents: CalendarEvent[];
  blockedEvent?: CalendarEvent;
  hasEvents: boolean;
}

/**
 * Pick the next open 30-minute slot for a given date that is within working hours,
 * not in the past, and conflict-free for the target staff member (if provided).
 * Falls back to the next future shift slot, first shift slot, or 10:00-10:30.
 */
export function findDefaultOpenSlot(
  dateStr: string,
  config?: WorkingHoursConfig,
  events: CalendarEvent[] = [],
  targetStaffId?: string | null,
  now: Date = new Date()
): { start: string; end: string } {
  const fallback = { start: "10:00", end: "10:30" };
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return fallback;
  }

  const parsed = parseYYYYMMDD(dateStr);
  const dayIndex = Number.isNaN(parsed.getTime()) ? now.getDay() : parsed.getDay();
  const activeConfig = config || DEFAULT_WORKING_HOURS;
  const dayShifts = getShiftsForDay(activeConfig, dayIndex).filter((s) => s.enabled);

  const candidateSlots: { start: string; end: string }[] = [];
  for (const shift of dayShifts) {
    const startM = timeToMinutes(shift.start);
    const endM = timeToMinutes(shift.end);
    for (let m = startM; m + 30 <= endM; m += 30) {
      candidateSlots.push({
        start: minutesToTime24(m),
        end: minutesToTime24(m + 30),
      });
    }
  }

  if (candidateSlots.length === 0) {
    return fallback;
  }

  const staffFilter = targetStaffId ? targetStaffId : undefined;
  const nextOpen = candidateSlots.find(({ start, end }) => {
    if (isSlotInPast(dateStr, end, now).isPast) return false;
    return findConflictingEvents(start, end, events, staffFilter).length === 0;
  });

  if (nextOpen) return nextOpen;

  const nextFuture = candidateSlots.find(
    ({ end }) => !isSlotInPast(dateStr, end, now).isPast
  );
  return nextFuture || candidateSlots[0] || fallback;
}

/**
 * Resolves overlapping cell events for a given calendar slot.
 * Identifies appointment(s), leave/holiday, or blocked periods cleanly.
 * Preserves all concurrent appointments in multi-practitioner clinics via apptEvents
 * while retaining apptEvent (first match) for backward compatibility.
 */
export function resolveCellEvents(cellEvents: CalendarEvent[]): ResolvedCellEvents {
  const activeEvents = cellEvents.filter(
    (ev) => (ev.status || "").toUpperCase() !== "CANCELLED"
  );
  const apptEvents = activeEvents.filter(
    (ev) => (ev.type || "").toUpperCase() === "APPOINTMENT"
  );
  const leaveEvents = activeEvents.filter((ev) => {
    const evType = (ev.type || "").toUpperCase();
    return evType === "LEAVE" || evType === "HOLIDAY";
  });
  const blockedEvents = activeEvents.filter(
    (ev) => (ev.type || "").toUpperCase() === "BLOCKED"
  );

  return {
    apptEvents,
    apptEvent: apptEvents[0],
    leaveEvents,
    leaveEvent: leaveEvents[0],
    blockedEvents,
    blockedEvent: blockedEvents[0],
    hasEvents: apptEvents.length > 0 || leaveEvents.length > 0 || blockedEvents.length > 0,
  };
}

