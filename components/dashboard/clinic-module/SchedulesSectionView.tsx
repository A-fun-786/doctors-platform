"use client";

import React from "react";
import type { BreakRow, LeaveRow, WeeklySessionRow } from "./clinicModuleTypes";
import { EditableListCard } from "./EditableListCard";

interface SchedulesSectionViewProps {
  doctorOptions: string[];
  selectedDoctor: string;
  slotLength: string;
  walkInsPerSession: string;
  sessions: WeeklySessionRow[];
  breaks: BreakRow[];
  leaves: LeaveRow[];
  onSelectedDoctorChange: (val: string) => void;
  onSlotLengthChange: (val: string) => void;
  onWalkInsChange: (val: string) => void;
  onAddSession: (days: string, timings: string) => void;
  onUpdateSession: (id: string, days: string, timings: string) => void;
  onAddBreak: (title: string, timings: string) => void;
  onUpdateBreak: (id: string, title: string, timings: string) => void;
  onAddLeave: (dates: string, note: string) => void;
  onUpdateLeave: (id: string, dates: string, note: string) => void;
}

export default function SchedulesSectionView({
  doctorOptions,
  selectedDoctor,
  slotLength,
  walkInsPerSession,
  sessions,
  breaks,
  leaves,
  onSelectedDoctorChange,
  onSlotLengthChange,
  onWalkInsChange,
  onAddSession,
  onUpdateSession,
  onAddBreak,
  onUpdateBreak,
  onAddLeave,
  onUpdateLeave,
}: SchedulesSectionViewProps) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
      {/* Left Column: Doctor & Weekly Sessions */}
      <div className="flex flex-col gap-3.5 min-w-0">
        <section className="bg-white rounded-2xl p-3.5 sm:p-4 shadow-sm border border-hospital-border/50 flex flex-col gap-3 min-w-0">
          <h2 className="text-base font-bold text-hospital-textMain border-l-4 border-brand-600 pl-2.5 leading-snug">
            Doctor
          </h2>

          <label className="flex flex-col gap-1 text-xs font-medium text-hospital-textMuted min-w-0">
            <span>Select from your staff</span>
            <select
              value={selectedDoctor}
              onChange={(e) => onSelectedDoctorChange(e.target.value)}
              className="h-11 w-full min-w-0 rounded-xl border border-hospital-border bg-hospital-surface px-3 text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
            >
              {doctorOptions.map((docName) => (
                <option key={docName} value={docName}>
                  {docName}
                </option>
              ))}
            </select>
          </label>

          <div className="grid grid-cols-2 gap-2.5 items-end">
            <label className="flex flex-col gap-1 text-xs font-medium text-hospital-textMuted min-w-0">
              <span>Slot length</span>
              <input
                type="text"
                value={slotLength}
                onChange={(e) => onSlotLengthChange(e.target.value)}
                className="h-11 w-full min-w-0 rounded-xl border border-hospital-border bg-hospital-surface px-3 text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs font-medium text-hospital-textMuted min-w-0">
              <span>Walk-ins per session</span>
              <input
                type="text"
                value={walkInsPerSession}
                onChange={(e) => onWalkInsChange(e.target.value)}
                className="h-11 w-full min-w-0 rounded-xl border border-hospital-border bg-hospital-surface px-3 text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
              />
            </label>
          </div>
        </section>

        <EditableListCard
          heading="Weekly sessions"
          items={sessions.map((s) => ({ id: s.id, title: s.days, subtitle: s.timings }))}
          addButtonLabel="Add session"
          newTitleLabel="New session"
          editTitleLabel="Edit session"
          primaryPlaceholder="e.g. Mon, Wed, Fri"
          secondaryPlaceholder="e.g. 10:00–1:30 · 5:00–8:00"
          defaultSecondary="10:00–1:30"
          saveLabel="Save session"
          onAdd={onAddSession}
          onUpdate={onUpdateSession}
        />
      </div>

      {/* Right Column: Breaks & Leave */}
      <div className="flex flex-col gap-3.5 min-w-0">
        <EditableListCard
          heading="Breaks"
          items={breaks.map((b) => ({ id: b.id, title: b.title, subtitle: b.timings }))}
          addButtonLabel="Add break"
          addButtonVariant="secondary"
          newTitleLabel="New break"
          editTitleLabel="Edit break"
          primaryPlaceholder="e.g. Daily break"
          secondaryPlaceholder="e.g. 11:40–12:00"
          defaultSecondary="1:30–2:00"
          saveLabel="Save break"
          onAdd={onAddBreak}
          onUpdate={onUpdateBreak}
        />

        <EditableListCard
          heading="Leave"
          items={leaves.map((l) => ({ id: l.id, title: l.dates, subtitle: l.note }))}
          addButtonLabel="Add leave"
          newTitleLabel="New leave"
          editTitleLabel="Edit leave"
          primaryPlaceholder="e.g. 22–23 Dec"
          secondaryPlaceholder="Booking blocked"
          defaultSecondary="Booking blocked"
          saveLabel="Save leave"
          onAdd={onAddLeave}
          onUpdate={onUpdateLeave}
        />
      </div>
    </div>
  );
}
