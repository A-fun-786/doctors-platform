"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity, AlertCircle, AlertTriangle, ArrowLeft, Calendar, FileText,
  Paperclip, Phone, Pill, RefreshCw, ShieldAlert, UserCheck, UserX,
} from "lucide-react";
import {
  DoctorMeResponse, PatientDetail, PatientTimelineResponse, TimelineAttachment,
  canAccessPatientsDirectory, deactivatePatient, getPatient, getPatientTimeline,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import Badge from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import Modal from "@/components/ui/Modal";
import StatusBanner from "@/components/ui/StatusBanner";
import PatientAttachmentsSubTab from "./PatientAttachmentsSubTab";
import PatientPrescriptionsSubTab from "./PatientPrescriptionsSubTab";
import PatientProfileSubTab from "./PatientProfileSubTab";
import PatientTimelineSubTab from "./PatientTimelineSubTab";
import PatientVitalsSubTab from "./PatientVitalsSubTab";
import { computePatientAge, getAllergyBannerTone } from "./patientUtils";

export type PatientChartSubTabId =
  | "timeline"
  | "vitals"
  | "prescriptions"
  | "attachments"
  | "profile";

export interface PatientChartViewProps {
  patientId: string;
  doctor: DoctorMeResponse;
  onBack: () => void;
  onOpenPatient?: (patientId: string) => void;
  onPreviewAttachment?: (attachment: TimelineAttachment) => void;
}

const SUB_TABS: { id: PatientChartSubTabId; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "timeline", label: "Timeline", icon: FileText },
  { id: "vitals", label: "Vitals History", icon: Activity },
  { id: "prescriptions", label: "Prescriptions", icon: Pill },
  { id: "attachments", label: "Lab Reports & Files", icon: Paperclip },
  { id: "profile", label: "Profile & Health Info", icon: UserCheck },
];

function renderChartErrorAlert(message: string, onRetry: () => void) {
  return (
    <div role="alert" className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm flex items-center justify-between gap-3">
      <div className="flex items-center gap-2 min-w-0">
        <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" aria-hidden="true" />
        <span className="truncate font-medium">{message}</span>
      </div>
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-hospital-card border border-rose-200 text-rose-800 hover:bg-rose-100 text-xs font-semibold shrink-0 cursor-pointer"
      >
        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Retry</span>
      </button>
    </div>
  );
}

