"use client";

import React, { useState, useMemo, useEffect, useCallback } from "react";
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
} from "@/lib/api";
import PatientLookupField from "@/components/dashboard/patients/PatientLookupField";
import { computePatientAge } from "@/components/dashboard/patients/patientUtils";
import { format12Hour, findConflictingEvents, isSlotInPast } from "../calendarUtils";

export interface SlotBookingFormData {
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
  practitioners: initialPractitioners,
  selectedStaffId,
  setSelectedStaffId,
  doctor,
}: SlotActionModalProps) {
  const [activeTab, setActiveTab] = useState<"booking" | "leave">(initialTab);
  const [internalStaffId, setInternalStaffId] = useState<string>("");
  const [practitioners, setPractitioners] = useState<Practitioner[]>(initialPractitioners || []);

  const staffId = selectedStaffId !== undefined ? selectedStaffId : internalStaffId;
  const setStaffId = setSelectedStaffId || setInternalStaffId;

  // Load clinic practitioners when modal is opened
  useEffect(() => {
    if (isOpen) {
      if (initialPractitioners && initialPractitioners.length > 0) {
        setPractitioners(initialPractitioners);
        if (!staffId) {
          setStaffId(initialPractitioners[0].id);
        }
      } else {
        getClinicPractitioners()
          .then((list) => {
            if (list && list.length > 0) {
              setPractitioners(list);
              if (!staffId) {
                setStaffId(list[0].id);
              }
            }
          })
          .catch(() => {});
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialPractitioners]);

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
  }, []);

  // Reset form state whenever the modal opens or target slot changes so prior patient info never persists
  useEffect(() => {
    if (isOpen) {
      resetForm();
    }
  }, [isOpen, date, startTime, endTime, resetForm]);


  // Formatted date and time strings
  const formattedDateStr = useMemo(() => {
    if (!date) return "";
    try {
      const d = new Date(date + "T00:00:00");
      return d.toLocaleDateString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        year: "numeric",
      });
    } catch {
      return date;
    }
  }, [date]);

  const formattedTimeWindow = useMemo(() => {
    if (!startTime || !endTime) return "";
    return `${format12Hour(startTime)} – ${format12Hour(endTime)} (30 min)`;
  }, [startTime, endTime]);

  // Conflict detection with existing events
  const conflicts = useMemo(() => {
    if (!startTime || !endTime) return [];
    return findConflictingEvents(startTime, endTime, existingEvents, activeTab === "booking" ? staffId : undefined);
  }, [startTime, endTime, existingEvents, activeTab, staffId]);

  const hasConflict = conflicts.length > 0;
  const { isPastDate, isElapsedSlot, isPast } = isSlotInPast(date, endTime);

  // Validation: 5 mandatory fields for booking
  const effectiveReason = reason === "Other" ? customReason.trim() : reason.trim();
  const isBookingValid = useMemo(() => {
    return (
      !isPast &&
      Boolean(staffId) &&
      practitioners.length > 0 &&
      patientName.trim().length >= 1 &&
      patientContact.trim().length >= 5 &&
      (patientGender === "Male" || patientGender === "Female" || patientGender === "Other") &&
      patientAge.trim().length > 0 &&
      !isNaN(Number(patientAge)) &&
      Number(patientAge) >= 0 &&
      Number(patientAge) <= 130 &&
      effectiveReason.length >= 1 &&
      !hasConflict
    );
  }, [
    isPast,
    staffId,
    practitioners.length,
    patientName,
    patientContact,
    patientGender,
    patientAge,
    effectiveReason,
    hasConflict,
  ]);

  const effectiveLeaveReason =
    leaveReason === "Other" ? customLeaveReason.trim() : leaveReason.trim();
  const isLeaveValid = effectiveLeaveReason.length >= 1 && !hasConflict;

  const handleSelectPatient = useCallback((patient: PatientLookupItem) => {
    setSelectedPatient(patient);
    setPatientName(patient.full_name);
    setPatientContact(patient.phone);
    if (
      patient.gender === "Male" ||
      patient.gender === "Female" ||
      patient.gender === "Other"
    ) {
      setPatientGender(patient.gender);
    }
    const age = computePatientAge(patient);
    if (age !== null) {
      setPatientAge(String(age));
    }
    if (patient.blood_group) {
      setPatientBloodGroup(patient.blood_group);
    }
    if (patient.address) {
      setPatientAddress(patient.address);
    }
  }, []);

  const handleClearPatient = useCallback(() => {
    setSelectedPatient(null);
  }, []);

  const handleBookingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isBookingValid || submitting) return;

    await onBookPatient({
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
        {/* Slot Info Header Card */}
        <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200">
          <div className="flex items-center gap-2.5 text-xs text-slate-700 font-semibold">
            <Clock className="w-4 h-4 text-brand-600 shrink-0" aria-hidden="true" />
            <span>
              {formattedDateStr} • {formattedTimeWindow}
            </span>
          </div>
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold tracking-wide uppercase bg-brand-50 text-brand-800 border border-brand-200">
            Open Slot
          </span>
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
            {/* Attending Doctor / Specialist Selection */}
            {practitioners.length > 0 ? (
              <div className="p-3 bg-blue-50/50 border border-blue-100 rounded-xl">
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                    <Stethoscope className="w-3.5 h-3.5 text-blue-600" />
                    <span>Attending Doctor / Specialist *</span>
                  </label>
                  <span className="text-[10px] text-blue-600 font-medium">
                    Multiple doctors can book same slot
                  </span>
                </div>
                <select
                  value={staffId}
                  onChange={(e) => setStaffId(e.target.value)}
                  required
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-200 bg-white rounded-lg focus:outline-hidden focus:ring-2 focus:ring-blue-500 font-semibold text-slate-800"
                >
                  {practitioners.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {p.role}
                    </option>
                  ))}
                </select>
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
