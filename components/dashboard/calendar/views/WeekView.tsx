"use client";

import React, { useMemo } from "react";
import { Clock } from "lucide-react";
import { CalendarEvent } from "@/lib/api";
import { WeekDayItem } from "../types";
import {
  format12Hour,
  formatCompact12Hour,
  getTimeRowRange,
  doesEventOverlapSlot,
  getDayStatus,
  getWorkingHoursTimeRows,
  isSlotWithinWorkingHours,
  WorkingHoursConfig,
  timeToMinutes,
  WorkingHoursShift,
  getSlotShiftTheme,
  SHIFT_THEME_PALETTES,
  DEFAULT_WORKING_HOURS,
  resolveCellEvents,
} from "../calendarUtils";

interface WeekViewProps {
  currentWeekDays: WeekDayItem[];
  onSelectDate: (dateStr: string) => void;
  getEventsForDate: (dateStr: string) => CalendarEvent[];
  onEventClick: (event: CalendarEvent, date: string) => void;
  onQuickAddSlot?: (date: string, start: string, end: string, staffId?: string) => void;
  onEmptySlotClick?: (date: string, start: string, end: string, staffId?: string) => void;
  workingHoursConfig?: WorkingHoursConfig;
}



// Full-width grid definition without horizontal scroll: 68px for Time, all 7 days distributed equally
const GRID_COLS_CLASS = "grid grid-cols-[68px_repeat(7,minmax(0,1fr))]";

