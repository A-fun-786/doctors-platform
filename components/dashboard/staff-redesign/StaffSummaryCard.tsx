"use client";

import React from "react";
import { ShieldCheck, Stethoscope, Users } from "lucide-react";

interface StaffSummaryCardProps {
  totalMembers: number;
  doctorCount: number;
  onDutyCount: number;
}

export default function StaffSummaryCard({
  totalMembers,
  doctorCount,
  onDutyCount,
}: StaffSummaryCardProps) {
  const kpis = [
    {
      id: "members",
      label: "Members",
      value: totalMembers,
      unitDesktop: "total",
      unitMobile: "total",
      Icon: Users,
      iconClass: "bg-slate-100 text-hospital-textMuted",
      unitHighlight: false,
    },
    {
      id: "doctors",
      label: "Doctors",
      value: doctorCount,
      unitDesktop: "care team",
      unitMobile: "team",
      Icon: Stethoscope,
      iconClass: "bg-brand-50 text-brand-600",
      unitHighlight: false,
    },
    {
      id: "on-duty",
      label: "On Duty",
      value: onDutyCount,
      unitDesktop: "active shifts",
      unitMobile: "active",
      Icon: ShieldCheck,
      iconClass: "bg-brand-100 text-brand-800",
      unitHighlight: true,
    },
  ];

  return (
    <section
      aria-label="Staff summary"
      className="bg-white rounded-2xl border border-hospital-border shadow-2xs p-1.5 sm:p-2 grid grid-cols-3 gap-1.5 sm:gap-2"
    >
      {kpis.map((item) => {
        const Icon = item.Icon;
        return (
          <div
            key={item.id}
            className="rounded-lg sm:rounded-xl bg-hospital-surface border border-hospital-border px-2 py-1 sm:px-3 sm:py-1.5 flex items-center justify-between gap-1.5 min-w-0"
          >
            <div className="flex flex-col sm:flex-row sm:items-baseline sm:gap-2 min-w-0">
              <span className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-hospital-textSubtle truncate">
                {item.label}
              </span>
              <div className="flex items-baseline gap-1">
                <span className="text-base sm:text-lg font-bold text-hospital-textMain leading-none">
                  {item.value}
                </span>
                <span
                  className={`text-[10px] sm:text-xs truncate ${
                    item.unitHighlight
                      ? "text-brand-600 font-semibold"
                      : "text-hospital-textMuted"
                  }`}
                >
                  <span className="hidden md:inline">{item.unitDesktop}</span>
                  <span className="md:hidden">{item.unitMobile}</span>
                </span>
              </div>
            </div>
            <span
              className={`hidden sm:flex w-6 h-6 rounded-md items-center justify-center shrink-0 ${item.iconClass}`}
            >
              <Icon className="w-3.5 h-3.5" />
            </span>
          </div>
        );
      })}
    </section>
  );
}
