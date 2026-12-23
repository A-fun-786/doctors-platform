"use client";

import React, { useState, useEffect } from "react";
import {
  User,
  Phone,
  Mail,
  MapPin,
  Calendar,
  Clock,
  HeartPulse,
  Activity,
  FileText,
  Copy,
  Check,
  CheckCircle,
  XCircle,
  AlertTriangle,
  Edit3,
  Shield,
  Loader2,
  Stethoscope,
} from "lucide-react";
import {
  CalendarEvent,
  DoctorMeResponse,
  getAppointment,
  completeAppointment,
  cancelAppointment,
  AppointmentEntry,
} from "@/lib/api";
import { resolveEmrVisitActionLabel } from "@/lib/emrEncountersApi";
import { logger } from "@/lib/logger";
import Badge from "@/components/ui/Badge";
import { format12Hour, formatDateToYYYYMMDD, WorkingHoursConfig } from "../calendarUtils";
import AppointmentRescheduleForm from "./AppointmentRescheduleForm";
import { useBackOverlay } from "@/hooks/useBackOverlay";

interface AppointmentDetailsPanelProps {
  event: CalendarEvent;
  date: string;
  doctorUuid?: string;
  doctor?: DoctorMeResponse;
  onClose: () => void;
  onRefreshCalendar: () => void;
  onOpenVisit?: (event: CalendarEvent, date: string) => Promise<void> | void;
  showToast?: (msg: string) => void;
  existingEvents?: CalendarEvent[];
  workingHoursConfig?: WorkingHoursConfig;
  isStaffDoctor?: boolean;
  canComplete?: boolean;
}

