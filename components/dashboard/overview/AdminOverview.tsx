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
  OverviewCard,
  OverviewInfoRow,
  OverviewQueueItem,
  OverviewStatCard,
} from "./OverviewPrimitives";

export default function AdminOverview({
  data,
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
        {data.canManageInventory && data.inventorySummary ? (
          <OverviewStatCard label="Stock alerts" value={lowOrOutCount} />
        ) : (
          <OverviewStatCard label="Active staff" value={activeStaff.length} />
        )}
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

          {data.canManageInventory && data.inventorySummary && (
            <OverviewCard title="Pharmacy & inventory">
              <OverviewInfoRow
                left="Total active items"
                badge={String(data.inventorySummary.total_items)}
                variant="g"
              />
              <OverviewInfoRow
                left="Low or out of stock"
                badge={String(lowOrOutCount)}
                variant={lowOrOutCount > 0 ? "w" : "g"}
              />
              <OverviewInfoRow
                left="Expiring soon"
                badge={String(data.inventorySummary.expiring_soon_count)}
                variant={data.inventorySummary.expiring_soon_count > 0 ? "w" : "g"}
              />
              <div className="ov-acts" style={{ marginTop: 4 }}>
                <button
                  type="button"
                  className="ov-btn"
                  onClick={() => onNavigateTab("inventory")}
                >
                  Open inventory
                </button>
              </div>
            </OverviewCard>
          )}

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
        </div>
      </div>
    </>
  );
}
