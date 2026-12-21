"use client";

import React, { useMemo } from "react";
import { CalendarEvent } from "@/lib/api";
import { MatrixColumn, SlotRow } from "./types";
import {
  buildCellEventMap,
  filterLeaveEvents,
  isDoctorOnLeaveAtSlot,
  isSlotElapsed,
  resolveQueueStage,
} from "./utils";

interface AppointmentMatrixGridProps {
  selectedDate: string;
  columns: MatrixColumn[];
  slotRows: SlotRow[];
  events: CalendarEvent[];
  closedReason: string;
  searchQuery: string;
  canBook: boolean;
  stageOverrides: Record<string, "Waiting" | "Consult">;
  onSelectAppointment: (ev: CalendarEvent, colId: string, row: SlotRow) => void;
  onSelectFreeSlot: (colId: string, row: SlotRow) => void;
}

export default function AppointmentMatrixGrid({
  selectedDate,
  columns,
  slotRows,
  events,
  closedReason,
  searchQuery,
  canBook,
  stageOverrides,
  onSelectAppointment,
  onSelectFreeSlot,
}: AppointmentMatrixGridProps) {
  const normalizedQuery = searchQuery.trim().toLowerCase();

  // Pre-index events once per render: O(E + C*R) instead of O(C*R*E)
  const cellEventMap = useMemo(() => buildCellEventMap(events), [events]);
  const leaveEvents = useMemo(() => filterLeaveEvents(events), [events]);
  const now = new Date();

  if (columns.length === 0) {
    return (
      <div className="appt-v2-grid flex items-center justify-center p-8 text-sm text-[#7A8791] text-center">
        No active doctors in clinic roster. Add an active Doctor in Manage Staff to book appointments.
      </div>
    );
  }

  if (slotRows.length === 0) {
    return (
      <div className="appt-v2-grid flex items-center justify-center p-8 text-sm text-[#7A8791]">
        No working hours configured for this day.
      </div>
    );
  }

  return (
    <div id="grid" className="appt-v2-grid">
      {/* Sticky Time Column */}
      <div className="t">
        {slotRows.map((row) => (
          <div key={`time-${row.start}`}>{row.label}</div>
        ))}
      </div>

      {/* Doctor Columns */}
      {columns.map((col, idx) => (
        <div key={col.id} className={`col${idx === 0 ? " on" : ""}`}>
          <b>{col.name}</b>

          {slotRows.map((row) => {
            const appt = cellEventMap.get(`${col.id}|${row.start}`);
            const leaveEv = !appt
              ? isDoctorOnLeaveAtSlot(leaveEvents, col.id, row.start, row.end)
              : undefined;
            const isElapsed = isSlotElapsed(selectedDate, row.end, now);

            if (appt) {
              const stage = resolveQueueStage(appt, stageOverrides);
              const stageLabel = stage === "Consult" ? "In consult" : stage;
              const buttonText = `${appt.patient_name || "Patient"} · ${stageLabel}`;
              const dimmed =
                normalizedQuery.length > 0 &&
                !buttonText.toLowerCase().includes(normalizedQuery);
              const stageClass =
                stage === "Cancelled" ? "Completed" : stage;

              return (
                <div key={`${col.id}-${row.start}`} className="s">
                  <button
                    type="button"
                    onClick={() => onSelectAppointment(appt, col.id, row)}
                    style={{
                      opacity: dimmed ? 0.25 : 1,
                      textDecoration: stage === "Cancelled" ? "line-through" : undefined,
                    }}
                    className={stageClass}
                  >
                    {buttonText}
                  </button>
                </div>
              );
            }

            if (row.isBreak) {
              return (
                <div key={`${col.id}-${row.start}`} className="s">
                  <button type="button" disabled className="Break">
                    Break
                  </button>
                </div>
              );
            }

            if (leaveEv) {
              return (
                <div key={`${col.id}-${row.start}`} className="s">
                  <button type="button" disabled className="Waiting">
                    {leaveEv.reason || leaveEv.type}
                  </button>
                </div>
              );
            }

            const isDisabled = !!closedReason || isElapsed || !canBook;
            const dimmed =
              normalizedQuery.length > 0 && !"+ free".includes(normalizedQuery);

            return (
              <div key={`${col.id}-${row.start}`} className="s">
                <button
                  type="button"
                  disabled={isDisabled}
                  onClick={() => onSelectFreeSlot(col.id, row)}
                  style={{ opacity: dimmed ? 0.25 : 1 }}
                  className={isDisabled ? "free" : "free free-open"}
                >
                  + Free
                </button>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