export default function WeekView({
  currentWeekDays,
  onSelectDate,
  getEventsForDate,
  onEventClick,
  onQuickAddSlot,
  onEmptySlotClick,
  workingHoursConfig,
}: WeekViewProps) {
  const todayStr = useMemo(() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }, []);

  // Pre-index events and day-of-week per visible day so slot rendering is O(1) per cell
  const { allWeekEvents, eventsByDate, dayOfWeekByDate } = useMemo(() => {
    const byDate = new Map<string, CalendarEvent[]>();
    const dowByDate = new Map<string, number>();
    const all: CalendarEvent[] = [];
    for (const day of currentWeekDays) {
      const evs = getEventsForDate(day.dateStr);
      byDate.set(day.dateStr, evs);
      dowByDate.set(day.dateStr, new Date(`${day.dateStr}T12:00:00`).getDay());
      all.push(...evs);
    }
    return { allWeekEvents: all, eventsByDate: byDate, dayOfWeekByDate: dowByDate };
  }, [currentWeekDays, getEventsForDate]);

  // Only show working hours slots (active shifts) or slots that contain scheduled events
  const workingTimeRows = useMemo(() => {
    return getWorkingHoursTimeRows(workingHoursConfig, allWeekEvents);
  }, [workingHoursConfig, allWeekEvents]);

  return (
    <div className="w-full select-none">
      <div className="w-full">
        {/* Calendar Legend Bar on Top with Dynamic Schedule/Shift indicators */}
        <div className="p-2.5 border-b border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2 sm:gap-3 w-full sm:w-auto">
            <div className="flex flex-nowrap sm:flex-wrap items-center gap-1.5 sm:gap-3 w-full sm:w-auto overflow-x-auto no-scrollbar">
              {((workingHoursConfig || DEFAULT_WORKING_HOURS).shifts.filter((s: WorkingHoursShift) => s.enabled)).map(
                (shift: WorkingHoursShift, idx: number) => {
                  const theme = SHIFT_THEME_PALETTES[idx % SHIFT_THEME_PALETTES.length];
                  const label = shift.label || `Schedule ${idx + 1}`;
                  return (
                    <div
                      key={shift.id || idx}
                      className={`flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-0.5 rounded-full border shrink-0 sm:shrink ${theme.pillBg} ${theme.pillText} ${theme.pillBorder}`}
                    >
                      <span className={`w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full ${theme.indicator} shrink-0`} />
                      <span className="font-semibold text-[10px] sm:text-[11px] whitespace-nowrap">
                        <span className="sm:hidden">
                          {label} ({formatCompact12Hour(shift.start)}–{formatCompact12Hour(shift.end)})
                        </span>
                        <span className="hidden sm:inline">
                          {label} ({format12Hour(shift.start)} – {format12Hour(shift.end)})
                        </span>
                      </span>
                    </div>
                  );
                }
              )}
            </div>

            <div className="h-3 w-px bg-slate-200 mx-1 hidden sm:block" />

            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-brand-600 border border-brand-700 shrink-0" aria-hidden="true" />
              <span className="font-semibold text-slate-700 text-[11px]">Appointment</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 border border-amber-600 shrink-0" aria-hidden="true" />
              <span className="font-semibold text-slate-700 text-[11px]">Doctor Leave</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-purple-500 border border-purple-600 shrink-0" aria-hidden="true" />
              <span className="font-semibold text-slate-700 text-[11px]">Blocked Period</span>
            </div>
          </div>
          <div className="text-[11px] font-medium text-slate-500">
            Dynamic Schedule Slots
          </div>
        </div>

        {/* Scrollable Container on Mobile/Tablet so 7 days remain legible */}
        <div className="overflow-x-auto custom-scrollbar w-full">
          <div className="min-w-[620px] md:min-w-0">
            {/* Sticky Day Header Row */}
            <div
              className={`${GRID_COLS_CLASS} border-b border-slate-200 bg-white sticky top-0 z-20 shadow-2xs backdrop-blur-xs`}
            >
              {/* Top-left Time column label */}
              <div className="p-2 border-r border-slate-200 text-center flex items-center justify-center bg-slate-50/70">
                <span className="text-[10px] font-bold text-slate-600 uppercase tracking-wider flex items-center gap-1">
                  <Clock className="w-2.5 h-2.5 text-slate-500" />
                  Time
                </span>
              </div>

              {/* 7 Days Headers */}
              {currentWeekDays.map((day) => {
                const isToday = day.dateStr === todayStr;
                return (
                  <div
                    key={day.dateStr}
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelectDate(day.dateStr)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelectDate(day.dateStr);
                      }
                    }}
                    aria-label={`${day.dayName}, ${day.dateStr}${isToday ? " (Today)" : ""}${day.isSelected ? " (Selected)" : ""}`}
                    aria-current={isToday ? "date" : undefined}
                    aria-pressed={day.isSelected}
                    className={`py-2 px-1 text-center border-r border-slate-200 last:border-r-0 cursor-pointer transition-all ${day.isSelected
                        ? "bg-brand-50 shadow-inner"
                        : isToday
                          ? "bg-brand-50 hover:bg-brand-100"
                          : "hover:bg-slate-50"
                      }`}
                  >
                    <div className="flex items-center justify-center gap-1 mb-0.5">
                      <span
                        className={`text-[11px] uppercase tracking-wider font-bold truncate ${day.isSelected
                            ? "text-brand-700"
                            : isToday
                              ? "text-brand-600"
                              : "text-slate-500"
                          }`}
                      >
                        {day.dayName}
                      </span>
                      {isToday && !day.isSelected && (
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-brand-600 inline-block shrink-0"
                          aria-hidden="true"
                          title="Today"
                        />
                      )}
                    </div>
                    <div
                      className={`w-6 h-6 mx-auto rounded-full flex items-center justify-center text-xs font-bold transition-all ${day.isSelected
                          ? "bg-brand-600 text-white shadow-xs"
                          : isToday
                            ? "border-2 border-brand-600 text-brand-600 bg-white font-black"
                            : "text-slate-800 hover:bg-slate-200/70"
                        }`}
                    >
                      {day.dayNum}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* All-Day Clinic Status Row */}
            <div
              className={`${GRID_COLS_CLASS} border-b border-slate-200 bg-slate-50/70`}
            >
              <div className="p-1 border-r border-slate-200 text-center flex items-center justify-center bg-slate-100/50">
                <span className="text-[9px] uppercase tracking-wider text-slate-500 font-bold">
                  Clinic
                </span>
              </div>
              {currentWeekDays.map((day) => {
                const dayEvents = eventsByDate.get(day.dateStr) || [];
                const status = getDayStatus(day.dateStr, workingHoursConfig, dayEvents);
                return (
                  <div
                    key={`status-${day.dateStr}`}
                    className="p-1 border-r border-slate-200 last:border-r-0 text-center flex items-center justify-center"
                  >
                    <span
                      className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full border inline-block w-full max-w-[85px] truncate text-center shadow-2xs ${status.color}`}
                    >
                      {status.text}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* 30-Minute Time Slots Grid - Rendered Exclusively for Working Hours */}
            <div className="divide-y divide-slate-100">
              {(() => {
                const rows: React.ReactNode[] = [];
                let prevSlotEndM: number | null = null;

                workingTimeRows.forEach((timeRow) => {
                  const { start: slotStart, end: slotEnd } = getTimeRowRange(timeRow);
                  const currentSlotStartM = timeToMinutes(slotStart);
                  const currentSlotEndM = timeToMinutes(slotEnd);
                  const firstMatchingDay = currentWeekDays.find((day) =>
                    isSlotWithinWorkingHours(day.dateStr, slotStart, slotEnd, workingHoursConfig)
                  );
                  const rowPrefStyles = getSlotShiftTheme(
                    slotStart,
                    workingHoursConfig,
                    firstMatchingDay
                      ? dayOfWeekByDate.get(firstMatchingDay.dateStr)
                      : undefined
                  );

                  const isDiscontinuous =
                    prevSlotEndM !== null && currentSlotStartM > prevSlotEndM;
                  prevSlotEndM = currentSlotEndM;

                  // Break row removed for clean uninterrupted schedule flow

                  const isHour = timeRow.endsWith(":00 AM") || timeRow.endsWith(":00 PM");

                  rows.push(
                    <div
                      key={timeRow}
                      className={`${GRID_COLS_CLASS} min-h-[48px] ${isDiscontinuous
                          ? "border-t-[3px] border-slate-700/90 shadow-2xs"
                          : isHour
                            ? "border-t border-slate-200 bg-white"
                            : "border-t border-dashed border-slate-200/70 bg-slate-50/20"
                        }`}
                    >
                      {/* Left Time Column - Bold Preference-Themed Labels */}
                      <div
                        className={`p-1.5 border-r border-slate-200 flex items-center justify-end pr-2 select-none relative ${isHour ? rowPrefStyles.timeBg : "bg-slate-50/30"
                          }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full absolute left-1.5 ${rowPrefStyles.indicator} opacity-75`}
                          title={rowPrefStyles.name}
                        />
                        <span
                          className={`font-mono font-bold tracking-tight text-[11px] whitespace-nowrap ${isHour ? rowPrefStyles.timeText : "text-slate-700"
                            }`}
                        >
                          {timeRow}
                        </span>
                      </div>

                      {/* 7 Day Columns - All Grid Slots Visible Without Scroll */}
                      {currentWeekDays.map((day) => {
                        const dayEvents = eventsByDate.get(day.dateStr) || [];

                        // Find events overlapping this 30-minute window
                        const cellEvents = dayEvents.filter((ev) =>
                          doesEventOverlapSlot(ev, slotStart, slotEnd)
                        );

                        // Extract specific event types
                        const { apptEvent, apptEvents, leaveEvent, blockedEvent } = resolveCellEvents(cellEvents);
                        const isWithinShift = isSlotWithinWorkingHours(
                          day.dateStr,
                          slotStart,
                          slotEnd,
                          workingHoursConfig
                        );
                        const dayPrefStyles = getSlotShiftTheme(
                          slotStart,
                          workingHoursConfig,
                          dayOfWeekByDate.get(day.dateStr)
                        );

                        return (
                          <div
                            key={`${day.dateStr}-${timeRow}`}
                            className={`p-1 border-r border-slate-200 last:border-r-0 relative group transition-colors ${day.isSelected ? "bg-brand-50" : "hover:bg-slate-50"
                              }`}
                          >
                            {apptEvents && apptEvents.length > 0 ? (
                              /* FILLED CALENDAR SLOT: PREFERENCE ACCENTED APPOINTMENT(S) */
                              <div className="w-full h-full flex flex-col gap-1 min-h-[38px]">
                                {apptEvents.map((evt, idx) => (
                                  <div
                                    key={evt.appointment_id || evt.id || `${day.dateStr}-${timeRow}-${evt.staff_id || evt.doctor_id || idx}`}
                                    role="button"
                                    tabIndex={0}
                                    onClick={() => onEventClick(evt, day.dateStr)}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter" || e.key === " ") {
                                        e.preventDefault();
                                        onEventClick(evt, day.dateStr);
                                      }
                                    }}
                                    className={`w-full min-h-[38px] px-2 py-1 rounded-md border text-slate-900 hover:shadow-xs transition-all cursor-pointer select-none flex items-center justify-center text-center group/appt ${dayPrefStyles.apptBorder}`}
                                    title={`Appointment: ${evt.patient_name || apptEvent?.patient_name || "Patient"} (${format12Hour(evt.start)} - ${format12Hour(evt.end)})${evt.reason ? ` • ${evt.reason}` : ""}`}
                                  >
                                    <span className="text-[11px] font-bold text-slate-900 truncate w-full">
                                      {evt.patient_name || apptEvent?.patient_name || "Patient"}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            ) : leaveEvent ? (
                              /* DOCTOR LEAVE / CLINIC HOLIDAY */
                              <div
                                role="button"
                                tabIndex={0}
                                onClick={() => onEventClick(leaveEvent, day.dateStr)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    onEventClick(leaveEvent, day.dateStr);
                                  }
                                }}
                                className="w-full h-full min-h-[38px] px-2 py-1 rounded-md bg-amber-50/95 border border-amber-300 border-l-[3px] border-l-amber-500 text-amber-950 hover:border-amber-400 hover:shadow-xs transition-all cursor-pointer select-none flex items-center justify-center text-center"
                                title={`${leaveEvent.type === "LEAVE" ? "Doctor Leave" : "Clinic Holiday"}: ${format12Hour(leaveEvent.start)} - ${format12Hour(leaveEvent.end)}${leaveEvent.reason ? ` (${leaveEvent.reason})` : ""}`}
                              >
                                <span className="text-[11px] font-bold text-amber-950 truncate w-full">
                                  {leaveEvent.reason || (leaveEvent.type === "LEAVE" ? "Doctor Leave" : "Clinic Holiday")}
                                </span>
                              </div>
                            ) : blockedEvent ? (
                              /* BLOCKED PERIOD */
                              <div
                                role="button"
                                tabIndex={0}
                                onClick={() => onEventClick(blockedEvent, day.dateStr)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    onEventClick(blockedEvent, day.dateStr);
                                  }
                                }}
                                className="w-full h-full min-h-[38px] px-2 py-1 rounded-md bg-purple-50/90 border border-purple-200 border-l-[3px] border-l-purple-600 text-purple-950 hover:border-purple-400 hover:shadow-xs transition-all cursor-pointer select-none flex items-center justify-center text-center"
                                title={`Blocked: ${format12Hour(blockedEvent.start)} - ${format12Hour(blockedEvent.end)}${blockedEvent.reason ? ` (${blockedEvent.reason})` : ""}`}
                              >
                                <span className="text-[11px] font-bold text-purple-950 truncate w-full">
                                  {blockedEvent.reason || "Blocked Period"}
                                </span>
                              </div>
                            ) : !isWithinShift ? (
                              /* NON-WORKING / CLOSED DAY SLOT */
                              <div
                                className="w-full h-full min-h-[38px] rounded-md bg-slate-100/40 border border-transparent select-none flex items-center justify-center cursor-not-allowed"
                                title={`Clinic Closed / Outside Shift (${format12Hour(slotStart)} - ${format12Hour(slotEnd)})`}
                              >
                                <span className="text-[10px] text-slate-300 font-medium select-none">•</span>
                              </div>
                            ) : (
                              /* PREFERENCE-COLORED EMPTY SLOT */
                              <button
                                type="button"
                                disabled={!onEmptySlotClick && !onQuickAddSlot}
                                onClick={() => {
                                  if (onEmptySlotClick) {
                                    onEmptySlotClick(day.dateStr, slotStart, slotEnd);
                                  } else if (onQuickAddSlot) {
                                    onQuickAddSlot(day.dateStr, slotStart, slotEnd);
                                  }
                                }}
                                className={`w-full h-full min-h-[38px] rounded-md transition-all flex items-center justify-center group/slot ${
                                  !onEmptySlotClick && !onQuickAddSlot
                                    ? "cursor-default opacity-40 hover:bg-transparent"
                                    : `cursor-pointer ${dayPrefStyles.emptySlot}`
                                }`}
                                title={
                                  !onEmptySlotClick && !onQuickAddSlot
                                    ? `Empty Slot (${format12Hour(slotStart)} - ${format12Hour(slotEnd)})`
                                    : `Empty Slot (${format12Hour(slotStart)} - ${format12Hour(slotEnd)}) - Click to book`
                                }
                              >
                                {(onEmptySlotClick || onQuickAddSlot) && (
                                  <span className={`opacity-0 group-hover/slot:opacity-100 text-[11px] font-bold transition-opacity ${dayPrefStyles.plusIcon}`}>
                                    +
                                  </span>
                                )}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                });

                // Break banner removed

                if (rows.length === 0) {
                  return (
                    <div className="p-8 text-center text-xs text-slate-500">
                      No active working hours or scheduled events for this week.
                    </div>
                  );
                }

                return rows;
              })()}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
