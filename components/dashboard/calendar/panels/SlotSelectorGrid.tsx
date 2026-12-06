"use client";

import React, { useEffect, useState, useMemo } from "react";
import { Clock, Check, Loader2, AlertCircle } from "lucide-react";
import { getDoctorAvailableSlots, AvailableSlot, CalendarEvent } from "@/lib/api";
import { logger } from "@/lib/logger";
import { format12Hour, doesEventOverlapSlot, isSlotWithinWorkingHours, WorkingHoursConfig } from "../calendarUtils";

export interface SlotSelectorGridProps {
  date: string;
  selectedSlot: { start: string; end: string } | null;
  onSelectSlot: (slot: { start: string; end: string }) => void;
  existingEvents?: CalendarEvent[];
  workingHoursConfig?: WorkingHoursConfig;
  currentAppointmentId?: string; // allow the appointment being rescheduled to ignore its own old slot
  targetStaffId?: string | null;
}

export interface CandidateSlot {
  start: string;
  end: string;
  isAvailable: boolean;
  conflictReason?: string;
}

export interface CandidateSlotParams {
  date: string;
  targetStaffId?: string | null;
  workingHoursConfig?: WorkingHoursConfig;
  existingEvents?: CalendarEvent[];
  currentAppointmentId?: string;
  apiSlots?: AvailableSlot[] | null;
  now?: Date;
}

/**
 * Pure generator function to build candidate slots and compute conflicts (SRP).
 * Evaluates working hours shifts, existing calendar events, and backend slot availability.
 */
export function generateCandidateSlots({
  date,
  targetStaffId,
  workingHoursConfig,
  existingEvents = [],
  currentAppointmentId,
  apiSlots = null,
  now,
}: CandidateSlotParams): CandidateSlot[] {
  const list: CandidateSlot[] = [];
  const startHour = 9;
  const endHour = 20;

  const localTodayStr = now
    ? `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`
    : null;
  const localNowTimeStr = now
    ? `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`
    : null;

  // Pre-find the current appointment once (O(1) lookups during the slot iteration)
  const currentAppt = currentAppointmentId
    ? existingEvents.find((ev) => ev.appointment_id === currentAppointmentId)
    : undefined;

  for (let h = startHour; h < endHour; h++) {
    for (const m of [0, 30]) {
      const hStr = h.toString().padStart(2, "0");
      const mStr = m.toString().padStart(2, "0");
      const start = `${hStr}:${mStr}`;

      let nextH = h;
      let nextM = m + 30;
      if (nextM >= 60) {
        nextH += 1;
        nextM = 0;
      }
      const end = `${nextH.toString().padStart(2, "0")}:${nextM.toString().padStart(2, "0")}`;

      // Check if within working hours or in the past
      const withinShift = isSlotWithinWorkingHours(date, start, end, workingHoursConfig);
      const isPastDate = Boolean(localTodayStr && date && date < localTodayStr);
      const isElapsed = Boolean(
        localTodayStr && localNowTimeStr && date === localTodayStr && end <= localNowTimeStr
      );
      const isPastSlot = isPastDate || isElapsed;

      let isBlocked = false;
      let reason = "";

      if (isPastDate) {
        isBlocked = true;
        reason = "Past Date";
      } else if (isElapsed) {
        isBlocked = true;
        reason = "Elapsed";
      } else if (!withinShift) {
        isBlocked = true;
        reason = "Outside Shift";
      }

      // Check if slot belongs to the current appointment being rescheduled
      const isCurrentApptSlot = Boolean(
        currentAppt && doesEventOverlapSlot(currentAppt, start, end)
      );

      // Check conflicts in existingEvents
      for (const ev of existingEvents) {
        if (ev.status === "CANCELLED") continue;
        // Ignore current appointment's own slot so they can re-select it if desired
        if (currentAppointmentId && ev.appointment_id === currentAppointmentId) {
          continue;
        }

        if ((ev.type as string) === "AVAILABLE") continue;

        if (doesEventOverlapSlot(ev, start, end)) {
          // For appointments, only conflict if it belongs to the target doctor
          if (ev.type === "APPOINTMENT") {
            const sameDoctor = !targetStaffId || ev.staff_id === targetStaffId;
            if (!sameDoctor) {
              // Different doctor - does not conflict
              continue;
            }
            isBlocked = true;
            reason = "Already Booked";
            break;
          } else if (ev.type === "LEAVE") {
            isBlocked = true;
            reason = "Doctor Leave";
            break;
          } else if (ev.type === "HOLIDAY") {
            isBlocked = true;
            reason = "Clinic Holiday";
            break;
          } else if (ev.type === "BLOCKED") {
            isBlocked = true;
            reason = "Blocked";
            break;
          } else {
            isBlocked = true;
            reason = "Unavailable";
            break;
          }
        }
      }

      // Check if backend specifically marked this slot as available (if API returned data)
      let isAvailable = !isBlocked;
      if (apiSlots !== null) {
        const matchInApi = apiSlots.some((s) => s.start === start && s.end === end);
        if (isBlocked) {
          isAvailable = false;
        } else if (!matchInApi && (!isCurrentApptSlot || isPastSlot)) {
          // If backend didn't list it and it's either not the current slot or it's in the past, mark as unavailable
          isAvailable = false;
          if (!reason) reason = isPastSlot ? "Past Slot" : "Unavailable";
        }
      }

      list.push({
        start,
        end,
        isAvailable,
        conflictReason: reason,
      });
    }
  }

  return list;
}

