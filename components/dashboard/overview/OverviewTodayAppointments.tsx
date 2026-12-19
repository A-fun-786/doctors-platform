"use client";

import React from "react";
import { Calendar, CalendarDays, Clock, Loader2 } from "lucide-react";
import type { AppointmentEntry } from "@/lib/api";
import { Card } from "@/components/ui/Card";
import { AdaptiveDataView } from "@/components/layout";
import type { DashboardTabId } from "../DashboardShell";
import { buildSessionWindowLabel, formatSlotWindow12Hour } from "./overviewTypes";

interface OverviewTodayAppointmentsProps {
  loading: boolean;
  todayStr: string;
  todayAppointments: AppointmentEntry[];
  isStaffDoctor: boolean;
  isNonDoctorStaff: boolean;
  onNavigateTab: (tab: DashboardTabId) => void;
}

const STATUS_PILL: Record<string, { label: string; className: string; dotClass: string }> = {
  BOOKED: {
    label: "Confirmed",
    className: "bg-brand-50 text-brand-700 border-brand-200",
    dotClass: "bg-brand-500",
  },
  COMPLETED: {
    label: "Completed",
    className: "bg-hospital-surface text-hospital-textMain border-hospital-border",
    dotClass: "bg-brand-700",
  },
  CANCELLED: {
    label: "Cancelled",
    className: "bg-rose-50 text-rose-700 border-rose-200",
    dotClass: "bg-rose-500",
  },
};

