"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  CalendarOff,
  Search,
  SlidersHorizontal,
  UserPlus,
  UserSearch,
  X,
} from "lucide-react";
import { ScheduleEntry, StaffMember } from "@/lib/api";
import { StaffFilterCounts, StaffQuickFilter } from "@/lib/staffUtils";
import { FloatingActionButton } from "@/components/ui/FloatingActionButton";
import StaffCalendarPopover from "./StaffCalendarPopover";
import StaffSummarySection from "./StaffSummarySection";
import StaffDirectoryViews from "./StaffDirectoryViews";

interface StaffDirectoryProps {
  staffList: StaffMember[];
  filteredStaff: StaffMember[];
  filterCounts: StaffFilterCounts;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  quickFilter: StaffQuickFilter;
  onQuickFilterChange: (filter: StaffQuickFilter) => void;
  onSelectStaff: (staff: StaffMember) => void;
  onEditStaff: (staff: StaffMember) => void;
  onToggleDutyStatus: (staff: StaffMember) => void;
  togglingStaffId?: string | null;
  canManageDuty?: boolean;
  onOpenAddStaff: () => void;
  selectedDate?: Date;
  onSelectDate?: (date: Date) => void;
  daySchedules?: ScheduleEntry[];
}

/** Unified responsive Staff Directory orchestrator implementing the 5-viewport Stitch Manage Staff design. */
export default function StaffDirectory({
  staffList,
  filteredStaff,
  filterCounts,
  searchQuery,
  onSearchChange,
  quickFilter,
  onQuickFilterChange,
  onSelectStaff,
  onEditStaff,
  onToggleDutyStatus,
  togglingStaffId = null,
  canManageDuty = true,
  onOpenAddStaff,
  selectedDate: controlledDate,
  onSelectDate: controlledOnSelectDate,
  daySchedules = [],
}: StaffDirectoryProps) {
  const [isSummaryExpanded, setIsSummaryExpanded] = useState(true);
  const [isFilterMenuOpen, setIsFilterMenuOpen] = useState(false);
  const [internalDate, setInternalDate] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  });
  const selectedDate = controlledDate ?? internalDate;
  const setSelectedDate = controlledOnSelectDate ?? setInternalDate;
  const filterMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isFilterMenuOpen) return;
    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (
        filterMenuRef.current &&
        !filterMenuRef.current.contains(event.target as Node)
      ) {
        setIsFilterMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsFilterMenuOpen(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isFilterMenuOpen]);

  const offDutyCount = Math.max(0, filterCounts.all - filterCounts.active);

  const filterOptions: { id: StaffQuickFilter; label: string; count: number }[] = [
    { id: "all", label: "All Members", count: filterCounts.all },
    { id: "doctors", label: "Doctors", count: filterCounts.doctors },
    { id: "active", label: "On Duty", count: filterCounts.active },
    { id: "off_duty", label: "Off Duty", count: offDutyCount },
  ];

  const activeFilterOption =
    filterOptions.find((opt) => opt.id === quickFilter) ?? filterOptions[0];

  const hasActiveFilters = Boolean(searchQuery.trim()) || quickFilter !== "all";
  const resultsLabel = `${filteredStaff.length} ${
    filteredStaff.length === 1 ? "result" : "results"
  }`;

  const clinicExclusions = daySchedules.filter(
    (s) => s.type === "HOLIDAY" || s.type === "LEAVE" || s.type === "BLOCKED"
  );
  const selectedDateLabel = selectedDate.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });

  return (
    <div className="space-y-4 pb-20 sm:pb-4">
      {/* Search, Inline Filter, Schedule Date & Add Staff Bar */}
      <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
        <div ref={filterMenuRef} className="relative flex-1 min-w-[180px]">
          <Search
            className="w-4 h-4 text-hospital-textSubtle absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search staff, role, or specialty..."
            aria-label="Search staff, role, or specialty"
            className="w-full h-11 pl-10 pr-20 rounded-xl bg-hospital-card border border-hospital-border shadow-2xs text-xs sm:text-sm text-hospital-textMain placeholder:text-hospital-textSubtle focus:outline-hidden focus:ring-2 focus:ring-brand-500 focus:border-brand-500"
          />
          <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange("")}
                aria-label="Clear search"
                className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-hospital-textSubtle hover:text-hospital-textMain hover:bg-hospital-surface cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsFilterMenuOpen((prev) => !prev)}
              aria-haspopup="listbox"
              aria-expanded={isFilterMenuOpen}
              aria-label={`Filter staff members (${activeFilterOption.label})`}
              className={`w-8 h-8 rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer ${
                quickFilter !== "all"
                  ? "bg-brand-50 text-brand-700"
                  : "text-hospital-textMuted hover:bg-hospital-surface hover:text-brand-700"
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
              <span className="sr-only">
                {activeFilterOption.label} ({activeFilterOption.count})
              </span>
            </button>
          </div>

          {isFilterMenuOpen && (
            <div
              role="listbox"
              aria-label="Filter staff members"
              className="absolute right-0 mt-1.5 w-48 rounded-xl bg-hospital-card border border-hospital-border shadow-xl py-1 z-30"
            >
              {filterOptions.map((opt) => {
                const isSelected = quickFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      onQuickFilterChange(opt.id);
                      setIsFilterMenuOpen(false);
                    }}
                    className={`w-full flex items-center justify-between px-3.5 py-2 text-left text-xs transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-brand-50 text-brand-700 font-semibold"
                        : "text-hospital-textMain hover:bg-hospital-surface font-medium"
                    }`}
                  >
                    <span>{opt.label}</span>
                    <span
                      className={`tabular-nums text-[11px] ${
                        isSelected ? "text-brand-700" : "text-hospital-textSubtle"
                      }`}
                    >
                      {opt.count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <StaffCalendarPopover
          selectedDate={selectedDate}
          onSelectDate={setSelectedDate}
        />

        <button
          type="button"
          onClick={onOpenAddStaff}
          className="hidden sm:inline-flex shrink-0 h-11 items-center gap-1.5 px-4 rounded-xl bg-brand-700 hover:bg-brand-800 active:scale-[0.99] text-white text-xs sm:text-sm font-semibold shadow-xs transition-all cursor-pointer"
        >
          <UserPlus className="w-4 h-4" aria-hidden="true" />
          <span>Add Staff</span>
        </button>
      </div>

      {/* Date-Scoped Clinic Schedule Notice (wired to StaffCalendarPopover selectedDate) */}
      {clinicExclusions.length > 0 && (
        <div
          role="status"
          className="px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center gap-2"
        >
          <CalendarOff className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
          <span>
            Schedule for <strong>{selectedDateLabel}</strong>:{" "}
            {clinicExclusions
              .map((entry) =>
                entry.reason
                  ? `${entry.type} (${entry.reason})`
                  : entry.type
              )
              .join(", ")}
          </span>
        </div>
      )}

      {/* Collapsible Staff Summary Card */}
      <StaffSummarySection
        filterCounts={filterCounts}
        quickFilter={quickFilter}
        onQuickFilterChange={onQuickFilterChange}
        isExpanded={isSummaryExpanded}
        onToggleExpanded={() => setIsSummaryExpanded((prev) => !prev)}
      />

      {/* Staff Directory Card */}
      <section
        aria-label="Staff Directory"
        className="bg-hospital-card border border-hospital-border rounded-2xl shadow-2xs overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-hospital-border flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="w-1 h-4 rounded-full bg-brand-700" aria-hidden="true" />
            <span className="text-[11px] font-bold uppercase tracking-wider text-hospital-textMuted">
              Staff Directory
            </span>
          </div>
          <span className="text-xs text-hospital-textSubtle tabular-nums">
            {resultsLabel}
          </span>
        </div>

        {filteredStaff.length === 0 ? (
          <div className="px-6 py-12 flex flex-col items-center justify-center text-center gap-2.5">
            <div className="w-12 h-12 rounded-full bg-hospital-surface text-hospital-textSubtle inline-flex items-center justify-center">
              <UserSearch className="w-6 h-6" aria-hidden="true" />
            </div>
            <div className="flex flex-col gap-1">
              <h2 className="font-display text-base font-bold text-hospital-textMain">
                {staffList.length === 0
                  ? "No staff members found"
                  : "No staff members match your filters"}
              </h2>
              <p className="text-xs text-hospital-textMuted max-w-[320px] leading-relaxed">
                {staffList.length === 0
                  ? "Register clinic doctors, nurses, or front-desk personnel to manage shifts and portal access."
                  : "Try clearing your search query or switching back to all members."}
              </p>
            </div>
            {staffList.length === 0 ? (
              <button
                type="button"
                onClick={onOpenAddStaff}
                className="mt-1 inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-brand-600/40 text-brand-700 bg-hospital-card hover:bg-brand-50 text-xs font-semibold transition-colors cursor-pointer"
              >
                <UserPlus className="w-4 h-4" aria-hidden="true" />
                <span>Register first staff member</span>
              </button>
            ) : (
              hasActiveFilters && (
                <button
                  type="button"
                  onClick={() => {
                    onSearchChange("");
                    onQuickFilterChange("all");
                  }}
                  className="mt-1 px-4 py-2 rounded-xl bg-hospital-surface hover:bg-brand-50 text-hospital-textMain hover:text-brand-700 border border-hospital-border text-xs font-semibold transition-colors cursor-pointer"
                >
                  Clear Filters
                </button>
              )
            )}
          </div>
        ) : (
          <StaffDirectoryViews
            filteredStaff={filteredStaff}
            onSelectStaff={onSelectStaff}
            onEditStaff={onEditStaff}
            onToggleDutyStatus={onToggleDutyStatus}
            togglingStaffId={togglingStaffId}
            canManageDuty={canManageDuty}
          />
        )}
      </section>

      {/* Mobile Portrait Floating Action Button */}
      <div className="sm:hidden">
        <FloatingActionButton onClick={onOpenAddStaff} ariaLabel="Add Staff" />
      </div>
    </div>
  );
}
