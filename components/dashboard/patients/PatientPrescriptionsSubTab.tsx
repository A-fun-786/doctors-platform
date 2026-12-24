"use client";

import React from "react";
import { Calendar, Pill, Stethoscope } from "lucide-react";
import type { TimelineEncounter, TimelinePrescription } from "@/lib/api";
import Badge from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";

export interface PatientPrescriptionsSubTabProps {
  encounters: TimelineEncounter[];
}

function formatDate(dateStr: string): string {
  const parsed = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export default function PatientPrescriptionsSubTab({
  encounters,
}: PatientPrescriptionsSubTabProps) {
  const rxEntries = encounters.filter(
    (enc): enc is TimelineEncounter & { prescription: TimelinePrescription } =>
      Boolean(enc.prescription)
  );

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-sm font-bold text-hospital-textMain">
          Prescriptions ({rxEntries.length})
        </h2>
        <p className="text-xs text-hospital-textSubtle">
          Medication history, dosage instructions, and prescribing clinician credentials.
        </p>
      </div>

      {rxEntries.length === 0 ? (
        <Card className="p-8 text-center bg-hospital-card border-hospital-border">
          <div className="mx-auto w-11 h-11 rounded-2xl bg-slate-100 text-hospital-textMuted flex items-center justify-center mb-3">
            <Pill className="w-5 h-5" aria-hidden="true" />
          </div>
          <h3 className="text-sm font-bold text-hospital-textMain">No prescriptions recorded</h3>
          <p className="mt-1 text-xs text-hospital-textSubtle max-w-sm mx-auto">
            Prescriptions issued during consultations will appear here for quick reference.
          </p>
        </Card>
      ) : (
        <div className="space-y-3">
          {rxEntries.map((enc) => {
            const rx = enc.prescription;
            const sortedItems = [...(rx.items || [])].sort(
              (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)
            );
            const doctorName =
              rx.prescribed_by_name || enc.attending_doctor_name || "Clinic Doctor";
            const isVoided = enc.status === "VOIDED" || Boolean(enc.voided_at);

            return (
              <Card
                key={rx.id}
                className={`p-4 sm:p-5 bg-hospital-card border-hospital-border ${
                  isVoided ? "border-rose-200 opacity-85" : ""
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-hospital-border">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 text-sm font-bold text-hospital-textMain">
                        <Calendar className="w-4 h-4 text-brand-600" aria-hidden="true" />
                        <span>{formatDate(enc.visit_date)}</span>
                      </span>
                      {isVoided ? (
                        <Badge variant="danger">VOIDED</Badge>
                      ) : (
                        <Badge variant="default">{enc.status}</Badge>
                      )}
                      {enc.diagnosis && (
                        <span className="text-xs font-medium text-hospital-textMuted">
                          · {enc.diagnosis}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-hospital-textSubtle">
                      <Stethoscope className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{doctorName}</span>
                      {rx.prescribed_by_qualification && (
                        <span>· {rx.prescribed_by_qualification}</span>
                      )}
                      {rx.prescribed_by_registration_no && (
                        <span className="font-mono text-[11px]">
                          (Reg: {rx.prescribed_by_registration_no})
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="text-xs font-semibold text-hospital-textMuted">
                    {sortedItems.length} {sortedItems.length === 1 ? "medicine" : "medicines"}
                  </span>
                </div>

                {rx.general_instructions && (
                  <div className="mt-3 p-2.5 rounded-xl bg-brand-50/70 border border-brand-200 text-xs text-brand-900">
                    <span className="font-semibold">Instructions: </span>
                    <span>{rx.general_instructions}</span>
                  </div>
                )}

                {sortedItems.length === 0 ? (
                  <p className="mt-3 text-xs text-hospital-textSubtle">
                    No medicines listed on this prescription.
                  </p>
                ) : (
                  <div className="mt-3 overflow-x-hidden rounded-xl border border-hospital-border">
                    <table className="table-fixed w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-hospital-surface border-b border-hospital-border text-[11px] font-semibold text-hospital-textSubtle uppercase tracking-wider">
                          <th className="py-2 px-3 w-[24%]">Medicine</th>
                          <th className="py-2 px-3 w-[14%]">Dosage</th>
                          <th className="py-2 px-3 w-[16%]">Frequency</th>
                          <th className="py-2 px-3 w-[16%]">Timing</th>
                          <th className="py-2 px-3 w-[14%]">Duration</th>
                          <th className="py-2 px-3 w-[16%]">Notes</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-hospital-border text-xs">
                        {sortedItems.map((item) => (
                          <tr key={item.id}>
                            <td className="py-2 px-3 font-semibold text-hospital-textMain truncate">
                              {item.medicine_name}
                            </td>
                            <td className="py-2 px-3 text-hospital-textMuted truncate">
                              {item.dosage || "—"}
                            </td>
                            <td className="py-2 px-3 text-hospital-textMuted truncate">
                              {item.frequency || "—"}
                            </td>
                            <td className="py-2 px-3 text-hospital-textMuted truncate">
                              {item.meal_timing || "—"}
                            </td>
                            <td className="py-2 px-3 text-hospital-textMuted truncate">
                              {item.duration || "—"}
                            </td>
                            <td className="py-2 px-3 text-hospital-textSubtle truncate">
                              {item.notes || "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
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
