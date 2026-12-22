"use client";

import React from "react";
import { RefreshCw } from "lucide-react";
import type { InventoryCategory, InventoryStockStatus } from "@/lib/api";
import SearchFilterPopover, {
  type FilterPopoverSection,
} from "@/components/ui/SearchFilterPopover";
import { INVENTORY_CATEGORIES } from "./inventoryConstants";

export interface InventoryFilterPopoverProps {
  searchInput: string;
  onSearchInputChange: (val: string) => void;
  categoryFilter: InventoryCategory | "ALL";
  onCategoryFilterChange: (val: InventoryCategory | "ALL") => void;
  stockStatusFilter: InventoryStockStatus | "ALL";
  onStockStatusFilterChange: (val: InventoryStockStatus | "ALL") => void;
  showInactive: boolean;
  onShowInactiveChange: (val: boolean) => void;
  loading: boolean;
  onRefresh: () => void;
}

const STATUS_OPTIONS: ReadonlyArray<{ value: InventoryStockStatus | "ALL"; label: string }> = [
  { value: "ALL", label: "All Statuses" },
  { value: "IN_STOCK", label: "In Stock" },
  { value: "LOW_STOCK", label: "Low Stock" },
  { value: "OUT_OF_STOCK", label: "Out of Stock" },
];

/**
 * Inventory Dispatch search & filter bar powered by the shared SearchFilterPopover primitive.
 */
export default function InventoryFilterPopover({
  searchInput,
  onSearchInputChange,
  categoryFilter,
  onCategoryFilterChange,
  stockStatusFilter,
  onStockStatusFilterChange,
  showInactive,
  onShowInactiveChange,
  loading,
  onRefresh,
}: InventoryFilterPopoverProps) {
  const hasActiveFilters =
    categoryFilter !== "ALL" || stockStatusFilter !== "ALL" || showInactive;

  const sections: FilterPopoverSection[] = [
    {
      id: "category",
      title: "Category",
      value: categoryFilter,
      onChange: (val) => onCategoryFilterChange(val as InventoryCategory | "ALL"),
      options: [
        { value: "ALL", label: "All Categories" },
        ...INVENTORY_CATEGORIES.map((cat) => ({ value: cat, label: cat })),
      ],
    },
    {
      id: "status",
      title: "Status",
      value: stockStatusFilter,
      onChange: (val) => onStockStatusFilterChange(val as InventoryStockStatus | "ALL"),
      options: STATUS_OPTIONS,
    },
  ];

  return (
    <section aria-label="Inventory Controls" className="relative z-20 flex items-center gap-2">
      <SearchFilterPopover
        searchValue={searchInput}
        onSearchChange={onSearchInputChange}
        placeholder="Search items by name, SKU, or batch..."
        searchAriaLabel="Search clinic inventory"
        filterAriaLabel="Filter inventory"
        sections={sections}
        hasActiveFilters={hasActiveFilters}
        footer={(close) => (
          <>
            <label className="w-full px-2.5 py-1.5 rounded-lg text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface flex items-center justify-between cursor-pointer select-none">
              <span>Show Inactive</span>
              <input
                type="checkbox"
                checked={showInactive}
                onChange={(e) => onShowInactiveChange(e.target.checked)}
                className="h-4 w-4 rounded border-hospital-borderDark accent-brand-600"
              />
            </label>
            <button
              type="button"
              onClick={() => {
                close();
                onRefresh();
              }}
              className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs font-semibold text-hospital-textMuted hover:bg-hospital-surface flex items-center justify-between cursor-pointer"
            >
              <span>Refresh Inventory</span>
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? "animate-spin text-brand-600" : ""}`}
                aria-hidden="true"
              />
            </button>
          </>
        )}
        hiddenExtras={
          <>
            <select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => onCategoryFilterChange(e.target.value as InventoryCategory | "ALL")}
              className="sr-only"
            >
              <option value="ALL">All Categories</option>
              {INVENTORY_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by stock status"
              value={stockStatusFilter}
              onChange={(e) => onStockStatusFilterChange(e.target.value as InventoryStockStatus | "ALL")}
              className="sr-only"
            >
              {STATUS_OPTIONS.map((st) => (
                <option key={st.value} value={st.value}>
                  {st.label}
                </option>
              ))}
            </select>
          </>
        }
      />
    </section>
  );
}
