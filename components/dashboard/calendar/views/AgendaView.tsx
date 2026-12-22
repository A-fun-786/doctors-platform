"use client";

import React, { useState, useMemo } from "react";
import {
  Clock,
  Stethoscope,
  Search,
  SearchX,
  CheckCircle2,
  CalendarCheck,
  CalendarOff,
  ChevronRight,
  CloudOff,
  Plus,
  XCircle,
} from "lucide-react";
import { CalendarEvent, Practitioner } from "@/lib/api";
import {
  format12Hour,
  parseYYYYMMDD,
  getWorkingHoursTimeRows,
  getTimeRowRange,
  getShiftsForDay,
  doesEventOverlapSlot,
  isBlockingScheduleEvent,
  isSlotWithinWorkingHours,
  timeToMinutes,
  WorkingHoursConfig,
} from "../calendarUtils";
import { WeekDayItem } from "../types";

interface AgendaViewProps {
  selectedDate: string;
  onSelectDate: (dateStr: string) => void;
  currentWeekDays: WeekDayItem[];
  getEventsForDate: (dateStr: string) => CalendarEvent[];
  onEventClick: (event: CalendarEvent, date: string) => void;
  onBookAppointment?: () => void;
  onEmptySlotClick?: (date: string, start: string, end: string, staffId?: string) => void;
  workingHoursConfig?: WorkingHoursConfig;
  practitioners?: Practitioner[];
  selectedPractitionerId?: string | null;
  onPractitionerChange?: (staffId: string | null) => void;
  isStaffDoctor?: boolean;
  onCompleteAppointment?: (appointmentId: string) => Promise<void> | void;
  searchQuery?: string;
  onSearchQueryChange?: (query: string) => void;
  statusFilter?: "ALL" | "BOOKED" | "COMPLETED";
  onStatusFilterChange?: (filter: "ALL" | "BOOKED" | "COMPLETED") => void;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onJumpToNextOpenDay?: () => void;
  onClearFilters?: () => void;
}

type StatusFilter = "ALL" | "BOOKED" | "COMPLETED";

type AgendaSlotRow =
  | { kind: "event"; date: string; event: CalendarEvent }
  | { kind: "open"; date: string; start: string; end: string };

function renderStatusPill(status?: string) {
  const normalized = (status || "BOOKED").toUpperCase();
  if (normalized === "COMPLETED") {
    return (
      <span
        role="status"
        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-hospital-surface text-hospital-textMain border border-hospital-border whitespace-nowrap"
      >
        <CheckCircle2 className="w-3.5 h-3.5 text-brand-700 shrink-0" aria-hidden="true" />
        <span>Completed</span>
      </span>
    );
  }
  if (normalized === "CANCELLED") {
    return (
      <span
        role="status"
        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-800 border border-rose-200 whitespace-nowrap"
      >
        <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Cancelled</span>
      </span>
    );
  }
  return (
    <span
      role="status"
      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-brand-50 text-brand-700 border border-brand-200 whitespace-nowrap"
    >
      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>Confirmed</span>
    </span>
  );
}

function handleKeyboardActivate(
  e: React.KeyboardEvent,
  callback?: () => void
) {
  if (!callback) return;
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    callback();
  }
}

