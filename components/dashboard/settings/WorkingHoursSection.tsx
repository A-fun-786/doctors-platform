"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import { ChevronDown } from "lucide-react";
import { getDoctorWorkingHours as fetchDoctorWorkingHours } from "@/lib/api";
import { logger } from "@/lib/logger";
import {
  WorkingHoursConfig,
  DEFAULT_WORKING_HOURS,
  getDoctorWorkingHours as getCachedWorkingHours,
  getShiftsForDay,
  saveDoctorWorkingHours,
  format12Hour,
  calculateShiftSlotCount,
  timeToMinutes,
} from "../calendar/calendarUtils";
import WorkingHoursForm, { DAYS_MON_TO_SUN } from "./WorkingHoursForm";

export interface WorkingHoursSectionProps {
  isStaff: boolean;
  onSuccess: (message: string) => void;
  onError: (message: string | null) => void;
}

/**
 * Collapsible Clinic Hours accordion section.
 * Displays a live summary of today's open/closed status and slot count,
 * and allows clinic owners to expand and edit working hours via WorkingHoursForm.
 */
export default function WorkingHoursSection({
  isStaff,
  onSuccess,
  onError,
}: WorkingHoursSectionProps) {
  const [config, setConfig] = useState<WorkingHoursConfig>(getCachedWorkingHours);
  const [loading, setLoading] = useState(true);
  const [isExpanded, setIsExpanded] = useState(false);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const todayIndex = new Date().getDay();

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchDoctorWorkingHours()
      .then((remote) => {
        if (!active) return;
        const normalized: WorkingHoursConfig = {
          shifts:
            remote.shifts && remote.shifts.length > 0
              ? remote.shifts
              : DEFAULT_WORKING_HOURS.shifts,
          closed_days: remote.closed_days ?? [],
          day_schedules: remote.day_schedules ?? undefined,
        };
        setConfig(normalized);
        saveDoctorWorkingHours(normalized);
      })
      .catch((err: unknown) => {
        if (!active) return;
        logger.error("Failed to load clinic working hours", err);
        onErrorRef.current(
          err instanceof Error
            ? err.message
            : "Failed to load clinic working hours."
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const closedDays = useMemo(
    () => config.closed_days ?? [],
    [config.closed_days]
  );

  const todaySummaryText = useMemo(() => {
    if (loading) {
      return "Checking today's clinic schedule...";
    }
    const todayMeta = DAYS_MON_TO_SUN.find((d) => d.index === todayIndex);
    const shortDay = todayMeta?.label ?? "Today";
    const todayShifts = getShiftsForDay(config, todayIndex).filter(
      (s) => s.enabled
    );
    const isClosedToday =
      closedDays.includes(todayIndex) || todayShifts.length === 0;

    if (isClosedToday) {
      return `${shortDay}: Closed`;
    }

    const totalSlots = todayShifts.reduce(
      (sum, s) => sum + calculateShiftSlotCount(s.start, s.end),
      0
    );
    const sortedShifts = [...todayShifts].sort(
      (a, b) => timeToMinutes(a.start) - timeToMinutes(b.start)
    );
    const latestShift = sortedShifts.reduce((latest, s) =>
      timeToMinutes(s.end) > timeToMinutes(latest.end) ? s : latest
    );
    const firstStart = format12Hour(sortedShifts[0].start);
    const lastEnd = format12Hour(latestShift.end);
    return `${shortDay}: ${firstStart} – ${lastEnd} • ${totalSlots} ${
      totalSlots === 1 ? "slot" : "slots"
    }`;
  }, [config, closedDays, loading, todayIndex]);

  const handleToggle = () => {
    if (isStaff || loading) return;
    onError(null);
    setIsExpanded((prev) => !prev);
  };

  return (
    <section
      id="acc-card-hours"
      aria-labelledby="acc-btn-hours"
      className="bg-hospital-card border border-hospital-border rounded-2xl shadow-xs overflow-hidden"
    >
      <button
        id="acc-btn-hours"
        type="button"
        disabled={isStaff || loading}
        aria-expanded={isExpanded}
        aria-controls="acc-body-hours"
        onClick={handleToggle}
        className="w-full p-4 sm:p-5 flex items-center justify-between gap-3 text-left hover:bg-hospital-surface/70 transition-colors cursor-pointer disabled:cursor-default disabled:hover:bg-hospital-card"
      >
        <span className="flex items-center gap-3 min-w-0">
          <span
            className="w-1 h-5 rounded-full bg-brand-700 shrink-0"
            aria-hidden="true"
          />
          <span className="flex flex-col min-w-0">
            <span className="text-base font-bold text-hospital-textMain">
              Clinic Hours
            </span>
            <span className="text-xs text-hospital-textMuted truncate">
              {todaySummaryText}
            </span>
          </span>
        </span>

        {!isStaff && (
          <ChevronDown
            className={`w-5 h-5 text-hospital-textSubtle shrink-0 transition-transform duration-150 ${
              isExpanded ? "rotate-180" : ""
            }`}
            aria-hidden="true"
          />
        )}
      </button>

      {isExpanded && !isStaff && (
        <div
          id="acc-body-hours"
          className="border-t border-hospital-border p-4 sm:p-6"
        >
          <WorkingHoursForm
            initialConfig={config}
            initialDay={todayIndex}
            onSave={(updated) => {
              setConfig(updated);
              setIsExpanded(false);
              onError(null);
              onSuccess("Clinic working hours updated successfully!");
            }}
            onCancel={() => {
              onError(null);
              setIsExpanded(false);
            }}
          />
        </div>
      )}
    </section>
  );
}
