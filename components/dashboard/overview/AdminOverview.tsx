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
  InventorySnapshotCard,
  OverviewCard,
  OverviewInfoRow,
  OverviewQueueItem,
  OverviewStatCard,
  StaffOnDutyCard,
} from "./OverviewPrimitives";

export default function AdminOverview({
  data,
  permissions,
  stageOverrides,
  onNavigateTab,
  onOpenNewSale,
}: RoleOverviewProps) {
  const activeAppointments = useMemo(
    () => sortAppointmentsByTime(data.appointments),
    [data.appointments]
  );

  const stageCounts = useMemo(
    () => summarizeAppointments(activeAppointments, stageOverrides),
    [activeAppointments, stageOverrides]
  );

  const activeStaff = useMemo(
    () => data.staffMembers.filter((s) => s.status === "active"),
    [data.staffMembers]
  );

  const doctorProgress = useMemo(
    () => computeDoctorProgress(data.practitioners, activeAppointments),
    [data.practitioners, activeAppointments]
  );

  const stockAlerts = useMemo(
    () => buildStockAlerts(data.inventoryAlerts),
    [data.inventoryAlerts]
  );

  const lowOrOutCount = getLowOrOutStockCount(data.inventorySummary);
  const totalToday = Math.max(data.todayTotalCount, activeAppointments.length);

  return (
    <>
      <div className="ov-stats">
        <OverviewStatCard
          label="Appointments today"
          value={totalToday}
          highlighted
        />
        <OverviewStatCard label="Consulted" value={stageCounts.done} />
        <OverviewStatCard
          label="In clinic now"
          value={stageCounts.checkedIn + stageCounts.withDoctor}
        />
        <OverviewStatCard label="Booked" value={stageCounts.booked} />
        {permissions.canViewInventory && data.inventorySummary ? (
          <OverviewStatCard label="Stock alerts" value={lowOrOutCount} />
        ) : permissions.canManageStaff ? (
          <OverviewStatCard label="Active staff" value={activeStaff.length} />
        ) : null}
      </div>

      <div className="ov-cols">
        <div className="ov-stack">
          <OverviewCard title="Doctors today">
            {doctorProgress.length === 0 ? (
              <div className="ov-empty">
                No active doctors in clinic roster. Add a doctor in Manage Staff.
              </div>
            ) : (
              doctorProgress.map((doc) => (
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
              ))
            )}
          </OverviewCard>

          <OverviewCard title="Appointments">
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
        </div>

        <div className="ov-stack">
          <OverviewCard title="Needs attention">
            {stockAlerts.length === 0 && doctorProgress.length > 0 ? (
              <div className="ov-empty">Everything looks on track today.</div>
            ) : (
              <>
                {doctorProgress.length === 0 && (
                  <OverviewInfoRow
                    left="No active doctors configured"
                    badge="Staff"
                    variant="w"
                  />
                )}
                {stockAlerts.slice(0, 4).map((alert) => (
                  <OverviewInfoRow
                    key={alert.id}
                    left={alert.name}
                    badge={alert.badge}
                    variant="w"
                  />
                ))}
              </>
            )}
          </OverviewCard>

          {permissions.canViewInventory && (
            <InventorySnapshotCard
              summary={data.inventorySummary}
              items={data.inventoryAlerts}
              canDispatch={permissions.canDispatchInventory}
              onNavigateTab={onNavigateTab}
              onOpenNewSale={onOpenNewSale ? () => onOpenNewSale() : undefined}
            />
          )}

          {permissions.canManageStaff && (
            <StaffOnDutyCard staffMembers={data.staffMembers} />
          )}
        </div>
      </div>
    </>
  );
}
