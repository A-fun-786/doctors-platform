"use client";

import React from "react";
import {
  AppointmentEntry,
  InventoryItem,
  InventorySummaryResponse,
  Practitioner,
  StaffMember,
} from "@/lib/api";
import { format12Hour } from "../calendar/calendarUtils";
import { DashboardTabId } from "../DashboardShell";
import { OverviewQueueStage } from "./types";
import {
  buildStockAlerts,
  getLowOrOutStockCount,
  getStageTagVariant,
} from "./overviewUtils";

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

export function InventorySnapshotCard({
  summary,
  items,
  canDispatch,
  onNavigateTab,
  onOpenNewSale,
}: {
  summary: InventorySummaryResponse | null;
  items: InventoryItem[];
  canDispatch: boolean;
  onNavigateTab: (tab: DashboardTabId) => void;
  onOpenNewSale?: () => void;
}) {
  const lowOrOutCount = getLowOrOutStockCount(summary);
  const stockAlerts = buildStockAlerts(items);

  return (
    <OverviewCard title="Pharmacy & inventory">
      {summary ? (
        <>
          <OverviewInfoRow
            left="Total active items"
            badge={String(summary.total_items)}
            variant="g"
          />
          <OverviewInfoRow
            left="Low or out of stock"
            badge={String(lowOrOutCount)}
            variant={lowOrOutCount > 0 ? "w" : "g"}
          />
          <OverviewInfoRow
            left="Expiring soon"
            badge={String(summary.expiring_soon_count)}
            variant={summary.expiring_soon_count > 0 ? "w" : "g"}
          />
          {stockAlerts.slice(0, 3).map((alert) => (
            <OverviewInfoRow
              key={alert.id}
              left={alert.name}
              badge={alert.badge}
              variant="w"
            />
          ))}
        </>
      ) : (
        <div className="ov-empty">No inventory summary available yet.</div>
      )}
      <div className="ov-acts" style={{ marginTop: 4 }}>
        {canDispatch && (
          <button
            type="button"
            className="ov-btn p"
            onClick={() =>
              onOpenNewSale ? onOpenNewSale() : onNavigateTab("inventory")
            }
          >
            + New sale
          </button>
        )}
        <button
          type="button"
          className="ov-btn"
          onClick={() => onNavigateTab("inventory")}
        >
          {canDispatch ? "View inventory" : "Open inventory"}
        </button>
      </div>
    </OverviewCard>
  );
}

export function StaffOnDutyCard({
  staffMembers,
}: {
  staffMembers: StaffMember[];
}) {
  const activeStaff = staffMembers.filter((s) => s.status === "active");
  return (
    <OverviewCard title="Staff on duty">
      {activeStaff.length === 0 ? (
        <div className="ov-empty">No active staff members yet.</div>
      ) : (
        activeStaff.slice(0, 8).map((member) => (
          <OverviewInfoRow
            key={member.id}
            left={`${member.full_name} \u00b7 ${member.role}`}
            badge="On duty"
            variant="g"
          />
        ))
      )}
    </OverviewCard>
  );
}

export function NoModulesAssignedCard({ message }: { message?: string }) {
  return (
    <div className="ov-cols">
      <div className="ov-card ov-full">
        <h3>No modules assigned</h3>
        <div className="ov-empty" style={{ textAlign: "left", padding: "4px 0 6px" }}>
          {message ||
            "No modules are enabled for this role yet. Ask the clinic owner to grant module access in Manage Staff."}
        </div>
      </div>
    </div>
  );
}
