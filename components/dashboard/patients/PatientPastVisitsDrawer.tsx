"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle, Calendar, ChevronDown, ChevronUp, Paperclip,
  Pill, RefreshCw, ShieldAlert, Stethoscope, X,
} from "lucide-react";
import {
  PatientDetail, PatientTimelineResponse, TimelineAttachment,
  getPatient, getPatientTimeline,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import Badge from "@/components/ui/Badge";
import {
  computePatientAge,
  evaluateVitalsAlerts,
  formatTemperature,
  getAllergyBannerTone,
} from "./patientUtils";

export interface PatientPastVisitsDrawerProps {
  patientId: string;
  isOpen: boolean;
  onClose?: () => void;
  mode?: "sidebar" | "drawer";
  onSelectAttachment?: (attachment: TimelineAttachment) => void;
}

function formatVisitDate(dateStr: string): string {
  const parsed = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export default function PatientPastVisitsDrawer({
  patientId,
  isOpen,
  onClose,
  mode = "drawer",
  onSelectAttachment,
}: PatientPastVisitsDrawerProps) {
  const [patient, setPatient] = useState<PatientDetail | null>(null);
  const [timeline, setTimeline] = useState<PatientTimelineResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [expandedVisitIds, setExpandedVisitIds] = useState<Record<string, boolean>>({});
  const reqSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  const loadContext = useCallback(async () => {
    if (!isOpen || !patientId) return;
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setErrorMsg(null);
    setPatient(null);
    setTimeline(null);

    try {
      const [detailRes, timelineRes] = await Promise.all([
        getPatient(patientId, { signal: controller.signal }),
        getPatientTimeline(patientId, { page_size: 50 }, { signal: controller.signal }),
      ]);
      if (seq !== reqSeqRef.current || controller.signal.aborted) return;
      setPatient(detailRes);
      setTimeline(timelineRes);
      const firstId = timelineRes.items?.[0]?.id;
      setExpandedVisitIds(firstId ? { [firstId]: true } : {});
    } catch (err: unknown) {
      if (controller.signal.aborted || seq !== reqSeqRef.current) return;
      const msg = err instanceof Error ? err.message : "Failed to load patient history.";
      logger.warn("PatientPastVisitsDrawer", "Past visits load failed", {
        patientId,
        error: msg,
      });
      setErrorMsg(msg);
    } finally {
      if (abortControllerRef.current === controller) abortControllerRef.current = null;
      if (seq === reqSeqRef.current && !controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [isOpen, patientId]);

  useEffect(() => {
    if (!isOpen) {
      abortControllerRef.current?.abort();
      return;
    }
    void loadContext();
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [isOpen, loadContext]);

  useEffect(() => {
    if (!isOpen || mode !== "drawer" || !onClose || typeof window === "undefined") return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, mode, onClose]);

  if (!isOpen) return null;

  const toggleVisit = (visitId: string) => {
    setExpandedVisitIds((prev) => ({
      ...prev,
      [visitId]: !prev[visitId],
    }));
  };

  const encounters = timeline?.items || [];
  const tempUnit = timeline?.vitals_temp_unit || "F";
  const allergyTone = patient
    ? getAllergyBannerTone(patient.allergies_status, patient.allergies)
    : null;
  const age = patient ? computePatientAge(patient) : null;

  const content = (
    <div data-testid="patient-past-visits-panel" data-mode={mode} className="flex flex-col h-full bg-hospital-card text-hospital-textMain">
      <div className="sticky top-0 z-10 bg-hospital-card border-b border-hospital-border p-4 space-y-2 shrink-0">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h2 className="text-sm font-bold text-hospital-textMain truncate">{patient ? patient.full_name : "Patient History"}</h2>
              {patient && <Badge variant="default" className="font-mono text-[10px]">{patient.patient_code}</Badge>}
              {patient?.blood_group && (
                <span className="px-1.5 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-800 text-[10px] font-semibold">
                  {patient.blood_group}
                </span>
              )}
            </div>
            {patient && (
              <p className="text-[11px] text-hospital-textSubtle mt-0.5">
                {[age !== null ? `${age}y` : null, patient.gender || null, patient.phone].filter(Boolean).join(" · ")}
              </p>
            )}
          </div>
          {onClose && (
            <button type="button" onClick={onClose} aria-label="Close patient history" className="p-1.5 rounded-lg text-hospital-textSubtle hover:text-hospital-textMain hover:bg-hospital-surface cursor-pointer shrink-0">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {allergyTone && (
          <div role="status" className={`px-2.5 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 ${allergyTone.bannerClass}`}>
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{allergyTone.label}</span>
          </div>
        )}

        {patient && patient.chronic_conditions.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {patient.chronic_conditions.map((cond) => (
              <span key={cond} className="px-2 py-0.5 rounded-full bg-brand-50 border border-brand-200 text-brand-800 text-[10px] font-semibold">{cond}</span>
            ))}
          </div>
        )}

        {patient?.medical_history_notes && (
          <p className="text-[11px] text-hospital-textMuted bg-hospital-surface border border-hospital-border rounded-lg p-2 whitespace-pre-line">
            <span className="font-semibold text-hospital-textMain">Background: </span>
            {patient.medical_history_notes}
          </p>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
        {loading ? (
          <div className="space-y-2.5">
            {[1, 2, 3].map((row) => <div key={row} className="h-16 rounded-xl bg-slate-100 animate-pulse" aria-hidden="true" />)}
          </div>
        ) : errorMsg ? (
          <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" aria-hidden="true" />
              <span className="truncate">{errorMsg}</span>
            </div>
            <button type="button" onClick={() => void loadContext()} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-hospital-card border border-rose-200 text-rose-800 text-[11px] font-semibold shrink-0 cursor-pointer">
              <RefreshCw className="w-3 h-3" aria-hidden="true" />
              <span>Retry</span>
            </button>
          </div>
        ) : encounters.length === 0 ? (
          <p className="text-xs text-hospital-textSubtle text-center py-8">No past visits recorded for this patient.</p>
        ) : (
          encounters.map((enc) => {
            const expanded = Boolean(expandedVisitIds[enc.id]);
            const alerts = evaluateVitalsAlerts(enc.vitals);
            const rxItems = enc.prescription?.items || [];
            const attachments = enc.attachments || [];

  const clinicalNotes = [
    { label: "Complaint", value: enc.chief_complaint },
    { label: "Findings", value: enc.clinical_findings },
    { label: "Diagnosis", value: enc.diagnosis, strong: true },
    { label: "Advice", value: enc.advice },
  ];

  return (
    <div key={enc.id} className="rounded-xl border border-hospital-border bg-hospital-surface/60 overflow-hidden">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => toggleVisit(enc.id)}
        className="w-full p-3 text-left flex items-center justify-between gap-2 hover:bg-hospital-surface cursor-pointer"
      >
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-xs font-bold text-hospital-textMain">
              <Calendar className="w-3.5 h-3.5 text-brand-600" aria-hidden="true" />
              <span>{formatVisitDate(enc.visit_date)}</span>
            </span>
            <Badge variant="outline">{enc.status}</Badge>
          </div>
          <p className="text-[11px] text-hospital-textSubtle truncate">
            {enc.diagnosis || enc.chief_complaint || enc.visit_type}
          </p>
        </div>
        {expanded ? (
          <ChevronUp className="w-4 h-4 text-hospital-textSubtle shrink-0" aria-hidden="true" />
        ) : (
          <ChevronDown className="w-4 h-4 text-hospital-textSubtle shrink-0" aria-hidden="true" />
        )}
      </button>

      {expanded && (
        <div className="px-3 pb-3 pt-2 border-t border-hospital-border bg-hospital-card space-y-2 text-xs">
          <div className="flex items-center gap-1.5 text-[11px] text-hospital-textSubtle">
            <Stethoscope className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{enc.attending_doctor_name || "Clinic Doctor"}</span>
          </div>

          {enc.vitals && (
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              {(enc.vitals.bp_systolic != null || enc.vitals.bp_diastolic != null) && (
                <span className={`px-2 py-0.5 rounded border ${alerts.bp !== "normal" ? "bg-rose-50 border-rose-200 text-rose-800 font-semibold" : "bg-hospital-surface border-hospital-border"}`}>
                  BP {enc.vitals.bp_systolic ?? "—"}/{enc.vitals.bp_diastolic ?? "—"}
                </span>
              )}
              {enc.vitals.pulse_bpm != null && <span className="px-2 py-0.5 rounded border bg-hospital-surface border-hospital-border">PR {enc.vitals.pulse_bpm}</span>}
              {enc.vitals.temperature_c != null && <span className="px-2 py-0.5 rounded border bg-hospital-surface border-hospital-border">Temp {formatTemperature(enc.vitals.temperature_c, tempUnit)}</span>}
              {enc.vitals.spo2_pct != null && <span className="px-2 py-0.5 rounded border bg-hospital-surface border-hospital-border">SpO2 {enc.vitals.spo2_pct}%</span>}
            </div>
          )}

          {clinicalNotes.map((note) =>
            note.value ? (
              <p key={note.label}>
                <span className="font-semibold text-hospital-textSubtle">{note.label}: </span>
                <span className={note.strong ? "font-medium" : undefined}>{note.value}</span>
              </p>
            ) : null
          )}

          {rxItems.length > 0 && (
            <div className="space-y-1">
              <p className="inline-flex items-center gap-1 text-[11px] font-semibold text-hospital-textSubtle">
                <Pill className="w-3 h-3" aria-hidden="true" />
                <span>Prescription</span>
              </p>
              <ul className="space-y-1 pl-1">
                {rxItems.map((item) => {
                  const sig = [item.dosage, item.frequency, item.duration].filter(Boolean).join(" · ");
                  return (
                    <li key={item.id} className="text-[11px] text-hospital-textMain">
                      <span className="font-semibold">{item.medicine_name}</span>
                      {sig && <span className="text-hospital-textSubtle"> — {sig}</span>}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {attachments.length > 0 && (
            <div className="space-y-1">
              <p className="inline-flex items-center gap-1 text-[11px] font-semibold text-hospital-textSubtle">
                <Paperclip className="w-3 h-3" aria-hidden="true" />
                <span>Attachments ({attachments.length})</span>
              </p>
              <div className="flex flex-wrap gap-1.5">
                {attachments.map((att) =>
                  onSelectAttachment ? (
                    <button
                      key={att.id}
                      type="button"
                      onClick={() => onSelectAttachment(att)}
                      className="px-2 py-1 rounded-lg border border-brand-200 bg-brand-50 text-brand-800 hover:bg-brand-100 text-[11px] font-semibold cursor-pointer"
                    >
                      {att.title || att.original_filename || att.category}
                    </button>
                  ) : (
                    <span key={att.id} className="px-2 py-1 rounded-lg border border-hospital-border bg-hospital-surface text-hospital-textMuted text-[11px]">
                      {att.title || att.original_filename || att.category}
                    </span>
                  )
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
          })
        )}
      </div>
    </div>
  );

  if (mode === "sidebar") {
    return (
      <aside
        aria-label="Patient past visits"
        className="w-full h-full border border-hospital-border rounded-2xl overflow-hidden bg-hospital-card"
      >
        {content}
      </aside>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Patient past visits"
      onClick={(e) => {
        if (e.target === e.currentTarget && onClose) onClose();
      }}
    >
      <div className="w-full max-w-md h-full bg-hospital-card border-l border-hospital-border shadow-2xl overflow-hidden">
        {content}
      </div>
    </div>
  );
}
