"use client";

import React from "react";
import { KeyRound, SearchX, User } from "lucide-react";
import type { StaffMember } from "@/lib/api";

const EMPLOYMENT_LABELS: Record<string, string> = {
  full_time: "Full Day",
  part_time: "Part Time",
  contract: "Contract",
  shift: "Shift",
};

interface DutyStatusButtonProps {
  member: StaffMember;
  toggling: boolean;
  offLabel: string;
  onToggle: (member: StaffMember) => void;
}

function DutyStatusButton({
  member,
  toggling,
  offLabel,
  onToggle,
}: DutyStatusButtonProps) {
  const isOnDuty = member.status === "active";
  const isTerminated = member.status === "terminated";
  return (
    <button
      type="button"
      disabled={toggling || isTerminated}
      onClick={() => onToggle(member)}
      title={isTerminated ? "Terminated staff cannot be toggled on duty" : undefined}
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border shrink-0 transition-colors disabled:opacity-50 ${
        isOnDuty
          ? "bg-brand-50 text-brand-700 border-brand-200"
          : "bg-slate-100 text-hospital-textMuted border-hospital-border"
      }`}
    >
      <span
        className={`w-1.5 h-1.5 rounded-full ${
          isOnDuty ? "bg-brand-500" : "bg-rose-500"
        }`}
      />
      <span>{isOnDuty ? "On Duty" : isTerminated ? "Terminated" : offLabel}</span>
    </button>
  );
}

interface StaffDirectoryCardProps {
  staffList: StaffMember[];
  loading: boolean;
  togglingId: string | null;
  onToggleDuty: (member: StaffMember) => void;
  onEditClick: (member: StaffMember) => void;
  onClearFilters: () => void;
}

export default function StaffDirectoryCard({
  staffList,
  loading,
  togglingId,
  onToggleDuty,
  onEditClick,
  onClearFilters,
}: StaffDirectoryCardProps) {
  const formatShift = (empType: string) =>
    EMPLOYMENT_LABELS[empType] || empType || "Full Day";

  return (
    <section className="flex-1 min-h-0 flex flex-col bg-white rounded-2xl border border-hospital-border shadow-2xs overflow-hidden">
      <div className="shrink-0 px-4 py-3 border-b border-hospital-border flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-hospital-textMuted">
          <span className="w-1 h-4 rounded-full bg-brand-600" aria-hidden="true" />
          <span>Staff Directory</span>
        </span>
        <span className="text-xs text-hospital-textSubtle font-medium">
          {staffList.length} {staffList.length === 1 ? "result" : "results"}
        </span>
      </div>

      {loading ? (
        <div className="p-8 text-center text-sm text-hospital-textMuted">
          Loading staff directory...
        </div>
      ) : staffList.length === 0 ? (
        <div className="py-12 px-6 text-center space-y-2">
          <SearchX className="w-8 h-8 text-hospital-textSubtle mx-auto" />
          <div className="text-base font-bold text-hospital-textMain">
            No staff members match your filters
          </div>
          <p className="text-xs text-hospital-textMuted">
            Try clearing your search or switching back to all members.
          </p>
          <button
            type="button"
            onClick={onClearFilters}
            className="mt-2 px-3.5 py-2 rounded-xl border border-hospital-border bg-white hover:bg-brand-50 hover:text-brand-700 text-xs font-semibold transition-colors"
          >
            Clear Filters
          </button>
        </div>
      ) : (
        <>
          {/* Desktop & Tablet Table (>= md) */}
          <div className="hidden md:block flex-1 min-h-0 overflow-y-auto overscroll-contain overflow-x-hidden">
            <table className="w-full md:table-fixed lg:table-auto border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs">
                <tr className="border-b border-hospital-border text-[11px] font-medium uppercase tracking-wider text-hospital-textSubtle">
                  <th className="py-2.5 pl-4 pr-2 md:w-[38%] lg:w-auto">Staff Member</th>
                  <th className="py-2.5 px-2 md:w-[26%] lg:w-auto">Role &amp; Shift</th>
                  <th className="py-2.5 px-2 md:w-[21%] lg:w-auto">Duty Status</th>
                  <th className="py-2.5 pl-2 pr-4 text-right md:w-[15%] lg:w-auto">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hospital-border">
                {staffList.map((member) => {
                  const subtitle =
                    member.speciality?.trim() || member.department || member.role;
                  const contactText =
                    member.email || member.username || member.phone || "—";

                  return (
                    <tr
                      key={member.id}
                      className="hover:bg-slate-50/70 transition-colors"
                    >
                      <td className="py-3.5 pl-4 pr-2 align-middle">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-10 h-10 rounded-full bg-brand-100 text-brand-800 border border-hospital-border flex items-center justify-center shrink-0">
                            <User className="w-5 h-5" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-hospital-textMain truncate">
                              {member.full_name}
                            </div>
                            <div className="text-xs text-hospital-textMuted truncate">
                              {subtitle}
                            </div>
                            <div className="text-[11px] font-mono text-hospital-textSubtle truncate">
                              {contactText}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-2 align-middle">
                        <div className="flex flex-col items-start gap-1">
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-brand-50 text-brand-700 border border-brand-200">
                            <span>{member.role}</span>
                            {member.can_login && (
                              <KeyRound
                                className="w-3 h-3 text-brand-600"
                                aria-label="Has login access"
                              />
                            )}
                          </span>
                          <span className="text-xs text-hospital-textMuted">
                            {formatShift(member.employment_type)}
                          </span>
                        </div>
                      </td>

                      <td className="py-3.5 px-2 align-middle">
                        <DutyStatusButton
                          member={member}
                          toggling={togglingId === member.id}
                          offLabel="Off Duty"
                          onToggle={onToggleDuty}
                        />
                      </td>

                      <td className="py-3.5 pl-2 pr-4 align-middle text-right">
                        <button
                          type="button"
                          onClick={() => onEditClick(member)}
                          className="px-3 py-1.5 rounded-xl border border-hospital-border bg-white hover:bg-brand-50 hover:text-brand-700 text-xs font-semibold transition-colors"
                        >
                          Edit
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Stacked Cards (< md) */}
          <div className="md:hidden flex-1 min-h-0 overflow-y-auto overscroll-contain p-2 pb-20 space-y-1.5">
            {staffList.map((member) => {
              const subtitle =
                member.speciality?.trim() || member.department || member.role;
              return (
                <div
                  key={member.id}
                  className="bg-hospital-surface border border-hospital-border rounded-2xl p-3 flex flex-col gap-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-10 h-10 rounded-full bg-brand-100 text-brand-800 border border-hospital-border flex items-center justify-center shrink-0">
                        <User className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-hospital-textMain truncate">
                          {member.full_name}
                        </div>
                        <div className="text-xs text-hospital-textMuted truncate">
                          {subtitle}
                        </div>
                      </div>
                    </div>

                    <DutyStatusButton
                      member={member}
                      toggling={togglingId === member.id}
                      offLabel="Off"
                      onToggle={onToggleDuty}
                    />
                  </div>

                  <div className="pt-2.5 border-t border-hospital-border flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-brand-50 text-brand-700 border border-brand-200 shrink-0">
                        <span>{member.role}</span>
                        {member.can_login && <KeyRound className="w-3 h-3 text-brand-600" />}
                      </span>
                      <span className="text-xs text-hospital-textMuted truncate">
                        {formatShift(member.employment_type)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onEditClick(member)}
                      className="h-9 px-3.5 rounded-xl border border-hospital-border bg-white hover:bg-brand-50 hover:text-brand-700 text-xs font-semibold shrink-0 transition-colors"
                    >
                      Edit
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