export default function AgendaView({
  selectedDate,
  onSelectDate: _onSelectDate,
  currentWeekDays: _currentWeekDays,
  getEventsForDate,
  onEventClick,
  onBookAppointment,
  onEmptySlotClick,
  workingHoursConfig,
  selectedPractitionerId = null,
  isStaffDoctor = false,
  searchQuery: controlledSearchQuery,
  onSearchQueryChange,
  statusFilter: controlledStatusFilter,
  onStatusFilterChange,
  loading = false,
  error = null,
  onRetry,
  onJumpToNextOpenDay,
  onClearFilters,
}: AgendaViewProps) {
  const [internalSearchQuery, setInternalSearchQuery] = useState("");
  const [internalStatusFilter, setInternalStatusFilter] = useState<StatusFilter>("ALL");

  const searchQuery =
    controlledSearchQuery !== undefined ? controlledSearchQuery : internalSearchQuery;
  const setSearchQuery = onSearchQueryChange ?? setInternalSearchQuery;
  const statusFilter =
    controlledStatusFilter !== undefined ? controlledStatusFilter : internalStatusFilter;
  const setStatusFilter = onStatusFilterChange ?? setInternalStatusFilter;

  const todayStr = useMemo(() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }, []);

  const activeDateStr = selectedDate || todayStr;

  const relevantEvents = useMemo(() => {
    const evs = getEventsForDate(activeDateStr);
    const raw = evs.map((e) => ({ date: activeDateStr, event: e }));

    return raw.filter((item) => {
      if (item.event.type !== "APPOINTMENT") return false;
      if (selectedPractitionerId && selectedPractitionerId !== "ALL") {
        return item.event.staff_id === selectedPractitionerId;
      }
      return true;
    });
  }, [activeDateStr, getEventsForDate, selectedPractitionerId]);

  const filteredEvents = useMemo(() => {
    return relevantEvents.filter(({ event }) => {
      if (statusFilter !== "ALL") {
        const s = (event.status || "BOOKED").toUpperCase();
        if (s !== statusFilter) return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const pName = (event.patient_name || "").toLowerCase();
        const contact = (event.patient_contact || "").toLowerCase();
        const reason = (event.reason || "").toLowerCase();
        const doc = (event.doctor_name || event.staff_name || "").toLowerCase();
        if (
          !pName.includes(q) &&
          !contact.includes(q) &&
          !reason.includes(q) &&
          !doc.includes(q)
        ) {
          return false;
        }
      }

      return true;
    });
  }, [relevantEvents, statusFilter, searchQuery]);

  const sortedEvents = useMemo(() => {
    return [...filteredEvents].sort((a, b) =>
      (a.event.start || "").localeCompare(b.event.start || "")
    );
  }, [filteredEvents]);

  const isFiltering =
    searchQuery.trim() !== "" ||
    statusFilter !== "ALL" ||
    (!isStaffDoctor && Boolean(selectedPractitionerId && selectedPractitionerId !== "ALL"));

  const showOpenSlots =
    Boolean(workingHoursConfig) && statusFilter === "ALL" && !searchQuery.trim();
  const dayEventsForSlots = useMemo(
    () => getEventsForDate(activeDateStr),
    [getEventsForDate, activeDateStr]
  );

  const parsedActiveDate = useMemo(() => {
    const d = parseYYYYMMDD(activeDateStr);
    return Number.isNaN(d.getTime()) ? null : d;
  }, [activeDateStr]);

  const dayIndex = parsedActiveDate ? parsedActiveDate.getDay() : new Date().getDay();
  const holidayEvent = dayEventsForSlots.find(
    (ev) => ev.type === "HOLIDAY" && (ev.status || "").toUpperCase() !== "CANCELLED"
  );
  const hasEnabledShift = workingHoursConfig
    ? getShiftsForDay(workingHoursConfig, dayIndex).some((s) => s.enabled)
    : true;
  const isConfiguredClosedDay = Boolean(
    workingHoursConfig &&
      (workingHoursConfig.closed_days?.includes(dayIndex) ||
        Boolean(holidayEvent) ||
        !hasEnabledShift)
  );

  const combinedSlotRows = useMemo<AgendaSlotRow[]>(() => {
    if (!showOpenSlots || !workingHoursConfig) return [];
    if (isConfiguredClosedDay) {
      return sortedEvents.map(({ date, event }) => ({ kind: "event", date, event }));
    }
    const timeRows = getWorkingHoursTimeRows(
      workingHoursConfig,
      dayEventsForSlots,
      dayIndex
    );
    const rows: AgendaSlotRow[] = [];
    const indexedEvents = sortedEvents.map((item, idx) => ({
      ...item,
      eventKey:
        item.event.appointment_id ||
        item.event.id ||
        `${item.event.start || ""}-${item.event.staff_id || ""}-${item.event.patient_name || ""}-${idx}`,
    }));
    const seenEventIds = new Set<string>();

    for (const timeRow of timeRows) {
      const { start: slotStart, end: slotEnd } = getTimeRowRange(timeRow);
      const matchingAppts = indexedEvents.filter(
        ({ event }) =>
          (event.status || "BOOKED").toUpperCase() !== "CANCELLED" &&
          doesEventOverlapSlot(event, slotStart, slotEnd)
      );
      if (matchingAppts.length > 0) {
        for (const item of matchingAppts) {
          if (!seenEventIds.has(item.eventKey)) {
            seenEventIds.add(item.eventKey);
            rows.push({ kind: "event", date: item.date, event: item.event });
          }
        }
      } else if (
        isSlotWithinWorkingHours(
          activeDateStr,
          slotStart,
          slotEnd,
          workingHoursConfig
        ) &&
        !dayEventsForSlots.some(
          (ev) =>
            isBlockingScheduleEvent(ev) &&
            doesEventOverlapSlot(ev, slotStart, slotEnd)
        )
      ) {
        rows.push({
          kind: "open",
          date: activeDateStr,
          start: slotStart,
          end: slotEnd,
        });
      }
    }

    let appendedExtra = false;
    for (const item of indexedEvents) {
      if (!seenEventIds.has(item.eventKey)) {
        seenEventIds.add(item.eventKey);
        rows.push({ kind: "event", date: item.date, event: item.event });
        appendedExtra = true;
      }
    }

    if (appendedExtra) {
      rows.sort((a, b) => {
        const aStart = a.kind === "open" ? a.start : a.event.start || "";
        const bStart = b.kind === "open" ? b.start : b.event.start || "";
        return aStart.localeCompare(bStart);
      });
    }

    return rows;
  }, [
    showOpenSlots,
    isConfiguredClosedDay,
    workingHoursConfig,
    dayEventsForSlots,
    dayIndex,
    sortedEvents,
    activeDateStr,
  ]);

  const totalCount = relevantEvents.length;
  const bookedCount = relevantEvents.filter(
    (i) => (i.event.status || "BOOKED").toUpperCase() === "BOOKED"
  ).length;
  const completedCount = relevantEvents.filter(
    (i) => (i.event.status || "").toUpperCase() === "COMPLETED"
  ).length;

  const formattedSelectedDate = useMemo(() => {
    if (!parsedActiveDate) return activeDateStr;
    return parsedActiveDate.toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
  }, [parsedActiveDate, activeDateStr]);

  const closedWeekdayName = useMemo(() => {
    if (!parsedActiveDate) return "this day";
    return parsedActiveDate.toLocaleDateString("en-US", { weekday: "long" });
  }, [parsedActiveDate]);

  const handleResetFilters = () => {
    setSearchQuery("");
    setStatusFilter("ALL");
    onClearFilters?.();
  };

  const renderRows: AgendaSlotRow[] = showOpenSlots
    ? combinedSlotRows
    : sortedEvents.map(({ date, event }) => ({ kind: "event", date, event }));

  const showLoadingState = loading && relevantEvents.length === 0;
  const showErrorState = !loading && Boolean(error) && relevantEvents.length === 0;
  const showClosedState =
    !loading &&
    !error &&
    !searchQuery.trim() &&
    statusFilter === "ALL" &&
    isConfiguredClosedDay &&
    relevantEvents.length === 0;
  const showEmptyOrFilteredState =
    !showLoadingState &&
    !showErrorState &&
    !showClosedState &&
    renderRows.length === 0;

  return (
    <div className="w-full bg-hospital-card select-none">
      {/* Standalone Filter Toolbar (shown when standalone without workingHoursConfig) */}
      {!workingHoursConfig && (
        <div className="hidden md:flex p-3 sm:p-4 border-b border-hospital-border bg-hospital-surface/70 flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
          <div className="inline-flex items-center p-0.5 bg-hospital-card border border-hospital-border rounded-xl shadow-2xs shrink-0">
            <button
              type="button"
              onClick={() => setStatusFilter("ALL")}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer shrink-0 ${
                statusFilter === "ALL"
                  ? "bg-brand-50 text-brand-700 font-bold border border-brand-200/80"
                  : "text-hospital-textMuted hover:text-hospital-textMain hover:bg-hospital-surface"
              }`}
            >
              All ({totalCount})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter("BOOKED")}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer shrink-0 ${
                statusFilter === "BOOKED"
                  ? "bg-brand-50 text-brand-700 font-bold border border-brand-200/80"
                  : "text-hospital-textMuted hover:text-hospital-textMain hover:bg-hospital-surface"
              }`}
            >
              Confirmed ({bookedCount})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter("COMPLETED")}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer shrink-0 ${
                statusFilter === "COMPLETED"
                  ? "bg-hospital-surface text-hospital-textMain font-bold border border-hospital-borderDark"
                  : "text-hospital-textMuted hover:text-hospital-textMain hover:bg-hospital-surface"
              }`}
            >
              Completed ({completedCount})
            </button>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <div className="relative flex-1 sm:w-64">
              <Search className="w-3.5 h-3.5 text-hospital-textSubtle absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search patient or phone..."
                className="w-full pl-9 pr-7 py-1.5 bg-hospital-card border border-hospital-border rounded-xl text-xs font-medium text-hospital-textMain placeholder:text-hospital-textSubtle focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 shadow-2xs"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-hospital-textSubtle hover:text-hospital-textMain text-xs font-bold"
                >
                  ✕
                </button>
              )}
            </div>

            <span className="hidden sm:inline-flex text-[11px] font-bold text-hospital-textMuted bg-hospital-card border border-hospital-border px-2.5 py-1.5 rounded-xl shadow-2xs whitespace-nowrap shrink-0 tabular-nums">
              {sortedEvents.length}{" "}
              {sortedEvents.length === 1 ? "Appointment" : "Appointments"}
            </span>
          </div>
        </div>
      )}

      {/* State 1: Loading Skeleton */}
      {showLoadingState && (
        <div
          className="p-6 sm:p-8 max-w-md mx-auto flex flex-col gap-3"
          aria-busy="true"
          aria-label="Loading schedule"
        >
          <div className="h-11 rounded-xl bg-hospital-surface animate-pulse" />
          <div className="h-11 rounded-xl bg-hospital-surface animate-pulse" />
          <div className="h-11 rounded-xl bg-hospital-surface animate-pulse" />
        </div>
      )}

      {/* State 2: Error Retry */}
      {showErrorState && (
        <div className="py-12 px-4 text-center max-w-sm mx-auto flex flex-col items-center gap-3">
          <span className="w-12 h-12 rounded-full bg-rose-50 text-rose-700 inline-flex items-center justify-center border border-rose-200">
            <CloudOff className="w-5 h-5" aria-hidden="true" />
          </span>
          <div className="space-y-1">
            <h4 className="text-sm font-bold text-hospital-textMain">
              Unable to load schedule
            </h4>
            <p className="text-xs text-hospital-textMuted leading-relaxed">
              Please check your connection and try again.
            </p>
          </div>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold transition-colors shadow-xs cursor-pointer"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {/* State 3: Clinic Closed / Holiday */}
      {showClosedState && (
        <div className="py-12 px-4 text-center max-w-sm mx-auto flex flex-col items-center gap-3">
          <span className="w-12 h-12 rounded-full bg-amber-50 text-amber-800 inline-flex items-center justify-center border border-amber-200">
            <CalendarOff className="w-5 h-5" aria-hidden="true" />
          </span>
          <div className="space-y-1">
            <h4 className="text-sm font-bold text-hospital-textMain">
              {holidayEvent
                ? `Clinic Holiday${holidayEvent.reason ? `: ${holidayEvent.reason}` : ""}`
                : `Clinic Closed on ${closedWeekdayName}s`}
            </h4>
            <p className="text-xs text-hospital-textMuted leading-relaxed">
              Regular clinic hours resume on the next open day.
            </p>
          </div>
          {onJumpToNextOpenDay && (
            <button
              type="button"
              onClick={onJumpToNextOpenDay}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-brand-50 hover:bg-brand-100 text-brand-700 border border-brand-200 text-xs font-bold transition-colors cursor-pointer"
            >
              Jump to Next Open Day
            </button>
          )}
        </div>
      )}

      {/* State 4: Filtered-Empty or Unfiltered-Empty */}
      {showEmptyOrFilteredState &&
        (isFiltering ? (
          <div className="py-12 px-4 text-center max-w-sm mx-auto flex flex-col items-center gap-3">
            <span className="w-12 h-12 rounded-full bg-hospital-surface text-hospital-textMuted inline-flex items-center justify-center border border-hospital-border">
              <SearchX className="w-5 h-5" aria-hidden="true" />
            </span>
            <div className="space-y-1">
              <h4 className="text-sm font-bold text-hospital-textMain">
                No matching appointments
              </h4>
              <p className="text-xs text-hospital-textMuted leading-relaxed">
                Try adjusting your search query, status, or doctor filter.
              </p>
            </div>
            <button
              type="button"
              onClick={handleResetFilters}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-brand-50 hover:bg-brand-100 text-brand-700 border border-brand-200 text-xs font-bold transition-colors cursor-pointer"
            >
              Clear filters
            </button>
          </div>
        ) : (
          <div className="py-12 md:py-16 px-4 text-center space-y-3.5">
            <div className="w-12 h-12 rounded-2xl bg-hospital-surface text-hospital-textMuted mx-auto flex items-center justify-center">
              <CalendarCheck className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h4 className="text-sm font-bold text-hospital-textMain">
                No appointments found
              </h4>
              <p className="text-xs text-hospital-textMuted max-w-xs mx-auto leading-relaxed">
                {searchQuery ? (
                  `No patients match "${searchQuery}". Try adjusting your search query.`
                ) : onBookAppointment ? (
                  <>
                    No visits scheduled for {formattedSelectedDate}.{" "}
                    <span className="sm:hidden">
                      Tap + or Book appointment below to schedule a patient slot.
                    </span>
                    <span className="hidden sm:inline">
                      Use Book Appointment below to schedule a patient slot.
                    </span>
                  </>
                ) : (
                  `No visits scheduled for ${formattedSelectedDate}.`
                )}
              </p>
            </div>
            {onBookAppointment && (
              <>
                <button
                  type="button"
                  onClick={onBookAppointment}
                  className="md:hidden inline-flex items-center gap-1.5 px-5 py-2.5 bg-hospital-card hover:bg-brand-50 text-brand-700 border border-brand-500/60 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Book appointment</span>
                </button>
                <button
                  type="button"
                  onClick={onBookAppointment}
                  className="hidden md:inline-flex items-center gap-1.5 px-4 py-2 bg-brand-600 hover:bg-brand-700 text-white rounded-xl text-xs font-bold transition-colors shadow-2xs cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Book Appointment</span>
                </button>
              </>
            )}
          </div>
        ))}

      {/* Active Schedule Surface */}
      {!showLoadingState &&
        !showErrorState &&
        !showClosedState &&
        renderRows.length > 0 && (
          <>
            {/* Mobile Portrait (< sm): 3-Column Touch Grid Cards matching Stitch Mobile Portrait */}
            <div className="sm:hidden">
              <div className="grid grid-cols-[78px_minmax(0,1fr)_auto] items-center gap-2 px-3 py-2.5 bg-hospital-surface border-b border-hospital-border text-[11px] font-bold text-hospital-textMuted uppercase tracking-wider">
                <span>Time</span>
                <span>Patient &amp; Doctor</span>
                <span className="text-right">Status</span>
              </div>
              <div className="divide-y divide-hospital-border/70">
                {renderRows.map((row, idx) => {
                  const prevRow = idx > 0 ? renderRows[idx - 1] : null;
                  const currStart =
                    row.kind === "open" ? row.start : row.event.start;
                  const prevEnd = prevRow
                    ? prevRow.kind === "open"
                      ? prevRow.end
                      : prevRow.event.end || prevRow.event.start
                    : null;
                  const isShiftBreak = Boolean(
                    prevEnd &&
                      currStart &&
                      timeToMinutes(currStart) - timeToMinutes(prevEnd) > 60
                  );
                  const shiftBreakClass = isShiftBreak
                    ? "border-t-2 border-hospital-border"
                    : "";

                  if (row.kind === "open") {
                    if (!onEmptySlotClick) {
                      return (
                        <div
                          key={`m-open-${row.start}-${idx}`}
                          className={`w-full min-h-[52px] px-3 py-2.5 grid grid-cols-[78px_minmax(0,1fr)_auto] items-center gap-2 text-left ${shiftBreakClass}`}
                        >
                          <span className="font-mono text-xs text-hospital-textMuted tabular-nums truncate">
                            {format12Hour(row.start)}
                          </span>
                          <span className="text-xs text-hospital-textSubtle truncate">
                            Open slot
                          </span>
                          <span className="text-xs text-hospital-textSubtle whitespace-nowrap">
                            —
                          </span>
                        </div>
                      );
                    }
                    return (
                      <button
                        key={`m-open-${row.start}-${idx}`}
                        type="button"
                        onClick={() =>
                          onEmptySlotClick(row.date, row.start, row.end)
                        }
                        aria-label={`Book open slot ${format12Hour(row.start)}`}
                        className={`w-full min-h-[52px] px-3 py-2.5 grid grid-cols-[78px_minmax(0,1fr)_auto] items-center gap-2 text-left hover:bg-hospital-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500 cursor-pointer ${shiftBreakClass}`}
                      >
                        <span className="font-mono text-xs text-hospital-textMuted tabular-nums truncate">
                          {format12Hour(row.start)}
                        </span>
                        <span className="text-xs text-hospital-textSubtle truncate">
                          Open slot
                        </span>
                        <span className="text-xs text-brand-700 font-semibold whitespace-nowrap">
                          + Book
                        </span>
                      </button>
                    );
                  }

                  const { date, event } = row;
                  const patientName = event.patient_name || "Patient";
                  const docName =
                    event.doctor_name || event.staff_name || "Assigned Doctor";

                  return (
                    <div
                      key={`m-${event.appointment_id || event.id || idx}`}
                      tabIndex={0}
                      role="button"
                      onClick={() => onEventClick(event, date)}
                      onKeyDown={(e) =>
                        handleKeyboardActivate(e, () =>
                          onEventClick(event, date)
                        )
                      }
                      aria-label={`Inspect ${patientName} at ${format12Hour(
                        event.start
                      )}`}
                      className={`cursor-pointer hover:bg-hospital-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500 transition-colors px-3 py-2 grid grid-cols-[78px_minmax(0,1fr)_auto] items-center gap-2 ${shiftBreakClass}`}
                    >
                      <span className="font-mono text-xs font-medium text-hospital-textMain tabular-nums truncate">
                        {format12Hour(event.start)}
                      </span>
                      <div className="min-w-0">
                        <p className="font-semibold text-xs text-hospital-textMain truncate">
                          {patientName}
                        </p>
                        <p className="text-[11px] text-hospital-textMuted truncate mt-0.5">
                          {docName}
                        </p>
                      </div>
                      <div className="inline-flex items-center gap-0.5">
                        {renderStatusPill(event.status)}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onEventClick(event, date);
                          }}
                          aria-label={`View ${patientName}`}
                          className="w-11 h-11 -mr-2 rounded-lg inline-flex items-center justify-center text-brand-700 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 cursor-pointer"
                        >
                          <ChevronRight className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Mobile Landscape, Tablet Portrait, Tablet Landscape & Desktop (sm+): Locked-Width Table */}
            <div className="hidden sm:block overflow-x-hidden overflow-y-auto sm:max-h-none md:max-h-[calc(100vh-300px)] min-h-[300px] custom-scrollbar w-full">
              <table className="w-full table-fixed text-left text-xs border-collapse">
                <thead className="sticky top-0 z-10 shadow-2xs">
                  <tr className="border-b border-hospital-border bg-hospital-surface text-[11px] font-bold text-hospital-textMuted uppercase tracking-wider">
                    <th className="py-3 px-3 sm:px-4 bg-hospital-surface sm:w-[88px] md:w-[96px] xl:w-[168px]">
                      Time
                    </th>
                    <th className="py-3 px-3 sm:px-4 bg-hospital-surface">
                      Patient Name
                    </th>
                    <th className="py-3 px-3 sm:px-4 bg-hospital-surface sm:w-[22%] md:w-[22%]">
                      Reason
                    </th>
                    <th className="py-3 px-3 sm:px-4 bg-hospital-surface sm:w-[21%] md:w-[21%]">
                      Doctor Name
                    </th>
                    <th className="py-3 px-3 sm:px-4 bg-hospital-surface text-right sm:w-[136px] md:w-[144px] lg:w-[152px]">
                      Status
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hospital-border/70">
                  {renderRows.map((row, idx) => {
                    const prevRow = idx > 0 ? renderRows[idx - 1] : null;
                    const currStart =
                      row.kind === "open" ? row.start : row.event.start;
                    const prevEnd = prevRow
                      ? prevRow.kind === "open"
                        ? prevRow.end
                        : prevRow.event.end || prevRow.event.start
                      : null;
                    const isShiftBreak = Boolean(
                      prevEnd &&
                        currStart &&
                        timeToMinutes(currStart) - timeToMinutes(prevEnd) > 60
                    );
                    const shiftBreakClass = isShiftBreak
                      ? "border-t-2 border-hospital-border"
                      : "";

                    if (row.kind === "open") {
                      return (
                        <tr
                          key={`open-${row.start}-${idx}`}
                          tabIndex={onEmptySlotClick ? 0 : undefined}
                          role={onEmptySlotClick ? "button" : undefined}
                          aria-label={
                            onEmptySlotClick
                              ? `Book open slot ${format12Hour(
                                  row.start
                                )} – ${format12Hour(row.end)}`
                              : undefined
                          }
                          onClick={() =>
                            onEmptySlotClick?.(row.date, row.start, row.end)
                          }
                          onKeyDown={(e) =>
                            handleKeyboardActivate(e, () =>
                              onEmptySlotClick?.(row.date, row.start, row.end)
                            )
                          }
                          className={`hover:bg-hospital-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500 transition-colors ${shiftBreakClass} ${
                            onEmptySlotClick ? "cursor-pointer group" : ""
                          }`}
                        >
                          <td className="py-3 px-3 sm:px-4 align-middle">
                            <div className="font-mono text-hospital-textMuted text-xs whitespace-nowrap tabular-nums">
                              <span className="xl:hidden">
                                {format12Hour(row.start)}
                              </span>
                              <span className="hidden xl:inline">
                                {format12Hour(row.start)} –{" "}
                                {format12Hour(row.end)}
                              </span>
                            </div>
                          </td>
                          <td className="py-3 px-3 sm:px-4 align-middle text-xs text-hospital-textSubtle truncate">
                            —
                          </td>
                          <td className="py-3 px-3 sm:px-4 align-middle text-xs text-hospital-textSubtle truncate">
                            Open slot
                          </td>
                          <td className="py-3 px-3 sm:px-4 align-middle text-xs text-hospital-textSubtle">
                            —
                          </td>
                          <td className="py-3 px-3 sm:px-4 text-right align-middle whitespace-nowrap">
                            {onEmptySlotClick && (
                              <span className="text-xs font-semibold text-brand-700 opacity-90 md:opacity-0 md:group-hover:opacity-100 md:group-focus-visible:opacity-100 transition-opacity">
                                + Book
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    }

                    const { date, event } = row;
                    const patientName = event.patient_name || "Patient";
                    const docName =
                      event.doctor_name ||
                      event.staff_name ||
                      "Assigned Doctor";
                    const reasonText = event.reason?.trim() || "Consultation";

                    return (
                      <tr
                        key={event.appointment_id || event.id || idx}
                        tabIndex={0}
                        role="button"
                        aria-label={`Inspect ${patientName} at ${format12Hour(
                          event.start
                        )}`}
                        onClick={() => onEventClick(event, date)}
                        onKeyDown={(e) =>
                          handleKeyboardActivate(e, () =>
                            onEventClick(event, date)
                          )
                        }
                        className={`hover:bg-hospital-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500 transition-colors cursor-pointer group ${shiftBreakClass}`}
                      >
                        <td className="py-3 px-3 sm:px-4 align-middle">
                          <div className="font-mono font-medium text-hospital-textMain text-xs flex items-center gap-1.5 whitespace-nowrap tabular-nums">
                            <Clock
                              className="w-3.5 h-3.5 text-brand-600 shrink-0 hidden lg:inline"
                              aria-hidden="true"
                            />
                            <span className="xl:hidden">
                              {format12Hour(event.start)}
                            </span>
                            <span className="hidden xl:inline">
                              {format12Hour(event.start)}
                              {event.end
                                ? ` – ${format12Hour(event.end)}`
                                : ""}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-3 sm:px-4 align-middle min-w-0">
                          <div className="font-semibold text-hospital-textMain text-xs sm:text-[13px] group-hover:text-brand-700 transition-colors truncate">
                            {patientName}
                          </div>
                          {event.patient_contact && (
                            <div className="text-[11px] text-hospital-textMuted truncate mt-0.5 md:hidden">
                              {event.patient_contact}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 sm:px-4 align-middle min-w-0">
                          <span className="text-xs text-hospital-textMuted truncate block">
                            {reasonText}
                          </span>
                        </td>
                        <td className="py-3 px-3 sm:px-4 align-middle min-w-0">
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-hospital-textMain max-w-full truncate">
                            <Stethoscope
                              className="w-3 h-3 text-brand-600 shrink-0 hidden lg:inline"
                              aria-hidden="true"
                            />
                            <span className="truncate">{docName}</span>
                          </span>
                        </td>
                        <td className="py-3 px-3 sm:px-4 text-right align-middle whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1">
                            {renderStatusPill(event.status)}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onEventClick(event, date);
                              }}
                              aria-label={`View ${patientName}`}
                              className="w-11 h-11 rounded-lg inline-flex items-center justify-center text-brand-700 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 cursor-pointer shrink-0"
                            >
                              <ChevronRight
                                className="w-4 h-4 group-hover:translate-x-0.5 transition-transform"
                                aria-hidden="true"
                              />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
    </div>
  );
}
