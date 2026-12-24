"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Loader2 } from "lucide-react";
import Toast from "@/components/ui/Toast";
import { useUrlTabState } from "@/hooks/useUrlTabState";
import { CalendarTabProps } from "./calendar/types";
import { useCalendarData } from "./calendar/hooks/useCalendarData";
import { useCalendarModals } from "./calendar/hooks/useCalendarModals";
import CalendarHeader from "./calendar/views/CalendarHeader";
import WeekView from "./calendar/views/WeekView";
import DayView from "./calendar/views/DayView";
import MonthView from "./calendar/views/MonthView";
import AgendaView from "./calendar/views/AgendaView";
import CalendarSidebar from "./calendar/sidebar/CalendarSidebar";
import MiniCalendar from "./calendar/sidebar/MiniCalendar";
import WorkingHoursCard from "./calendar/sidebar/WorkingHoursCard";
import MobileBottomSheet from "./calendar/mobile/MobileBottomSheet";
import MobileClinicStatusCapsule from "./calendar/mobile/MobileClinicStatusCapsule";
import MobileHorizonDayStrip from "./calendar/mobile/MobileHorizonDayStrip";
import AddAppointmentModal from "./calendar/modals/AddAppointmentModal";
import BlockTimeModal from "./calendar/modals/BlockTimeModal";
import SlotActionModal from "./calendar/modals/SlotActionModal";
import { useCalendarDrawer } from "./calendar/hooks/useCalendarDrawer";
import CalendarDrawer from "./calendar/panels/CalendarDrawer";
import AppointmentDetailsPanel from "./calendar/panels/AppointmentDetailsPanel";
import LeaveDetailsPanel from "./calendar/panels/LeaveDetailsPanel";
import { format12Hour, saveDoctorWorkingHours, parseYYYYMMDD, formatDateToYYYYMMDD } from "./calendar/calendarUtils";
import {
  CalendarEvent,
  canUploadEmrAttachments,
  canUseEmrTriage,
  getDoctorWorkingHours,
  getClinicPractitioners,
  Practitioner,
  isDoctorRole,
} from "@/lib/api";
import {
  createOrGetEncounter,
  EncounterDetailResponse,
  listWalkIns,
  WalkInListItem,
} from "@/lib/emrEncountersApi";
import WalkInQueueStrip from "./emr/WalkInQueueStrip";
import StartWalkInModal from "./emr/StartWalkInModal";
import { logger } from "@/lib/logger";

const VisitWorkspace = dynamic(() => import("./emr/VisitWorkspace"), {
  loading: () => (
    <div className="flex items-center justify-center py-16 text-slate-500 text-sm gap-2">
      <Loader2 className="w-4 h-4 animate-spin text-brand-600" />
      <span>Loading clinical visit workspace...</span>
    </div>
  ),
});

