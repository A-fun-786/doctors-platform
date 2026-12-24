"use client";

import React from "react";
import { ChevronRight, Plus, SearchX, Users } from "lucide-react";
import type { PatientSummary } from "@/lib/api";
import Badge from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { computePatientAge, getAllergyBannerTone } from "./patientUtils";

export interface PatientsTableProps {
  patients: PatientSummary[];
  loading?: boolean;
  hasActiveFilters: boolean;
  onOpenChart: (patientId: string) => void;
  onClearFilters: () => void;
  onOpenNewPatient: () => void;
}

function formatLastVisit(dateStr: string | null | undefined, totalVisits: number): {
  primary: string;
  secondary: string;
} {
  if (!dateStr) {
    return {
      primary: "No visits yet",
      secondary: totalVisits > 0 ? `${totalVisits} total` : "New record",
    };
  }
  const parsed = new Date(`${dateStr}T00:00:00`);
  const formatted = Number.isNaN(parsed.getTime())
    ? dateStr
    : parsed.toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
      });
  return {
    primary: formatted,
    secondary: `${totalVisits} ${totalVisits === 1 ? "visit" : "visits"}`,
  };
}

function formatAgeGender(patient: PatientSummary): string {
  const age = computePatientAge(patient);
  const parts = [age !== null ? `${age}y` : null, patient.gender || null].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : "—";
}

