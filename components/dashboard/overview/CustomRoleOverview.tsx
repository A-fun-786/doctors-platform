"use client";

import React, { useMemo } from "react";
import { RoleOverviewProps } from "./types";
import {
  buildStockAlerts,
  computeDoctorProgress,
  getLowOrOutStockCount,
  resolveAppointmentStage,
  sortAppointmentsByTime,
  summarizeAppointments,
} from "./overviewUtils";
import {
  DoctorsOnDutyCard,
  InventorySnapshotCard,
  NoModulesAssignedCard,
  OverviewCard,
  OverviewInfoRow,
  OverviewQueueItem,
  OverviewStatCard,
  StaffOnDutyCard,
} from "./OverviewPrimitives";

/**
 * Permission-composed Overview for custom staff roles ("Other" — e.g. Technician,
 * Lab Assistant, Coordinator), mirroring Stitch's `composeByMods` layout.
 */
export default function CustomRoleOverview({
  data,
  permissions,
  stageOverrides,
  onNavigateTab,
}: RoleOverviewProps) {
  const activeAppointments = useMemo(
    () => sortAppointmentsByTime(data.appointments),
    [data.appointments]
  );

  const stageCounts = useMemo(
    () => summarizeAppointments(activeAppointments, stageOverrides),
    [activeAppointments, stageOverrides]
  );

  const doctorProgress = useMemo(
    () => computeDoctorProgress(data.practitioners, activeAppointments),
    [data.practitioners, activeAppointments]
  );

  const stockAlerts = useMemo(
    () => buildStockAlerts(data.inventoryAlerts),
    [data.inventoryAlerts]
  );

  const activeStaffCount = useMemo(
    () => data.staffMembers.filter((s) => s.status === "active").length,
    [data.staffMembers]
  );

  const lowOrOutCount = getLowOrOutStockCount(data.inventorySummary);
  const totalToday = Math.max(data.todayTotalCount, activeAppointments.length);

  if (permissions.accessibleModules.length === 0) {
    return <NoModulesAssignedCard />;
  }

  const kpis: { label: string; value: number }[] = [];
  if (permissions.canViewAppointments) {
    kpis.push({ label: "Appointments today", value: totalToday });
    kpis.push({ label: "Consulted", value: stageCounts.done });
    kpis.push({
      label: "In clinic now",
      value: stageCounts.checkedIn + stageCounts.withDoctor,
    });
  }
  if (permissions.canViewInventory) {
    kpis.push({ label: "Stock alerts", value: lowOrOutCount });
  }
  if (permissions.canManageStaff) {
    kpis.push({ label: "Staff on duty", value: activeStaffCount });
  }

  const leftCards: React.ReactNode[] = [];
  const rightCards: React.ReactNode[] = [];

  if (permissions.canViewAppointments) {
    leftCards.push(
      <OverviewCard key="appointments" title="Today’s appointments">
        {activeAppointments.length === 0 ? (
          <div className="ov-empty">No appointments scheduled for today.</div>
        ) : (
          activeAppointments.map((appt, idx) => (
            <OverviewQueueItem
              key={appt.id}
              token={idx + 1}
              appointment={appt}
              stage={resolveAppointmentStage(appt, stageOverrides)}
            />
          ))
        )}
      </OverviewCard>
    );

    if (doctorProgress.length > 0) {
      leftCards.push(
        <OverviewCard key="doctors-progress" title="Doctors today">
          {doctorProgress.map((doc) => (
            <div key={doc.id} className="ov-row2">
              <div style={{ flex: 1 }}>
                <div className="ov-n">{doc.name}</div>
                <div className="ov-s">
                  {doc.seen} of {doc.total} seen
                </div>
                <div className="ov-bar">
                  <i style={{ width: `${doc.percent}%` }} />
                </div>
              </div>
            </div>
          ))}
        </OverviewCard>
      );
    }
  }

  if (permissions.canViewInventory) {
    rightCards.push(
      <InventorySnapshotCard
        key="inventory"
        summary={data.inventorySummary}
        items={data.inventoryAlerts}
        canDispatch={permissions.canDispatchInventory}
        onNavigateTab={onNavigateTab}
      />
    );
  }

  if (permissions.canManageStaff) {
    rightCards.push(
      <StaffOnDutyCard key="staff" staffMembers={data.staffMembers} />
    );
  }

  if (permissions.canViewInventory && stockAlerts.length > 0) {
    rightCards.unshift(
      <OverviewCard key="alerts" title="Needs attention">
        {stockAlerts.slice(0, 4).map((alert) => (
          <OverviewInfoRow
            key={alert.id}
            left={alert.name}
            badge={alert.badge}
            variant="w"
          />
        ))}
      </OverviewCard>
    );
  }

  if (rightCards.length === 0 && permissions.canViewAppointments) {
    rightCards.push(
      <DoctorsOnDutyCard key="doctors-on-duty" practitioners={data.practitioners} />
    );
  }

  return (
    <>
      {kpis.length > 0 && (
        <div className="ov-stats">
          {kpis.slice(0, 5).map((kpi, idx) => (
            <OverviewStatCard
              key={kpi.label}
              label={kpi.label}
              value={kpi.value}
              highlighted={idx === 0}
            />
          ))}
        </div>
      )}

      <div className="ov-cols">
        <div className="ov-stack">{leftCards}</div>
        <div className="ov-stack">{rightCards}</div>
      </div>
    </>
  );
}