export default function SlotSelectorGrid({
  date,
  selectedSlot,
  onSelectSlot,
  existingEvents = [],
  workingHoursConfig,
  currentAppointmentId,
  targetStaffId,
}: SlotSelectorGridProps) {
  const [loading, setLoading] = useState(false);
  const [apiSlots, setApiSlots] = useState<AvailableSlot[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const effectiveStaffId = targetStaffId || undefined;

  // Fetch available slots from backend whenever date or practitioner changes
  useEffect(() => {
    let isMounted = true;
    async function fetchSlots() {
      if (!date) return;
      try {
        setLoading(true);
        setError(null);
        const slots = await getDoctorAvailableSlots(date, effectiveStaffId);
        if (isMounted) {
          setApiSlots(slots);
        }
      } catch (err: unknown) {
        if (isMounted) {
          logger.warn(
            "SlotSelectorGrid",
            "Could not load backend available slots, falling back to local calculation",
            { error: err instanceof Error ? err.message : String(err) }
          );
          setApiSlots(null);
        }
      } finally {
        if (isMounted) setLoading(false);
      }
    }

    fetchSlots();
    return () => {
      isMounted = false;
    };
  }, [date, effectiveStaffId]);

  // Generate sequence of 30-minute daytime candidate slots (09:00 - 20:00)
  const candidateSlots: CandidateSlot[] = useMemo(
    () =>
      generateCandidateSlots({
        date,
        targetStaffId: effectiveStaffId,
        workingHoursConfig,
        existingEvents,
        currentAppointmentId,
        apiSlots,
        now: new Date(),
      }),
    [date, effectiveStaffId, workingHoursConfig, existingEvents, currentAppointmentId, apiSlots]
  );

  const availableCount = candidateSlots.filter((s) => s.isAvailable).length;

  return (
    <div className="space-y-3" role="region" aria-label="Available appointment time slots">
      <div className="flex items-center justify-between">
        <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
          <Clock className="w-3.5 h-3.5 text-brand-600" aria-hidden="true" />
          <span>Select 30-Minute Time Slot</span>
        </label>
        <span className="text-[11px] font-semibold text-slate-500">
          {loading ? (
            <span className="inline-flex items-center gap-1 text-slate-400">
              <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" /> Checking slots...
            </span>
          ) : (
            `${availableCount} available`
          )}
        </span>
      </div>

      {error && (
        <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {/* Grid of 30-minute slot pills */}
      <div className="grid grid-cols-2 xs:grid-cols-3 sm:grid-cols-4 gap-1.5 sm:gap-2 max-h-56 overflow-y-auto custom-scrollbar p-1.5 border border-slate-200 rounded-xl bg-slate-50/50">
        {candidateSlots.map((slot) => {
          const isSelected = selectedSlot?.start === slot.start && selectedSlot?.end === slot.end;

          if (!slot.isAvailable) {
            return (
              <button
                key={slot.start}
                type="button"
                disabled
                title={slot.conflictReason || "Unavailable"}
                aria-label={`${format12Hour(slot.start)}, ${slot.conflictReason || "Unavailable"}`}
                className="p-2 rounded-lg text-center bg-slate-100 border border-slate-200 text-slate-400 cursor-not-allowed select-none transition-all flex flex-col items-center justify-center min-h-[46px]"
              >
                <span className="text-xs font-semibold line-through">
                  {format12Hour(slot.start)}
                </span>
                <span className="text-[9px] uppercase tracking-wider font-medium text-slate-400 mt-0.5 truncate max-w-full px-1">
                  {slot.conflictReason || "Booked"}
                </span>
              </button>
            );
          }

          return (
            <button
              key={slot.start}
              type="button"
              aria-pressed={isSelected}
              aria-label={`${format12Hour(slot.start)} to ${format12Hour(slot.end)}, 30 minutes${isSelected ? ", selected" : ""}`}
              onClick={() => onSelectSlot({ start: slot.start, end: slot.end })}
              className={`p-2 rounded-lg text-center transition-all flex flex-col items-center justify-center min-h-[46px] select-none ${
                isSelected
                  ? "bg-brand-600 text-white font-bold shadow-xs border-2 border-brand-600 ring-2 ring-brand-500/20"
                  : "bg-white border border-brand-200 text-brand-950 hover:border-brand-300 hover:bg-brand-50 active:scale-95"
              }`}
            >
              <div className="flex items-center gap-1">
                <span className="text-xs font-bold">
                  {format12Hour(slot.start)}
                </span>
                {isSelected && <Check className="w-3.5 h-3.5 text-white shrink-0" aria-hidden="true" />}
              </div>
              <span
                className={`text-[9px] font-medium mt-0.5 ${
                  isSelected ? "text-brand-100" : "text-brand-600"
                }`}
              >
                30 mins
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
