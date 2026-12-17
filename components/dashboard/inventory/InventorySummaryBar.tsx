"use client";

import React from "react";
import { AlertTriangle, Boxes, PackageCheck, PackageX, Clock } from "lucide-react";
import type { InventoryStockStatus, InventorySummaryResponse } from "@/lib/api";
import { Card } from "@/components/ui/Card";
import { ResponsiveGrid } from "@/components/layout";
import { formatQuantity, toNumericQuantity } from "./inventoryConstants";

export interface InventorySummaryBarProps {
  summary: InventorySummaryResponse | null;
  loading?: boolean;
  activeStockStatus: InventoryStockStatus | "ALL";
  onToggleStockStatus: (status: InventoryStockStatus) => void;
}

export default function InventorySummaryBar({
  summary,
  loading = false,
  activeStockStatus,
  onToggleStockStatus,
}: InventorySummaryBarProps) {
  const totalItems = summary?.total_items ?? 0;
  const inactiveItems = summary?.inactive_items ?? 0;
  const totalAvailable = summary?.total_available_stock ?? 0;
  const totalExpired = toNumericQuantity(summary?.total_expired_stock);
  const lowStockCount = summary?.low_stock_count ?? 0;
  const outOfStockCount = summary?.out_of_stock_count ?? 0;
  const expiringSoonCount = summary?.expiring_soon_count ?? 0;

  const isLowActive = activeStockStatus === "LOW_STOCK";
  const isOutActive = activeStockStatus === "OUT_OF_STOCK";

  return (
    <div className="space-y-3">
      <ResponsiveGrid cols={{ base: 1, sm: 2, lg: 4 }} gap="sm">
        <Card className="p-4 bg-hospital-card border-hospital-border">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium text-hospital-textSubtle">
                Total Inventory Items
              </p>
              <p className="mt-1 text-2xl font-bold text-hospital-textMain tabular-nums">
                {loading && !summary ? "—" : totalItems}
              </p>
              <p className="mt-1 text-[11px] text-hospital-textMuted">
                {inactiveItems > 0
                  ? `${inactiveItems} inactive item${inactiveItems === 1 ? "" : "s"}`
                  : "Active clinic catalogue"}
              </p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-brand-50 text-brand-700 border border-brand-100 flex items-center justify-center shrink-0">
              <Boxes className="w-5 h-5" aria-hidden="true" />
            </div>
          </div>
        </Card>

        <Card className="p-4 bg-hospital-card border-hospital-border">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium text-hospital-textSubtle">
                Total Available Stock
              </p>
              <p className="mt-1 text-2xl font-bold text-hospital-textMain tabular-nums">
                {loading && !summary ? "—" : formatQuantity(totalAvailable)}
              </p>
              <p className="mt-1 text-[11px] text-hospital-textMuted">
                {totalExpired > 0
                  ? `${formatQuantity(totalExpired)} expired units excluded`
                  : "Usable units across active batches"}
              </p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-brand-50 text-brand-700 border border-brand-100 flex items-center justify-center shrink-0">
              <PackageCheck className="w-5 h-5" aria-hidden="true" />
            </div>
          </div>
        </Card>

        <button
          type="button"
          aria-pressed={isLowActive}
          onClick={() => onToggleStockStatus("LOW_STOCK")}
          className={`text-left rounded-2xl border p-4 transition-all cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
            isLowActive
              ? "bg-amber-50 border-amber-400 shadow-xs ring-1 ring-amber-300"
              : "bg-hospital-card border-hospital-border hover:border-amber-300 hover:bg-amber-50/40"
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <p className="text-xs font-medium text-amber-800">
                  Low Stock ({loading && !summary ? "—" : lowStockCount})
                </p>
              </div>
              <p className="mt-1 text-2xl font-bold text-amber-900 tabular-nums">
                {loading && !summary ? "—" : lowStockCount}
              </p>
              <p className="mt-1 text-[11px] text-amber-700">
                {isLowActive ? "Filter active — click to clear" : "Click to filter low stock"}
              </p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 border border-amber-200 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" aria-hidden="true" />
            </div>
          </div>
        </button>

        <button
          type="button"
          aria-pressed={isOutActive}
          onClick={() => onToggleStockStatus("OUT_OF_STOCK")}
          className={`text-left rounded-2xl border p-4 transition-all cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
            isOutActive
              ? "bg-rose-50 border-rose-400 shadow-xs ring-1 ring-rose-300"
              : "bg-hospital-card border-hospital-border hover:border-rose-300 hover:bg-rose-50/40"
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium text-rose-800">
                Out of Stock ({loading && !summary ? "—" : outOfStockCount})
              </p>
              <p className="mt-1 text-2xl font-bold text-rose-900 tabular-nums">
                {loading && !summary ? "—" : outOfStockCount}
              </p>
              <p className="mt-1 text-[11px] text-rose-700">
                {isOutActive ? "Filter active — click to clear" : "Click to filter out of stock"}
              </p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-700 border border-rose-200 flex items-center justify-center shrink-0">
              <PackageX className="w-5 h-5" aria-hidden="true" />
            </div>
          </div>
        </button>
      </ResponsiveGrid>

      {expiringSoonCount > 0 && (
        <div className="inline-flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800">
          <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" aria-hidden="true" />
          <span>
            {expiringSoonCount} batch{expiringSoonCount === 1 ? "" : "es"} expiring within 30 days
          </span>
        </div>
      )}
    </div>
  );
}
