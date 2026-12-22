"use client";

import React, { useMemo } from "react";
import { RoleOverviewProps } from "./types";
import {
  resolveAppointmentStage,
  sortAppointmentsByTime,
  summarizeAppointments,
} from "./overviewUtils";
import {
  DoctorsOnDutyCard,
  InventorySnapshotCard,
  OverviewCard,
  OverviewQueueItem,
  OverviewStatCard,
  StaffOnDutyCard,
} from "./OverviewPrimitives";

export default function ReceptionistOverview({
  data,
  permissions,
  stageOverrides,
  onSetStage,
  onNavigateTab,
  onOpenBookModal,
}: RoleOverviewProps) {
  const activeAppointments = useMemo(
    () => sortAppointmentsByTime(data.appointments),
    [data.appointments]
  );

  const stageCounts = useMemo(
    () => summarizeAppointments(activeAppointments, stageOverrides),
    [activeAppointments, stageOverrides]
  );

  return (
    <>
      <div className="ov-stats">
        <OverviewStatCard
          label="Yet to arrive"
          value={stageCounts.booked}
          highlighted
        />
        <OverviewStatCard label="Waiting" value={stageCounts.checkedIn} />
        <OverviewStatCard label="With doctor" value={stageCounts.withDoctor} />
        <OverviewStatCard label="Done today" value={stageCounts.done} />
      </div>

      <div className="ov-cols">
        <div className="ov-stack">
          <OverviewCard title="Today’s appointments">
            {activeAppointments.length === 0 ? (
              <div className="ov-empty">No appointments scheduled for today.</div>
            ) : (
              activeAppointments.map((appt, idx) => {
                const stage = resolveAppointmentStage(appt, stageOverrides);
                let actionNode: React.ReactNode = null;
                if (stage === "Booked") {
                  actionNode = (
                    <button
                      type="button"
                      className="ov-btn p"
                      onClick={() => onSetStage(appt.id, "Checked in")}
                    >
                      Check in
                    </button>
                  );
                } else if (stage === "Checked in") {
                  actionNode = (
                    <button
                      type="button"
                      className="ov-btn p"
                      onClick={() => onSetStage(appt.id, "With doctor")}
                    >
                      Send to doctor
                    </button>
                  );
                } else if (stage === "With doctor") {
                  actionNode = <span className="ov-s">In consultation</span>;
                } else if (stage === "Done") {
                  actionNode = <span className="ov-s">Completed</span>;
                }

                return (
                  <OverviewQueueItem
                    key={appt.id}
                    token={idx + 1}
                    appointment={appt}
                    stage={stage}
                    actions={actionNode}
                  />
                );
              })
            )}
          </OverviewCard>
        </div>

        <div className="ov-stack">
          <OverviewCard title="Quick actions">
            <div className="ov-acts">
              {permissions.canBookAppointments && (
                <button
                  type="button"
                  className="ov-btn p"
                  onClick={() =>
                    onOpenBookModal
                      ? onOpenBookModal()
                      : onNavigateTab("appointment")
                  }
                >
                  + Book appointment
                </button>
              )}
              <button
                type="button"
                className="ov-btn"
                onClick={() => onNavigateTab("appointment")}
              >
                Open schedule
              </button>
              {permissions.canViewInventory && (
                <button
                  type="button"
                  className="ov-btn"
                  onClick={() => onNavigateTab("inventory")}
                >
                  Open inventory
                </button>
              )}
            </div>
          </OverviewCard>

          <DoctorsOnDutyCard practitioners={data.practitioners} />

          {permissions.canViewInventory && (
            <InventorySnapshotCard
              summary={data.inventorySummary}
              items={data.inventoryAlerts}
              canDispatch={permissions.canDispatchInventory}
              onNavigateTab={onNavigateTab}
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
