"use client";

import React, { useState, useMemo, useEffect, useCallback, useRef } from "react";
import {
  Calendar,
  User,
  Coffee,
  Phone,
  Activity,
  AlertTriangle,
  Check,
  Loader2,
  HeartPulse,
  MapPin,
  Clock,
  Stethoscope,
} from "lucide-react";
import Modal from "@/components/ui/Modal";
import {
  CalendarEvent,
  DoctorMeResponse,
  PatientLookupItem,
  Practitioner,
  getClinicPractitioners,
  getDoctorCalendar,
} from "@/lib/api";
import PatientLookupField from "@/components/dashboard/patients/PatientLookupField";
import { computePatientAge } from "@/components/dashboard/patients/patientUtils";
import { TIME_OPTIONS_30M } from "../constants";
import {
  format12Hour,
  findConflictingEvents,
  isSlotInPast,
  addMinutesToTime,
  formatDateToYYYYMMDD,
  isValidYYYYMMDD,
  timeToMinutes,
} from "../calendarUtils";

export interface SlotBookingFormData {
  date?: string;
  startTime?: string;
  endTime?: string;
  staffId?: string;
  patientId?: string | null;
  patientName: string;
  patientContact: string;
  patientGender: string;
  patientAge: string;
  reason: string;
  patientHeight?: string;
  patientWeight?: string;
  patientBloodGroup?: string;
  patientAddress?: string;
  notes?: string;
}

export interface SlotLeaveFormData {
  date?: string;
  startTime?: string;
  endTime?: string;
  reason: string;
}

interface SlotActionModalProps {
  isOpen: boolean;
  onClose: () => void;
  date: string;
  startTime: string;
  endTime: string;
  initialTab?: "booking" | "leave";
  submitting?: boolean;
  onBookPatient: (data: SlotBookingFormData) => Promise<void> | void;
  onMarkLeave: (data: SlotLeaveFormData) => Promise<void> | void;
  existingEvents?: CalendarEvent[];
  getEventsForDate?: (dateStr: string) => CalendarEvent[];
  hasLoadedDate?: (dateStr: string) => boolean;
  ensureDateEventsLoaded?: (dateStr: string) => Promise<CalendarEvent[]>;
  calendarPractitionerFilter?: string | null;
  practitioners?: Practitioner[];
  selectedStaffId?: string;
  setSelectedStaffId?: (id: string) => void;
  doctor?: Pick<DoctorMeResponse, "user_type" | "scope" | "role"> | null;
}

const COMMON_VISIT_REASONS = [
  "General Consultation",
  "Follow-up Consultation",
  "Fever & Cold",
  "Routine Health Check",
  "Prescription Refill",
  "Lab Report Review",
  "Chronic Disease Check",
];

const COMMON_LEAVE_REASONS = [
  "Personal Leave",
  "Emergency / Off Duty",
  "Medical Conference / CME",
  "Hospital Surgery Rounds",
  "Administrative Work",
];

const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-"];

