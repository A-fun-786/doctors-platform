"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Filter,
  Search,
  UserPlus,
} from "lucide-react";

export type StaffRedesignFilter =
  | "all"
  | "Doctor"
  | "Nurse"
  | "Receptionist"
  | "Other"
  | "duty";

export interface StaffFilterOption {
  id: StaffRedesignFilter;
  label: string;
  count: number;
}

interface StaffToolbarProps {
  searchQuery: string;
  activeFilter: StaffRedesignFilter;
  filterOptions: StaffFilterOption[];
  selectedDate: Date;
  onSearchChange: (q: string) => void;
  onFilterChange: (f: StaffRedesignFilter) => void;
  onDateChange: (d: Date) => void;
  onAddClick: () => void;
}

export default function StaffToolbar({
  searchQuery,
  activeFilter,
  filterOptions,
  selectedDate,
  onSearchChange,
  onFilterChange,
  onDateChange,
  onAddClick,
}: StaffToolbarProps) {
  const [filterOpen, setFilterOpen] = useState(false);
  const [calOpen, setCalOpen] = useState(false);
  const [viewYear, setViewYear] = useState(selectedDate.getFullYear());
  const [viewMonth, setViewMonth] = useState(selectedDate.getMonth());
  const toolbarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (toolbarRef.current && !toolbarRef.current.contains(e.target as Node)) {
        setFilterOpen(false);
        setCalOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  const currentFilterMeta =
    filterOptions.find((f) => f.id === activeFilter) || filterOptions[0];

  const today = new Date();
  const firstDay = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const monthLabel = new Date(viewYear, viewMonth, 1).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });

  const shortDate = selectedDate.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });

  return (
    <div ref={toolbarRef} className="flex flex-nowrap items-center gap-1.5 sm:gap-2">
      {/* Search Input */}
      <div className="relative flex-1 basis-0 min-w-[100px]">
        <Search className="w-4 h-4 text-hospital-textSubtle absolute left-3 sm:left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search staff, role..."
          className="h-11 w-full min-w-0 rounded-2xl border border-hospital-border bg-white pl-9 sm:pl-10 pr-2.5 sm:pr-3 text-[13px] sm:text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
        />
      </div>

      {/* Role / Duty Filter Dropdown */}
      <div className="relative shrink-0">
        <button
          type="button"
          onClick={() => {
            setCalOpen(false);
            setFilterOpen((v) => !v);
          }}
          className="h-11 px-2.5 sm:px-3.5 rounded-2xl border border-hospital-border bg-white hover:bg-slate-50 text-xs sm:text-sm font-semibold text-hospital-textMain inline-flex items-center gap-1 sm:gap-1.5 transition-colors"
        >
          <Filter className="w-4 h-4 text-hospital-textMuted" />
          <span className="whitespace-nowrap">
            {activeFilter === "all" ? "All" : currentFilterMeta?.label} (
            {currentFilterMeta?.count ?? 0})
          </span>
          <ChevronDown className="w-4 h-4 text-hospital-textSubtle hidden sm:inline" />
        </button>

        {filterOpen && (
          <div className="absolute right-0 top-full mt-1.5 z-30 w-52 bg-white border border-hospital-border rounded-2xl shadow-lg py-1.5">
            {filterOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  onFilterChange(opt.id);
                  setFilterOpen(false);
                }}
                className={`w-full flex items-center justify-between px-3.5 py-2 text-xs text-left transition-colors ${
                  opt.id === activeFilter
                    ? "bg-brand-50 text-brand-700 font-semibold"
                    : "text-hospital-textMain hover:bg-slate-50"
                }`}
              >
                <span>{opt.label}</span>
                <span className="text-hospital-textSubtle">{opt.count}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Date Picker Popover */}
      <div className="relative shrink-0">
        <button
          type="button"
          onClick={() => {
            setFilterOpen(false);
            setCalOpen((v) => !v);
          }}
          className="h-11 px-2.5 sm:px-3.5 rounded-2xl border border-hospital-border bg-white hover:bg-slate-50 text-xs sm:text-sm font-semibold text-hospital-textMain inline-flex items-center gap-1 sm:gap-1.5 transition-colors"
        >
          <Calendar className="w-4 h-4 text-brand-600" />
          <span className="whitespace-nowrap">
            {shortDate}
            <span className="hidden lg:inline">, {selectedDate.getFullYear()}</span>
          </span>
        </button>

        {calOpen && (
          <div className="absolute right-0 top-full mt-1.5 z-30 w-72 bg-white border border-hospital-border rounded-2xl shadow-lg p-3">
            <div className="flex items-center justify-between mb-2">
              <button
                type="button"
                onClick={() => {
                  if (viewMonth === 0) {
                    setViewMonth(11);
                    setViewYear((y) => y - 1);
                  } else {
                    setViewMonth((m) => m - 1);
                  }
                }}
                aria-label="Previous month"
                className="w-8 h-8 rounded-lg hover:bg-slate-100 flex items-center justify-center"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-xs font-bold text-hospital-textMain">
                {monthLabel}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    const now = new Date();
                    onDateChange(now);
                    setViewYear(now.getFullYear());
                    setViewMonth(now.getMonth());
                    setCalOpen(false);
                  }}
                  className="px-2 py-1 rounded-lg bg-brand-50 text-brand-700 text-[11px] font-semibold"
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (viewMonth === 11) {
                      setViewMonth(0);
                      setViewYear((y) => y + 1);
                    } else {
                      setViewMonth((m) => m + 1);
                    }
                  }}
                  aria-label="Next month"
                  className="w-8 h-8 rounded-lg hover:bg-slate-100 flex items-center justify-center"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-hospital-textSubtle mb-1">
              {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((d) => (
                <span key={d}>{d}</span>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1 text-center">
              {Array.from({ length: firstDay }).map((_, idx) => (
                <span key={`empty-${idx}`} />
              ))}
              {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((day) => {
                const isSelected =
                  viewYear === selectedDate.getFullYear() &&
                  viewMonth === selectedDate.getMonth() &&
                  day === selectedDate.getDate();
                const isToday =
                  viewYear === today.getFullYear() &&
                  viewMonth === today.getMonth() &&
                  day === today.getDate();
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => {
                      onDateChange(new Date(viewYear, viewMonth, day));
                      setCalOpen(false);
                    }}
                    className={`h-8 rounded-lg text-xs transition-colors ${
                      isSelected
                        ? "bg-brand-600 text-white font-semibold"
                        : isToday
                          ? "text-brand-700 font-bold hover:bg-brand-50"
                          : "text-hospital-textMain hover:bg-slate-100"
                    }`}
                  >
                    {day}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Add Staff Button (Desktop / Tablet; Mobile uses FAB) */}
      <button
        type="button"
        onClick={onAddClick}
        className="hidden md:inline-flex h-11 px-3 lg:px-4 rounded-2xl bg-brand-600 hover:bg-brand-700 text-white text-xs lg:text-sm font-semibold items-center gap-1.5 shadow-sm transition-colors shrink-0"
      >
        <UserPlus className="w-4 h-4" />
        <span>Add Staff</span>
      </button>
    </div>
  );
}
