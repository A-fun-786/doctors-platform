"use client";

import React, { useState, useEffect, useMemo } from "react";
import { Clock, CalendarClock, Edit3 } from "lucide-react";
import { getDoctorWorkingHours as fetchDoctorWorkingHours } from "@/lib/api";
import { logger } from "@/lib/logger";
import {
  WorkingHoursConfig,
  DEFAULT_WORKING_HOURS,
  getDoctorWorkingHours as getCachedWorkingHours,
  getShiftsForDay,
  saveDoctorWorkingHours,
  format12Hour,
} from "../calendar/calendarUtils";
import WorkingHoursForm, { DAYS_MON_TO_SUN } from "./WorkingHoursForm";

export interface WorkingHoursSectionProps {
  isStaff: boolean;
  onSuccess: (message: string) => void;
  onError: (message: string | null) => void;
}

/**
 * Clinic Working Hours settings section.
 * Displays today's clinic open/closed status and working hours,
 * and allows clinic owners to edit working hours via WorkingHoursForm.
 */
export default function WorkingHoursSection({
  isStaff,
  onSuccess,
  onError,
}: WorkingHoursSectionProps) {
  const [config, setConfig] = useState<WorkingHoursConfig>(getCachedWorkingHours);
  const [loading, setLoading] = useState(true);
  const [isEditing, setIsEditing] = useState(false);
  const [editingDay, setEditingDay] = useState<number>(1);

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
        onError(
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
  }, [onError]);

  const closedDays = useMemo(
    () => config.closed_days ?? [],
    [config.closed_days]
  );

  const todaySummary = useMemo(() => {
    const todayIndex = new Date().getDay();
    const todayMeta = DAYS_MON_TO_SUN.find((d) => d.index === todayIndex);
    const todayLabel = todayMeta?.full ?? "Today";
    const todayShifts = getShiftsForDay(config, todayIndex).filter(
      (s) => s.enabled
    );
    const isClosedToday =
      closedDays.includes(todayIndex) || todayShifts.length === 0;
    const shiftLines = isClosedToday
      ? ["Closed"]
      : todayShifts.map(
          (s) => `${format12Hour(s.start)} – ${format12Hour(s.end)}`
        );

    return {
      todayLabel,
      isClosedToday,
      shiftLines,
    };
  }, [config, closedDays]);

  const handleOpenEditor = (dayIndex = 1) => {
    onError(null);
    setEditingDay(dayIndex);
    setIsEditing(true);
  };

  if (isEditing && !isStaff) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-5 sm:p-6 md:p-7 border-b border-slate-100">
          <h2 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
            Edit Clinic Working Hours
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Customize working hours individually for each day of the week (30-min intervals).
          </p>
        </div>
        <div className="p-5 sm:p-6 md:p-7">
          <WorkingHoursForm
            initialConfig={config}
            initialDay={editingDay}
            onSave={(updated) => {
              setConfig(updated);
              setIsEditing(false);
              onError(null);
              onSuccess("Clinic working hours updated successfully!");
            }}
            onCancel={() => {
              onError(null);
              setIsEditing(false);
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
      {/* Card Header */}
      <div className="px-4 py-3.5 sm:px-5 sm:py-4 bg-gradient-to-r from-emerald-50/75 via-white to-emerald-50/50 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 sm:gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-emerald-700 text-white flex items-center justify-center shadow-xs shrink-0">
              <Clock className="w-4.5 h-4.5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 tracking-tight leading-tight">
                Working Hours
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {loading
                  ? "Checking today's clinic schedule..."
                  : todaySummary.isClosedToday
                    ? "Our clinic is closed today"
                    : "Our clinic is open today"}
              </p>
            </div>
          </div>

          {!loading && (
            <>
              <div className="hidden sm:block h-7 w-px bg-slate-200/80" />

              <span
                className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold shrink-0 ${
                  todaySummary.isClosedToday
                    ? "bg-rose-100/90 text-rose-700"
                    : "bg-emerald-100/90 text-emerald-700"
                }`}
              >
                Today • {todaySummary.todayLabel}
              </span>

              <div className="inline-flex items-start gap-2 text-sm font-bold text-slate-900 tabular-nums">
                <CalendarClock
                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                    todaySummary.isClosedToday
                      ? "text-rose-600"
                      : "text-emerald-700"
                  }`}
                />
                <div className="flex flex-col space-y-0.5 leading-snug">
                  {todaySummary.shiftLines.map((line, idx) => (
                    <span key={idx} className="whitespace-nowrap">
                      {line}
                    </span>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>

        {!isStaff && (
          <button
            type="button"
            disabled={loading}
            onClick={() => handleOpenEditor(1)}
            aria-label={loading ? "Loading working hours" : "Edit Working Hours"}
            title={loading ? "Loading..." : "Edit Working Hours"}
            className="inline-flex items-center justify-center w-9 h-9 bg-brand-600 hover:bg-brand-700 text-white rounded-xl shadow-xs hover:shadow transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0 self-start lg:self-auto"
          >
            <Edit3 className="w-4 h-4" />
          </button>
        )}
      </div>

    </div>
  );
}
