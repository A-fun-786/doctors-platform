"use client";

import React from "react";
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Droplets,
  History,
  Phone,
  ShieldAlert,
  Stethoscope,
  User,
} from "lucide-react";
import Badge from "@/components/ui/Badge";
import {
  EncounterPatientContext,
  EncounterStatus,
  EncounterVisitType,
} from "@/lib/emrEncountersApi";

export interface AllergySafetyBannerProps {
  patient: EncounterPatientContext;
  encounterStatus: EncounterStatus | string;
  visitType: EncounterVisitType | string;
  visitDate: string;
  attendingDoctorName?: string | null;
  canViewPastVisits?: boolean;
  onOpenPastVisitsDrawer?: () => void;
}

function getStatusBadgeVariant(
  status?: string
): "default" | "warning" | "danger" | "purple" | "outline" {
  switch (status?.toUpperCase()) {
    case "LOCKED":
      return "default";
    case "AMENDED":
      return "purple";
    case "VOIDED":
      return "danger";
    case "DRAFT":
    default:
      return "warning";
  }
}

export default function AllergySafetyBanner({
  patient,
  encounterStatus,
  visitType,
  visitDate,
  attendingDoctorName,
  canViewPastVisits = false,
  onOpenPastVisitsDrawer,
}: AllergySafetyBannerProps) {
  const normalizedAllergyStatus = patient.allergies_status?.toUpperCase() || "UNASSESSED";
  const allergies = Array.isArray(patient.allergies) ? patient.allergies : [];
  const chronicConditions = Array.isArray(patient.chronic_conditions)
    ? patient.chronic_conditions
    : [];

  const isRecorded =
    normalizedAllergyStatus === "RECORDED" || allergies.length > 0;
  const isNkda = !isRecorded && normalizedAllergyStatus === "NKDA";

  const demographicParts: string[] = [];
  if (patient.age_years !== null && patient.age_years !== undefined) {
    demographicParts.push(`${patient.age_years} yrs`);
  }
  if (patient.gender) {
    demographicParts.push(patient.gender);
  }

  return (
    <section
      aria-label="Patient header and allergy safety banner"
      className="sticky top-0 z-20 rounded-2xl border border-hospital-border bg-hospital-card shadow-xs overflow-hidden"
    >
      {/* Patient Demographic Header */}
      <div className="px-4 py-3 sm:px-5 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100">
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-brand-50 border border-brand-200 text-brand-700 flex items-center justify-center shrink-0">
            <User className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-sm sm:text-base font-bold text-hospital-textMain truncate">
                {patient.full_name}
              </h1>
              <Badge variant="outline" className="font-mono text-[11px] font-semibold">
                {patient.patient_code}
              </Badge>
              <Badge
                variant={getStatusBadgeVariant(encounterStatus)}
                className="text-[11px] uppercase font-bold"
              >
                {encounterStatus}
              </Badge>
              {patient.blood_group && (
                <Badge variant="danger" className="text-[11px] font-bold gap-1">
                  <Droplets className="w-3 h-3" aria-hidden="true" />
                  <span>{patient.blood_group}</span>
                </Badge>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-hospital-textMuted">
              {demographicParts.length > 0 && (
                <span>{demographicParts.join(" · ")}</span>
              )}
              {patient.phone && (
                <span className="inline-flex items-center gap-1">
                  <Phone className="w-3 h-3 text-hospital-textSubtle" aria-hidden="true" />
                  <span>{patient.phone}</span>
                </span>
              )}
              <span className="inline-flex items-center gap-1">
                <Calendar className="w-3 h-3 text-hospital-textSubtle" aria-hidden="true" />
                <span>
                  {visitDate} · {visitType === "WALK_IN" ? "Walk-in" : "Appointment"}
                </span>
              </span>
              {attendingDoctorName && (
                <span className="inline-flex items-center gap-1">
                  <Stethoscope className="w-3 h-3 text-brand-600" aria-hidden="true" />
                  <span>{attendingDoctorName}</span>
                </span>
              )}
            </div>
          </div>
        </div>

        {canViewPastVisits && onOpenPastVisitsDrawer && (
          <button
            type="button"
            onClick={onOpenPastVisitsDrawer}
            className="lg:hidden inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-brand-700 bg-brand-50 hover:bg-brand-100 border border-brand-200 rounded-xl transition-colors cursor-pointer shrink-0"
          >
            <History className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Past Visits</span>
          </button>
        )}
      </div>

      {/* Explicit Allergy Safety Bar (Never Silent) */}
      {isRecorded ? (
        <div
          role="alert"
          data-allergy-state="RECORDED"
          className="px-4 py-2.5 sm:px-5 bg-rose-50 border-b border-rose-200 flex flex-wrap items-center gap-2 text-xs text-rose-900"
        >
          <span className="inline-flex items-center gap-1.5 font-bold text-rose-700 shrink-0">
            <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Known Allergies:</span>
          </span>
          {allergies.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {allergies.map((item, idx) => (
                <span
                  key={`${item}-${idx}`}
                  className="inline-flex items-center px-2 py-0.5 rounded-md bg-white border border-rose-300 text-rose-800 font-semibold text-[11px]"
                >
                  {item}
                </span>
              ))}
            </div>
          ) : (
            <span className="font-semibold text-rose-800">
              Recorded in chart (review history)
            </span>
          )}
        </div>
      ) : isNkda ? (
        <div
          data-allergy-state="NKDA"
          className="px-4 py-2 sm:px-5 bg-brand-50/70 border-b border-brand-100 flex items-center gap-2 text-xs text-brand-800"
        >
          <CheckCircle2 className="w-4 h-4 text-brand-700 shrink-0" aria-hidden="true" />
          <span className="font-semibold">No Known Drug Allergies (NKDA)</span>
        </div>
      ) : (
        <div
          role="status"
          data-allergy-state="UNASSESSED"
          className="px-4 py-2.5 sm:px-5 bg-amber-50 border-b border-amber-200 flex items-center gap-2 text-xs text-amber-900"
        >
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
          <span className="font-bold">Allergies Not Assessed</span>
          <span className="text-amber-800 hidden sm:inline">
            — Confirm allergy status with the patient before prescribing.
          </span>
        </div>
      )}

      {/* Chronic Conditions Strip (if any) */}
      {chronicConditions.length > 0 && (
        <div className="px-4 py-2 sm:px-5 bg-hospital-surface flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="font-semibold text-hospital-textMuted mr-1">
            Chronic Conditions:
          </span>
          {chronicConditions.map((cond, idx) => (
            <Badge key={`${cond}-${idx}`} variant="outline" className="text-[11px]">
              {cond}
            </Badge>
          ))}
        </div>
      )}
    </section>
  );
}
