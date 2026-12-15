"use client";

import React from "react";
import {
  ChevronRight,
  Key,
  Plus,
  RefreshCw,
  Stethoscope,
  UserCheck,
  UserPlus,
  Users,
} from "lucide-react";
import { StaffMember, isDoctorRole } from "@/lib/api";
import { StaffFilterCounts, StaffQuickFilter } from "@/lib/staffUtils";
import { PageHeader } from "@/components/ui/PageHeader";
import {
  FilterOption,
  SearchFilterBar,
} from "@/components/ui/MobileSearchFilterBar";
import {
  SummaryCard,
  SummaryItem,
} from "@/components/ui/MobileSummaryCard";
import Badge from "@/components/ui/Badge";
import { FloatingActionButton } from "@/components/ui/FloatingActionButton";

interface StaffDirectoryProps {
  staffList: StaffMember[];
  filteredStaff: StaffMember[];
  filterCounts: StaffFilterCounts;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  quickFilter: StaffQuickFilter;
  onQuickFilterChange: (filter: StaffQuickFilter) => void;
  loading: boolean;
  onRefresh: () => void;
  onSelectStaff: (staff: StaffMember) => void;
  onOpenAddStaff: () => void;
}

/** Unified responsive Staff Directory view across mobile, tablet, and desktop. */
export default function StaffDirectory({
  staffList,
  filteredStaff,
  filterCounts,
  searchQuery,
  onSearchChange,
  quickFilter,
  onQuickFilterChange,
  loading,
  onRefresh,
  onSelectStaff,
  onOpenAddStaff,
}: StaffDirectoryProps) {
  const filterOptions: FilterOption<StaffQuickFilter>[] = [
    { id: "all", label: "All", count: filterCounts.all },
    { id: "doctors", label: "Doctors", count: filterCounts.doctors },
    { id: "active", label: "Active", count: filterCounts.active },
    { id: "portal", label: "Sign-In", count: filterCounts.portal },
  ];

  const summaryItems: SummaryItem[] = [
    {
      id: "all",
      label: "MEMBERS",
      value: filterCounts.all,
      subtitle: "total",
      subtitleClass: "text-hospital-textSubtle",
      icon: <Users className="w-3.5 h-3.5" aria-hidden="true" />,
      iconBgClass: "bg-slate-100 text-slate-600",
      activeClass: "border-slate-300 bg-slate-50/90 ring-1 ring-slate-200",
      isActive: quickFilter === "all",
      onClick: () => onQuickFilterChange("all"),
    },
    {
      id: "doctors",
      label: "PROVIDERS",
      value: filterCounts.doctors,
      subtitle: "care team",
      subtitleClass: "text-purple-600 font-semibold",
      icon: <Stethoscope className="w-3.5 h-3.5" aria-hidden="true" />,
      iconBgClass: "bg-purple-50 text-purple-600",
      activeClass: "border-purple-200 bg-purple-50/50 ring-1 ring-purple-200",
      isActive: quickFilter === "doctors",
      onClick: () => onQuickFilterChange("doctors"),
    },
    {
      id: "active",
      label: "ON DUTY",
      value: filterCounts.active,
      subtitle: "active shifts",
      subtitleClass: "text-brand-600 font-semibold",
      icon: <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />,
      iconBgClass: "bg-brand-50 text-brand-600",
      activeClass: "border-brand-200 bg-brand-50/50 ring-1 ring-brand-200",
      isActive: quickFilter === "active",
      onClick: () => onQuickFilterChange("active"),
    },
    {
      id: "portal",
      label: "PORTAL LOGIN",
      value: filterCounts.portal,
      subtitle: "enabled",
      subtitleClass: "text-brand-600 font-semibold",
      icon: <Key className="w-3.5 h-3.5" aria-hidden="true" />,
      iconBgClass: "bg-brand-50 text-brand-600",
      activeClass: "border-brand-200 bg-brand-50/50 ring-1 ring-brand-200",
      isActive: quickFilter === "portal",
      onClick: () => onQuickFilterChange("portal"),
    },
  ];

  const hasActiveFilters = Boolean(searchQuery.trim()) || quickFilter !== "all";

  const getStatusBadge = (status: string) => {
    const normalized = status?.toLowerCase();
    if (normalized === "active") {
      return <Badge variant="default">Active</Badge>;
    }
    if (normalized === "on_leave" || normalized === "on leave") {
      return <Badge variant="warning">On Leave</Badge>;
    }
    return <Badge variant="outline">{status || "Inactive"}</Badge>;
  };

  return (
    <div className="space-y-4 pb-20 md:pb-4">
      <PageHeader
        className="hidden md:flex"
        title="Manage Staff"
        description="Register and manage clinic doctors, nurses, and front-desk personnel."
        action={
          <button
            type="button"
            onClick={onOpenAddStaff}
            className="h-10 inline-flex items-center gap-1.5 px-4 bg-brand-700 hover:bg-brand-800 active:scale-[0.99] text-white text-xs sm:text-sm font-semibold rounded-xl shadow-xs hover:shadow-sm transition-all cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Add Staff</span>
          </button>
        }
      />

      <SearchFilterBar
        searchQuery={searchQuery}
        onSearchChange={onSearchChange}
        placeholder="Search staff, role, or specialty..."
        searchAriaLabel="Search staff, role, or specialty"
        filterOptions={filterOptions}
        activeFilter={quickFilter}
        onFilterChange={onQuickFilterChange}
        filterAriaLabel="Filter staff members"
      />

      <SummaryCard
        title="STAFF SUMMARY"
        items={summaryItems}
        columnsClassName="grid-cols-2 lg:grid-cols-4"
      />

      <section className="bg-hospital-card rounded-2xl border border-hospital-border shadow-2xs overflow-hidden">
        {filteredStaff.length === 0 ? (
          <div className="py-12 px-5 text-center flex flex-col items-center">
            <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-500 flex items-center justify-center mb-3.5">
              <Users className="w-6 h-6" aria-hidden="true" />
            </div>
            <p className="text-sm font-bold text-hospital-textMain">
              No staff members found
            </p>
            <p className="text-xs text-hospital-textSubtle mt-1 max-w-[300px] leading-relaxed">
              {staffList.length === 0 ? (
                <>
                  <span className="md:hidden">Tap</span>
                  <span className="hidden md:inline">Click</span> &quot;Add
                  Staff&quot; to register clinic doctors, nurses, or front-desk
                  personnel.
                </>
              ) : (
                "No staff members match your current search or filter."
              )}
            </p>
            {staffList.length === 0 ? (
              <button
                type="button"
                onClick={onOpenAddStaff}
                className="mt-4 inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-brand-600/40 text-brand-700 bg-white hover:bg-brand-50 text-xs font-semibold transition-colors cursor-pointer"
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
                  className="mt-4 inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-hospital-border text-hospital-textMain bg-white hover:bg-hospital-surface text-xs font-semibold transition-colors cursor-pointer"
                >
                  <span>Reset search &amp; filter</span>
                </button>
              )
            )}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)_auto] items-center gap-3 sm:gap-4 px-4 py-2 bg-hospital-surface/60 border-b border-hospital-border/60 text-[11px] font-bold uppercase tracking-wider text-hospital-textSubtle">
              <span>Staff Member</span>
              <span>Role / Specialization</span>
              <span className="pr-6 text-right">Status</span>
            </div>
            <div className="divide-y divide-hospital-border/60">
              {filteredStaff.map((staff) => {
                const isDoc = isDoctorRole(staff.role);
                return (
                  <button
                    key={staff.id}
                    type="button"
                    onClick={() => onSelectStaff(staff)}
                    className="w-full px-4 py-3.5 flex items-center justify-between gap-3 sm:grid sm:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)_auto] sm:items-center sm:gap-4 text-left hover:bg-hospital-surface/60 active:bg-hospital-surface transition-colors cursor-pointer group"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-9 h-9 sm:w-10 sm:h-10 rounded-xl flex items-center justify-center font-bold text-sm shrink-0 border ${
                          isDoc
                            ? "bg-purple-50 text-purple-700 border-purple-200/70"
                            : "bg-brand-50 text-brand-700 border-brand-200/70"
                        }`}
                      >
                        {isDoc ? (
                          <Stethoscope className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          staff.full_name.charAt(0).toUpperCase()
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-sm font-bold text-hospital-textMain group-hover:text-brand-700 transition-colors truncate">
                            {staff.full_name}
                          </span>
                          {staff.can_login && (
                            <Key
                              className="w-3 h-3 text-brand-600 shrink-0"
                              aria-label="Portal login enabled"
                            />
                          )}
                        </div>
                        <div className="mt-1 flex items-center gap-2 min-w-0 sm:hidden">
                          <Badge
                            variant={isDoc ? "purple" : "outline"}
                            className="shrink-0"
                          >
                            {staff.role}
                          </Badge>
                          {staff.speciality && (
                            <span className="text-xs text-hospital-textSubtle truncate">
                              {staff.speciality}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="hidden sm:flex items-center gap-2.5 min-w-0">
                      <Badge
                        variant={isDoc ? "purple" : "outline"}
                        className="shrink-0"
                      >
                        {staff.role}
                      </Badge>
                      {staff.speciality && (
                        <span className="text-xs text-hospital-textSubtle truncate">
                          {staff.speciality}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0 sm:justify-end">
                      <div className="hidden sm:flex items-center gap-1.5">
                        {getStatusBadge(staff.status)}
                      </div>
                      <ChevronRight
                        className="w-4 h-4 text-hospital-textSubtle group-hover:text-brand-700 group-hover:translate-x-0.5 transition-all shrink-0"
                        aria-hidden="true"
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </section>

      <div className="md:hidden">
        <FloatingActionButton onClick={onOpenAddStaff} ariaLabel="Add Staff" />
      </div>
    </div>
  );
}
