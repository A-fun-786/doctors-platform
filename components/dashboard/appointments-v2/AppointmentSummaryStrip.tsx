"use client";

import React from "react";
import { MatrixSummaryCounts } from "./types";

interface AppointmentSummaryStripProps {
  counts: MatrixSummaryCounts;
}

export default function AppointmentSummaryStrip({ counts }: AppointmentSummaryStripProps) {
  const cards: Array<{ cls: string; label: string; value: number }> = [
    { cls: "stBooked", label: "Booked", value: counts.booked },
    { cls: "stWaiting", label: "Waiting", value: counts.waiting },
    { cls: "stConsult", label: "In consult", value: counts.consult },
    { cls: "stCompleted", label: "Completed", value: counts.completed },
  ];

  if (counts.free !== null) {
    cards.push({ cls: "stFree", label: "Free", value: counts.free });
  }

  return (
    <div id="sum" className="appt-v2-sum">
      {cards.map((c) => (
        <span key={c.cls} className={`st ${c.cls}`}>
          <b>{c.value}</b>
          <small>{c.label}</small>
        </span>
      ))}
    </div>
  );
}
