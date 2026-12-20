"use client";

import React from "react";
import {
  CalendarOff,
  ChevronDown,
  ChevronUp,
  Stethoscope,
  UserCheck,
  Users,
} from "lucide-react";
import { StaffFilterCounts, StaffQuickFilter } from "@/lib/staffUtils";
import MobileCarousel from "@/components/landing/MobileCarousel";

interface StaffSummarySectionProps {
  filterCounts: StaffFilterCounts;
  quickFilter: StaffQuickFilter;
  onQuickFilterChange: (filter: StaffQuickFilter) => void;
  isExpanded: boolean;
  onToggleExpanded: () => void;
}

/** Collapsible Staff Summary KPI strip with mobile horizontal carousel and tablet/desktop grids. */
export default function StaffSummarySection({
  filterCounts,
  quickFilter,
  onQuickFilterChange,
  isExpanded,
  onToggleExpanded,
}: StaffSummarySectionProps) {
  const offDutyCount = Math.max(0, filterCounts.all - filterCounts.active);

  const summaryItems = [
    {
      id: "all" as StaffQuickFilter,
      label: "Members",
      value: filterCounts.all,
      subtitle: "Total",
      subtitleClass: "text-hospital-textSubtle",
      icon: <Users className="w-4 h-4" aria-hidden="true" />,
      iconBgClass: "bg-hospital-surface text-hospital-textMuted",
      activeClass: "border-brand-300 bg-brand-50/40 ring-1 ring-brand-200",
    },
    {
      id: "doctors" as StaffQuickFilter,
      label: "Doctors",
      value: filterCounts.doctors,
      subtitle: "Care team",
      subtitleClass: "text-brand-700 font-semibold",
      icon: <Stethoscope className="w-4 h-4" aria-hidden="true" />,
      iconBgClass: "bg-brand-50 text-brand-700",
      activeClass: "border-brand-300 bg-brand-50/40 ring-1 ring-brand-200",
    },
    {
      id: "active" as StaffQuickFilter,
      label: "On Duty",
      value: filterCounts.active,
      subtitle: "Active",
      subtitleClass: "text-brand-700 font-semibold",
      icon: <UserCheck className="w-4 h-4" aria-hidden="true" />,
      iconBgClass: "bg-brand-50 text-brand-700",
      activeClass: "border-brand-300 bg-brand-50/40 ring-1 ring-brand-200",
    },
    {
      id: "off_duty" as StaffQuickFilter,
      label: "Off Duty",
      value: offDutyCount,
      subtitle: "On leave",
      subtitleClass: "text-hospital-textSubtle",
      icon: <CalendarOff className="w-4 h-4" aria-hidden="true" />,
      iconBgClass: "bg-amber-50 text-amber-700",
      activeClass: "border-amber-200 bg-amber-50/50 ring-1 ring-amber-200",
    },
  ];

  return (
    <section
      aria-label="Staff Summary"
      className="bg-hospital-card border border-hospital-border rounded-2xl shadow-2xs overflow-hidden"
    >
      <button
        type="button"
        onClick={onToggleExpanded}
        aria-expanded={isExpanded}
        className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-hospital-surface/50 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2">
          <span className="w-1 h-4 rounded-full bg-brand-700" aria-hidden="true" />
          <span className="text-[11px] font-bold uppercase tracking-wider text-hospital-textMuted">
            Staff Summary
          </span>
        </div>
        {isExpanded ? (
          <ChevronUp className="w-4 h-4 text-hospital-textSubtle" aria-hidden="true" />
        ) : (
          <ChevronDown className="w-4 h-4 text-hospital-textSubtle" aria-hidden="true" />
        )}
      </button>

      {isExpanded && (
        <div className="px-3 pb-3 pt-2.5 md:px-4 md:pb-4 border-t border-hospital-border/70">
          {/* Mobile Portrait & Mobile Landscape Horizontal Snap Carousel */}
          <div className="staff-summary-carousel md:hidden">
            <MobileCarousel
              itemCount={summaryItems.length}
              ariaLabel="Staff summary metrics"
              dotsAriaLabel="Summary card indicators"
              itemLabelPrefix="Show summary card"
              snapAlign="start"
              trackClassName="flex gap-2.5 overflow-x-auto snap-x snap-mandatory no-scrollbar pb-1"
            >
              {summaryItems.map((item) => {
                const isActive = quickFilter !== "all" && quickFilter === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() =>
                      onQuickFilterChange(quickFilter === item.id ? "all" : item.id)
                    }
                    className={`snap-start shrink-0 w-[160px] rounded-xl border p-2.5 flex flex-col gap-1.5 text-left transition-all cursor-pointer ${
                      isActive
                        ? item.activeClass
                        : "bg-hospital-surface/60 border-hospital-border hover:bg-hospital-surface"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-hospital-textMuted truncate">
                        {item.label}
                      </span>
                      <span
                        className={`w-6 h-6 rounded-md inline-flex items-center justify-center shrink-0 ${item.iconBgClass}`}
                      >
                        {item.icon}
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between gap-1">
                      <span className="font-display text-xl font-bold text-hospital-textMain tabular-nums leading-none">
                        {item.value}
                      </span>
                      <span className={`text-[11px] ${item.subtitleClass}`}>
                        {item.subtitle}
                      </span>
                    </div>
                  </button>
                );
              })}
            </MobileCarousel>
          </div>

          {/* Tablet Portrait (2x2) & Tablet Landscape / Desktop (4-col) Grid */}
          <div className="staff-summary-grid hidden md:grid md:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {summaryItems.map((item) => {
              const isActive = quickFilter !== "all" && quickFilter === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() =>
                    onQuickFilterChange(quickFilter === item.id ? "all" : item.id)
                  }
                  className={`rounded-xl border p-3 flex flex-col justify-between gap-2 text-left transition-all cursor-pointer ${
                    isActive
                      ? item.activeClass
                      : "bg-hospital-surface/60 border-hospital-border hover:bg-hospital-surface"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-hospital-textMuted truncate">
                      {item.label}
                    </span>
                    <span
                      className={`w-7 h-7 lg:w-8 lg:h-8 rounded-lg inline-flex items-center justify-center shrink-0 ${item.iconBgClass}`}
                    >
                      {item.icon}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-display text-2xl font-bold text-hospital-textMain tabular-nums leading-none">
                      {item.value}
                    </span>
                    <span className={`text-[11px] ${item.subtitleClass}`}>
                      {item.subtitle}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
