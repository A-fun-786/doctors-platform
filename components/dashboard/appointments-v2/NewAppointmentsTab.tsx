"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarEvent,
  DoctorWorkingHoursResponse,
  getClinicPractitioners,
  getDoctorCalendar,
  getDoctorWorkingHours,
  isDoctorRole,
  Practitioner,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import Toast from "@/components/ui/Toast";
import AppointmentToolbar from "./AppointmentToolbar";
import AppointmentSummaryStrip from "./AppointmentSummaryStrip";
import AppointmentMatrixGrid from "./AppointmentMatrixGrid";
import AppointmentDrawer from "./AppointmentDrawer";
import { DrawerSelection, NewAppointmentsTabProps, SlotRow } from "./types";
import {
  addDaysLocal,
  buildCellEventMap,
  buildDailySlotRows,
  computeSummaryCounts,
  filterLeaveEvents,
  findNextOpenDate,
  getClosedDayReason,
  getTodayLocalStr,
  isDoctorOnLeaveAtSlot,
  isSlotElapsed,
  resolveMatrixColumns,
} from "./utils";

export default function NewAppointmentsTab({
  doctor,
  onNavigateTab,
}: NewAppointmentsTabProps) {
  const todayStr = useMemo(() => getTodayLocalStr(), []);
  // Viewing: allow browsing past days (up to 1 year back) to review earlier bookings.
  // Booking: new bookings remain restricted to today onwards (past slots are disabled in the grid).
  const viewMinDate = useMemo(() => addDaysLocal(todayStr, -365), [todayStr]);
  const bookingMinDate = todayStr;
  const maxDate = useMemo(() => addDaysLocal(todayStr, 13), [todayStr]);

  const isStaff = doctor.user_type === "staff";
  const isStaffDoctor = isStaff && isDoctorRole(doctor.role);
  const canBook = !isStaffDoctor;
  const canCancel = !isStaffDoctor;
  const canComplete = isStaffDoctor;

  const [selectedDate, setSelectedDate] = useState<string>(todayStr);
  const [selectedDoctorId, setSelectedDoctorId] = useState<string | null>(() =>
    isStaffDoctor && doctor.staff_id ? doctor.staff_id : null
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [practitioners, setPractitioners] = useState<Practitioner[]>([]);
  const [workingHours, setWorkingHours] = useState<DoctorWorkingHoursResponse | null>(null);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [stageOverrides, setStageOverrides] = useState<Record<string, "Waiting" | "Consult">>({});
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [drawerSelection, setDrawerSelection] = useState<DrawerSelection | null>(null);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fetchSeqRef = useRef(0);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 2800);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (isStaffDoctor && doctor.staff_id) {
      setSelectedDoctorId(doctor.staff_id);
    }
  }, [isStaffDoctor, doctor.staff_id]);

  useEffect(() => {
    let isMounted = true;
    getClinicPractitioners()
      .then((list) => {
        if (isMounted && list) setPractitioners(list);
      })
      .catch((err) => {
        logger.warn("NewAppointmentsTab", "Could not load practitioners", {
          error: String(err),
        });
      });

    getDoctorWorkingHours()
      .then((wh) => {
        if (isMounted && wh) setWorkingHours(wh);
      })
      .catch((err) => {
        logger.warn("NewAppointmentsTab", "Could not load working hours", {
          error: String(err),
        });
      });

    return () => {
      isMounted = false;
    };
  }, []);

  const fetchDayEvents = useCallback(
    async (dateStr: string, docFilter: string | null) => {
      const seq = ++fetchSeqRef.current;
      try {
        const res = await getDoctorCalendar(dateStr, dateStr, docFilter);
        if (seq !== fetchSeqRef.current) return;
        const dayEvents = res.dates?.find((d) => d.date === dateStr)?.events || [];
        setEvents(dayEvents);
      } catch (err) {
        if (seq !== fetchSeqRef.current) return;
        logger.warn("NewAppointmentsTab", "Failed to load day calendar", {
          dateStr,
          error: String(err),
        });
        setEvents([]);
      }
    },
    []
  );

  useEffect(() => {
    void fetchDayEvents(selectedDate, selectedDoctorId);
  }, [selectedDate, selectedDoctorId, fetchDayEvents]);

  const allColumns = useMemo(
    () => resolveMatrixColumns(practitioners, null),
    [practitioners]
  );

  const visibleColumns = useMemo(
    () => resolveMatrixColumns(practitioners, selectedDoctorId),
    [practitioners, selectedDoctorId]
  );

  const slotRows = useMemo(
    () => buildDailySlotRows(selectedDate, workingHours, events),
    [selectedDate, workingHours, events]
  );

  const closedReason = useMemo(
    () => getClosedDayReason(selectedDate, workingHours, events),
    [selectedDate, workingHours, events]
  );

  const getClosedForAnyDate = useCallback(
    (ds: string) => getClosedDayReason(ds, workingHours, ds === selectedDate ? events : []),
    [workingHours, selectedDate, events]
  );

  const summaryCounts = useMemo(
    () =>
      computeSummaryCounts(
        events,
        visibleColumns,
        slotRows,
        selectedDoctorId,
        closedReason,
        selectedDate,
        stageOverrides
      ),
    [events, visibleColumns, slotRows, selectedDoctorId, closedReason, selectedDate, stageOverrides]
  );

  const handlePrevDay = useCallback(() => {
    const prev = addDaysLocal(selectedDate, -1);
    if (prev >= viewMinDate) setSelectedDate(prev);
  }, [selectedDate, viewMinDate]);

  const handleNextDay = useCallback(() => {
    const next = addDaysLocal(selectedDate, 1);
    if (next <= maxDate) setSelectedDate(next);
  }, [selectedDate, maxDate]);

  const handleNewBooking = useCallback(() => {
    if (visibleColumns.length === 0) {
      showToast("No active doctors in clinic roster");
      return;
    }

    if (selectedDate >= todayStr && !closedReason) {
      const cellMap = buildCellEventMap(events);
      const leaveEvents = filterLeaveEvents(events);
      const now = new Date();
      for (const col of visibleColumns) {
        for (const row of slotRows) {
          if (row.isBreak) continue;
          if (isSlotElapsed(selectedDate, row.end, now)) continue;
          const appt = cellMap.get(`${col.id}|${row.start}`);
          if (appt && appt.status !== "CANCELLED") continue;
          if (isDoctorOnLeaveAtSlot(leaveEvents, col.id, row.start, row.end)) continue;

          setDrawerSelection({
            mode: "create",
            date: selectedDate,
            staffId: col.id,
            startTime: row.start,
            endTime: row.end,
          });
          return;
        }
      }
    }

    const startCandidate =
      selectedDate < todayStr ? todayStr : addDaysLocal(selectedDate, 1);
    const fallbackDate = findNextOpenDate(
      startCandidate <= maxDate ? startCandidate : todayStr,
      maxDate,
      workingHours
    );

    setDrawerSelection({
      mode: "create",
      date: fallbackDate,
      staffId: visibleColumns[0].id,
      startTime: "",
      endTime: "",
    });
  }, [
    closedReason,
    visibleColumns,
    slotRows,
    selectedDate,
    events,
    showToast,
    todayStr,
    maxDate,
    workingHours,
  ]);

  const handleSelectAppointment = useCallback(
    (ev: CalendarEvent, colId: string, row: SlotRow) => {
      setDrawerSelection({
        mode: "view",
        date: selectedDate,
        staffId: colId,
        startTime: row.start,
        endTime: row.end,
        event: ev,
      });
    },
    [selectedDate]
  );

  const handleSelectFreeSlot = useCallback(
    (colId: string, row: SlotRow) => {
      setDrawerSelection({
        mode: "create",
        date: selectedDate,
        staffId: colId,
        startTime: row.start,
        endTime: row.end,
      });
    },
    [selectedDate]
  );

  const handleSetStageOverride = useCallback(
    (id: string, stage: "Waiting" | "Consult") => {
      setStageOverrides((prev) => ({ ...prev, [id]: stage }));
    },
    []
  );

  const handleClearStageOverride = useCallback((id: string) => {
    setStageOverrides((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  return (
    <div className="appt-v2">
      <Toast message={toastMessage} type="info" />

      <AppointmentToolbar
        selectedDate={selectedDate}
        todayStr={todayStr}
        minDate={viewMinDate}
        maxDate={maxDate}
        onDateChange={setSelectedDate}
        onPrevDay={handlePrevDay}
        onNextDay={handleNextDay}
        columns={allColumns}
        selectedDoctorId={selectedDoctorId}
        onDoctorFilterChange={setSelectedDoctorId}
        isDoctorFilterLocked={isStaffDoctor}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        canBook={canBook}
        onNewBooking={handleNewBooking}
        onBack={onNavigateTab ? () => onNavigateTab("overview") : undefined}
        getClosedReason={getClosedForAnyDate}
      />

      <AppointmentSummaryStrip counts={summaryCounts} />

      {closedReason && <div className="appt-v2-note">{closedReason}</div>}

      <AppointmentMatrixGrid
        selectedDate={selectedDate}
        columns={visibleColumns}
        slotRows={slotRows}
        events={events}
        closedReason={closedReason}
        searchQuery={searchQuery}
        canBook={canBook}
        stageOverrides={stageOverrides}
        onSelectAppointment={handleSelectAppointment}
        onSelectFreeSlot={handleSelectFreeSlot}
      />

      <AppointmentDrawer
        selection={drawerSelection}
        onClose={() => setDrawerSelection(null)}
        columns={allColumns}
        workingHours={workingHours}
        todayStr={todayStr}
        minDate={bookingMinDate}
        maxDate={maxDate}
        getClosedReason={getClosedForAnyDate}
        canComplete={canComplete}
        canCancel={canCancel}
        stageOverrides={stageOverrides}
        onSetStageOverride={handleSetStageOverride}
        onClearStageOverride={handleClearStageOverride}
        onSuccess={(msg, targetDate) => {
          setDrawerSelection(null);
          showToast(msg);
          if (targetDate && targetDate !== selectedDate) {
            setSelectedDate(targetDate);
          } else {
            void fetchDayEvents(selectedDate, selectedDoctorId);
          }
        }}
      />
    </div>
  );
}
