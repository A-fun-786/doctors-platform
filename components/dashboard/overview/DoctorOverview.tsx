"use client";

import React, { useMemo } from "react";
import { format12Hour } from "../calendar/calendarUtils";
import { RoleOverviewProps } from "./types";
import {
  buildTodaySessions,
  buildTokenMap,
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

export default function DoctorOverview({
  data,
  permissions,
  stageOverrides,
  actionLoadingId,
  onSetStage,
  onCompleteAppointment,
  onNavigateTab,
}: RoleOverviewProps) {
  const myAppointments = useMemo(
    () => sortAppointmentsByTime(data.appointments),
    [data.appointments]
  );

  const tokenMap = useMemo(() => buildTokenMap(myAppointments), [myAppointments]);
  const stageCounts = useMemo(
    () => summarizeAppointments(myAppointments, stageOverrides),
    [myAppointments, stageOverrides]
  );

  const { currentPatient, followUpList, queueList } = useMemo(() => {
    let activePatient = null;
    const followUps = [];
    const queue = [];
    for (const appt of myAppointments) {
      const stage = resolveAppointmentStage(appt, stageOverrides);
      if (appt.notes?.toLowerCase().includes("follow-up")) {
        followUps.push(appt);
      }
      if (stage === "With doctor" && !activePatient) {
        activePatient = appt;
      } else if (stage !== "Done" && stage !== "With doctor") {
        queue.push(appt);
      }
    }
    return { currentPatient: activePatient, followUpList: followUps, queueList: queue };
  }, [myAppointments, stageOverrides]);

  const sessions = useMemo(
    () => buildTodaySessions(data.todayStr, data.workingHours),
    [data.todayStr, data.workingHours]
  );

  return (
    <>
      <div className="ov-stats">
        <OverviewStatCard
          label="My appointments"
          value={myAppointments.length}
          highlighted
        />
        <OverviewStatCard label="Seen" value={stageCounts.done} />
        <OverviewStatCard label="Waiting now" value={stageCounts.checkedIn} />
        <OverviewStatCard label="Follow-ups" value={followUpList.length} />
      </div>

      <div className="ov-cols">
        <div className="ov-stack">
          <OverviewCard title="In consultation">
            {currentPatient ? (
              <OverviewQueueItem
                token={tokenMap.get(currentPatient.id) ?? 1}
                appointment={currentPatient}
                stage="With doctor"
                actions={
                  permissions.canCompleteAppointments ? (
                    <button
                      type="button"
                      className="ov-btn p"
                      disabled={actionLoadingId === currentPatient.id}
                      onClick={() => void onCompleteAppointment(currentPatient.id)}
                    >
                      {actionLoadingId === currentPatient.id ? "Finishing..." : "Finish"}
                    </button>
                  ) : undefined
                }
              />
            ) : (
              <div className="ov-empty">
                No patient inside. Start the next one from your queue.
              </div>
            )}
          </OverviewCard>

          <OverviewCard title="Waiting and upcoming">
            {queueList.length === 0 ? (
              <div className="ov-empty">Queue is empty.</div>
            ) : (
              queueList.map((appt) => {
                const stage = resolveAppointmentStage(appt, stageOverrides);
                return (
                  <OverviewQueueItem
                    key={appt.id}
                    token={tokenMap.get(appt.id) ?? 1}
                    appointment={appt}
                    stage={stage}
                    actions={
                      stage === "Checked in" ? (
                        <button
                          type="button"
                          className="ov-btn p"
                          onClick={() => onSetStage(appt.id, "With doctor")}
                        >
                          Start
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="ov-btn"
                          onClick={() => onSetStage(appt.id, "With doctor")}
                        >
                          Start consult
                        </button>
                      )
                    }
                  />
                );
              })
            )}
          </OverviewCard>
        </div>

        <div className="ov-stack">
          <OverviewCard title="My sessions today">
            {sessions.length === 0 ? (
              <div className="ov-empty">No shifts configured for today.</div>
            ) : (
              sessions.map((s) => (
                <OverviewInfoRow
                  key={`${s.label}-${s.range}`}
                  left={s.label}
                  badge={s.range}
                  variant={s.isBreak ? "" : "g"}
                />
              ))
            )}
          </OverviewCard>

          <OverviewCard title="Follow-ups due">
            {followUpList.length === 0 ? (
              <div className="ov-empty">None scheduled today.</div>
            ) : (
              followUpList.map((appt) => (
                <OverviewInfoRow
                  key={appt.id}
                  left={appt.patient_name}
                  badge={format12Hour(appt.start_time.slice(0, 5))}
                  variant=""
                />
              ))
            )}
          </OverviewCard>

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
