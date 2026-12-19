"use client";

import React, { useEffect, useState, useMemo } from "react";
import { AlertCircle } from "lucide-react";
import {
  DoctorMeResponse,
  DoctorProfileResponse,
  AppointmentEntry,
  StaffMember,
  InventorySummaryResponse,
  InventoryItem,
  getDoctorAppointments,
  getInventoryItems,
  getInventorySummary,
  hasInventoryAccess,
  isDoctorRole,
  listStaff,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import { formatDateToYYYYMMDD } from "./calendar/calendarUtils";
import { DashboardTabId } from "./DashboardShell";
import OverviewKpiGrid from "./overview/OverviewKpiGrid";
import OverviewAnalyticsRow from "./overview/OverviewAnalyticsRow";
import OverviewOperationsRow from "./overview/OverviewOperationsRow";
import OverviewTodayAppointments from "./overview/OverviewTodayAppointments";
import {
  buildDoctorLoadRows,
  buildStatusBreakdown,
  buildWeeklyVolumeSeries,
  collectAppointmentPages,
  computeCompletionRate,
  computeNextUpcomingLabel,
  countRemainingToday,
  selectInventoryAlertItems,
  summarizeInventoryUnits,
  type OverviewKpiSummary,
} from "./overview/overviewTypes";

interface OverviewTabProps {
  doctor: DoctorMeResponse;
  /** Retained for API compatibility with the dashboard page. */
  profile?: DoctorProfileResponse | null;
  onNavigateTab: (tab: DashboardTabId) => void;
}

export default function OverviewTab({
  doctor,
  onNavigateTab,
}: OverviewTabProps) {
  const [loading, setLoading] = useState(true);
  const [todayAppointments, setTodayAppointments] = useState<AppointmentEntry[]>([]);
  const [weeklyAppointments, setWeeklyAppointments] = useState<AppointmentEntry[]>([]);
  const [todayTotalCount, setTodayTotalCount] = useState<number>(0);
  const [totalBookedCount, setTotalBookedCount] = useState<number>(0);
  const [completedCount, setCompletedCount] = useState<number>(0);
  const [staffMembers, setStaffMembers] = useState<StaffMember[]>([]);
  const [inventorySummary, setInventorySummary] = useState<InventorySummaryResponse | null>(null);
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  const isStaff = doctor.user_type === "staff";
  const isStaffDoctor = isStaff && isDoctorRole(doctor.role);
  const isNonDoctorStaff = isStaff && !isStaffDoctor;
  const canManageStaff = doctor.can_manage_staff !== false;
  const canViewInventory = hasInventoryAccess(doctor);

  // Maintain local calendar date state, initialized to current date ("now")
  const [todayStr, setTodayStr] = useState<string>(() =>
    formatDateToYYYYMMDD(new Date())
  );

  useEffect(() => {
    let isMounted = true;
    async function loadOverviewData() {
      try {
        setLoading(true);
        setError(null);

        const now = new Date();
        const currentToday = formatDateToYYYYMMDD(now);
        const weekStartDate = new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate() - 6
        );
        const weekStartStr = formatDateToYYYYMMDD(weekStartDate);
        setTodayStr(currentToday);

        const [
          todayApptRes,
          bookedApptRes,
          completedApptRes,
          weeklyApptRes,
          staffRes,
          invSummaryRes,
          invItemsRes,
        ] = await Promise.allSettled([
          collectAppointmentPages((cursor) =>
            getDoctorAppointments({ from: currentToday, to: currentToday, page_size: 100, cursor })
          ),
          getDoctorAppointments({ status: "BOOKED", page_size: 1 }),
          getDoctorAppointments({ status: "COMPLETED", page_size: 1 }),
          collectAppointmentPages((cursor) =>
            getDoctorAppointments({ from: weekStartStr, to: currentToday, page_size: 100, cursor })
          ),
          canManageStaff ? listStaff() : Promise.resolve([] as StaffMember[]),
          canViewInventory ? getInventorySummary() : Promise.resolve(null),
          canViewInventory
            ? Promise.all([
                getInventoryItems({
                  include_inactive: false,
                  stock_status: "OUT_OF_STOCK",
                  page_size: 3,
                }),
                getInventoryItems({
                  include_inactive: false,
                  stock_status: "LOW_STOCK",
                  page_size: 3,
                }),
              ]).then(([outRes, lowRes]) => ({
                items: [...(outRes.items || []), ...(lowRes.items || [])].slice(0, 3),
              }))
            : Promise.resolve(null),
        ]);

        if (!isMounted) return;

        const fetchErrors: string[] = [];

        if (todayApptRes.status === "fulfilled") {
          const items = todayApptRes.value.items;
          setTodayAppointments(items);
          setTodayTotalCount(todayApptRes.value.total);
          if (todayApptRes.value.truncated) {
            logger.warn("OverviewTab", "Today's appointments exceeded the overview page cap", {
              loaded: items.length,
              total: todayApptRes.value.total,
            });
          }
        } else {
          fetchErrors.push(
            todayApptRes.reason?.message || "Failed to load today's appointments"
          );
        }

        if (bookedApptRes.status === "fulfilled") {
          const total =
            typeof bookedApptRes.value.total === "number"
              ? bookedApptRes.value.total
              : (bookedApptRes.value.items || []).length;
          setTotalBookedCount(total);
        } else {
          fetchErrors.push(
            bookedApptRes.reason?.message || "Failed to load booked appointment count"
          );
        }

        if (completedApptRes.status === "fulfilled") {
          const total =
            typeof completedApptRes.value.total === "number"
              ? completedApptRes.value.total
              : (completedApptRes.value.items || []).length;
          setCompletedCount(total);
        } else {
          fetchErrors.push(
            completedApptRes.reason?.message || "Failed to load completed appointment count"
          );
        }

        if (weeklyApptRes.status === "fulfilled") {
          setWeeklyAppointments(weeklyApptRes.value.items);
          if (weeklyApptRes.value.truncated) {
            logger.warn("OverviewTab", "Weekly appointment volume truncated at max pages", {
              loadedCount: weeklyApptRes.value.items.length,
            });
          }
        } else {
          logger.warn("OverviewTab", "Failed to load weekly appointment volume", {
            error: weeklyApptRes.reason?.message,
          });
        }

        if (staffRes.status === "fulfilled") {
          setStaffMembers(Array.isArray(staffRes.value) ? staffRes.value : []);
        } else if (canManageStaff) {
          logger.warn("OverviewTab", "Failed to load staff roster metrics", {
            error: staffRes.reason?.message,
          });
        }

        if (invSummaryRes.status === "fulfilled") {
          setInventorySummary(invSummaryRes.value);
        } else if (canViewInventory) {
          logger.warn("OverviewTab", "Failed to load inventory summary metrics", {
            error: invSummaryRes.reason?.message,
          });
        }

        if (invItemsRes.status === "fulfilled" && invItemsRes.value) {
          setInventoryItems(invItemsRes.value.items || []);
        } else if (canViewInventory) {
          logger.warn("OverviewTab", "Failed to load inventory alert items", {
            error:
              invItemsRes.status === "rejected"
                ? invItemsRes.reason?.message
                : undefined,
          });
        }

        if (fetchErrors.length > 0) {
          setError(fetchErrors[0]);
        }
      } catch (err: unknown) {
        if (isMounted) {
          setError(
            err instanceof Error ? err.message : "Failed to load overview data"
          );
        }
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    }

    loadOverviewData();
    return () => {
      isMounted = false;
    };
  }, [doctor.id, canManageStaff, canViewInventory]);

  const weeklySeries = useMemo(
    () => buildWeeklyVolumeSeries(weeklyAppointments),
    [weeklyAppointments]
  );

  const todayBreakdown = useMemo(
    () => buildStatusBreakdown(todayAppointments),
    [todayAppointments]
  );

  const doctorLoadRows = useMemo(
    () => buildDoctorLoadRows(staffMembers, todayAppointments),
    [staffMembers, todayAppointments]
  );

  const inventoryAlerts = useMemo(
    () => selectInventoryAlertItems(inventoryItems),
    [inventoryItems]
  );

  const kpiSummary: OverviewKpiSummary = useMemo(() => {
    const activeStaff = staffMembers.filter(
      (s) => s.status?.toLowerCase() === "active"
    );
    const activeDoctors = activeStaff.filter((s) => isDoctorRole(s.role));
    const onLeaveStaff = staffMembers.filter(
      (s) => s.status?.toLowerCase() === "on_leave"
    );

    return {
      todayTotal: todayTotalCount,
      todayBooked: todayBreakdown.booked,
      todayCompleted: todayBreakdown.completed,
      todayCancelled: todayBreakdown.cancelled,
      todayRemaining: countRemainingToday(todayAppointments),
      upcomingBooked: totalBookedCount,
      totalCompleted: completedCount,
      completionRatePct: computeCompletionRate(completedCount, totalBookedCount),
      nextAppointmentLabel: computeNextUpcomingLabel(todayAppointments),
      activeStaffCount: activeStaff.length,
      totalStaffCount: staffMembers.length,
      activeDoctorCount: activeDoctors.length,
      onLeaveStaffCount: onLeaveStaff.length,
      inventoryTotalUnits: summarizeInventoryUnits(inventorySummary),
      inventoryLowCount: inventorySummary?.low_stock_count ?? 0,
      inventoryOutCount: inventorySummary?.out_of_stock_count ?? 0,
    };
  }, [
    staffMembers,
    todayTotalCount,
    todayBreakdown,
    totalBookedCount,
    completedCount,
    todayAppointments,
    inventorySummary,
  ]);

  return (
    <div className="space-y-4 sm:space-y-5">
      {error && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <OverviewKpiGrid
        loading={loading}
        summary={kpiSummary}
        canManageStaff={canManageStaff}
        canViewInventory={canViewInventory}
        onNavigateTab={onNavigateTab}
      />

      <OverviewAnalyticsRow
        weeklyPoints={weeklySeries.points}
        trendLabel={weeklySeries.trendLabel}
        todayBreakdown={todayBreakdown}
        inventorySummary={inventorySummary}
        canViewInventory={canViewInventory}
      />

      <OverviewOperationsRow
        canManageStaff={canManageStaff}
        canViewInventory={canViewInventory}
        activeStaffCount={kpiSummary.activeStaffCount}
        totalStaffCount={kpiSummary.totalStaffCount}
        activeDoctorCount={kpiSummary.activeDoctorCount}
        onLeaveStaffCount={kpiSummary.onLeaveStaffCount}
        doctorLoadRows={doctorLoadRows}
        inventoryAlerts={inventoryAlerts}
        onNavigateTab={onNavigateTab}
      />

      <OverviewTodayAppointments
        loading={loading}
        todayStr={todayStr}
        todayAppointments={todayAppointments}
        isStaffDoctor={isStaffDoctor}
        isNonDoctorStaff={isNonDoctorStaff}
        onNavigateTab={onNavigateTab}
      />
    </div>
  );
}