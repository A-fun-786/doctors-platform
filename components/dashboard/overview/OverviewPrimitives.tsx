"use client";

import React from "react";
import { AppointmentEntry, Practitioner } from "@/lib/api";
import { format12Hour } from "../calendar/calendarUtils";
import { OverviewQueueStage } from "./types";
import { getStageTagVariant } from "./overviewUtils";

export function OverviewStatCard({
  label,
  value,
  highlighted = false,
}: {
  label: string;
  value: string | number;
  highlighted?: boolean;
}) {
  return (
    <div className={`ov-stat${highlighted ? " hl" : ""}`}>
      <div className="ov-s">{label}</div>
      <b>{value}</b>
    </div>
  );
}

export function OverviewCard({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="ov-card">
      <h3>{title}</h3>
      {subtitle && <div className="ov-s">{subtitle}</div>}
      {children}
    </div>
  );
}

export function OverviewInfoRow({
  left,
  badge,
  variant = "g",
}: {
  left: React.ReactNode;
  badge: string;
  variant?: "g" | "w" | "b" | "";
}) {
  return (
    <div className="ov-row2">
      <span>{left}</span>
      <span className={`ov-tag${variant ? ` ${variant}` : ""}`}>{badge}</span>
    </div>
  );
}

export function OverviewQueueItem({
  token,
  appointment,
  stage,
  actions,
}: {
  token: number;
  appointment: AppointmentEntry;
  stage: OverviewQueueStage;
  actions?: React.ReactNode;
}) {
  const doctorLabel = appointment.staff_name || appointment.doctor_name || "";
  const visitKind = appointment.notes?.includes("Follow-up") ? "Follow-up" : "Visit";
  const tagVariant = getStageTagVariant(stage);

  return (
    <div className="ov-item">
      <div className="ov-tok">{token}</div>
      <div className="min-w-0">
        <div className="ov-n truncate">{appointment.patient_name}</div>
        <div className="ov-s truncate">
          {format12Hour(appointment.start_time.slice(0, 5))}
          {" \u00b7 "}
          {visitKind}
          {doctorLabel ? ` \u00b7 ${doctorLabel}` : ""}
        </div>
        <div style={{ marginTop: 6 }}>
          <span className={`ov-tag${tagVariant ? ` ${tagVariant}` : ""}`}>
            {stage}
          </span>
        </div>
      </div>
      <div className="ov-acts">{actions}</div>
    </div>
  );
}

export function DoctorsOnDutyCard({
  practitioners,
}: {
  practitioners: Practitioner[];
}) {
  return (
    <OverviewCard title="Doctors on duty">
      {practitioners.length === 0 ? (
        <div className="ov-empty">No active doctors listed.</div>
      ) : (
        practitioners.map((doc) => (
          <OverviewInfoRow
            key={doc.id}
            left={doc.name}
            badge={doc.speciality || doc.role}
            variant="g"
          />
        ))
      )}
    </OverviewCard>
  );
}
