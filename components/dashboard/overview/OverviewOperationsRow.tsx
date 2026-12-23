"use client";

import React from "react";
import { ArrowRight, CheckCircle2, Users } from "lucide-react";
import type { InventoryItem } from "@/lib/api";
import { Card } from "@/components/ui/Card";
import type { DashboardTabId } from "../DashboardShell";
import { formatNumericStock, type DoctorLoadRow } from "./overviewTypes";

interface OverviewOperationsRowProps {
  canManageStaff: boolean;
  canViewInventory: boolean;
  activeStaffCount: number;
  totalStaffCount: number;
  activeDoctorCount: number;
  onLeaveStaffCount: number;
  doctorLoadRows: DoctorLoadRow[];
  inventoryAlerts: InventoryItem[];
  onNavigateTab: (tab: DashboardTabId) => void;
}

const CARD_CLASS =
  "rounded-xl border-hospital-border bg-hospital-card p-4 shadow-2xs flex flex-col gap-4";

const PILL_BUTTON_CLASS =
  "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-brand-200 bg-brand-50 hover:bg-brand-100 text-brand-700 text-[11px] font-semibold transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500";

export default function OverviewOperationsRow({
  canManageStaff,
  canViewInventory,
  activeStaffCount,
  totalStaffCount,
  activeDoctorCount,
  onLeaveStaffCount,
  doctorLoadRows,
  inventoryAlerts,
  onNavigateTab,
}: OverviewOperationsRowProps) {
  if (!canManageStaff && !canViewInventory) {
    return null;
  }

  const supportActiveCount = Math.max(0, activeStaffCount - activeDoctorCount);
  const bothVisible = canManageStaff && canViewInventory;

  return (
    <section
      aria-label="Staff and Inventory Statistics"
      className={`grid grid-cols-1 gap-4 items-stretch ${bothVisible ? "lg:grid-cols-2" : ""}`}
    >
      {canManageStaff && (
        <Card className={CARD_CLASS}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-hospital-textMain">
                Staff Shift &amp; Doctor Load
              </h3>
              <p className="text-[11px] text-hospital-textMuted mt-0.5">
                {activeStaffCount} of {totalStaffCount} team{" "}
                {totalStaffCount === 1 ? "member" : "members"} on active shift
              </p>
            </div>
            <button type="button" onClick={() => onNavigateTab("staff")} className={PILL_BUTTON_CLASS}>
              <span>Manage Staff</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          {doctorLoadRows.length === 0 ? (
            <div className="flex-1 py-5 px-4 rounded-lg bg-hospital-surface border border-hospital-border flex items-center gap-3 text-xs text-hospital-textMuted">
              <Users className="w-4 h-4 text-brand-600 shrink-0" aria-hidden="true" />
              <span>
                No active doctors in the roster yet. Add doctors in Manage Staff to track shift distribution.
              </span>
            </div>
          ) : (
            <div className="flex-1 flex flex-col justify-center space-y-3">
              {doctorLoadRows.map((doc) => (
                <div key={doc.id} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-medium text-hospital-textMain truncate">
                      {doc.name} • {doc.speciality}
                    </span>
                    <span className="font-mono text-hospital-textMuted tabular-nums shrink-0">
                      {doc.count} / {doc.totalActive} visits ({doc.sharePct}%)
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-brand-600 transition-all duration-300"
                      style={{ width: `${doc.sharePct}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="pt-3 border-t border-hospital-border flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="text-hospital-textMuted">
              Support Staff: {supportActiveCount} On Duty
            </span>
            <span className="font-semibold text-hospital-textMain tabular-nums">
              {onLeaveStaffCount} On Leave
            </span>
          </div>
        </Card>
      )}

      {canViewInventory && (
        <Card className={CARD_CLASS}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-hospital-textMain">
                Inventory &amp; Operations Alerts
              </h3>
              <p className="text-[11px] text-hospital-textMuted mt-0.5">
                Items requiring restock &amp; clinic status
              </p>
            </div>
            <button type="button" onClick={() => onNavigateTab("inventory")} className={PILL_BUTTON_CLASS}>
              <span>Open Inventory</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          {inventoryAlerts.length === 0 ? (
            <div className="flex-1 py-5 px-4 rounded-lg bg-brand-50/70 border border-brand-200/80 flex items-center gap-3 text-xs text-brand-800">
              <CheckCircle2 className="w-4 h-4 text-brand-600 shrink-0" aria-hidden="true" />
              <span>All active inventory items are above minimum stock thresholds.</span>
            </div>
          ) : (
            <ul className="space-y-2">
              {inventoryAlerts.map((item) => {
                const isOut = item.stock_status === "OUT_OF_STOCK";
                const qty = formatNumericStock(item.usable_quantity);
                const metaParts = [
                  item.category,
                  item.sku || null,
                  item.nearest_expiry_date ? `Exp ${item.nearest_expiry_date}` : null,
                ].filter(Boolean);

                return (
                  <li
                    key={item.id}
                    className={`flex items-center justify-between gap-3 px-3 py-2 rounded-lg border ${
                      isOut ? "bg-rose-50 border-rose-200" : "bg-amber-50 border-amber-200"
                    }`}
                  >
                    <div className="min-w-0">
                      <p
                        className={`text-xs truncate ${
                          isOut ? "text-rose-700" : "text-hospital-textMain"
                        }`}
                      >
                        {item.name}
                      </p>
                      <p
                        className={`text-[10px] font-semibold truncate ${
                          isOut ? "text-rose-800" : "text-hospital-textMain"
                        }`}
                      >
                        {metaParts.join(" • ")}
                      </p>
                    </div>
                    <span
                      className={`text-[11px] font-semibold tabular-nums shrink-0 ${
                        isOut ? "text-rose-700" : "text-hospital-textMain"
                      }`}
                    >
                      {isOut ? `${qty} left` : `${qty} ${item.unit}`} • {isOut ? "Out" : "Low"}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      )}
    </section>
  );
}
