"use client";

import React, { useMemo, useState, useEffect } from "react";
import { Loader2, AlertTriangle, Clock, CheckCircle2, User, Stethoscope } from "lucide-react";
import Modal from "@/components/ui/Modal";
import {
  CalendarEvent,
  DoctorMeResponse,
  PatientLookupItem,
  Practitioner,
  getClinicPractitioners,
} from "@/lib/api";
import PatientLookupField from "@/components/dashboard/patients/PatientLookupField";
import { TIME_OPTIONS_30M } from "../constants";
import {
  format12Hour,
  addMinutesToTime,
  findConflictingEvents,
  formatDateToYYYYMMDD,
  isSlotInPast,
  isValidYYYYMMDD,
} from "../calendarUtils";

interface AddAppointmentModalProps {
  isOpen: boolean;
  onClose: () => void;
  patientName: string;
  setPatientName: (name: string) => void;
  patientContact: string;
  setPatientContact: (contact: string) => void;
  date: string;
  setDate: (d: string) => void;
  startTime: string;
  setStartTime: (t: string) => void;
  endTime: string;
  setEndTime: (t: string) => void;
  reason: string;
  setReason: (r: string) => void;
  submitting: boolean;
  onSubmit: (e: React.FormEvent) => void;
  existingEvents?: CalendarEvent[];
  selectedStaffId?: string;
  setSelectedStaffId?: (id: string) => void;
  practitioners?: Practitioner[];
  doctor?: Pick<DoctorMeResponse, "user_type" | "scope" | "role"> | null;
  selectedPatientId?: string | null;
  setSelectedPatientId?: (id: string | null) => void;
}

