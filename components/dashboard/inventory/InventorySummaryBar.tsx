"use client";

import React from "react";
import { AlertTriangle, Boxes, CalendarX2, PackageX } from "lucide-react";
import type { InventoryStockStatus, InventorySummaryResponse } from "@/lib/api";
import SummarySection, { type SummarySectionItem } from "@/components/ui/SummarySection";
import { formatQuantity, toNumericQuantity } from "./inventoryConstants";

export interface InventorySummaryBarProps {
  summary: InventorySummaryResponse | null;
  loading?: boolean;
  activeStockStatus: InventoryStockStatus | "ALL";
  onToggleStockStatus: (status: InventoryStockStatus) => void;
  onResetStockStatus?: () => void;
}

/**
 * Collapsible Inventory Summary KPI strip powered by the shared SummarySection primitive.
 */
export default function InventorySummaryBar({
  summary,
  loading = false,
  activeStockStatus,
  onToggleStockStatus,
  onResetStockStatus,
}: InventorySummaryBarProps) {
  const totalItems = summary?.total_items ?? 0;
  const inactiveItems = summary?.inactive_items ?? 0;
  const totalExpired = toNumericQuantity(summary?.total_expired_stock);
  const lowStockCount = summary?.low_stock_count ?? 0;
  const outOfStockCount = summary?.out_of_stock_count ?? 0;
  const expiringSoonCount = summary?.expiring_soon_count ?? 0;
  const expiredOrNearValue =
    totalExpired > 0 ? formatQuantity(totalExpired) : expiringSoonCount;

  const isLowActive = activeStockStatus === "LOW_STOCK";
  const isOutActive = activeStockStatus === "OUT_OF_STOCK";
  const isLoadingEmpty = loading && !summary;

  const items: SummarySectionItem[] = [
    {
      id: "all",
      label: "Total Items",
      value: isLoadingEmpty ? "—" : totalItems,
      subtitle: inactiveItems > 0 ? `${inactiveItems} inactive` : "Catalogue",
      onClick: onResetStockStatus,
      icon: <Boxes className="w-4 h-4" aria-hidden="true" />,
      iconBoxClass: "bg-brand-50 text-brand-700",
      cardClass: "bg-white border-hospital-border hover:border-brand-500",
    },
    {
      id: "LOW_STOCK",
      label: "Low Stock",
      value: isLoadingEmpty ? "—" : lowStockCount,
      subtitle: isLowActive ? "Active" : "Filter",
      isActive: isLowActive,
      pressable: true,
      onClick: () => onToggleStockStatus("LOW_STOCK"),
      icon: <AlertTriangle className="w-4 h-4" aria-hidden="true" />,
      iconBoxClass: "bg-amber-50 text-amber-600",
      labelClass: isLowActive ? "text-amber-800" : "text-hospital-textSubtle",
      valueClass: isLowActive ? "text-amber-900" : "text-hospital-textMain",
      subtitleClass: isLowActive
        ? "text-amber-700 font-semibold"
        : "text-hospital-textSubtle",
      cardClass: isLowActive
        ? "bg-amber-50 border-amber-400 ring-1 ring-amber-300"
        : "bg-white border-hospital-border hover:border-amber-400",
    },
    {
      id: "OUT_OF_STOCK",
      label: "Out of Stock",
      value: isLoadingEmpty ? "—" : outOfStockCount,
      subtitle: isOutActive ? "Active" : "Filter",
      isActive: isOutActive,
      pressable: true,
      onClick: () => onToggleStockStatus("OUT_OF_STOCK"),
      icon: <PackageX className="w-4 h-4" aria-hidden="true" />,
      iconBoxClass: "bg-rose-50 text-rose-600",
      labelClass: "text-rose-800",
      valueClass: "text-rose-800",
      subtitleClass: isOutActive ? "text-rose-800 font-semibold" : "text-rose-700",
      cardClass: isOutActive
        ? "bg-rose-50 border-rose-400 ring-1 ring-rose-300"
        : "bg-white border-hospital-border hover:border-rose-300",
    },
    {
      id: "expired",
      label: "Expired Stock",
      value: isLoadingEmpty ? "—" : expiredOrNearValue,
      subtitle: "Near/Exp",
      icon: <CalendarX2 className="w-4 h-4" aria-hidden="true" />,
      iconBoxClass: "bg-rose-50 text-rose-600",
      labelClass: "text-rose-800",
      valueClass: "text-rose-800",
      subtitleClass: "text-rose-700",
      cardClass: "bg-white border-hospital-border",
    },
  ];

  return (
    <SummarySection
      title="Inventory Summary"
      ariaLabel="Inventory Summary"
      metricsAriaLabel="Inventory Metrics"
      items={items}
      carouselWrapperClassName="inv-summary-carousel md:hidden"
      gridWrapperClassName="inv-summary-grid hidden md:grid"
      gridColumnsClassName="md:grid-cols-2 lg:grid-cols-4"
    />
  );
}
