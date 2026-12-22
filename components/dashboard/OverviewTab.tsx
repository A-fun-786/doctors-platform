"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Loader2 } from "lucide-react";
import {
  AppointmentEntry,
  buildClinicSubdomainUrl,
  completeAppointment,
  DoctorMeResponse,
  DoctorProfileResponse,
  DoctorWorkingHoursResponse,
  getClinicPractitioners,
  getDoctorAppointments,
  getDoctorWorkingHours,
  getInventoryItems,
  getInventorySummary,
  getInventoryTransactions,
  InventoryItem,
  InventorySummaryResponse,
  InventoryTransaction,
  isDoctorRole,
  listStaff,
  Practitioner,
  StaffMember,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import { formatDateToYYYYMMDD } from "./calendar/calendarUtils";
import { DashboardTabId } from "./DashboardShell";
import AdminOverview from "./overview/AdminOverview";
import CustomRoleOverview from "./overview/CustomRoleOverview";
import DoctorOverview from "./overview/DoctorOverview";
import NurseOverview from "./overview/NurseOverview";
import OverviewBookModal from "./overview/OverviewBookModal";
import PharmacySaleView from "./overview/PharmacySaleView";
import ReceptionistOverview from "./overview/ReceptionistOverview";
import PharmacistOverview from "./overview/PharmacistOverview";
import { OverviewData, OverviewRole, RoleOverviewProps } from "./overview/types";
import {
  formatOverviewDate,
  getRoleSubtitleLabel,
  getTimeGreeting,
  resolveOverviewPermissions,
} from "./overview/overviewUtils";

const ROLE_VIEW_MAP: Record<OverviewRole, React.ComponentType<RoleOverviewProps>> = {
  Admin: AdminOverview,
  Doctor: DoctorOverview,
  Nurse: NurseOverview,
  Receptionist: ReceptionistOverview,
  Pharmacist: PharmacistOverview,
  Other: CustomRoleOverview,
};

interface OverviewTabProps {
  doctor: DoctorMeResponse;
  profile?: DoctorProfileResponse | null;
  onNavigateTab: (tab: DashboardTabId) => void;
}

export default function OverviewTab({
  doctor,
  profile,
  onNavigateTab,
}: OverviewTabProps) {
  const isStaff = doctor.user_type === "staff";
  const isStaffDoctor = isStaff && isDoctorRole(doctor.role);
  const permissions = useMemo(
    () =>
      resolveOverviewPermissions({
        user_type: doctor.user_type,
        role: doctor.role,
        can_manage_staff: doctor.can_manage_staff,
        can_manage_inventory: doctor.can_manage_inventory,
        scope: doctor.scope,
      }),
    [
      doctor.user_type,
      doctor.role,
      doctor.can_manage_staff,
      doctor.can_manage_inventory,
      doctor.scope,
    ]
  );
  const overviewRole = permissions.role;

  const clinicSlug = doctor.tenant?.slug || profile?.tenant_slug || "";

  const [todayStr, setTodayStr] = useState<string>(() =>
    formatDateToYYYYMMDD(new Date())
  );
  const [todayTotalCount, setTodayTotalCount] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [appointments, setAppointments] = useState<AppointmentEntry[]>([]);
  const [practitioners, setPractitioners] = useState<Practitioner[]>([]);
  const [staffMembers, setStaffMembers] = useState<StaffMember[]>([]);
  const [workingHours, setWorkingHours] = useState<DoctorWorkingHoursResponse | null>(null);
  const [inventorySummary, setInventorySummary] = useState<InventorySummaryResponse | null>(null);
  const [inventoryAlerts, setInventoryAlerts] = useState<InventoryItem[]>([]);
  const [inventoryTransactions, setInventoryTransactions] = useState<InventoryTransaction[]>([]);
  const [stageOverrides, setStageOverrides] = useState<
    Record<string, "Checked in" | "With doctor">
  >({});
  const [vitalsDoneIds, setVitalsDoneIds] = useState<Record<string, boolean>>({});
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
  const [saleMode, setSaleMode] = useState<{
    open: boolean;
    initialItem?: InventoryItem | null;
  }>({ open: false, initialItem: null });
  const [bookModalOpen, setBookModalOpen] = useState(false);

  const fetchSeqRef = useRef(0);

  const formattedDoctorName = useMemo(() => {
    const name = doctor.full_name?.trim() || (isStaff ? "User" : "Admin");
    if (!isStaffDoctor) return name;
    return name.toLowerCase().startsWith("dr.") ? name : `Dr. ${name}`;
  }, [doctor.full_name, isStaff, isStaffDoctor]);

  const loadOverviewData = useCallback(async () => {
    const seq = ++fetchSeqRef.current;
    try {
      setLoading(true);
      setError(null);

      const currentToday = formatDateToYYYYMMDD(new Date());
      setTodayStr(currentToday);

      const needsAppointments = permissions.canViewAppointments;
      const needsPractitioners =
        permissions.canViewAppointments && overviewRole !== "Doctor";
      const needsStaff = permissions.canManageStaff;
      const needsWorkingHours = overviewRole === "Doctor";
      const needsInventory = permissions.canViewInventory;
      const needsInventoryTx =
        permissions.canViewInventory && overviewRole === "Pharmacist";

      const [apptsRes, practRes, staffRes, whRes, invSumRes, invItemsRes, invTxRes] =
        await Promise.allSettled([
          needsAppointments
            ? getDoctorAppointments({
                from: currentToday,
                to: currentToday,
                page_size: 100,
              })
            : Promise.resolve(null),
          needsPractitioners ? getClinicPractitioners() : Promise.resolve(null),
          needsStaff ? listStaff({ status: "active" }) : Promise.resolve(null),
          needsWorkingHours ? getDoctorWorkingHours() : Promise.resolve(null),
          needsInventory ? getInventorySummary() : Promise.resolve(null),
          needsInventory
            ? getInventoryItems({ include_inactive: false, page_size: 100 })
            : Promise.resolve(null),
          needsInventoryTx
            ? getInventoryTransactions({ page_size: 100 })
            : Promise.resolve(null),
        ]);

      if (seq !== fetchSeqRef.current) return;

      if (apptsRes.status === "fulfilled" && apptsRes.value) {
        const items = apptsRes.value.items || [];
        setAppointments(items);
        setTodayTotalCount(apptsRes.value.total ?? items.length);
      } else if (apptsRes.status === "rejected" && needsAppointments) {
        setError(apptsRes.reason?.message || "Failed to load today's appointments");
      }

      if (practRes.status === "fulfilled" && practRes.value) {
        setPractitioners(practRes.value);
      }

      if (staffRes.status === "fulfilled" && staffRes.value) {
        setStaffMembers(staffRes.value || []);
      }

      if (whRes.status === "fulfilled" && whRes.value) {
        setWorkingHours(whRes.value);
      }

      if (invSumRes.status === "fulfilled" && invSumRes.value) {
        setInventorySummary(invSumRes.value);
      } else if (invSumRes.status === "rejected" && overviewRole === "Pharmacist") {
        setError(invSumRes.reason?.message || "Failed to load inventory summary");
      }

      if (invItemsRes.status === "fulfilled" && invItemsRes.value) {
        setInventoryAlerts(invItemsRes.value.items || []);
      } else if (invItemsRes.status === "rejected" && overviewRole === "Pharmacist") {
        setError(invItemsRes.reason?.message || "Failed to load inventory items");
      }

      if (invTxRes.status === "fulfilled" && invTxRes.value) {
        setInventoryTransactions(invTxRes.value.items || []);
      } else if (invTxRes.status === "rejected" && overviewRole === "Pharmacist") {
        setError(invTxRes.reason?.message || "Failed to load sales history");
      }
    } catch (err: unknown) {
      if (seq !== fetchSeqRef.current) return;
      logger.warn("OverviewTab", "Failed to load role overview data", {
        error: err instanceof Error ? err.message : String(err),
      });
      setError(err instanceof Error ? err.message : "Failed to load overview data");
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }, [
    overviewRole,
    permissions.canViewAppointments,
    permissions.canManageStaff,
    permissions.canViewInventory,
  ]);

  useEffect(() => {
    void loadOverviewData();
  }, [loadOverviewData]);

  const handleSetStage = useCallback(
    (appointmentId: string, stage: "Checked in" | "With doctor") => {
      setStageOverrides((prev) => ({ ...prev, [appointmentId]: stage }));
    },
    []
  );

  const handleMarkVitalsDone = useCallback((appointmentId: string) => {
    setVitalsDoneIds((prev) => ({ ...prev, [appointmentId]: true }));
  }, []);

  const handleCompleteAppointment = useCallback(
    async (appointmentId: string) => {
      if (!isStaffDoctor || actionLoadingId) return;
      setActionLoadingId(appointmentId);
      try {
        await completeAppointment(appointmentId);
        setAppointments((prev) =>
          prev.map((a) =>
            a.id === appointmentId ? { ...a, status: "COMPLETED" } : a
          )
        );
        setStageOverrides((prev) => {
          if (!(appointmentId in prev)) return prev;
          const next = { ...prev };
          delete next[appointmentId];
          return next;
        });
      } catch (err: unknown) {
        logger.warn("OverviewTab", "Failed to complete appointment from overview", {
          appointmentId,
          error: err instanceof Error ? err.message : String(err),
        });
        setError(
          err instanceof Error ? err.message : "Failed to mark appointment completed"
        );
      } finally {
        setActionLoadingId(null);
      }
    },
    [isStaffDoctor, actionLoadingId]
  );

  const overviewData: OverviewData = useMemo(
    () => ({
      todayStr,
      todayTotalCount,
      appointments,
      practitioners,
      staffMembers,
      workingHours,
      inventorySummary,
      inventoryAlerts,
      inventoryTransactions,
    }),
    [
      todayStr,
      todayTotalCount,
      appointments,
      practitioners,
      staffMembers,
      workingHours,
      inventorySummary,
      inventoryAlerts,
      inventoryTransactions,
    ]
  );

  const handleOpenNewSale = useCallback((item?: InventoryItem) => {
    setSaleMode({ open: true, initialItem: item ?? null });
  }, []);

  const roleProps: RoleOverviewProps = {
    data: overviewData,
    permissions,
    stageOverrides,
    vitalsDoneIds,
    actionLoadingId,
    onSetStage: handleSetStage,
    onMarkVitalsDone: handleMarkVitalsDone,
    onCompleteAppointment: handleCompleteAppointment,
    onNavigateTab,
    onOpenNewSale: permissions.canDispatchInventory ? handleOpenNewSale : undefined,
    onOpenBookModal: permissions.canBookAppointments
      ? () => setBookModalOpen(true)
      : undefined,
  };

  const renderTopActions = () => {
    if (saleMode.open || overviewRole === "Admin") {
      return null;
    }

    const actions: React.ReactNode[] = [];

    if (overviewRole === "Doctor") {
      actions.push(
        <button
          key="schedule"
          type="button"
          className="ov-btn p"
          onClick={() => onNavigateTab("appointment")}
        >
          My schedule
        </button>
      );
    } else if (overviewRole === "Nurse") {
      actions.push(
        <button
          key="schedule"
          type="button"
          className="ov-btn p"
          onClick={() => onNavigateTab("appointment")}
        >
          Open schedule
        </button>
      );
    } else if (overviewRole === "Pharmacist") {
      if (permissions.canDispatchInventory) {
        actions.push(
          <button
            key="dispatch"
            type="button"
            className="ov-btn p"
            onClick={() => handleOpenNewSale()}
          >
            + New sale
          </button>
        );
      }
      if (permissions.canViewInventory) {
        actions.push(
          <button
            key="inventory"
            type="button"
            className={permissions.canDispatchInventory ? "ov-btn" : "ov-btn p"}
            onClick={() => onNavigateTab("inventory")}
          >
            View inventory
          </button>
        );
      }
    } else if (overviewRole === "Other") {
      if (permissions.canBookAppointments) {
        actions.push(
          <button
            key="book"
            type="button"
            className="ov-btn p"
            onClick={() => setBookModalOpen(true)}
          >
            + Book appointment
          </button>
        );
      }
    }

    if (overviewRole !== "Pharmacist" && permissions.canViewInventory) {
      actions.push(
        <button
          key="inventory"
          type="button"
          className="ov-btn"
          onClick={() => onNavigateTab("inventory")}
        >
          {permissions.canDispatchInventory ? "Inventory" : "View inventory"}
        </button>
      );
    }

    if (permissions.canManageStaff) {
      actions.push(
        <button
          key="staff"
          type="button"
          className={actions.length === 0 ? "ov-btn p" : "ov-btn"}
          onClick={() => onNavigateTab("staff")}
        >
          + Add staff
        </button>
      );
    }

    return actions.length > 0 ? actions : null;
  };

  return (
    <div className="ov-wrap">
      <div className="ov-hd">
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          {saleMode.open && (
            <button
              type="button"
              className="ov-btn"
              onClick={() => setSaleMode({ open: false, initialItem: null })}
            >
              {"\u2190"} Back to overview
            </button>
          )}
          <div>
            <h1>
              {saleMode.open
                ? "New sale"
                : `${getTimeGreeting()}, ${formattedDoctorName}`}
            </h1>
            <div className="ov-s">
              {getRoleSubtitleLabel(overviewRole, doctor.role)} {"\u00b7"}{" "}
              {formatOverviewDate(todayStr)}
            </div>
          </div>
        </div>
        <div className="ov-acts">{renderTopActions()}</div>
      </div>

      {error && (
        <div
          role="status"
          className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="ov-card" style={{ alignItems: "center", padding: "40px 16px" }}>
          <div className="flex items-center gap-2 ov-s">
            <Loader2 className="w-4 h-4 animate-spin text-brand-600" />
            <span>Loading overview...</span>
          </div>
        </div>
      ) : saleMode.open ? (
        <PharmacySaleView
          clinicName={
            profile?.clinic_name ||
            doctor.tenant?.clinic_name ||
            doctor.tenant?.slug ||
            "Clinic"
          }
          clinicDomain={clinicSlug ? buildClinicSubdomainUrl(clinicSlug, "/") : undefined}
          inventoryItems={inventoryAlerts}
          initialItem={saleMode.initialItem}
          onSaleCompleted={() => {
            setSaleMode({ open: false, initialItem: null });
            void loadOverviewData();
          }}
        />
      ) : (
        React.createElement(ROLE_VIEW_MAP[overviewRole], roleProps)
      )}

      {permissions.canBookAppointments && (
        <OverviewBookModal
          isOpen={bookModalOpen}
          onClose={() => setBookModalOpen(false)}
          defaultDate={todayStr}
          practitioners={practitioners}
          onSuccess={() => {
            setBookModalOpen(false);
            void loadOverviewData();
          }}
        />
      )}
    </div>
  );
}