export default function PatientsTable({
  patients,
  loading = false,
  hasActiveFilters,
  onOpenChart,
  onClearFilters,
  onOpenNewPatient,
}: PatientsTableProps) {
  if (loading && patients.length === 0) {
    return (
      <Card className="p-5 bg-hospital-card border-hospital-border space-y-3">
        {[1, 2, 3, 4, 5].map((row) => (
          <div
            key={row}
            className="h-12 rounded-xl bg-slate-100 animate-pulse"
            aria-hidden="true"
          />
        ))}
        <p className="text-center text-xs text-hospital-textSubtle">
          Loading clinic patients...
        </p>
      </Card>
    );
  }

  if (patients.length === 0) {
    if (hasActiveFilters) {
      return (
        <Card className="p-8 text-center bg-hospital-card border-hospital-border">
          <div className="mx-auto w-11 h-11 rounded-2xl bg-slate-100 text-hospital-textMuted flex items-center justify-center mb-3">
            <SearchX className="w-5 h-5" aria-hidden="true" />
          </div>
          <h3 className="text-sm font-bold text-hospital-textMain">
            No matching patients
          </h3>
          <p className="mt-1 text-xs text-hospital-textSubtle max-w-sm mx-auto">
            Try clearing your search query or switching back to all active patients.
          </p>
          <div className="mt-4 flex justify-center">
            <button
              type="button"
              onClick={onClearFilters}
              className="px-4 py-2 rounded-xl border border-hospital-borderDark bg-hospital-card text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface transition-colors cursor-pointer"
            >
              Clear Filters
            </button>
          </div>
        </Card>
      );
    }

    return (
      <Card className="p-8 text-center bg-hospital-card border-hospital-border">
        <div className="mx-auto w-11 h-11 rounded-2xl bg-brand-50 text-brand-700 border border-brand-100 flex items-center justify-center mb-3">
          <Users className="w-5 h-5" aria-hidden="true" />
        </div>
        <h3 className="text-sm font-bold text-hospital-textMain">
          No patients registered yet
        </h3>
        <p className="mt-1 text-xs text-hospital-textSubtle max-w-sm mx-auto">
          Register your first patient to start tracking clinical charts, vitals, and prescriptions.
        </p>
        <div className="mt-4 flex justify-center">
          <button
            type="button"
            onClick={onOpenNewPatient}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Register Patient</span>
          </button>
        </div>
      </Card>
    );
  }

  return (
    <Card className="bg-hospital-card border-hospital-border overflow-hidden">
      <div className="w-full overflow-x-hidden">
        <table className="table-fixed w-full border-collapse text-left">
          <colgroup>
            <col className="w-[11%]" />
            <col className="w-[28%]" />
            <col className="w-[16%]" />
            <col className="w-[12%]" />
            <col className="w-[15%]" />
            <col className="w-[18%]" />
          </colgroup>
          <thead>
            <tr className="border-b border-hospital-border bg-hospital-surface">
              <th className="w-[11%] px-3 py-3 text-[11px] font-bold uppercase tracking-wider text-hospital-textSubtle truncate">
                Patient ID
              </th>
              <th className="w-[28%] px-3 py-3 text-[11px] font-bold uppercase tracking-wider text-hospital-textSubtle truncate">
                Patient Name &amp; Alerts
              </th>
              <th className="w-[16%] px-3 py-3 text-[11px] font-bold uppercase tracking-wider text-hospital-textSubtle truncate">
                Phone
              </th>
              <th className="w-[12%] px-3 py-3 text-[11px] font-bold uppercase tracking-wider text-hospital-textSubtle truncate">
                Age / Gender
              </th>
              <th className="w-[15%] px-3 py-3 text-[11px] font-bold uppercase tracking-wider text-hospital-textSubtle truncate">
                Last Visit
              </th>
              <th className="w-[18%] px-3 py-3 text-[11px] font-bold uppercase tracking-wider text-hospital-textSubtle text-right truncate">
                Actions
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-hospital-border">
            {patients.map((patient) => {
              const allergyMeta = getAllergyBannerTone(
                patient.allergies_status,
                patient.allergies
              );
              const allergyVariant =
                allergyMeta.tone === "danger"
                  ? "danger"
                  : allergyMeta.tone === "warning"
                  ? "warning"
                  : "default";
              const visitInfo = formatLastVisit(
                patient.last_visit_date,
                patient.total_visits
              );

              return (
                <tr
                  key={patient.id}
                  className={`transition-colors hover:bg-hospital-surface/70 ${
                    patient.is_active ? "" : "opacity-75 bg-slate-50/60"
                  }`}
                >
                  <td className="px-3 py-3 align-middle">
                    <span className="inline-block max-w-full truncate font-mono text-xs font-bold text-brand-800 bg-brand-50 border border-brand-200 rounded-md px-2 py-0.5">
                      {patient.patient_code}
                    </span>
                  </td>
                  <td className="px-3 py-3 align-middle min-w-0">
                    <button
                      type="button"
                      onClick={() => onOpenChart(patient.id)}
                      className="text-left max-w-full block text-xs sm:text-sm font-bold text-hospital-textMain hover:text-brand-700 truncate transition-colors cursor-pointer"
                      title={patient.full_name}
                    >
                      {patient.full_name}
                    </button>
                    <div className="mt-1 flex items-center gap-1 flex-wrap">
                      <Badge variant={allergyVariant} className="truncate max-w-full">
                        {allergyMeta.shortLabel}
                      </Badge>
                      {patient.has_open_draft && (
                        <Badge variant="warning">Open Draft</Badge>
                      )}
                      {!patient.is_active && (
                        <Badge variant="outline">Inactive</Badge>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-3 align-middle">
                    <span
                      className="block text-xs font-medium text-hospital-textMuted truncate tabular-nums"
                      title={patient.phone}
                    >
                      {patient.phone}
                    </span>
                  </td>
                  <td className="px-3 py-3 align-middle">
                    <span
                      className="block text-xs text-hospital-textMuted truncate"
                      title={formatAgeGender(patient)}
                    >
                      {formatAgeGender(patient)}
                    </span>
                  </td>
                  <td className="px-3 py-3 align-middle min-w-0">
                    <p className="text-xs font-medium text-hospital-textMain truncate">
                      {visitInfo.primary}
                    </p>
                    <p className="text-[11px] text-hospital-textSubtle truncate">
                      {visitInfo.secondary}
                    </p>
                  </td>
                  <td className="px-3 py-3 align-middle text-right">
                    <button
                      type="button"
                      onClick={() => onOpenChart(patient.id)}
                      className="inline-flex items-center justify-center gap-1 max-w-full px-2.5 py-1.5 rounded-lg border border-brand-200 bg-brand-50 text-brand-800 hover:bg-brand-100 text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <span className="truncate">Open Chart</span>
                      <ChevronRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