export default function SlotActionModal({
  isOpen,
  onClose,
  date,
  startTime,
  endTime,
  initialTab = "booking",
  submitting = false,
  onBookPatient,
  onMarkLeave,
  existingEvents = [],
  getEventsForDate,
  hasLoadedDate,
  ensureDateEventsLoaded,
  calendarPractitionerFilter = null,
  practitioners: initialPractitioners,
  selectedStaffId,
  setSelectedStaffId,
  doctor,
}: SlotActionModalProps) {
  const [activeTab, setActiveTab] = useState<"booking" | "leave">(initialTab);
  const [slotDate, setSlotDate] = useState<string>(date);
  const [slotStartTime, setSlotStartTime] = useState<string>(startTime);
  const [slotEndTime, setSlotEndTime] = useState<string>(endTime);
  const [internalStaffId, setInternalStaffId] = useState<string>("");
  const [practitioners, setPractitioners] = useState<Practitioner[]>(initialPractitioners || []);

  const staffId = selectedStaffId !== undefined ? selectedStaffId : internalStaffId;
  const setStaffId = setSelectedStaffId || setInternalStaffId;

  // Sync activeTab when modal opens with initialTab
  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab]);

  // Booking Form State
  const [selectedPatient, setSelectedPatient] = useState<PatientLookupItem | null>(null);
  const [patientName, setPatientName] = useState("");
  const [patientContact, setPatientContact] = useState("");
  const [patientGender, setPatientGender] = useState("");
  const [patientAge, setPatientAge] = useState("");
  const [reason, setReason] = useState("General Consultation");
  const [customReason, setCustomReason] = useState("");
  const [patientHeight, setPatientHeight] = useState("");
  const [patientWeight, setPatientWeight] = useState("");
  const [patientBloodGroup, setPatientBloodGroup] = useState("");
  const [patientAddress, setPatientAddress] = useState("");
  const [notes, setNotes] = useState("");

  // Leave Form State
  const [leaveReason, setLeaveReason] = useState("Personal Leave");
  const [customLeaveReason, setCustomLeaveReason] = useState("");

  const resetForm = useCallback(() => {
    setSlotDate(date);
    setSlotStartTime(startTime);
    setSlotEndTime(endTime);
    setInternalStaffId("");
    setSelectedPatient(null);
    setPatientName("");
    setPatientContact("");
    setPatientGender("");
    setPatientAge("");
    setReason("General Consultation");
    setCustomReason("");
    setPatientHeight("");
    setPatientWeight("");
    setPatientBloodGroup("");
    setPatientAddress("");
    setNotes("");
    setLeaveReason("Personal Leave");
    setCustomLeaveReason("");
  }, [date, startTime, endTime]);

  // Reset form state whenever the modal opens or target slot changes so prior patient info never persists
  useEffect(() => {
    if (isOpen) {
      resetForm();
    }
  }, [isOpen, date, startTime, endTime, resetForm]);

  // Load latest clinic practitioners when modal opens (seeded with initialPractitioners)
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    if (initialPractitioners && initialPractitioners.length > 0) {
      setPractitioners(initialPractitioners);
    }

    getClinicPractitioners()
      .then((list) => {
        if (!cancelled && Array.isArray(list)) {
          setPractitioners(list);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [isOpen, initialPractitioners]);

  // Auto-select single doctor; require explicit doctor selection when multiple doctors exist and none is filtered
  useEffect(() => {
    if (!isOpen || practitioners.length === 0) return;
    if (practitioners.length === 1 && !staffId) {
      setStaffId(practitioners[0].id);
    }
  }, [isOpen, practitioners, staffId, setStaffId]);

  const handleStartTimeChange = (newStart: string) => {
    setSlotStartTime(newStart);
    setSlotEndTime(addMinutesToTime(newStart, 30));
  };

  const todayStr = formatDateToYYYYMMDD(new Date());

  const startTimeOptions = useMemo(() => {
    if (!slotStartTime || TIME_OPTIONS_30M.some((opt) => opt.value === slotStartTime)) {
      return TIME_OPTIONS_30M;
    }
    return [
      { value: slotStartTime, label: format12Hour(slotStartTime) || slotStartTime },
      ...TIME_OPTIONS_30M,
    ];
  }, [slotStartTime]);

  const isSlotDateValid = useMemo(() => isValidYYYYMMDD(slotDate), [slotDate]);
  const [loadingDateEvents, setLoadingDateEvents] = useState(false);
  const [adHocDateEvents, setAdHocDateEvents] = useState<Record<string, CalendarEvent[]>>({});
  const fetchedKeysRef = useRef<Set<string>>(new Set());

  // Clear per-session ad-hoc event cache whenever modal closes so reopening reflects latest bookings
  useEffect(() => {
    if (!isOpen) {
      fetchedKeysRef.current.clear();
      setAdHocDateEvents({});
      setLoadingDateEvents(false);
    }
  }, [isOpen]);

  // If the main calendar is filtered to one practitioner, switching doctor or opening Doctor Leave
  // needs clinic-wide events for accurate conflict detection without mutating the main calendar view.
  const needsClinicWideFetch = Boolean(
    calendarPractitionerFilter &&
      calendarPractitionerFilter !== "ALL" &&
      (activeTab === "leave" || (staffId && staffId !== calendarPractitionerFilter))
  );
  const clinicWideKey = `${slotDate}:all`;

  useEffect(() => {
    if (!isOpen || !isSlotDateValid) {
      setLoadingDateEvents(false);
      return;
    }

    const fetchedKeys = fetchedKeysRef.current;

    if (needsClinicWideFetch) {
      if (fetchedKeys.has(clinicWideKey)) {
        setLoadingDateEvents(false);
        return;
      }
      let cancelled = false;
      let settled = false;
      fetchedKeys.add(clinicWideKey);
      setLoadingDateEvents(true);
      getDoctorCalendar(slotDate, slotDate, null)
        .then((res) => {
          if (cancelled) return;
          const evts = res.dates?.find((d) => d.date === slotDate)?.events ?? [];
          setAdHocDateEvents((prev) => ({ ...prev, [clinicWideKey]: evts }));
        })
        .catch(() => {})
        .finally(() => {
          settled = true;
          if (!cancelled) setLoadingDateEvents(false);
        });
      return () => {
        cancelled = true;
        if (!settled) fetchedKeys.delete(clinicWideKey);
      };
    }

    if (hasLoadedDate && ensureDateEventsLoaded) {
      if (hasLoadedDate(slotDate) || fetchedKeys.has(slotDate)) {
        setLoadingDateEvents(false);
        return;
      }
      let cancelled = false;
      let settled = false;
      fetchedKeys.add(slotDate);
      setLoadingDateEvents(true);
      ensureDateEventsLoaded(slotDate)
        .then((evts) => {
          if (!cancelled) {
            setAdHocDateEvents((prev) => ({ ...prev, [slotDate]: evts }));
          }
        })
        .catch(() => {})
        .finally(() => {
          settled = true;
          if (!cancelled) setLoadingDateEvents(false);
        });
      return () => {
        cancelled = true;
        if (!settled) fetchedKeys.delete(slotDate);
      };
    }

    if (!getEventsForDate && slotDate !== date && !fetchedKeys.has(clinicWideKey)) {
      let cancelled = false;
      let settled = false;
      fetchedKeys.add(clinicWideKey);
      setLoadingDateEvents(true);
      getDoctorCalendar(slotDate, slotDate, null)
        .then((res) => {
          if (cancelled) return;
          const evts = res.dates?.find((d) => d.date === slotDate)?.events ?? [];
          setAdHocDateEvents((prev) => ({ ...prev, [clinicWideKey]: evts }));
        })
        .catch(() => {})
        .finally(() => {
          settled = true;
          if (!cancelled) setLoadingDateEvents(false);
        });
      return () => {
        cancelled = true;
        if (!settled) fetchedKeys.delete(clinicWideKey);
      };
    }
  }, [
    isOpen,
    isSlotDateValid,
    slotDate,
    date,
    needsClinicWideFetch,
    clinicWideKey,
    hasLoadedDate,
    ensureDateEventsLoaded,
    getEventsForDate,
  ]);

  // Formatted date and time strings
  const formattedDateStr = useMemo(() => {
    if (!isSlotDateValid) return "Select a valid date";
    try {
      const d = new Date(slotDate + "T00:00:00");
      return d.toLocaleDateString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        year: "numeric",
      });
    } catch {
      return slotDate;
    }
  }, [slotDate, isSlotDateValid]);

  const formattedTimeWindow = useMemo(() => {
    if (!slotStartTime || !slotEndTime) return "";
    return `${format12Hour(slotStartTime)} – ${format12Hour(slotEndTime)} (30 min)`;
  }, [slotStartTime, slotEndTime]);

  const activeExistingEvents = useMemo(() => {
    if (!isSlotDateValid) return [];
    if (needsClinicWideFetch && Object.prototype.hasOwnProperty.call(adHocDateEvents, clinicWideKey)) {
      return adHocDateEvents[clinicWideKey];
    }
    if (getEventsForDate) {
      const fromCache = getEventsForDate(slotDate);
      if (fromCache.length > 0 || (hasLoadedDate && hasLoadedDate(slotDate))) {
        return fromCache;
      }
    }
    if (Object.prototype.hasOwnProperty.call(adHocDateEvents, clinicWideKey)) {
      return adHocDateEvents[clinicWideKey];
    }
    if (Object.prototype.hasOwnProperty.call(adHocDateEvents, slotDate)) {
      return adHocDateEvents[slotDate];
    }
    return slotDate === date ? existingEvents : [];
  }, [
    isSlotDateValid,
    needsClinicWideFetch,
    clinicWideKey,
    getEventsForDate,
    hasLoadedDate,
    slotDate,
    adHocDateEvents,
    date,
    existingEvents,
  ]);

  // Conflict detection with existing events
  const conflicts = useMemo(() => {
    if (!isSlotDateValid || !slotStartTime || !slotEndTime) return [];
    return findConflictingEvents(
      slotStartTime,
      slotEndTime,
      activeExistingEvents,
      activeTab === "booking" ? staffId : undefined
    );
  }, [isSlotDateValid, slotStartTime, slotEndTime, activeExistingEvents, activeTab, staffId]);

  const hasConflict = conflicts.length > 0;
  const { isPastDate, isElapsedSlot, isPast } = isSlotDateValid
    ? isSlotInPast(slotDate, slotEndTime)
    : { isPastDate: false, isElapsedSlot: false, isPast: false };

  // Validation: 5 mandatory fields for booking
  const effectiveReason = reason === "Other" ? customReason.trim() : reason.trim();
  const trimmedAge = patientAge.trim();
  const isValidIntegerAge =
    /^\d+$/.test(trimmedAge) &&
    Number.isInteger(Number(trimmedAge)) &&
    Number(trimmedAge) >= 0 &&
    Number(trimmedAge) <= 130;
  const isTimeRangeValid = Boolean(
    slotStartTime && slotEndTime && timeToMinutes(slotEndTime) > timeToMinutes(slotStartTime)
  );
  const isSelectedPractitionerValid =
    Boolean(staffId) && practitioners.some((p) => p.id === staffId);
  const isBookingValid = useMemo(() => {
    return (
      isSlotDateValid &&
      isTimeRangeValid &&
      !loadingDateEvents &&
      !isPast &&
      isSelectedPractitionerValid &&
      patientName.trim().length >= 1 &&
      patientContact.trim().length >= 5 &&
      (patientGender === "Male" || patientGender === "Female" || patientGender === "Other") &&
      isValidIntegerAge &&
      effectiveReason.length >= 1 &&
      !hasConflict
    );
  }, [
    isSlotDateValid,
    isTimeRangeValid,
    loadingDateEvents,
    isPast,
    isSelectedPractitionerValid,
    patientName,
    patientContact,
    patientGender,
    isValidIntegerAge,
    effectiveReason,
    hasConflict,
  ]);

  const effectiveLeaveReason =
    leaveReason === "Other" ? customLeaveReason.trim() : leaveReason.trim();
  const isLeaveValid =
    isSlotDateValid &&
    isTimeRangeValid &&
    !loadingDateEvents &&
    effectiveLeaveReason.length >= 1 &&
    !hasConflict;

  const handleSelectPatient = useCallback((patient: PatientLookupItem) => {
    setSelectedPatient(patient);
    setPatientName(patient.full_name);
    setPatientContact(patient.phone);
    setPatientGender(
      patient.gender === "Male" ||
        patient.gender === "Female" ||
        patient.gender === "Other"
        ? patient.gender
        : ""
    );
    const age = computePatientAge(patient);
    setPatientAge(age !== null ? String(age) : "");
    setPatientBloodGroup(patient.blood_group || "");
    setPatientAddress(patient.address || "");
  }, []);

  const handleClearPatient = useCallback(() => {
    setSelectedPatient(null);
  }, []);

  const handleBookingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isBookingValid || submitting) return;

    await onBookPatient({
      date: slotDate,
      startTime: slotStartTime,
      endTime: slotEndTime,
      staffId: staffId || undefined,
      patientId: selectedPatient?.id ?? null,
      patientName: patientName.trim(),
      patientContact: patientContact.trim(),
      patientGender,
      patientAge: patientAge.trim(),
      reason: effectiveReason,
      patientHeight: patientHeight.trim() || undefined,
      patientWeight: patientWeight.trim() || undefined,
      patientBloodGroup: patientBloodGroup || undefined,
      patientAddress: patientAddress.trim() || undefined,
      notes: notes.trim() || undefined,
    });
  };

  const handleLeaveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isLeaveValid || submitting) return;

    await onMarkLeave({
      date: slotDate,
      startTime: slotStartTime,
      endTime: slotEndTime,
      reason: effectiveLeaveReason,
    });
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        <div>
          <h2 className="text-base font-bold text-slate-900">Slot Action</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {formattedDateStr} • {formattedTimeWindow}
          </p>
        </div>
      }
      maxWidth="xl"
    >
      <div className="space-y-5">
        {/* Slot Info & Date/Time Selection Card */}
        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-slate-700 font-semibold min-w-0">
              <Clock className="w-4 h-4 text-brand-600 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {formattedDateStr} • {formattedTimeWindow}
              </span>
            </div>
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold tracking-wide uppercase border shrink-0 ${
                !isSlotDateValid || hasConflict || (activeTab === "booking" && isPast)
                  ? "bg-rose-50 text-rose-700 border-rose-200"
                  : loadingDateEvents
                    ? "bg-hospital-surface text-hospital-textMuted border-hospital-border"
                    : "bg-brand-50 text-brand-800 border-brand-200"
              }`}
            >
              {!isSlotDateValid
                ? "Invalid Date"
                : loadingDateEvents
                  ? "Checking..."
                  : hasConflict
                    ? "Conflict"
                    : activeTab === "booking" && isPast
                      ? "Past Slot"
                      : "Open Slot"}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2.5 border-t border-slate-200/80">
            <div>
              <label htmlFor="slot-action-date" className="block text-[11px] font-semibold text-slate-600 mb-1">
                Date
              </label>
              <input
                id="slot-action-date"
                type="date"
                required
                min={todayStr}
                value={slotDate}
                onChange={(e) => setSlotDate(e.target.value)}
                className="w-full h-9 px-2.5 text-xs border border-slate-200 bg-white rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500 font-medium text-slate-800"
              />
            </div>

            <div>
              <label htmlFor="slot-action-start-time" className="block text-[11px] font-semibold text-slate-600 mb-1">
                Start Time
              </label>
              <select
                id="slot-action-start-time"
                value={slotStartTime}
                onChange={(e) => handleStartTimeChange(e.target.value)}
                className="w-full h-9 px-2.5 text-xs border border-slate-200 bg-white rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500 font-medium text-slate-800 cursor-pointer"
              >
                {startTimeOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <span className="block text-[11px] font-semibold text-slate-600 mb-1">
                End Time (30 min)
              </span>
              <div className="h-9 px-2.5 text-xs border border-slate-200 bg-slate-100 text-slate-700 rounded-lg font-semibold flex items-center justify-between">
                <span>{format12Hour(slotEndTime) || "End Time"}</span>
                <span className="text-[10px] text-slate-400 font-normal">+30m</span>
              </div>
            </div>
          </div>
        </div>

        {/* Tab Switcher */}
        <div className="grid grid-cols-2 p-1 bg-slate-100/90 rounded-xl" role="tablist" aria-label="Slot action selection">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "booking"}
            onClick={() => setActiveTab("booking")}
            className={`flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              activeTab === "booking"
                ? "bg-white text-brand-600 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <User className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Book Patient</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "leave"}
            onClick={() => setActiveTab("leave")}
            className={`flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              activeTab === "leave"
                ? "bg-white text-amber-600 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Coffee className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Doctor Leave</span>
          </button>
        </div>

        {/* Conflict Warning Banner */}
        {hasConflict && (
          <div className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-bold">Slot Collision Detected</p>
              <p className="text-[11px] text-rose-700 mt-0.5">
                This slot overlaps with an existing{" "}
                {conflicts[0].type.toLowerCase()} (
                {conflicts[0].patient_name || conflicts[0].reason || "occupied"}
                ). Booking or leave is disabled until the slot is cleared.
              </p>
            </div>
          </div>
        )}

        {/* Past-Date / Elapsed-Slot Warning Banner (Booking Tab Only) */}
        {activeTab === "booking" && isPast && (
          <div className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-bold">
                {isPastDate ? "Past Date Selected" : "Elapsed Time Slot"}
              </p>
              <p className="text-[11px] text-rose-700 mt-0.5">
                {isPastDate
                  ? "Cannot create an appointment on a past date."
                  : "Cannot create an appointment in an elapsed time slot."}
              </p>
            </div>
          </div>
        )}

        {/* TAB 1: BOOK PATIENT */}
        {activeTab === "booking" && (
          <form onSubmit={handleBookingSubmit} className="space-y-4">
            {/* Mandatory Fields Notice */}
            <div className="flex items-center justify-between text-[11px] text-slate-500 pb-1 border-b border-slate-100">
              <span className="font-semibold text-slate-700">Patient Details</span>
              <span className="text-rose-500 font-medium">* Required fields</span>
            </div>

            {/* Attending Doctor / Specialist Selection (inside Patient Details) */}
            {practitioners.length > 0 ? (
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label htmlFor="slot-attending-doctor" className="block text-xs font-semibold text-slate-700">
                    Attending Doctor / Specialist <span className="text-rose-500">*</span>
                  </label>
                  <span className="text-[10px] text-brand-700 font-medium">
                    Multiple doctors can book same slot
                  </span>
                </div>
                <div className="relative flex items-center group">
                  <Stethoscope className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0" />
                  <select
                    id="slot-attending-doctor"
                    value={staffId}
                    onChange={(e) => setStaffId(e.target.value)}
                    required
                    className="w-full h-10 text-xs font-semibold pl-11 pr-3 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-hidden focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-all cursor-pointer shadow-2xs text-hospital-textMain"
                  >
                    {(practitioners.length > 1 || !staffId) && (
                      <option value="">Select Doctor</option>
                    )}
                    {practitioners.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} — {p.speciality || p.role}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ) : (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs">
                <p className="font-semibold">No active doctors in clinic roster</p>
                <p className="text-[11px] text-amber-700 mt-0.5">
                  Add an active Doctor in the Staff tab before booking appointments.
                </p>
              </div>
            )}

            {/* Patient Registry Lookup / Quick Create */}
            <PatientLookupField
              doctor={doctor}
              selectedPatient={selectedPatient}
              onSelectPatient={handleSelectPatient}
              onClearPatient={handleClearPatient}
              phoneValue={patientContact}
              nameValue={patientName}
              disabled={submitting}
            />

            {/* Mandatory Fields Notice */}
            <div className="flex items-center justify-between text-[11px] text-slate-500 pb-1 border-b border-slate-100">
              <span className="font-semibold text-slate-700">Patient Details</span>
              <span className="text-rose-500 font-medium">* Required fields</span>
            </div>
            {/* Row 1: Name & Mobile */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="slot-patient-name" className="block text-xs font-semibold text-slate-700 mb-1">
                  Patient Full Name <span className="text-rose-500">*</span>
                </label>
                <div className="relative flex items-center group">
                  <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0" />
                  <input
                    id="slot-patient-name"
                    type="text"
                    required
                    value={patientName}
                    onChange={(e) => setPatientName(e.target.value)}
                    placeholder="e.g. Neha Verma"
                    className="w-full h-10 text-xs font-medium pl-11 pr-3 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-hidden focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-all shadow-2xs"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="slot-patient-contact" className="block text-xs font-semibold text-slate-700 mb-1">
                  Mobile Number <span className="text-rose-500">*</span>
                </label>
                <div className="relative flex items-center group">
                  <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0" />
                  <input
                    id="slot-patient-contact"
                    type="tel"
                    required
                    value={patientContact}
                    onChange={(e) => setPatientContact(e.target.value)}
                    placeholder="e.g. +91 98765 43210"
                    className="w-full h-10 text-xs font-medium pl-11 pr-3 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-hidden focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-all shadow-2xs"
                  />
                </div>
              </div>
            </div>

            {/* Row 2: Gender & Age */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="slot-patient-gender" className="block text-xs font-semibold text-slate-700 mb-1">
                  Gender <span className="text-rose-500">*</span>
                </label>
                <select
                  id="slot-patient-gender"
                  required
                  value={patientGender}
                  onChange={(e) => setPatientGender(e.target.value)}
                  className="w-full h-10 text-xs font-medium px-3 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-hidden focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-all cursor-pointer shadow-2xs"
                >
                  <option value="">Select Gender</option>
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                  <option value="Other">Other</option>
                </select>
              </div>

              <div>
                <label htmlFor="slot-patient-age" className="block text-xs font-semibold text-slate-700 mb-1">
                  Age (years) <span className="text-rose-500">*</span>
                </label>
                <input
                  id="slot-patient-age"
                  type="number"
                  required
                  min="0"
                  max="130"
                  step="1"
                  value={patientAge}
                  onChange={(e) => setPatientAge(e.target.value)}
                  placeholder="e.g. 28"
                  className="w-full h-10 text-xs font-medium px-3 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-hidden focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-all shadow-2xs"
                />
              </div>
            </div>

            {/* Row 3: Reason */}
            <div>
              <label htmlFor="slot-visit-reason" className="block text-xs font-semibold text-slate-700 mb-1">
                Visit Reason <span className="text-rose-500">*</span>
              </label>
              <select
                id="slot-visit-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full h-10 text-xs font-medium px-3 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-hidden focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-all cursor-pointer mb-2 shadow-2xs"
              >
                {COMMON_VISIT_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
                <option value="Other">Other (Custom Reason)</option>
              </select>
              {reason === "Other" && (
                <input
                  id="slot-custom-reason"
                  type="text"
                  required
                  value={customReason}
                  onChange={(e) => setCustomReason(e.target.value)}
                  placeholder="Enter specific visit reason"
                  className="w-full h-10 text-xs font-medium px-3 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-hidden focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-all shadow-2xs"
                />
              )}
            </div>

            {/* Optional Section: Clinical Vitals & Address */}
            <div className="pt-2 border-t border-slate-100">
              <div className="flex items-center gap-2 mb-2 text-xs font-bold text-slate-700">
                <HeartPulse className="w-3.5 h-3.5 text-brand-600" aria-hidden="true" />
                <span>Clinical Vitals & Address (Optional)</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-3">
                <div>
                  <label htmlFor="slot-blood-group" className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Blood Group
                  </label>
                  <select
                    id="slot-blood-group"
                    value={patientBloodGroup}
                    onChange={(e) => setPatientBloodGroup(e.target.value)}
                    className="w-full text-xs font-medium px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 transition-all cursor-pointer"
                  >
                    <option value="">Select Group</option>
                    {BLOOD_GROUPS.map((bg) => (
                      <option key={bg} value={bg}>
                        {bg}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="slot-height" className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Height
                  </label>
                  <input
                    id="slot-height"
                    type="text"
                    value={patientHeight}
                    onChange={(e) => setPatientHeight(e.target.value)}
                    placeholder="e.g. 175 cm"
                    className="w-full text-xs font-medium px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 transition-all"
                  />
                </div>

                <div>
                  <label htmlFor="slot-weight" className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Weight
                  </label>
                  <input
                    id="slot-weight"
                    type="text"
                    value={patientWeight}
                    onChange={(e) => setPatientWeight(e.target.value)}
                    placeholder="e.g. 70 kg"
                    className="w-full text-xs font-medium px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 transition-all"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-2">
                <div>
                  <label htmlFor="slot-address" className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Address
                  </label>
                  <div className="relative flex items-center group">
                    <MapPin className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0" />
                    <input
                      id="slot-address"
                      type="text"
                      value={patientAddress}
                      onChange={(e) => setPatientAddress(e.target.value)}
                      placeholder="e.g. Flat 402, Green Valley"
                      className="w-full h-10 text-xs font-medium pl-11 pr-3 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-hidden focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-all shadow-2xs"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="slot-notes" className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Clinical Notes
                  </label>
                  <textarea
                    id="slot-notes"
                    rows={1}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Observations, allergies, or past history"
                    className="w-full text-xs font-medium px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 transition-all resize-none"
                  />
                </div>
              </div>
            </div>

            {/* Form Actions */}
            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={onClose}
                className="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-all cursor-pointer text-center"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!isBookingValid || submitting}
                className="w-full sm:w-auto flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-brand-600 text-xs font-bold text-white hover:bg-brand-700 shadow-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer text-center"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                    <span>Booking...</span>
                  </>
                ) : (
                  <>
                    <Calendar className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Book Appointment</span>
                  </>
                )}
              </button>
            </div>
          </form>
        )}

        {/* TAB 2: DOCTOR LEAVE */}
        {activeTab === "leave" && (
          <form onSubmit={handleLeaveSubmit} className="space-y-4">
            <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200/80 text-amber-900 text-xs">
              <p className="font-semibold mb-0.5">Marking Slot as Doctor Leave</p>
              <p className="text-[11px] text-amber-800">
                This will block this 30-minute interval on your schedule and
                prevent patient bookings.
              </p>
            </div>

            <div>
              <label htmlFor="slot-leave-reason" className="block text-xs font-semibold text-slate-700 mb-1">
                Leave Reason <span className="text-rose-500">*</span>
              </label>
              <select
                id="slot-leave-reason"
                value={leaveReason}
                onChange={(e) => setLeaveReason(e.target.value)}
                className="w-full text-xs font-medium px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 transition-all cursor-pointer mb-2"
              >
                {COMMON_LEAVE_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
                <option value="Other">Other (Custom Reason)</option>
              </select>

              {leaveReason === "Other" && (
                <input
                  id="slot-custom-leave-reason"
                  type="text"
                  required
                  value={customLeaveReason}
                  onChange={(e) => setCustomLeaveReason(e.target.value)}
                  placeholder="Enter specific leave reason"
                  className="w-full text-xs font-medium px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 transition-all"
                />
              )}
            </div>

            {/* Form Actions */}
            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={onClose}
                className="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-all cursor-pointer text-center"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!isLeaveValid || submitting}
                className="w-full sm:w-auto flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-amber-600 text-xs font-bold text-white hover:bg-amber-700 shadow-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer text-center"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                    <span>Marking Leave...</span>
                  </>
                ) : (
                  <>
                    <Coffee className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Mark Leave for this Slot</span>
                  </>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
