"use client";

import React, { useMemo } from "react";
import { RoleOverviewProps } from "./types";
import {
  buildTokenMap,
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

export default function NurseOverview({
  data,
  permissions,
  stageOverrides,
  vitalsDoneIds,
  onSetStage,
  onMarkVitalsDone,
  onNavigateTab,
}: RoleOverviewProps) {
  const activeAppointments = useMemo(
    () => sortAppointmentsByTime(data.appointments),
    [data.appointments]
  );

  const tokenMap = useMemo(
    () => buildTokenMap(activeAppointments),
    [activeAppointments]
  );

  const stageCounts = useMemo(
    () => summarizeAppointments(activeAppointments, stageOverrides),
    [activeAppointments, stageOverrides]
  );

  const { vitalsPending, vitalsDoneCount } = useMemo(() => {
    const pending = [];
    let done = 0;
    for (const appt of activeAppointments) {
      const stage = resolveAppointmentStage(appt, stageOverrides);
      if (vitalsDoneIds[appt.id] || stage === "Done") {
        done++;
      } else {
        pending.push(appt);
      }
    }
    return { vitalsPending: pending, vitalsDoneCount: done };
  }, [activeAppointments, stageOverrides, vitalsDoneIds]);

  return (
    <>
      <div className="ov-stats">
        <OverviewStatCard
          label="Vitals pending"
          value={vitalsPending.length}
          highlighted
        />
        <OverviewStatCard label="Vitals done" value={vitalsDoneCount} />
        <OverviewStatCard
          label="In clinic now"
          value={stageCounts.checkedIn + stageCounts.withDoctor}
        />
        <OverviewStatCard label="Completed today" value={stageCounts.done} />
      </div>

      <div className="ov-cols">
        <div className="ov-stack">
          <OverviewCard title="Waiting for vitals">
            {vitalsPending.length === 0 ? (
              <div className="ov-empty">All vitals recorded for today.</div>
            ) : (
              vitalsPending.map((appt) => {
                const stage = resolveAppointmentStage(appt, stageOverrides);
                return (
                  <OverviewQueueItem
                    key={appt.id}
                    token={tokenMap.get(appt.id) ?? 1}
                    appointment={appt}
                    stage={stage}
                    actions={
                      <>
                        {stage === "Booked" && (
                          <button
                            type="button"
                            className="ov-btn"
                            onClick={() => onSetStage(appt.id, "Checked in")}
                          >
                            Check in
                          </button>
                        )}
                        <button
                          type="button"
                          className="ov-btn p"
                          onClick={() => onMarkVitalsDone(appt.id)}
                        >
                          Record vitals
                        </button>
                      </>
                    }
                  />
                );
              })
            )}
          </OverviewCard>
        </div>

        <div className="ov-stack">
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

          <OverviewCard title="Clinical care scope">
            <div className="ov-s">
              Coordinate patient check-ins and vitals readiness. Completing clinical
              consultations and clinic settings are restricted to doctors and clinic
              administrators.
            </div>
          </OverviewCard>
        </div>
      </div>
    </>
  );
}
