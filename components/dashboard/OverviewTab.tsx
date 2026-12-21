"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Check, Copy, ExternalLink, Globe, Loader2 } from "lucide-react";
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
  hasInventoryAccess,
  InventoryItem,
  InventorySummaryResponse,
  isDoctorRole,
  listStaff,
  Practitioner,
  StaffMember,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import { formatDateToYYYYMMDD } from "./calendar/calendarUtils";
import { DashboardTabId } from "./DashboardShell";
import AdminOverview from "./overview/AdminOverview";
import DoctorOverview from "./overview/DoctorOverview";
import NurseOverview from "./overview/NurseOverview";
import ReceptionistOverview from "./overview/ReceptionistOverview";
import PharmacistOverview from "./overview/PharmacistOverview";
import { OverviewData, OverviewRole, RoleOverviewProps } from "./overview/types";
import {
  formatOverviewDate,
  getRoleSubtitleLabel,
  getTimeGreeting,
  resolveOverviewRole,
} from "./overview/overviewUtils";

const ROLE_VIEW_MAP: Record<OverviewRole, React.ComponentType<RoleOverviewProps>> = {
  Admin: AdminOverview,
  Doctor: DoctorOverview,
  Nurse: NurseOverview,
  Receptionist: ReceptionistOverview,
  Pharmacist: PharmacistOverview,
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
  const canManageStaff = doctor.can_manage_staff !== false;
  const canManageInventory = hasInventoryAccess(doctor);
  const overviewRole = useMemo(
    () => resolveOverviewRole({ user_type: doctor.user_type, role: doctor.role }),
    [doctor.user_type, doctor.role]
  );

  const clinicSlug = doctor.tenant?.slug || profile?.tenant_slug || "";
  const bookingUrl = clinicSlug ? buildClinicSubdomainUrl(clinicSlug, "/") : "";
  const [copiedBookingUrl, setCopiedBookingUrl] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
  const [stageOverrides, setStageOverrides] = useState<
    Record<string, "Checked in" | "With doctor">
  >({});
  const [vitalsDoneIds, setVitalsDoneIds] = useState<Record<string, boolean>>({});
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);

  const fetchSeqRef = useRef(0);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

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

      const needsAppointments = overviewRole !== "Pharmacist";
      const needsPractitioners =
        overviewRole === "Admin" ||
        overviewRole === "Nurse" ||
        overviewRole === "Receptionist";
      const needsStaff = overviewRole === "Admin" && canManageStaff;
      const needsWorkingHours = overviewRole === "Doctor";
      const needsInventory =
        canManageInventory &&
        (overviewRole === "Admin" || overviewRole === "Pharmacist");

      const [apptsRes, practRes, staffRes, whRes, invSumRes, invItemsRes] =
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
            ? getInventoryItems({ include_inactive: false, page_size: 50 })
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
      }

      if (invItemsRes.status === "fulfilled" && invItemsRes.value) {
        setInventoryAlerts(invItemsRes.value.items || []);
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
  }, [overviewRole, canManageStaff, canManageInventory]);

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
      canManageStaff,
      canManageInventory,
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
      canManageStaff,
      canManageInventory,
    ]
  );

  const roleProps: RoleOverviewProps = {
    data: overviewData,
    stageOverrides,
    vitalsDoneIds,
    actionLoadingId,
    onSetStage: handleSetStage,
    onMarkVitalsDone: handleMarkVitalsDone,
    onCompleteAppointment: handleCompleteAppointment,
    onNavigateTab,
  };

  const renderTopActions = () => {
    if (overviewRole === "Admin") {
      return (
        <>
          <button
            type="button"
            className="ov-btn p"
            onClick={() => onNavigateTab("appointment")}
          >
            + Book appointment
          </button>
          {canManageStaff && (
            <button
              type="button"
              className="ov-btn"
              onClick={() => onNavigateTab("staff")}
            >
              + Add staff
            </button>
          )}
          {canManageInventory && (
            <button
              type="button"
              className="ov-btn"
              onClick={() => onNavigateTab("inventory")}
            >
              Inventory
            </button>
          )}
        </>
      );
    }
    if (overviewRole === "Doctor") {
      return (
        <button
          type="button"
          className="ov-btn p"
          onClick={() => onNavigateTab("appointment")}
        >
          My schedule
        </button>
      );
    }
    if (overviewRole === "Nurse") {
      return (
        <button
          type="button"
          className="ov-btn p"
          onClick={() => onNavigateTab("appointment")}
        >
          Open schedule
        </button>
      );
    }
    if (overviewRole === "Pharmacist") {
      return (
        <>
          <button
            type="button"
            className="ov-btn p"
            onClick={() => onNavigateTab("inventory")}
          >
            Dispatch stock
          </button>
          <button
            type="button"
            className="ov-btn"
            onClick={() => onNavigateTab("inventory")}
          >
            View inventory
          </button>
        </>
      );
    }
    return null;
  };

  return (
    <div className="ov-wrap">
      <div className="ov-hd">
        <div>
          <h1>
            {getTimeGreeting()}, {formattedDoctorName}
          </h1>
          <div className="ov-s">
            {getRoleSubtitleLabel(overviewRole, doctor.role)} {"\u00b7"}{" "}
            {formatOverviewDate(todayStr)}
          </div>
        </div>
        <div className="ov-acts">{renderTopActions()}</div>
      </div>

      {bookingUrl && (
        <div className="bg-white border border-hospital-border rounded-2xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-brand-50 text-brand-700 flex items-center justify-center shrink-0">
              <Globe className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-hospital-textSubtle">
                Patient Booking Link
              </div>
              <a
                href={bookingUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs font-semibold text-brand-700 hover:underline truncate block"
              >
                {bookingUrl}
              </a>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(bookingUrl).then(() => {
                  setCopiedBookingUrl(true);
                  if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
                  copyTimerRef.current = setTimeout(() => {
                    setCopiedBookingUrl(false);
                    copyTimerRef.current = null;
                  }, 2000);
                });
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-hospital-border bg-white hover:bg-hospital-surface text-xs font-semibold text-hospital-textMain transition-colors"
            >
              {copiedBookingUrl ? (
                <>
                  <Check className="w-3.5 h-3.5 text-brand-600" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-hospital-textMuted" />
                  <span>Copy link</span>
                </>
              )}
            </button>
            <a
              href={bookingUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-brand-50 text-brand-700 hover:bg-brand-100 text-xs font-semibold transition-colors"
            >
              <span>Open</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      )}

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
      ) : (
        React.createElement(ROLE_VIEW_MAP[overviewRole], roleProps)
      )}
    </div>
  );
}