export default function AddAppointmentModal({
  isOpen,
  onClose,
  patientName,
  setPatientName,
  patientContact,
  setPatientContact,
  date,
  setDate,
  startTime,
  setStartTime,
  endTime,
  setEndTime,
  reason,
  setReason,
  submitting,
  onSubmit,
  existingEvents = [],
  selectedStaffId,
  setSelectedStaffId,
  practitioners: initialPractitioners,
  doctor,
  selectedPatientId,
  setSelectedPatientId,
}: AddAppointmentModalProps) {
  const [internalStaffId, setInternalStaffId] = useState<string>("");
  const [practitioners, setPractitioners] = useState<Practitioner[]>(initialPractitioners || []);
  const [selectedPatient, setSelectedPatient] = useState<PatientLookupItem | null>(null);

  useEffect(() => {
    if (!isOpen || selectedPatientId === null) {
      setSelectedPatient(null);
    }
  }, [isOpen, selectedPatientId]);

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
          .catch(() => {
            // Silently fallback if error
          });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialPractitioners]);

  // When start time changes, automatically set end time to exactly +30 minutes
  const handleStartTimeChange = (newStart: string) => {
    setStartTime(newStart);
    setEndTime(addMinutesToTime(newStart, 30));
  };

  const isDateValid = useMemo(() => isValidYYYYMMDD(date), [date]);

  // Find any conflicting booked appointments or doctor leaves for the selected practitioner
  const conflicts = useMemo(() => {
    if (!isDateValid || !startTime || !endTime) return [];
    return findConflictingEvents(startTime, endTime, existingEvents, staffId);
  }, [isDateValid, startTime, endTime, existingEvents, staffId]);

  const hasConflict = conflicts.length > 0;
  const now = new Date();
  const todayStr = formatDateToYYYYMMDD(now);
  const { isPastDate, isElapsedSlot, isPast } = isDateValid
    ? isSlotInPast(date, endTime, now)
    : { isPastDate: false, isElapsedSlot: false, isPast: false };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Book Patient Appointment">
      <form onSubmit={onSubmit} className="mt-4 space-y-4">
        {/* Attending Doctor / Practitioner Selection */}
        {practitioners.length > 0 ? (
          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="add-attending-doctor" className="text-xs font-semibold text-hospital-textMain flex items-center gap-1.5">
                <Stethoscope className="w-3.5 h-3.5 text-brand-600" />
                <span>Doctor / Practitioner *</span>
              </label>
              <span className="text-[10px] text-hospital-textSubtle font-medium">
                Multiple doctors can book same slot
              </span>
            </div>
            <select
              id="add-attending-doctor"
              value={staffId}
              onChange={(e) => setStaffId(e.target.value)}
              required
              className="w-full h-10 px-3 text-xs border border-hospital-border bg-hospital-card rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-500 font-semibold text-hospital-textMain"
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
          onSelectPatient={(patient) => {
            setSelectedPatient(patient);
            setPatientName(patient.full_name);
            setPatientContact(patient.phone);
            setSelectedPatientId?.(patient.id);
          }}
          onClearPatient={() => {
            setSelectedPatient(null);
            setSelectedPatientId?.(null);
          }}
          phoneValue={patientContact}
          nameValue={patientName}
          disabled={submitting}
        />

        {/* Patient Name */}
        <div>
          <label htmlFor="add-patient-name" className="block text-xs font-semibold text-slate-700 mb-1">
            Patient Full Name *
          </label>
          <div className="relative flex items-center group">
            <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0" aria-hidden="true" />
            <input
              id="add-patient-name"
              type="text"
              placeholder="e.g. Neha Verma"
              value={patientName}
              onChange={(e) => setPatientName(e.target.value)}
              className="w-full h-10 pl-11 pr-3.5 text-xs border border-slate-200 hover:border-slate-300 rounded-xl focus:outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-all font-medium"
              required
            />
          </div>
        </div>

        {/* Contact Phone */}
        <div>
          <label htmlFor="add-patient-contact" className="block text-xs font-semibold text-slate-700 mb-1">
            Contact Phone (optional)
          </label>
          <input
            id="add-patient-contact"
            type="tel"
            placeholder="+91 98765 43210"
            value={patientContact}
            onChange={(e) => setPatientContact(e.target.value)}
            className="w-full h-10 px-3.5 text-xs border border-slate-200 hover:border-slate-300 rounded-xl focus:outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-all font-medium"
          />
        </div>

        {/* Date Selection */}
        <div>
          <label htmlFor="add-appointment-date" className="block text-xs font-semibold text-slate-700 mb-1">Date *</label>
          <input
            id="add-appointment-date"
            type="date"
            min={todayStr}
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="w-full h-10 px-3.5 text-xs border border-slate-200 hover:border-slate-300 rounded-xl focus:outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 font-medium transition-all"
            required
          />
        </div>

        {/* Fixed 30-Minute Time Slot Selection */}
        <div className="p-3.5 bg-slate-50/70 rounded-xl border border-slate-200/80 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
              <Clock className="w-3.5 h-3.5 text-brand-600" aria-hidden="true" />
              <span>30-Minute Consultation Window</span>
            </div>
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-brand-50 text-brand-800 border border-brand-200">
              Fixed 30m Slot
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="add-start-time" className="block text-[11px] font-semibold text-slate-600 mb-1">
                Start Time
              </label>
              <select
                id="add-start-time"
                value={startTime}
                onChange={(e) => handleStartTimeChange(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-200 bg-white rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500 font-medium"
                required
              >
                {TIME_OPTIONS_30M.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                End Time (30 min)
              </label>
              <div className="px-2.5 py-1.5 text-xs border border-slate-200 bg-slate-100 text-slate-700 rounded-lg font-semibold flex items-center justify-between">
                <span>{format12Hour(endTime) || "End Time"}</span>
                <span className="text-[10px] text-slate-400 font-normal">+30m</span>
              </div>
            </div>
          </div>
        </div>

        {/* Real-Time Conflict Warning Banner */}
        {hasConflict && (
          <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-xl space-y-1.5 animate-fadeIn">
            <div className="flex items-start gap-2 text-rose-800">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <div className="text-xs font-bold">Booking Conflict Detected</div>
                <div className="text-[11px] text-rose-700 mt-0.5">
                  {conflicts.map((c, i) => {
                    const isLeave = c.type === "LEAVE" || c.type === "HOLIDAY";
                    const isBlocked = c.type === "BLOCKED";
                    if (isLeave) {
                      return (
                        <div key={i}>
                          Doctor is on <strong>Leave</strong> ({format12Hour(c.start)} –{" "}
                          {format12Hour(c.end)})
                          {c.reason ? `: ${c.reason}` : ""}.
                        </div>
                      );
                    }
                    if (isBlocked) {
                      return (
                        <div key={i}>
                          Time is <strong>Blocked</strong> ({format12Hour(c.start)} –{" "}
                          {format12Hour(c.end)}): {c.reason || "Special interval"}.
                        </div>
                      );
                    }
                    return (
                      <div key={i}>
                        Already booked for <strong>{c.patient_name || "Patient"}</strong> (
                        {format12Hour(c.start)} – {format12Hour(c.end)}).
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Past-Date / Elapsed-Slot Warning Banner */}
        {isPast && (
          <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-xl space-y-1 animate-fadeIn">
            <div className="flex items-start gap-2 text-rose-800">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <div className="text-xs font-bold">
                  {isPastDate ? "Past Date Selected" : "Elapsed Time Slot"}
                </div>
                <div className="text-[11px] text-rose-700 mt-0.5">
                  {isPastDate
                    ? "Cannot create an appointment on a past date. Please choose today or a future date."
                    : "Cannot create an appointment in an elapsed time slot. Please select a future time slot."}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Success Confirmation when no conflict */}
        {isDateValid && !hasConflict && !isPast && startTime && (
          <div className="flex items-center gap-1.5 text-[11px] text-brand-700 bg-brand-50/70 border border-brand-200/80 p-2 rounded-lg">
            <CheckCircle2 className="w-3.5 h-3.5 text-brand-600 shrink-0" aria-hidden="true" />
            <span>
              Slot available for booking: <strong>{format12Hour(startTime)} – {format12Hour(endTime)}</strong>
            </span>
          </div>
        )}

        {/* Reason for Visit */}
        <div>
          <label htmlFor="add-appointment-reason" className="block text-xs font-semibold text-slate-700 mb-1">
            Reason for Visit
          </label>
          <input
            id="add-appointment-reason"
            type="text"
            placeholder="e.g. Regular Health Checkup / Diabetes Consultation"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>

        {/* Actions */}
        <div className="pt-3 border-t border-slate-100 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer text-center"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || !isDateValid || hasConflict || isPast || practitioners.length === 0 || !staffId}
            className="w-full sm:w-auto px-4 py-2 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-xl flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-xs cursor-pointer text-center"
          >
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />}
            <span>Confirm Booking</span>
          </button>
        </div>
      </form>
    </Modal>
  );
}
