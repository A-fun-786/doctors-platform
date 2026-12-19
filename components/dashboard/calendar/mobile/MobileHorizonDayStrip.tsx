"use client";

import React from "react";
import { Calendar as CalendarIcon, ChevronDown } from "lucide-react";
import { WeekDayItem } from "../types";
import { CalendarEvent } from "@/lib/api";

interface MobileHorizonDayStripProps {
  currentWeekDays: WeekDayItem[];
  selectedDate: string;
  onSelectDate: (dateStr: string) => void;
  getEventsForDate: (dateStr: string) => CalendarEvent[];
  onOpenFullMonth: () => void;
}

export default function MobileHorizonDayStrip({
  currentWeekDays,
  selectedDate,
  onSelectDate,
  getEventsForDate,
  onOpenFullMonth,
}: MobileHorizonDayStripProps) {
  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-2xs space-y-3 select-none">
      {/* Top micro bar: Date indicator & Expand to Full Month */}
      <div className="flex items-center justify-between px-0.5">
        <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
          Quick Week Jump
        </span>
        <button
          type="button"
          onClick={onOpenFullMonth}
          className="flex items-center gap-1 text-xs font-bold text-brand-700 hover:text-brand-800 active:bg-brand-50 px-1.5 py-0.5 rounded-lg transition-colors cursor-pointer"
          title="Open Full Month Calendar"
        >
          <CalendarIcon className="w-3.5 h-3.5" />
          <span>Full Month</span>
          <ChevronDown className="w-3.5 h-3.5 text-brand-600" />
        </button>
      </div>

      {/* 7-Day Horizon Strip */}
      <div className="grid grid-cols-7 gap-1 sm:gap-1.5 text-center">
        {currentWeekDays.map((day) => {
          const isSelected = day.dateStr === selectedDate;
          const isToday = !!day.isToday;
          const events = getEventsForDate(day.dateStr);
          const hasAppointments = events.some((e) => e.type === "APPOINTMENT");
          const hasLeave = events.some(
            (e) => e.type === "LEAVE" || e.type === "BLOCKED" || e.type === "HOLIDAY"
          );

          return (
            <button
              key={day.dateStr}
              type="button"
              onClick={() => onSelectDate(day.dateStr)}
              aria-label={`${day.dayName}, ${day.dateStr}${isToday ? " (Today)" : ""}${isSelected ? " (Selected)" : ""}`}
              aria-current={isToday ? "date" : undefined}
              aria-pressed={isSelected}
              className={`flex flex-col items-center justify-center py-2 px-1 rounded-xl transition-all cursor-pointer relative ${
                isSelected
                  ? "bg-brand-700 text-white shadow-xs font-bold"
                  : isToday
                  ? "border border-brand-300 bg-brand-50 text-brand-900 font-semibold hover:bg-brand-100"
                  : "hover:bg-slate-50 text-slate-800 font-medium"
              }`}
              title={`${day.dayName}, ${day.dateStr}`}
            >
              {/* Short day label (MON, TUE, ...) */}
              <span
                className={`text-[10px] uppercase font-semibold leading-none mb-1 ${
                  isSelected
                    ? "text-brand-100"
                    : isToday
                    ? "text-brand-600"
                    : "text-slate-400"
                }`}
              >
                {day.dayName.slice(0, 3)}
              </span>

              {/* Day Number */}
              <span className="text-sm leading-tight font-bold">
                {day.dayNum}
              </span>

              {/* Activity indicator dot */}
              {(hasAppointments || hasLeave) && (
                <div className="flex items-center justify-center gap-0.5 mt-1 h-1" aria-hidden="true">
                  {hasAppointments && (
                    <span
                      className={`w-1 h-1 rounded-full ${
                        isSelected ? "bg-white" : "bg-brand-600"
                      }`}
                    />
                  )}
                  {hasLeave && (
                    <span
                      className={`w-1 h-1 rounded-full ${
                        isSelected ? "bg-rose-200" : "bg-rose-500"
                      }`}
                    />
                  )}
                </div>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