function AppointmentStatusPill({ status }: { status: string }) {
  const config = STATUS_PILL[status] ?? {
    label: status.charAt(0) + status.slice(1).toLowerCase(),
    className: "bg-amber-50 text-amber-700 border-amber-200",
    dotClass: "bg-amber-500",
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-semibold whitespace-nowrap ${config.className}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${config.dotClass}`} aria-hidden="true" />
      {config.label}
    </span>
  );
}

export default function OverviewTodayAppointments({
  loading,
  todayStr,
  todayAppointments,
  isStaffDoctor,
  isNonDoctorStaff,
  onNavigateTab,
}: OverviewTodayAppointmentsProps) {
  const sessionLabel = buildSessionWindowLabel(todayAppointments) ?? todayStr;
  const thirdColumnLabel = isStaffDoctor ? "Contact" : "Doctor";

  return (
    <section aria-label="Today's Appointments" className="space-y-3">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base sm:text-lg font-display font-bold text-hospital-textMain">
            {isStaffDoctor ? "My Today's Appointments" : "Today's Appointments"}
          </h2>
          <p className="text-[11px] text-hospital-textMuted mt-0.5 tabular-nums">{sessionLabel}</p>
        </div>
        <button
          type="button"
          onClick={() => onNavigateTab("appointment")}
          className="inline-flex items-center px-3.5 py-2 rounded-xl border border-brand-300 bg-white hover:bg-brand-50 text-[11px] font-semibold text-brand-700 transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        >
          <span className="sm:hidden">{isNonDoctorStaff ? "Manage" : "View All"}</span>
          <span className="hidden sm:inline">
            {isNonDoctorStaff ? "Manage Appointments" : "View All Appointments"}
          </span>
        </button>
      </div>

      {loading ? (
        <Card className="rounded-xl border-hospital-border bg-hospital-card shadow-2xs py-8 flex items-center justify-center text-hospital-textMuted text-xs gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-brand-600" />
          <span>Loading appointments...</span>
        </Card>
      ) : todayAppointments.length === 0 ? (
        <Card className="rounded-xl border-hospital-border bg-hospital-card shadow-2xs text-center py-8 sm:py-10 px-4 flex flex-col items-center">
          <div className="w-12 h-12 rounded-2xl bg-slate-100 text-hospital-textMuted flex items-center justify-center mb-3">
            <CalendarDays className="w-6 h-6" aria-hidden="true" />
          </div>
          <p className="text-sm font-bold text-hospital-textMain">
            {isStaffDoctor
              ? "No appointments assigned to you for today"
              : "No appointments scheduled for today"}
          </p>
          <p className="text-xs text-hospital-textMuted max-w-xs leading-relaxed mt-1">
            {isStaffDoctor
              ? "Consultations assigned to you by reception or booked with you will appear here."
              : isNonDoctorStaff
                ? "When patients book consultations or reception schedules a visit, they appear here."
                : "When patients book consultations on your public page, they appear here."}
          </p>
          <div className="mt-4">
            <button
              type="button"
              onClick={() => onNavigateTab("appointment")}
              className="inline-flex items-center gap-2 px-4 py-2 bg-white hover:bg-brand-50 text-brand-700 border border-brand-600/40 hover:border-brand-700 text-xs font-semibold rounded-xl transition-colors cursor-pointer"
            >
              <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isNonDoctorStaff ? "Open Appointments" : "View Full Calendar"}</span>
            </button>
          </div>
        </Card>
      ) : (
        <AdaptiveDataView<AppointmentEntry>
          data={todayAppointments}
          mobileListClassName="md:hidden grid grid-cols-1 sm:grid-cols-2 gap-3"
          renderDesktopTable={() => (
              <table className="w-full table-fixed text-left text-xs" aria-label="Today's Appointments">
                <thead className="bg-hospital-surface text-hospital-textMuted border-b border-hospital-border">
                  <tr>
                    <th className="w-[26%] py-3 px-4 font-semibold">Time Slot</th>
                    <th className="w-[30%] py-3 px-4 font-semibold">Patient</th>
                    <th className="w-[22%] py-3 px-4 font-semibold">{thirdColumnLabel}</th>
                    <th className="w-[22%] py-3 px-4 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hospital-border">
                  {todayAppointments.map((appt) => {
                    const thirdValue = isStaffDoctor
                      ? appt.patient_contact || "—"
                      : appt.staff_name || appt.doctor_name || "Assigned Doctor";
                    return (
                      <tr key={appt.id} className="hover:bg-hospital-surface/60 transition-colors">
                        <td className="py-3.5 px-4 font-mono text-[11px] text-hospital-textMain whitespace-nowrap tabular-nums">
                          {formatSlotWindow12Hour(appt.start_time, appt.end_time)}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex flex-col min-w-0">
                            <span className="text-xs text-hospital-textMain truncate">
                              {appt.patient_name}
                            </span>
                            <span className="text-[10px] text-hospital-textMuted truncate">
                              {appt.reason || "General Consultation"}
                            </span>
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-hospital-textMuted truncate">{thirdValue}</td>
                        <td className="py-3.5 px-4">
                          <AppointmentStatusPill status={appt.status} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
          )}
          renderMobileCard={(appt) => {
            const practitionerName = appt.staff_name || appt.doctor_name || "Assigned Doctor";
            return (
              <div className="bg-hospital-card rounded-2xl p-4 border border-hospital-border shadow-2xs space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-hospital-textMain truncate">
                      {appt.patient_name}
                    </p>
                    <p className="text-xs font-mono text-hospital-textMuted flex items-center gap-1.5 mt-0.5 tabular-nums">
                      <Clock className="w-3.5 h-3.5 text-brand-600 shrink-0" aria-hidden="true" />
                      <span>{formatSlotWindow12Hour(appt.start_time, appt.end_time)}</span>
                    </p>
                  </div>
                  <AppointmentStatusPill status={appt.status} />
                </div>

                <p className="text-xs text-hospital-textMuted leading-relaxed">
                  {!isStaffDoctor ? `${practitionerName} • ` : ""}
                  {appt.reason || "General Consultation"}
                  {appt.patient_contact ? ` • ${appt.patient_contact}` : ""}
                </p>

                <div className="pt-2.5 border-t border-hospital-border flex items-center justify-end">
                  <button
                    type="button"
                    onClick={() => onNavigateTab("appointment")}
                    className="inline-flex items-center justify-center min-h-[36px] px-3.5 py-1.5 rounded-xl bg-brand-50 hover:bg-brand-100 text-brand-700 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    View Details
                  </button>
                </div>
              </div>
            );
          }}
        />
      )}
    </section>
  );
}