function parseVisitParam(raw: string | null): string | null {
  if (!raw || raw === "null" || raw === "undefined") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export default function CalendarTab({ doctor, onNavigateTab: _onNavigateTab }: CalendarTabProps) {
  // Calendar data & date state hook
  const {
    selectedDate,
    setSelectedDate,
    viewMode,
    setViewMode,
    toastMessage,
    showToast,
    miniCalMonth,
    setMiniCalMonth,
    currentWeekDays,
    weekRangeTitle,
    miniCalDays,
    handlePrevWeek,
    handleNextWeek,
    handleGoToToday,
    getEventsForDate,
    refreshCurrentWeek,
    practitionerFilter,
    setPractitionerFilter,
  } = useCalendarData();

  const isStaff = doctor.user_type === "staff";
  const isStaffDoctor = isStaff && isDoctorRole(doctor.role);
  const canCompleteAppointment = isStaffDoctor;
  const hasEmrAccess = canUploadEmrAttachments(doctor);
  const canCreateWalkIn = canUseEmrTriage(doctor) && !isStaffDoctor;
  const todayDateStr = useMemo(() => formatDateToYYYYMMDD(new Date()), []);

  const [activeVisitId, pushActiveVisitId] = useUrlTabState<string | null>({
    paramName: "visit",
    defaultValue: null,
    parse: parseVisitParam,
    serialize: (val) => (val && val !== "null" ? val : null),
    stateKey: "__dpEmrVisit",
  });

  const [walkInItems, setWalkInItems] = useState<WalkInListItem[]>([]);
  const [walkInsLoading, setWalkInsLoading] = useState(false);
  const [walkInsError, setWalkInsError] = useState<string | null>(null);
  const [showStartWalkInModal, setShowStartWalkInModal] = useState(false);
  const walkInReqIdRef = useRef(0);

  const fetchWalkIns = useCallback(
    async (dateStr: string, signal?: AbortSignal) => {
      if (!hasEmrAccess) {
        setWalkInItems([]);
        setWalkInsError(null);
        setWalkInsLoading(false);
        return;
      }
      const reqId = ++walkInReqIdRef.current;
      try {
        setWalkInsLoading(true);
        setWalkInsError(null);
        const res = await listWalkIns(dateStr, { signal });
        if (signal?.aborted || reqId !== walkInReqIdRef.current) return;
        setWalkInItems(res.items || []);
      } catch (err: unknown) {
        if (
          signal?.aborted ||
          reqId !== walkInReqIdRef.current ||
          (err instanceof DOMException && err.name === "AbortError")
        ) {
          return;
        }
        const msg =
          err instanceof Error ? err.message : "Could not load walk-in queue.";
        setWalkInsError(msg);
      } finally {
        if (!signal?.aborted && reqId === walkInReqIdRef.current) {
          setWalkInsLoading(false);
        }
      }
    },
    [hasEmrAccess]
  );

  useEffect(() => {
    const controller = new AbortController();
    void fetchWalkIns(selectedDate, controller.signal);
    return () => controller.abort();
  }, [fetchWalkIns, selectedDate]);

  useEffect(() => {
    if (isStaffDoctor && doctor.staff_id) {
      setPractitionerFilter(doctor.staff_id);
    }
  }, [isStaffDoctor, doctor.staff_id, setPractitionerFilter]);

  const [practitioners, setPractitioners] = useState<Practitioner[]>([]);

  useEffect(() => {
    let isMounted = true;
    getClinicPractitioners()
      .then((list) => {
        if (isMounted && list) {
          setPractitioners(list);
        }
      })
      .catch((err) => {
        logger.warn("CalendarTab", "Could not load clinic practitioners for calendar", { error: String(err) });
      });
    return () => {
      isMounted = false;
    };
  }, []);

  // Modals management hook
  const {
    showAddAppointmentModal,
    setShowAddAppointmentModal,
    showBlockModal,
    setShowBlockModal,
    showSlotActionModal,
    setShowSlotActionModal,
    slotActionInitialTab,
    workingHoursConfig,
    setWorkingHoursConfig,
    selectedEvent,
    setSelectedEvent,
    modalDate,
    setModalDate,
    modalStartTime,
    setModalStartTime,
    modalEndTime,
    setModalEndTime,
    modalSubmitting,
    newPatientId,
    setNewPatientId,
    newPatientName,
    setNewPatientName,
    newPatientContact,
    setNewPatientContact,
    newApptReason,
    setNewApptReason,
    selectedStaffId,
    setSelectedStaffId,
    blockType,
    setBlockType,
    blockReason,
    setBlockReason,
    openAddAppointment,
    openBlockModal,
    openSlotActionModal,
    openEventDetails,
    handleAddAppointmentSubmit,
    handleBlockSubmit,
    handleSlotBookingSubmit,
    handleSlotLeaveSubmit,
  } = useCalendarModals();

  // Fetch working hours from backend API on mount, seeding state and updating localStorage as offline cache
  useEffect(() => {
    let isMounted = true;
    getDoctorWorkingHours()
      .then((remoteConfig) => {
        if (isMounted && remoteConfig?.shifts) {
          setWorkingHoursConfig(remoteConfig);
          saveDoctorWorkingHours(remoteConfig);
        }
      })
      .catch((err) => {
        logger.warn("CalendarTab", "Failed to load doctor working hours from server, using local cache", {
          error: String(err),
        });
      });
    return () => {
      isMounted = false;
    };
  }, [setWorkingHoursConfig]);

  // Right-side Drawer Hook
  const { drawerState, openEventDrawer, closeDrawer } = useCalendarDrawer();

  const handleOpenVisitFromAppointment = useCallback(
    async (event: CalendarEvent) => {
      if (event.emr_encounter_id && event.emr_encounter_status !== "VOIDED") {
        closeDrawer();
        pushActiveVisitId(event.emr_encounter_id);
        return;
      }
      if (!event.appointment_id) {
        showToast("Appointment ID is unavailable for this visit.");
        return;
      }
      try {
        const encounter = await createOrGetEncounter({
          visit_type: "APPOINTMENT",
          appointment_id: event.appointment_id,
        });
        refreshCurrentWeek();
        closeDrawer();
        pushActiveVisitId(encounter.id);
      } catch (err: unknown) {
        const msg =
          err instanceof Error ? err.message : "Could not open clinical visit.";
        showToast(msg);
      }
    },
    [closeDrawer, pushActiveVisitId, refreshCurrentWeek, showToast]
  );

  const handleWalkInCreated = useCallback(
    (encounter: EncounterDetailResponse) => {
      void fetchWalkIns(selectedDate);
      pushActiveVisitId(encounter.id);
    },
    [fetchWalkIns, pushActiveVisitId, selectedDate]
  );

  // Mobile bottom sheet toggles for MiniCalendar & WorkingHours
  const [showMobileMiniCal, setShowMobileMiniCal] = useState(false);
  const [showMobileWorkingHours, setShowMobileWorkingHours] = useState(false);

  // Canonical staff ID for modals when an empty slot or new appointment is triggered
  const effectiveStaffId = useMemo(() => {
    if (!practitionerFilter || practitionerFilter === "ALL") {
      return "";
    }
    return practitionerFilter;
  }, [practitionerFilter]);

  // Quick slot create on hover in WeekView
  const handleQuickAddSlot = useCallback(
    (dateStr: string, start: string, end: string, slotStaffId?: string) => {
      openAddAppointment(dateStr, start, end, slotStaffId || effectiveStaffId);
    },
    [openAddAppointment, effectiveStaffId]
  );

  // Empty slot click to book or block slot (preserves filtered practitioner)
  const handleEmptySlotClick = useCallback(
    (date: string, start: string, end: string, slotStaffId?: string) => {
      openSlotActionModal(date, start, end, "booking", slotStaffId || effectiveStaffId);
    },
    [openSlotActionModal, effectiveStaffId]
  );

  // Month date click navigates and switches to week view
  const handleMonthDateSelect = useCallback(
    (dateStr: string) => {
      setSelectedDate(dateStr);
      setViewMode("week");
    },
    [setSelectedDate, setViewMode]
  );

  // Intelligent step navigation: 1 day for Agenda/Day, 7 days for Week view
  const handleStepPrev = useCallback(() => {
    if (viewMode === "week") {
      handlePrevWeek();
    } else {
      const cur = parseYYYYMMDD(selectedDate);
      cur.setDate(cur.getDate() - 1);
      const newDate = formatDateToYYYYMMDD(cur);
      setSelectedDate(newDate);
      setMiniCalMonth((prev) => {
        if (prev.getFullYear() !== cur.getFullYear() || prev.getMonth() !== cur.getMonth()) {
          return new Date(cur.getFullYear(), cur.getMonth(), 1);
        }
        return prev;
      });
    }
  }, [viewMode, handlePrevWeek, selectedDate, setSelectedDate, setMiniCalMonth]);

  const handleStepNext = useCallback(() => {
    if (viewMode === "week") {
      handleNextWeek();
    } else {
      const cur = parseYYYYMMDD(selectedDate);
      cur.setDate(cur.getDate() + 1);
      const newDate = formatDateToYYYYMMDD(cur);
      setSelectedDate(newDate);
      setMiniCalMonth((prev) => {
        if (prev.getFullYear() !== cur.getFullYear() || prev.getMonth() !== cur.getMonth()) {
          return new Date(cur.getFullYear(), cur.getMonth(), 1);
        }
        return prev;
      });
    }
  }, [viewMode, handleNextWeek, selectedDate, setSelectedDate, setMiniCalMonth]);

  return (
    <div className="space-y-4 md:space-y-6">
      {/* Toast Feedback */}
      <Toast message={toastMessage} type="success" />

      {activeVisitId ? (
        <VisitWorkspace
          encounterId={activeVisitId}
          doctor={doctor}
          onBackToCalendar={() => pushActiveVisitId(null)}
          onEncounterUpdated={() => {
            refreshCurrentWeek();
            void fetchWalkIns(selectedDate);
          }}
          showToast={showToast}
        />
      ) : (
        <>
          {/* Top Header Bar (Fixed / Sticky on scroll) */}
          <div className="sticky top-0 z-30 bg-slate-50/95 backdrop-blur-md pt-0.5 pb-2 -mt-1">
            <CalendarHeader
              weekRangeTitle={weekRangeTitle}
              selectedDate={selectedDate}
              onSelectDate={setSelectedDate}
              viewMode={viewMode}
              onViewModeChange={setViewMode}
              onPrevWeek={handleStepPrev}
              onNextWeek={handleStepNext}
              onToday={handleGoToToday}
              onStartWalkIn={
                canCreateWalkIn ? () => setShowStartWalkInModal(true) : undefined
              }
              onBookAppointment={
                isStaffDoctor
                  ? undefined
                  : () => openAddAppointment(selectedDate, "10:00", "10:30", effectiveStaffId)
              }
              practitioners={practitioners}
              selectedPractitionerId={practitionerFilter}
              onPractitionerChange={isStaffDoctor ? undefined : setPractitionerFilter}
              isStaffDoctor={isStaffDoctor}
            />
          </div>

          {/* Walk-in Queue Strip (Role-aware: hidden for Pharmacist / non-EMR staff) */}
          {hasEmrAccess && (
            <WalkInQueueStrip
              doctor={doctor}
              selectedDate={selectedDate}
              todayDate={todayDateStr}
              items={walkInItems}
              loading={walkInsLoading}
              error={walkInsError}
              onOpenVisit={(encounterId) => pushActiveVisitId(encounterId)}
              onStartWalkIn={
                canCreateWalkIn ? () => setShowStartWalkInModal(true) : undefined
              }
              onRefresh={() => void fetchWalkIns(selectedDate)}
            />
          )}

      {/* Mobile-Only Smart Controls Island (Visible on < xl) */}
      <div className="xl:hidden space-y-3">
        <MobileClinicStatusCapsule
          config={workingHoursConfig}
          onOpenHoursSheet={() => setShowMobileWorkingHours(true)}
        />
        <MobileHorizonDayStrip
          currentWeekDays={currentWeekDays}
          selectedDate={selectedDate}
          onSelectDate={setSelectedDate}
          getEventsForDate={getEventsForDate}
          onOpenFullMonth={() => setShowMobileMiniCal(true)}
        />
      </div>

      {/* Main Full-Width Dashboard Layout */}
      <div className="w-full">
        {/* Full-Width Calendar & Appointments Grid */}
        <div className="w-full bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          {viewMode === "agenda" && (
            <AgendaView
              selectedDate={selectedDate}
              onSelectDate={setSelectedDate}
              currentWeekDays={currentWeekDays}
              getEventsForDate={getEventsForDate}
              onEventClick={openEventDrawer}
              onBookAppointment={
                isStaffDoctor
                  ? undefined
                  : () => openAddAppointment(selectedDate, "10:00", "10:30", effectiveStaffId)
              }
              practitioners={practitioners}
              selectedPractitionerId={practitionerFilter}
              onPractitionerChange={isStaffDoctor ? undefined : setPractitionerFilter}
            />
          )}

          {viewMode === "week" && (
            <WeekView
              currentWeekDays={currentWeekDays}
              onSelectDate={setSelectedDate}
              getEventsForDate={getEventsForDate}
              onEventClick={openEventDrawer}
              onQuickAddSlot={isStaffDoctor ? undefined : handleQuickAddSlot}
              onEmptySlotClick={isStaffDoctor ? undefined : handleEmptySlotClick}
              workingHoursConfig={workingHoursConfig}
            />
          )}

          {viewMode === "day" && (
            <DayView
              selectedDate={selectedDate}
              events={getEventsForDate(selectedDate)}
              workingHoursConfig={workingHoursConfig}
              onBookPatient={
                isStaffDoctor
                  ? undefined
                  : () => handleEmptySlotClick(selectedDate, "10:00", "10:30")
              }
              onEmptySlotClick={isStaffDoctor ? undefined : handleEmptySlotClick}
              onEventClick={openEventDrawer}
            />
          )}

          {viewMode === "month" && (
            <MonthView
              miniCalDays={miniCalDays}
              getEventsForDate={getEventsForDate}
              onSelectDate={handleMonthDateSelect}
            />
          )}
        </div>
      </div>
        </>
      )}

      {/* Keep CalendarSidebar mounted (hidden) across calendar/visit states */}
      <div className="hidden" aria-hidden="true">
        <CalendarSidebar
          miniCalMonth={miniCalMonth}
          setMiniCalMonth={setMiniCalMonth}
          miniCalDays={miniCalDays}
          onSelectDate={setSelectedDate}
          workingHoursConfig={workingHoursConfig}
        />
      </div>

      {/* MODAL: Start Walk-in Visit */}
      {canCreateWalkIn && (
        <StartWalkInModal
          isOpen={showStartWalkInModal}
          onClose={() => setShowStartWalkInModal(false)}
          selectedDate={selectedDate}
          practitioners={practitioners}
          defaultStaffId={effectiveStaffId}
          onCreated={handleWalkInCreated}
          showToast={showToast}
        />
      )}

      {/* MODAL: Slot Action (Empty slot click -> Book Patient or Doctor Leave) */}
      <SlotActionModal
        isOpen={showSlotActionModal}
        onClose={() => setShowSlotActionModal(false)}
        date={modalDate}
        startTime={modalStartTime}
        endTime={modalEndTime}
        initialTab={slotActionInitialTab}
        submitting={modalSubmitting}
        existingEvents={getEventsForDate(modalDate)}
        selectedStaffId={selectedStaffId}
        setSelectedStaffId={setSelectedStaffId}
        doctor={doctor}
        onBookPatient={(formData) =>
          handleSlotBookingSubmit(
            formData,
            refreshCurrentWeek,
            showToast,
            getEventsForDate(modalDate)
          )
        }
        onMarkLeave={(formData) =>
          handleSlotLeaveSubmit(
            formData,
            refreshCurrentWeek,
            showToast,
            getEventsForDate(modalDate)
          )
        }
        practitioners={practitioners}
      />

  {/* MODAL: Add Appointment */ }
  <AddAppointmentModal
    isOpen={showAddAppointmentModal}
    onClose={() => setShowAddAppointmentModal(false)}
    patientName={newPatientName}
    setPatientName={setNewPatientName}
    patientContact={newPatientContact}
    setPatientContact={setNewPatientContact}
    date={modalDate}
    setDate={setModalDate}
    startTime={modalStartTime}
    setStartTime={setModalStartTime}
    endTime={modalEndTime}
    setEndTime={setModalEndTime}
    reason={newApptReason}
    setReason={setNewApptReason}
    submitting={modalSubmitting}
    existingEvents={getEventsForDate(modalDate)}
    selectedStaffId={selectedStaffId}
    setSelectedStaffId={setSelectedStaffId}
    doctor={doctor}
    selectedPatientId={newPatientId}
    setSelectedPatientId={setNewPatientId}
    onSubmit={(e) =>
      handleAddAppointmentSubmit(
        e,
        refreshCurrentWeek,
        showToast,
        getEventsForDate(modalDate)
      )
    }
    practitioners={practitioners}
  />

  {/* MODAL: Block Time / Leave */ }
  <BlockTimeModal
    isOpen={showBlockModal}
    onClose={() => setShowBlockModal(false)}
    blockType={blockType}
    setBlockType={setBlockType}
    date={modalDate}
    setDate={setModalDate}
    startTime={modalStartTime}
    setStartTime={setModalStartTime}
    endTime={modalEndTime}
    setEndTime={setModalEndTime}
    reason={blockReason}
    setReason={setBlockReason}
    submitting={modalSubmitting}
    existingEvents={getEventsForDate(modalDate)}
    onSubmit={(e) =>
      handleBlockSubmit(
        e,
        refreshCurrentWeek,
        showToast,
        getEventsForDate(modalDate)
      )
    }
  />

  {/* RIGHT-SIDE DRAWER: Patient Appointment Slot Details & Rescheduling OR Doctor Leave Management */}
  <CalendarDrawer
    isOpen={drawerState.isOpen}
    onClose={closeDrawer}
    categoryBadge={
      drawerState.type === "appointment" ? (
        <span className="text-[10px] font-bold uppercase tracking-wider text-brand-800 bg-brand-50 border border-brand-200 px-2.5 py-0.5 rounded-full">
          Patient Appointment
        </span>
      ) : (
        <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-full">
          Doctor Leave &amp; Exclusion
        </span>
      )
    }
    title={
      drawerState.type === "appointment"
        ? drawerState.event?.patient_name || "Patient Appointment"
        : drawerState.event?.type === "LEAVE"
          ? "Doctor Leave"
          : drawerState.event?.type === "HOLIDAY"
            ? "Clinic Holiday"
            : "Blocked Time"
    }
    subtitle={
      drawerState.event
        ? `${drawerState.date} • ${format12Hour(drawerState.event.start)} – ${format12Hour(
          drawerState.event.end
        )}`
        : undefined
    }
  >
    {drawerState.type === "appointment" && drawerState.event && (
      <AppointmentDetailsPanel
        event={drawerState.event}
        date={drawerState.date}
        doctorUuid={doctor?.id}
        doctor={doctor}
        onClose={closeDrawer}
        onRefreshCalendar={refreshCurrentWeek}
        onOpenVisit={handleOpenVisitFromAppointment}
        showToast={showToast}
        existingEvents={getEventsForDate(drawerState.date)}
        workingHoursConfig={workingHoursConfig}
        isStaffDoctor={isStaffDoctor}
        canComplete={canCompleteAppointment}
      />
    )}

    {(drawerState.type === "leave" || drawerState.type === "blocked") &&
      drawerState.event && (
        <LeaveDetailsPanel
          event={drawerState.event}
          date={drawerState.date}
          doctorUuid={doctor?.id}
          onClose={closeDrawer}
          onRefreshCalendar={refreshCurrentWeek}
          showToast={showToast}
        />
      )}
  </CalendarDrawer>

  {/* MOBILE BOTTOM SHEET: Full Month MiniCalendar */ }
  <MobileBottomSheet
    isOpen={showMobileMiniCal}
    onClose={() => setShowMobileMiniCal(false)}
    title="Select Date"
    subtitle="Jump directly to any date or month"
  >
    <div className="max-w-md mx-auto">
      <MiniCalendar
        miniCalMonth={miniCalMonth}
        setMiniCalMonth={setMiniCalMonth}
        miniCalDays={miniCalDays}
        onSelectDate={(dateStr) => {
          setSelectedDate(dateStr);
          setShowMobileMiniCal(false);
        }}
      />
    </div>
  </MobileBottomSheet>

  {/* MOBILE BOTTOM SHEET: Clinic Working Hours */ }
  <MobileBottomSheet
    isOpen={showMobileWorkingHours}
    onClose={() => setShowMobileWorkingHours(false)}
    title="Clinic Working Hours"
    subtitle="Operational shift timings and daily slots"
  >
    <div className="max-w-md mx-auto">
      <WorkingHoursCard config={workingHoursConfig} />
    </div>
  </MobileBottomSheet>
    </div >
  );
}