export default function AppointmentDetailsPanel({
  event: initialEvent,
  date: initialDate,
  doctorUuid,
  doctor,
  onClose,
  onRefreshCalendar,
  onOpenVisit,
  showToast,
  existingEvents,
  workingHoursConfig,
  isStaffDoctor = false,
  canComplete = true,
}: AppointmentDetailsPanelProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [currentEvent, setCurrentEvent] = useState<CalendarEvent>(initialEvent);
  const [currentDate, setCurrentDate] = useState<string>(initialDate);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [hydrating, setHydrating] = useState(false);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [showDraftCompletePrompt, setShowDraftCompletePrompt] = useState(false);
  const [openingVisit, setOpeningVisit] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    setCurrentEvent(initialEvent);
    setCurrentDate(initialDate);
    setIsEditing(false);
    setShowCancelModal(false);
    setCancelReason("");
  }, [initialEvent, initialDate]);

  useBackOverlay(isEditing, () => setIsEditing(false));
  useBackOverlay(showCancelModal, () => setShowCancelModal(false));
  useBackOverlay(showDraftCompletePrompt, () => setShowDraftCompletePrompt(false));

  const getStatusBadgeStyle = (status?: string) => {
    switch (status?.toUpperCase()) {
      case "COMPLETED":
        return "bg-brand-100 text-brand-800 border-brand-200";
      case "CANCELLED":
        return "bg-rose-100 text-rose-800 border-rose-200";
      case "NO_SHOW":
        return "bg-hospital-surface text-hospital-textMuted border-hospital-border";
      case "BOOKED":
      default:
        return "bg-brand-50 text-brand-700 border-brand-200";
    }
  };

  const getStatusLabel = (status?: string) => {
    switch (status?.toUpperCase()) {
      case "COMPLETED":
        return "Completed";
      case "CANCELLED":
        return "Cancelled";
      case "NO_SHOW":
        return "No Show";
      case "BOOKED":
      default:
        return "Confirmed";
    }
  };

  const handleComplete = async () => {
    if (!currentEvent.appointment_id || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await completeAppointment(currentEvent.appointment_id);
      setCurrentEvent((prev) => ({ ...prev, status: "COMPLETED" }));
      onRefreshCalendar();
      showToast?.("Appointment marked as completed");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to complete appointment";
      showToast?.(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCompleteClick = () => {
    if (
      canComplete &&
      currentEvent.emr_encounter_status?.toUpperCase() === "DRAFT" &&
      onOpenVisit
    ) {
      setShowDraftCompletePrompt(true);
      return;
    }
    void handleComplete();
  };

  const handleOpenVisitClick = async () => {
    if (!onOpenVisit || openingVisit) return;
    setOpeningVisit(true);
    try {
      await onOpenVisit(currentEvent, currentDate);
    } finally {
      setOpeningVisit(false);
    }
  };

  const handleConfirmCancel = async () => {
    if (!currentEvent.appointment_id || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await cancelAppointment(currentEvent.appointment_id, cancelReason.trim() || undefined);
      setCurrentEvent((prev) => ({ ...prev, status: "CANCELLED" }));
      setShowCancelModal(false);
      onRefreshCalendar();
      showToast?.("Appointment cancelled successfully");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to cancel appointment";
      showToast?.(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Background hydration: fetch full appointment entry from backend to get full UUIDs, created_at, patient_id, email, etc.
  useEffect(() => {
    let isMounted = true;
    async function hydrateAppointment() {
      if (!initialEvent.appointment_id) return;
      try {
        setHydrating(true);
        const full = await getAppointment(initialEvent.appointment_id);
        if (isMounted && full) {
          setCurrentEvent((prev) => ({
            ...prev,
            patient_id: full.patient_id,
            doctor_id: full.doctor_id,
            patient_contact: full.patient_contact || prev.patient_contact,
            patient_gender: full.patient_gender || prev.patient_gender,
            patient_age: full.patient_age !== undefined ? full.patient_age : prev.patient_age,
            patient_height: full.patient_height || prev.patient_height,
            patient_weight: full.patient_weight || prev.patient_weight,
            patient_blood_group: full.patient_blood_group || prev.patient_blood_group,
            patient_address: full.patient_address || prev.patient_address,
            created_at: full.created_at || prev.created_at,
            reason: full.reason !== undefined ? (full.reason ?? "") : prev.reason,
            notes: full.notes !== undefined ? (full.notes ?? "") : prev.notes,
            status: full.status || prev.status,
            emr_encounter_id:
              full.emr_encounter_id !== undefined
                ? full.emr_encounter_id
                : prev.emr_encounter_id,
            emr_encounter_status:
              full.emr_encounter_status !== undefined
                ? full.emr_encounter_status
                : prev.emr_encounter_status,
          }));
        }
      } catch (err) {
        logger.warn("AppointmentDetailsPanel", "Could not hydrate full appointment details", {
          error: String(err),
        });
      } finally {
        if (isMounted) setHydrating(false);
      }
    }

    hydrateAppointment();
    return () => {
      isMounted = false;
    };
  }, [initialEvent.appointment_id]);

  const handleCopy = (text: string, key: string) => {
    if (!text) return;
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).catch(() => { });
      }
    } catch {
      // Defensive handling for unsupported or insecure HTTP contexts
    }
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleRescheduleSuccess = (
    newDate: string,
    newStart: string,
    newEnd: string,
    newReason?: string,
    newNotes?: string
  ) => {
    setCurrentDate(newDate);
    setCurrentEvent((prev) => ({
      ...prev,
      start: newStart,
      end: newEnd,
      reason: newReason !== undefined ? newReason : prev.reason,
      notes: newNotes !== undefined ? newNotes : prev.notes,
    }));
    setIsEditing(false);
    onRefreshCalendar();
  };

  // Switch to in-place edit mode if requested
  if (isEditing) {
    return (
      <AppointmentRescheduleForm
        event={currentEvent}
        date={currentDate}
        onCancel={() => setIsEditing(false)}
        onSuccess={handleRescheduleSuccess}
        existingEvents={existingEvents}
        workingHoursConfig={workingHoursConfig}
        showToast={showToast}
      />
    );
  }

  // Format booking creation date
  let formattedCreatedDate = "";
  if (currentEvent.created_at) {
    try {
      const d = new Date(currentEvent.created_at);
      formattedCreatedDate = d.toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
      });
    } catch {
      formattedCreatedDate = currentEvent.created_at;
    }
  }

  const effectiveDoctorId = currentEvent.doctor_id || doctorUuid || "N/A";
  const effectivePatientId = currentEvent.patient_id || (currentEvent.appointment_id ? `PAT-${currentEvent.appointment_id.slice(0, 8)}` : null);
  const patientEmail = currentEvent.patient_email || (currentEvent.patient_contact?.includes("@") ? currentEvent.patient_contact : null);
  const patientPhone = currentEvent.patient_contact && !currentEvent.patient_contact.includes("@") ? currentEvent.patient_contact : null;
  const isTodayVisit = currentDate === formatDateToYYYYMMDD(new Date());
  const emrActionLabel =
    doctor && onOpenVisit
      ? resolveEmrVisitActionLabel({
          actor: doctor,
          encounterStatus: currentEvent.emr_encounter_status,
          appointmentStatus: currentEvent.status,
          isToday: isTodayVisit,
        })
      : null;

  return (
    <div className="space-y-6">
      {/* 1. Patient Profile Header Card */}
      <div className="p-4 bg-brand-50/50 rounded-2xl border border-brand-200 shadow-2xs">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-brand-600 text-white flex items-center justify-center font-display font-bold text-lg shadow-sm">
              {currentEvent.patient_name
                ? currentEvent.patient_name
                  .split(" ")
                  .map((n) => n[0])
                  .join("")
                  .slice(0, 2)
                  .toUpperCase()
                : "PT"}
            </div>
            <div>
              <h3 className="font-display text-base font-bold text-hospital-textMain leading-tight">
                {currentEvent.patient_name || "Patient Record"}
              </h3>
              {effectivePatientId && (
                <div className="flex items-center gap-1.5 mt-1">
                  <span className="text-[11px] font-mono text-hospital-textMuted bg-hospital-card border border-hospital-border px-2 py-0.5 rounded-md">
                    Patient ID: {effectivePatientId}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopy(effectivePatientId, "patient_id")}
                    className="p-1 text-hospital-textSubtle hover:text-hospital-textMain transition-colors"
                    title="Copy Patient ID"
                    aria-label="Copy Patient ID"
                  >
                    {copiedKey === "patient_id" ? (
                      <Check className="w-3 h-3 text-brand-600" aria-hidden="true" />
                    ) : (
                      <Copy className="w-3 h-3" aria-hidden="true" />
                    )}
                  </button>
                </div>
              )}
            </div>
          </div>

          <Badge
            variant="default"
            className={`${getStatusBadgeStyle(currentEvent.status)} text-[10px] uppercase font-bold`}
          >
            {getStatusLabel(currentEvent.status)}
          </Badge>
        </div>

        {/* Contact Links */}
        <div className="mt-4 pt-3 border-t border-brand-200/60 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
          {patientPhone && (
            <div className="flex items-center gap-2 text-hospital-textMain">
              <Phone className="w-3.5 h-3.5 text-brand-600 shrink-0" aria-hidden="true" />
              <a
                href={`tel:${patientPhone}`}
                className="hover:underline font-medium font-mono tabular-nums truncate"
              >
                {patientPhone}
              </a>
              <button
                type="button"
                onClick={() => handleCopy(patientPhone, "phone")}
                className="p-0.5 text-hospital-textSubtle hover:text-hospital-textMain"
                aria-label="Copy Phone Number"
              >
                {copiedKey === "phone" ? (
                  <Check className="w-2.5 h-2.5 text-brand-600" aria-hidden="true" />
                ) : (
                  <Copy className="w-2.5 h-2.5" aria-hidden="true" />
                )}
              </button>
            </div>
          )}

          {patientEmail && (
            <div className="flex items-center gap-2 text-hospital-textMain">
              <Mail className="w-3.5 h-3.5 text-brand-600 shrink-0" aria-hidden="true" />
              <a
                href={`mailto:${patientEmail}`}
                className="hover:underline font-medium truncate"
              >
                {patientEmail}
              </a>
              <button
                type="button"
                onClick={() => handleCopy(patientEmail, "email")}
                className="p-0.5 text-hospital-textSubtle hover:text-hospital-textMain"
                aria-label="Copy Email Address"
              >
                {copiedKey === "email" ? (
                  <Check className="w-2.5 h-2.5 text-brand-600" aria-hidden="true" />
                ) : (
                  <Copy className="w-2.5 h-2.5" aria-hidden="true" />
                )}
              </button>
            </div>
          )}
        </div>

        {currentEvent.patient_address && (
          <div className="mt-2 text-xs text-hospital-textMuted flex items-start gap-2">
            <MapPin className="w-3.5 h-3.5 text-hospital-textSubtle shrink-0 mt-0.5" aria-hidden="true" />
            <span>{currentEvent.patient_address}</span>
          </div>
        )}
      </div>

      {/* 2. Patient Vitals Matrix */}
      {(currentEvent.patient_age !== undefined ||
        currentEvent.patient_gender ||
        currentEvent.patient_blood_group ||
        currentEvent.patient_height ||
        currentEvent.patient_weight) && (
          <div className="space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-hospital-textSubtle">
              Demographics &amp; Vitals
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {currentEvent.patient_age !== undefined && (
                <div className="p-2.5 bg-hospital-card rounded-xl border border-hospital-border text-center">
                  <span className="text-[10px] text-hospital-textSubtle uppercase font-semibold block">
                    Age
                  </span>
                  <span className="text-xs font-bold text-hospital-textMain tabular-nums">
                    {currentEvent.patient_age} yrs
                  </span>
                </div>
              )}

              {currentEvent.patient_gender && (
                <div className="p-2.5 bg-hospital-card rounded-xl border border-hospital-border text-center">
                  <span className="text-[10px] text-hospital-textSubtle uppercase font-semibold block">
                    Gender
                  </span>
                  <span className="text-xs font-bold text-hospital-textMain">
                    {currentEvent.patient_gender}
                  </span>
                </div>
              )}

              {currentEvent.patient_blood_group && (
                <div className="p-2.5 bg-rose-50/60 rounded-xl border border-rose-200 text-center">
                  <span className="text-[10px] text-rose-600 uppercase font-semibold block">
                    Blood Group
                  </span>
                  <span className="text-xs font-bold text-rose-700">
                    {currentEvent.patient_blood_group}
                  </span>
                </div>
              )}

              {currentEvent.patient_height && (
                <div className="p-2.5 bg-hospital-card rounded-xl border border-hospital-border text-center">
                  <span className="text-[10px] text-hospital-textSubtle uppercase font-semibold block">
                    Height
                  </span>
                  <span className="text-xs font-bold text-hospital-textMain tabular-nums">
                    {currentEvent.patient_height}
                  </span>
                </div>
              )}

              {currentEvent.patient_weight && (
                <div className="p-2.5 bg-hospital-card rounded-xl border border-hospital-border text-center">
                  <span className="text-[10px] text-hospital-textSubtle uppercase font-semibold block">
                    Weight
                  </span>
                  <span className="text-xs font-bold text-hospital-textMain tabular-nums">
                    {currentEvent.patient_weight}
                  </span>
                </div>
              )}
            </div>
          </div>
        )}

      {/* 3. Appointment Details Card */}
      <div className="space-y-2.5">
        <div className="text-[11px] font-bold uppercase tracking-wider text-hospital-textSubtle">
          Schedule &amp; Visit Details
        </div>

        <div className="p-4 bg-hospital-card rounded-2xl border border-hospital-border shadow-2xs space-y-3">
          <div className="flex items-center justify-between pb-2.5 border-b border-hospital-border text-xs">
            <span className="text-hospital-textMuted font-medium flex items-center gap-1.5">
              <Calendar className="w-4 h-4 text-brand-600" aria-hidden="true" />
              <span>Date</span>
            </span>
            <span className="font-bold text-hospital-textMain tabular-nums">{currentDate}</span>
          </div>

          <div className="flex items-center justify-between pb-2.5 border-b border-hospital-border text-xs">
            <span className="text-hospital-textMuted font-medium flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-brand-600" aria-hidden="true" />
              <span>Time Slot (30 mins)</span>
            </span>
            <span className="font-mono font-bold text-brand-700 tabular-nums">
              {format12Hour(currentEvent.start)} – {format12Hour(currentEvent.end)}
            </span>
          </div>

          <div className="flex items-center justify-between pb-2.5 border-b border-hospital-border text-xs">
            <span className="text-hospital-textMuted font-medium flex items-center gap-1.5">
              <Stethoscope className="w-4 h-4 text-brand-600" />
              <span>Attending Doctor</span>
            </span>
            <span className="font-semibold text-hospital-textMain bg-hospital-surface px-2.5 py-0.5 rounded-lg border border-hospital-border">
              {currentEvent.doctor_name || currentEvent.staff_name || "Assigned Doctor"}
            </span>
          </div>

          {effectivePatientId && (
            <div className="flex items-center justify-between pb-2.5 border-b border-hospital-border text-xs">
              <span className="text-hospital-textMuted font-medium">Patient ID</span>
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-hospital-textMain text-[11px] truncate max-w-[200px]">
                  {effectivePatientId}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy(effectivePatientId, "patient_id_spec")}
                  className="p-1 text-hospital-textSubtle hover:text-hospital-textMain"
                  title="Copy Patient ID"
                >
                  {copiedKey === "patient_id_spec" ? (
                    <Check className="w-3 h-3 text-brand-600" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                </button>
              </div>
            </div>
          )}

          {currentEvent.appointment_id && (
            <div className="flex items-center justify-between pb-2.5 border-b border-hospital-border text-xs">
              <span className="text-hospital-textMuted font-medium">Appointment ID</span>
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-hospital-textMain text-[11px]">
                  {currentEvent.appointment_id}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy(currentEvent.appointment_id!, "appt_id")}
                  className="p-1 text-hospital-textSubtle hover:text-hospital-textMain"
                  title="Copy Appointment ID"
                >
                  {copiedKey === "appt_id" ? (
                    <Check className="w-3 h-3 text-brand-600" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between pb-2.5 border-b border-hospital-border text-xs">
            <span className="text-hospital-textMuted font-medium">Doctor ID</span>
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-hospital-textMain text-[11px] truncate max-w-[200px]">
                {effectiveDoctorId}
              </span>
              <button
                type="button"
                onClick={() => handleCopy(effectiveDoctorId, "doc_id")}
                className="p-1 text-hospital-textSubtle hover:text-hospital-textMain"
                title="Copy Doctor ID"
              >
                {copiedKey === "doc_id" ? (
                  <Check className="w-3 h-3 text-brand-600" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
              </button>
            </div>
          </div>

          {formattedCreatedDate && (
            <div className="flex items-center justify-between text-xs">
              <span className="text-hospital-textMuted font-medium">Booked On</span>
              <span className="text-hospital-textMain font-medium tabular-nums">{formattedCreatedDate}</span>
            </div>
          )}
        </div>
      </div>

      {/* 4. Clinical Visit Reason & Additional Notes */}
      {(currentEvent.reason || currentEvent.notes) && (
        <div className="space-y-2.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-hospital-textSubtle">
            Consultation Details
          </div>

          {currentEvent.reason && (
            <div className="p-3 bg-hospital-surface rounded-xl border border-hospital-border text-xs">
              <span className="font-bold text-hospital-textMain block mb-0.5">Visit Reason</span>
              <span className="text-hospital-textMuted">{currentEvent.reason}</span>
            </div>
          )}

          {currentEvent.notes && (
            <div className="p-3 bg-hospital-surface rounded-xl border border-hospital-border text-xs">
              <span className="font-bold text-hospital-textMain block mb-0.5">Additional Notes</span>
              <p className="text-hospital-textMuted whitespace-pre-wrap">{currentEvent.notes}</p>
            </div>
          )}
        </div>
      )}

      {/* 5. Sticky Action Footer */}
      <div className="pt-4 border-t border-hospital-border flex flex-col gap-2.5">
        {currentEvent.status !== "CANCELLED" &&
          currentEvent.status !== "COMPLETED" &&
          currentEvent.appointment_id &&
          canComplete && (
            <button
              type="button"
              disabled={isSubmitting}
              onClick={handleCompleteClick}
              className="w-full min-h-[44px] px-4 py-2.5 text-xs font-semibold text-brand-800 bg-brand-50 hover:bg-brand-100 border border-brand-300 rounded-xl transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50 shadow-2xs cursor-pointer"
            >
              {isSubmitting ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
              ) : (
                <CheckCircle className="w-4 h-4 text-brand-600 shrink-0" aria-hidden="true" />
              )}
              <span>Mark Completed</span>
            </button>
          )}

        {emrActionLabel && currentEvent.appointment_id && (
          <button
            type="button"
            disabled={isSubmitting || openingVisit}
            onClick={handleOpenVisitClick}
            className="w-full min-h-[44px] px-4 py-2.5 text-xs font-bold text-brand-800 bg-brand-50 hover:bg-brand-100 border border-brand-200 rounded-xl transition-colors flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
          >
            {openingVisit ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
            ) : (
              <Stethoscope className="w-4 h-4 shrink-0" aria-hidden="true" />
            )}
            <span>{emrActionLabel}</span>
          </button>
        )}

        {!isStaffDoctor &&
          currentEvent.status !== "CANCELLED" &&
          currentEvent.status !== "COMPLETED" && (
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => setIsEditing(true)}
              className="w-full min-h-[44px] px-4 py-2.5 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-xl transition-all shadow-xs flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              <Edit3 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Edit / Reschedule</span>
            </button>
          )}

        <div
          className={`grid gap-2.5 ${
            !isStaffDoctor &&
            currentEvent.status !== "CANCELLED" &&
            currentEvent.status !== "COMPLETED" &&
            currentEvent.appointment_id
              ? "grid-cols-2"
              : "grid-cols-1"
          }`}
        >
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[44px] px-4 py-2.5 text-xs font-semibold text-hospital-textMain bg-hospital-card hover:bg-hospital-surface border border-hospital-border rounded-xl transition-colors cursor-pointer text-center"
          >
            Close
          </button>

          {!isStaffDoctor &&
            currentEvent.status !== "CANCELLED" &&
            currentEvent.status !== "COMPLETED" &&
            currentEvent.appointment_id && (
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setShowCancelModal(true)}
                className="w-full min-h-[44px] px-3.5 py-2.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-xl transition-colors shadow-xs flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Cancel Visit</span>
              </button>
            )}
        </div>
      </div>

      {/* 6. Draft Encounter Complete Guard Modal */}
      {showDraftCompletePrompt && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in duration-150"
          role="dialog"
          aria-modal="true"
          aria-labelledby="draft-complete-dialog-title"
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-sm w-full p-5 space-y-4 animate-in zoom-in-95 duration-150">
            <div className="flex items-start gap-3">
              <div className="p-2.5 bg-amber-50 text-amber-600 rounded-xl border border-amber-200 shrink-0">
                <AlertTriangle className="w-5 h-5" aria-hidden="true" />
              </div>
              <div>
                <h4 id="draft-complete-dialog-title" className="text-sm font-bold text-slate-900">
                  Draft Clinical Visit Open
                </h4>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  This appointment has an unlocked draft clinical visit. Open &amp; lock the visit so clinical notes and prescriptions are finalized, or mark only the appointment complete.
                </p>
              </div>
            </div>

            <div className="flex flex-col gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={openingVisit}
                onClick={() => {
                  setShowDraftCompletePrompt(false);
                  void handleOpenVisitClick();
                }}
                className="w-full px-4 py-2.5 text-xs font-bold text-white bg-brand-600 hover:bg-brand-700 rounded-xl transition-colors shadow-xs flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                <Stethoscope className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Open &amp; Lock Visit</span>
              </button>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setShowDraftCompletePrompt(false)}
                  className="flex-1 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => {
                    setShowDraftCompletePrompt(false);
                    void handleComplete();
                  }}
                  className="flex-1 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors cursor-pointer"
                >
                  Complete Anyway
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 7. Cancel Confirmation Modal */}
      {showCancelModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-hospital-textMain/40 backdrop-blur-xs animate-in fade-in duration-150"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cancel-dialog-title"
        >
          <div className="bg-hospital-card rounded-2xl border border-hospital-border shadow-2xl max-w-sm w-full p-5 space-y-4 animate-in zoom-in-95 duration-150">
            <div className="flex items-start gap-3">
              <div className="p-2.5 bg-rose-50 text-rose-600 rounded-xl border border-rose-200 shrink-0">
                <AlertTriangle className="w-5 h-5" aria-hidden="true" />
              </div>
              <div>
                <h4 id="cancel-dialog-title" className="text-sm font-bold text-hospital-textMain">
                  Cancel Appointment?
                </h4>
                <p className="text-xs text-hospital-textMuted mt-1 leading-relaxed">
                  Cancelling this appointment will release this 30-minute slot for other patients.
                </p>
              </div>
            </div>

            <div>
              <label
                htmlFor="cancel-reason"
                className="block text-[11px] font-semibold text-hospital-textMuted mb-1"
              >
                Reason for Cancellation (optional)
              </label>
              <input
                id="cancel-reason"
                type="text"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="e.g., Patient requested cancellation"
                className="w-full text-xs px-3 py-2 border border-hospital-border bg-hospital-card rounded-xl focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500"
              />
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-2 border-t border-hospital-border">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => {
                  setShowCancelModal(false);
                  setCancelReason("");
                }}
                className="w-full sm:w-auto min-h-[44px] px-3.5 py-2 text-xs font-semibold text-hospital-textMuted hover:text-hospital-textMain hover:bg-hospital-surface rounded-xl transition-colors disabled:opacity-50 text-center cursor-pointer"
              >
                Keep Visit
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleConfirmCancel}
                className="w-full sm:w-auto min-h-[44px] px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-xl transition-colors shadow-xs flex items-center justify-center gap-1.5 disabled:opacity-50 text-center cursor-pointer"
              >
                {isSubmitting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>Confirm Cancel</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