export default function PatientChartView({
  patientId,
  doctor,
  onBack,
  onPreviewAttachment,
}: PatientChartViewProps) {
  const [activeSubTab, setActiveSubTab] = useState<PatientChartSubTabId>("timeline");
  const [patient, setPatient] = useState<PatientDetail | null>(null);
  const [timeline, setTimeline] = useState<PatientTimelineResponse | null>(null);
  const [includeVoided, setIncludeVoided] = useState(false);
  const [loadingPatient, setLoadingPatient] = useState(true);
  const [loadingTimeline, setLoadingTimeline] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [timelineError, setTimelineError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ variant: "success" | "error"; message: string } | null>(null);
  const [isDeactivateOpen, setIsDeactivateOpen] = useState(false);
  const [deactivating, setDeactivating] = useState(false);
  const [deactivateError, setDeactivateError] = useState<string | null>(null);

  const patientSeqRef = useRef(0);
  const timelineSeqRef = useRef(0);
  const patientAbortRef = useRef<AbortController | null>(null);
  const timelineAbortRef = useRef<AbortController | null>(null);
  const isOwner = canAccessPatientsDirectory(doctor);

  useEffect(() => {
    setPatient(null);
    setTimeline(null);
    setErrorMsg(null);
    setTimelineError(null);
    setLoadingPatient(true);
    setLoadingTimeline(true);
    setActiveSubTab("timeline");
    setIncludeVoided(false);
    setBanner(null);
    setIsDeactivateOpen(false);
    setDeactivateError(null);
  }, [patientId]);

  const fetchPatient = useCallback(async () => {
    patientAbortRef.current?.abort();
    const controller = new AbortController();
    patientAbortRef.current = controller;
    const seq = ++patientSeqRef.current;
    setLoadingPatient(true);
    setErrorMsg(null);
    try {
      const detail = await getPatient(patientId, { signal: controller.signal });
      if (seq !== patientSeqRef.current || controller.signal.aborted) return;
      setPatient(detail);
    } catch (err: unknown) {
      if (controller.signal.aborted || seq !== patientSeqRef.current) return;
      const msg = err instanceof Error ? err.message : "Failed to load patient chart.";
      logger.warn("PatientChartView", "Patient detail load failed", { patientId, error: msg });
      setErrorMsg(msg);
    } finally {
      if (patientAbortRef.current === controller) patientAbortRef.current = null;
      if (seq === patientSeqRef.current && !controller.signal.aborted) setLoadingPatient(false);
    }
  }, [patientId]);

  const fetchTimeline = useCallback(async () => {
    timelineAbortRef.current?.abort();
    const controller = new AbortController();
    timelineAbortRef.current = controller;
    const seq = ++timelineSeqRef.current;
    setLoadingTimeline(true);
    setTimelineError(null);
    try {
      const res = await getPatientTimeline(
        patientId,
        { include_voided: isOwner ? includeVoided : false, page_size: 100 },
        { signal: controller.signal }
      );
      if (seq !== timelineSeqRef.current || controller.signal.aborted) return;
      setTimeline(res);
    } catch (err: unknown) {
      if (controller.signal.aborted || seq !== timelineSeqRef.current) return;
      const msg = err instanceof Error ? err.message : "Failed to load clinical timeline.";
      logger.warn("PatientChartView", "Timeline load failed", { patientId, error: msg });
      setTimelineError(msg);
    } finally {
      if (timelineAbortRef.current === controller) timelineAbortRef.current = null;
      if (seq === timelineSeqRef.current && !controller.signal.aborted) setLoadingTimeline(false);
    }
  }, [patientId, includeVoided, isOwner]);

  useEffect(() => {
    void fetchPatient();
    return () => { patientAbortRef.current?.abort(); };
  }, [fetchPatient]);
  useEffect(() => {
    void fetchTimeline();
    return () => { timelineAbortRef.current?.abort(); };
  }, [fetchTimeline]);

  const handleDeactivateConfirm = async () => {
    if (!patient) return;
    setDeactivating(true);
    setDeactivateError(null);
    try {
      const updated = await deactivatePatient(patient.id);
      setPatient(updated);
      setIsDeactivateOpen(false);
      setBanner({ variant: "success", message: `${updated.full_name} (${updated.patient_code}) has been deactivated.` });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to deactivate patient.";
      logger.warn("PatientChartView", "Patient deactivation blocked", { patientId: patient.id, error: msg });
      setDeactivateError(msg);
    } finally {
      setDeactivating(false);
    }
  };

  const backButton = (
    <button
      type="button"
      onClick={onBack}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-hospital-border bg-hospital-surface text-xs font-semibold text-hospital-textMain hover:bg-slate-100 cursor-pointer"
    >
      <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
      <span>Back to Patients Directory</span>
    </button>
  );

  if (loadingPatient && !patient) {
    return (
      <div className="space-y-4" data-testid="patient-chart-slot">
        {backButton}
        <Card className="p-6 bg-hospital-card border-hospital-border space-y-3">
          <div className="h-7 w-56 rounded-lg bg-slate-100 animate-pulse" aria-hidden="true" />
          <div className="h-12 rounded-xl bg-slate-100 animate-pulse" aria-hidden="true" />
          <div className="h-32 rounded-xl bg-slate-100 animate-pulse" aria-hidden="true" />
        </Card>
      </div>
    );
  }

  if (errorMsg && !patient) {
    return (
      <div className="space-y-4" data-testid="patient-chart-slot">
        {backButton}
        {renderChartErrorAlert(errorMsg, () => { void fetchPatient(); void fetchTimeline(); })}
      </div>
    );
  }

  if (!patient) return null;

  const age = computePatientAge(patient);
  const allergyTone = getAllergyBannerTone(patient.allergies_status, patient.allergies);
  const encounters = timeline?.items || [];
  const defaultTempUnit = timeline?.vitals_temp_unit || "F";

  return (
    <div className="space-y-4" data-testid="patient-chart-slot">
      {banner && <StatusBanner variant={banner.variant} message={banner.message} onDismiss={() => setBanner(null)} />}

      <div className="sticky top-0 z-10 bg-hospital-card rounded-2xl border border-hospital-border shadow-xs p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {backButton}
              <Badge variant="default" className="font-mono font-bold">{patient.patient_code}</Badge>
              {!patient.is_active && <Badge variant="danger">Inactive</Badge>}
            </div>

            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h1 className="text-lg sm:text-xl font-bold text-hospital-textMain">{patient.full_name}</h1>
              <div className="flex flex-wrap items-center gap-2 text-xs text-hospital-textSubtle">
                <span>{[age !== null ? `${age} yrs` : null, patient.gender || null].filter(Boolean).join(" · ") || "Age/Gender N/A"}</span>
                <span className="inline-flex items-center gap-1"><Phone className="w-3 h-3" aria-hidden="true" /><span>{patient.phone}</span></span>
                {patient.blood_group && (
                  <span className="px-2 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-800 font-semibold text-[11px]">
                    Blood: {patient.blood_group}
                  </span>
                )}
                <span className="inline-flex items-center gap-1"><Calendar className="w-3 h-3" aria-hidden="true" /><span>{patient.total_visits} visits</span></span>
              </div>
            </div>
          </div>

          {patient.can_deactivate && patient.is_active && (
            <button
              type="button"
              onClick={() => { setDeactivateError(null); setIsDeactivateOpen(true); }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100 text-xs font-semibold cursor-pointer shrink-0"
            >
              <UserX className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Deactivate Patient</span>
            </button>
          )}
        </div>

        <div role="status" className={`px-3 py-2 rounded-xl border text-xs font-semibold flex flex-wrap items-center gap-2 ${allergyTone.bannerClass}`}>
          <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{allergyTone.label}</span>
        </div>

        {patient.chronic_conditions.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-hospital-textSubtle mr-1">Chronic Conditions:</span>
            {patient.chronic_conditions.map((cond) => (
              <span key={cond} className="px-2 py-0.5 rounded-full bg-brand-50 border border-brand-200 text-brand-800 text-[11px] font-semibold">
                {cond}
              </span>
            ))}
          </div>
        )}

        <div role="tablist" aria-label="Patient chart sections" className="flex items-center gap-1.5 overflow-x-auto pt-1 border-t border-hospital-border">
          {SUB_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeSubTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveSubTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors cursor-pointer ${
                  isActive
                    ? "bg-brand-600 text-white border-brand-600 shadow-2xs"
                    : "bg-hospital-surface text-hospital-textMuted border-transparent hover:text-hospital-textMain hover:bg-slate-100"
                }`}
              >
                <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {timelineError && activeSubTab !== "profile" &&
        renderChartErrorAlert(timelineError, () => { void fetchTimeline(); })}

      {activeSubTab === "timeline" && (
        <PatientTimelineSubTab
          encounters={encounters}
          vitalsTempUnit={defaultTempUnit}
          isOwner={isOwner}
          includeVoided={includeVoided}
          onToggleIncludeVoided={(next) => setIncludeVoided(next)}
          loading={loadingTimeline}
        />
      )}
      {activeSubTab === "vitals" && <PatientVitalsSubTab encounters={encounters} defaultTempUnit={defaultTempUnit} />}
      {activeSubTab === "prescriptions" && <PatientPrescriptionsSubTab encounters={encounters} />}
      {activeSubTab === "attachments" && <PatientAttachmentsSubTab encounters={encounters} onPreviewAttachment={onPreviewAttachment} />}
      {activeSubTab === "profile" && <PatientProfileSubTab patient={patient} onPatientUpdated={(updated) => setPatient(updated)} />}

      <Modal isOpen={isDeactivateOpen} onClose={() => !deactivating && setIsDeactivateOpen(false)} title="Deactivate Patient Record" icon={<AlertTriangle className="w-4 h-4 text-rose-600" />} maxWidth="sm">
        <div className="space-y-4">
          <p className="text-xs text-hospital-textMuted leading-relaxed">
            Deactivating <span className="font-semibold text-hospital-textMain">{patient.full_name}</span> ({patient.patient_code}) hides them from active booking lookups while preserving all historical clinical records. Patients with active booked appointments or open draft visits cannot be deactivated.
          </p>
          {deactivateError && <StatusBanner variant="error" message={deactivateError} onDismiss={() => setDeactivateError(null)} />}
          <div className="flex items-center justify-end gap-2 pt-2">
            <button type="button" disabled={deactivating} onClick={() => setIsDeactivateOpen(false)} className="px-4 py-2 rounded-xl border border-hospital-border bg-hospital-card text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface cursor-pointer">
              Cancel
            </button>
            <button type="button" disabled={deactivating} onClick={() => void handleDeactivateConfirm()} className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer">
              {deactivating ? "Deactivating..." : "Confirm Deactivate"}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
