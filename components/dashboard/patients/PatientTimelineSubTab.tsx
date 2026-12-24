"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  Calendar,
  ChevronDown,
  ChevronUp,
  FileText,
  History,
  Paperclip,
  Pill,
  Stethoscope,
} from "lucide-react";
import type { TimelineEncounter } from "@/lib/api";
import Badge from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { evaluateVitalsAlerts, formatTemperature } from "./patientUtils";

export interface PatientTimelineSubTabProps {
  encounters: TimelineEncounter[];
  vitalsTempUnit: "F" | "C";
  isOwner: boolean;
  includeVoided: boolean;
  onToggleIncludeVoided: (next: boolean) => void;
  loading?: boolean;
}

function formatDate(dateStr: string | null | undefined): string {
  if (!dateStr) return "—";
  const parsed = new Date(dateStr.includes("T") ? dateStr : `${dateStr}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function getStatusBadgeClass(status: string): string {
  const upper = (status || "").toUpperCase();
  if (upper === "VOIDED") return "bg-rose-50 text-rose-800 border-rose-200";
  if (upper === "DRAFT") return "bg-amber-50 text-amber-800 border-amber-200";
  return "bg-brand-50 text-brand-800 border-brand-200";
}

function getVitalPillClass(severity: "normal" | "warning" | "danger"): string {
  if (severity === "danger") return "bg-rose-50 text-rose-800 border-rose-200";
  if (severity === "warning") return "bg-amber-50 text-amber-800 border-amber-200";
  return "bg-hospital-surface text-hospital-textMain border-hospital-border";
}

export default function PatientTimelineSubTab({
  encounters,
  vitalsTempUnit,
  isOwner,
  includeVoided,
  onToggleIncludeVoided,
  loading = false,
}: PatientTimelineSubTabProps) {
  const [expandedAmendments, setExpandedAmendments] = useState<Record<string, boolean>>({});

  const toggleAmendment = (encounterId: string) => {
    setExpandedAmendments((prev) => ({
      ...prev,
      [encounterId]: !prev[encounterId],
    }));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-hospital-textMain">
            Clinical Timeline ({encounters.length})
          </h2>
          <p className="text-xs text-hospital-textSubtle">
            Chronological encounters, vitals snapshots, prescriptions, and clinical notes.
          </p>
        </div>
        {isOwner && (
          <button
            type="button"
            aria-pressed={includeVoided}
            onClick={() => onToggleIncludeVoided(!includeVoided)}
            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
              includeVoided
                ? "bg-rose-50 border-rose-200 text-rose-800"
                : "bg-hospital-card border-hospital-border text-hospital-textMuted hover:bg-hospital-surface"
            }`}
          >
            <span>Show voided</span>
            <span className="text-[10px] uppercase tracking-wide">
              {includeVoided ? "On" : "Off"}
            </span>
          </button>
        )}
      </div>

      {loading && encounters.length === 0 ? (
        <Card className="p-5 bg-hospital-card border-hospital-border space-y-3">
          {[1, 2, 3].map((row) => (
            <div key={row} className="h-24 rounded-xl bg-slate-100 animate-pulse" aria-hidden="true" />
          ))}
        </Card>
      ) : encounters.length === 0 ? (
        <Card className="p-8 text-center bg-hospital-card border-hospital-border">
          <div className="mx-auto w-11 h-11 rounded-2xl bg-slate-100 text-hospital-textMuted flex items-center justify-center mb-3">
            <FileText className="w-5 h-5" aria-hidden="true" />
          </div>
          <h3 className="text-sm font-bold text-hospital-textMain">No clinical visits yet</h3>
          <p className="mt-1 text-xs text-hospital-textSubtle max-w-sm mx-auto">
            Encounters recorded during clinic consultations will appear here in chronological order.
          </p>
        </Card>
      ) : (
        <div className="space-y-3">
          {encounters.map((enc) => {
            const isVoided = enc.status === "VOIDED" || Boolean(enc.voided_at);
            const alerts = evaluateVitalsAlerts(enc.vitals);
            const rxCount = enc.prescription?.items?.length || 0;
            const attCount = enc.attachments?.length || 0;
            const amendments = enc.amendments || [];
            const isAmendOpen = Boolean(expandedAmendments[enc.id]);

            return (
              <Card
                key={enc.id}
                className={`p-4 sm:p-5 bg-hospital-card border-hospital-border ${
                  isVoided ? "opacity-85 border-rose-200" : ""
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-hospital-border">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 text-sm font-bold text-hospital-textMain">
                        <Calendar className="w-4 h-4 text-brand-600 shrink-0" aria-hidden="true" />
                        <span>{formatDate(enc.visit_date)}</span>
                      </span>
                      {enc.appointment_start_time && (
                        <span className="text-xs text-hospital-textSubtle">
                          {enc.appointment_start_time}
                          {enc.appointment_end_time ? `–${enc.appointment_end_time}` : ""}
                        </span>
                      )}
                      <Badge variant="outline">{enc.visit_type}</Badge>
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[11px] font-semibold ${getStatusBadgeClass(
                          enc.status
                        )}`}
                      >
                        {enc.status}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 text-xs text-hospital-textSubtle">
                      <Stethoscope className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        {enc.attending_doctor_name || "Clinic Doctor"}
                        {enc.attending_doctor_speciality
                          ? ` · ${enc.attending_doctor_speciality}`
                          : ""}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-hospital-surface border border-hospital-border text-[11px] font-medium text-hospital-textMuted">
                      <Pill className="w-3 h-3" aria-hidden="true" />
                      <span>{rxCount} Rx</span>
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-hospital-surface border border-hospital-border text-[11px] font-medium text-hospital-textMuted">
                      <Paperclip className="w-3 h-3" aria-hidden="true" />
                      <span>{attCount} Files</span>
                    </span>
                  </div>
                </div>

                {isVoided && (
                  <div className="mt-3 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
                    <div>
                      <span className="font-semibold">Voided Encounter: </span>
                      <span>{enc.void_reason || "Marked voided by clinic owner."}</span>
                    </div>
                  </div>
                )}

                {enc.vitals && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {(enc.vitals.bp_systolic != null || enc.vitals.bp_diastolic != null) && (
                      <span
                        className={`px-2 py-0.5 rounded-lg border text-[11px] font-medium ${getVitalPillClass(
                          alerts.bp
                        )}`}
                      >
                        BP {enc.vitals.bp_systolic ?? "—"}/{enc.vitals.bp_diastolic ?? "—"} mmHg
                      </span>
                    )}
                    {enc.vitals.pulse_bpm != null && (
                      <span
                        className={`px-2 py-0.5 rounded-lg border text-[11px] font-medium ${getVitalPillClass(
                          alerts.pulse
                        )}`}
                      >
                        Pulse {enc.vitals.pulse_bpm} bpm
                      </span>
                    )}
                    {enc.vitals.temperature_c != null && (
                      <span
                        className={`px-2 py-0.5 rounded-lg border text-[11px] font-medium ${getVitalPillClass(
                          alerts.temp
                        )}`}
                      >
                        Temp {formatTemperature(enc.vitals.temperature_c, vitalsTempUnit)}
                      </span>
                    )}
                    {enc.vitals.spo2_pct != null && (
                      <span
                        className={`px-2 py-0.5 rounded-lg border text-[11px] font-medium ${getVitalPillClass(
                          alerts.spo2
                        )}`}
                      >
                        SpO2 {enc.vitals.spo2_pct}%
                      </span>
                    )}
                    {enc.vitals.weight_kg != null && (
                      <span className="px-2 py-0.5 rounded-lg border text-[11px] font-medium bg-hospital-surface text-hospital-textMain border-hospital-border">
                        Wt {enc.vitals.weight_kg} kg
                      </span>
                    )}
                  </div>
                )}

                <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  {enc.chief_complaint && (
                    <div>
                      <p className="font-semibold text-hospital-textSubtle uppercase tracking-wider text-[10px]">
                        Chief Complaint
                      </p>
                      <p className="mt-0.5 text-hospital-textMain whitespace-pre-line">
                        {enc.chief_complaint}
                      </p>
                    </div>
                  )}
                  {enc.diagnosis && (
                    <div>
                      <p className="font-semibold text-hospital-textSubtle uppercase tracking-wider text-[10px]">
                        Diagnosis
                      </p>
                      <p className="mt-0.5 text-hospital-textMain font-medium whitespace-pre-line">
                        {enc.diagnosis}
                      </p>
                    </div>
                  )}
                  {enc.clinical_findings && (
                    <div>
                      <p className="font-semibold text-hospital-textSubtle uppercase tracking-wider text-[10px]">
                        Clinical Findings
                      </p>
                      <p className="mt-0.5 text-hospital-textMain whitespace-pre-line">
                        {enc.clinical_findings}
                      </p>
                    </div>
                  )}
                  {enc.advice && (
                    <div>
                      <p className="font-semibold text-hospital-textSubtle uppercase tracking-wider text-[10px]">
                        Advice & Follow-up
                      </p>
                      <p className="mt-0.5 text-hospital-textMain whitespace-pre-line">
                        {enc.advice}
                        {enc.follow_up_date ? ` (Follow-up: ${formatDate(enc.follow_up_date)})` : ""}
                      </p>
                    </div>
                  )}
                </div>

                {isOwner && (amendments.length > 0 || enc.last_amended_at) && (
                  <div className="mt-3 pt-3 border-t border-hospital-border">
                    <button
                      type="button"
                      aria-expanded={isAmendOpen}
                      onClick={() => toggleAmendment(enc.id)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 hover:text-amber-900 cursor-pointer"
                    >
                      <History className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {amendments.length > 0
                          ? `Amended (${amendments.length})`
                          : "Amended"}
                      </span>
                      {isAmendOpen ? (
                        <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                    </button>

                    {isAmendOpen && (
                      <div className="mt-2 space-y-2">
                        {amendments.length === 0 ? (
                          <p className="text-xs text-hospital-textSubtle">
                            {enc.amendment_reason || "Encounter amended."}
                          </p>
                        ) : (
                          amendments.map((am) => (
                            <div
                              key={am.id}
                              className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200 text-xs"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-amber-900">{am.action}</span>
                                <span className="text-[11px] text-amber-800">
                                  {formatDate(am.created_at)}
                                </span>
                              </div>
                              <p className="mt-0.5 text-amber-900">{am.reason}</p>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
