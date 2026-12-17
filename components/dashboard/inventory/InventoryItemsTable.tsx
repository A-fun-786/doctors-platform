"use client";

import React from "react";
import {
  Eye,
  Package,
  Plus,
  SearchX,
  ShieldCheck,
  AlertCircle,
} from "lucide-react";
import type { InventoryItem } from "@/lib/api";
import { AdaptiveDataView } from "@/components/layout";
import Badge from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import {
  formatDisplayDate,
  formatQuantity,
  getStockStatusMeta,
  toNumericQuantity,
} from "./inventoryConstants";

export interface InventoryItemsTableProps {
  items: InventoryItem[];
  loading?: boolean;
  hasActiveFilters: boolean;
  showInactive: boolean;
  onClearFilters: () => void;
  onAddItem: () => void;
  onAddStock: (item: InventoryItem) => void;
  onViewItem: (item: InventoryItem) => void;
}

function buildItemSubline(item: InventoryItem): string {
  const parts: string[] = [];
  if (item.brand) parts.push(item.brand);
  if (item.strength) parts.push(item.strength);
  if (item.sku) parts.push(`SKU: ${item.sku}`);
  return parts.join(" • ");
}

export default function InventoryItemsTable({
  items,
  loading = false,
  hasActiveFilters,
  showInactive,
  onClearFilters,
  onAddItem,
  onAddStock,
  onViewItem,
}: InventoryItemsTableProps) {
  if (loading && items.length === 0) {
    return (
      <Card className="p-6 bg-hospital-card border-hospital-border space-y-3">
        {[1, 2, 3, 4].map((row) => (
          <div
            key={row}
            className="h-12 rounded-xl bg-slate-100 animate-pulse"
            aria-hidden="true"
          />
        ))}
        <p className="text-center text-xs text-hospital-textSubtle">
          Loading clinic inventory...
        </p>
      </Card>
    );
  }

  const emptyState = hasActiveFilters ? (
    <Card className="p-8 text-center bg-hospital-card border-hospital-border">
      <div className="mx-auto w-11 h-11 rounded-2xl bg-slate-100 text-hospital-textMuted flex items-center justify-center mb-3">
        <SearchX className="w-5 h-5" aria-hidden="true" />
      </div>
      <h3 className="text-sm font-bold text-hospital-textMain">
        No matching inventory items
      </h3>
      <p className="mt-1 text-xs text-hospital-textSubtle max-w-sm mx-auto">
        {showInactive
          ? "No active or inactive items matched your search or filters."
          : "Try clearing your search or filters, or enable Show Inactive to check deactivated items."}
      </p>
      <div className="mt-4 flex justify-center">
        <button
          type="button"
          onClick={onClearFilters}
          className="px-4 py-2 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface transition-colors cursor-pointer"
        >
          Clear Filters
        </button>
      </div>
    </Card>
  ) : (
    <Card className="p-8 text-center bg-hospital-card border-hospital-border">
      <div className="mx-auto w-12 h-12 rounded-2xl bg-brand-50 text-brand-700 border border-brand-100 flex items-center justify-center mb-3">
        <Package className="w-6 h-6" aria-hidden="true" />
      </div>
      <h3 className="text-base font-bold text-hospital-textMain">
        No clinic inventory items yet
      </h3>
      <p className="mt-1 text-xs text-hospital-textSubtle max-w-md mx-auto">
        Add medicines, consumables, or clinic supplies from the pre-loaded catalogue or create a custom item to start tracking batches and stock levels.
      </p>
      <div className="mt-4 flex justify-center">
        <button
          type="button"
          onClick={onAddItem}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700 transition-colors cursor-pointer shadow-xs"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          <span>Add First Item</span>
        </button>
      </div>
    </Card>
  );

  return (
    <AdaptiveDataView<InventoryItem>
      data={items}
      emptyState={emptyState}
      renderDesktopTable={() => (
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-hospital-border bg-hospital-surface text-[11px] font-semibold uppercase tracking-wider text-hospital-textSubtle">
              <th className="py-3 px-4">Item Name</th>
              <th className="py-3 px-3">Category</th>
              <th className="py-3 px-3">Available Qty</th>
              <th className="py-3 px-3">Unit</th>
              <th className="py-3 px-3">Stock Status</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-hospital-border text-sm">
            {items.map((item) => {
              const subline = buildItemSubline(item);
              const expiredQty = toNumericQuantity(item.expired_quantity);
              const expiringSoonQty = toNumericQuantity(item.expiring_soon_quantity);
              const statusMeta = getStockStatusMeta(item.stock_status);

              return (
                <tr
                  key={item.id}
                  className={`transition-colors hover:bg-hospital-surface/70 ${
                    !item.is_active ? "opacity-70 bg-slate-50/60" : ""
                  }`}
                >
                  <td className="py-3.5 px-4 align-top">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onViewItem(item)}
                        className="font-semibold text-hospital-textMain hover:text-brand-700 text-left cursor-pointer"
                      >
                        {item.name}
                      </button>
                      {item.is_expiry_controlled && (
                        <Badge
                          variant="outline"
                          className="text-[10px] px-1.5 py-0 bg-slate-50 text-hospital-textMuted border-hospital-border"
                        >
                          <ShieldCheck className="w-3 h-3 mr-1 text-brand-600" aria-hidden="true" />
                          Expiry Controlled
                        </Badge>
                      )}
                      {!item.is_active && (
                        <Badge
                          variant="outline"
                          className="text-[10px] px-1.5 py-0 bg-slate-100 text-slate-600 border-slate-300"
                        >
                          Inactive
                        </Badge>
                      )}
                    </div>
                    {subline && (
                      <p className="mt-0.5 text-xs text-hospital-textSubtle truncate max-w-md">
                        {subline}
                      </p>
                    )}
                    {item.nearest_expiry_date && (
                      <p className="mt-0.5 text-[11px] text-hospital-textSubtle">
                        Nearest expiry: {formatDisplayDate(item.nearest_expiry_date)}
                      </p>
                    )}
                  </td>

                  <td className="py-3.5 px-3 align-top text-xs font-medium text-hospital-textMuted whitespace-nowrap">
                    {item.category}
                  </td>

                  <td className="py-3.5 px-3 align-top whitespace-nowrap">
                    <div className="font-semibold text-hospital-textMain tabular-nums">
                      {formatQuantity(item.usable_quantity)}
                    </div>
                    {expiredQty > 0 && (
                      <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-rose-700">
                        <AlertCircle className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span>{formatQuantity(expiredQty)} expired</span>
                      </div>
                    )}
                    {expiringSoonQty > 0 && (
                      <div className="mt-0.5 text-[11px] font-medium text-amber-700">
                        {formatQuantity(expiringSoonQty)} expiring soon
                      </div>
                    )}
                  </td>

                  <td className="py-3.5 px-3 align-top text-xs font-medium text-hospital-textMuted whitespace-nowrap">
                    {item.unit}
                  </td>

                  <td className="py-3.5 px-3 align-top whitespace-nowrap">
                    <Badge
                      variant="outline"
                      className={`gap-1.5 ${statusMeta.badgeClassName}`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClassName}`}
                        aria-hidden="true"
                      />
                      {statusMeta.label}
                    </Badge>
                  </td>

                  <td className="py-3.5 px-4 align-top text-right whitespace-nowrap">
                    <div className="inline-flex items-center justify-end gap-2">
                      <button
                        type="button"
                        disabled={!item.is_active}
                        onClick={() => onAddStock(item)}
                        title={
                          item.is_active
                            ? `Receive stock for ${item.name}`
                            : "Reactivate item before receiving stock"
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Add Stock</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onViewItem(item)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface transition-colors cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5 text-hospital-textMuted" aria-hidden="true" />
                        <span>View Batches / Ledger</span>
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      renderMobileCard={(item) => {
        const subline = buildItemSubline(item);
        const expiredQty = toNumericQuantity(item.expired_quantity);
        const statusMeta = getStockStatusMeta(item.stock_status);

        return (
          <Card
            className={`p-4 bg-hospital-card border-hospital-border ${
              !item.is_active ? "opacity-75 bg-slate-50/70" : ""
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <button
                  type="button"
                  onClick={() => onViewItem(item)}
                  className="text-sm font-bold text-hospital-textMain hover:text-brand-700 text-left cursor-pointer"
                >
                  {item.name}
                </button>
                {subline && (
                  <p className="mt-0.5 text-xs text-hospital-textSubtle break-words">
                    {subline}
                  </p>
                )}
              </div>
              <Badge
                variant="outline"
                className={`shrink-0 gap-1.5 ${statusMeta.badgeClassName}`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClassName}`}
                  aria-hidden="true"
                />
                {statusMeta.label}
              </Badge>
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              <Badge
                variant="outline"
                className="text-[10px] bg-slate-50 text-hospital-textMuted border-hospital-border"
              >
                {item.category}
              </Badge>
              {item.is_expiry_controlled && (
                <Badge
                  variant="outline"
                  className="text-[10px] bg-slate-50 text-hospital-textMuted border-hospital-border"
                >
                  <ShieldCheck className="w-3 h-3 mr-1 text-brand-600" aria-hidden="true" />
                  Expiry Controlled
                </Badge>
              )}
              {!item.is_active && (
                <Badge
                  variant="outline"
                  className="text-[10px] bg-slate-100 text-slate-600 border-slate-300"
                >
                  Inactive
                </Badge>
              )}
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-hospital-surface border border-hospital-border px-3 py-2 text-xs">
              <div>
                <span className="text-[11px] text-hospital-textSubtle block">
                  Available Qty
                </span>
                <span className="font-bold text-hospital-textMain tabular-nums">
                  {formatQuantity(item.usable_quantity)} {item.unit}
                </span>
                {expiredQty > 0 && (
                  <span className="block text-[11px] font-medium text-rose-700">
                    +{formatQuantity(expiredQty)} expired
                  </span>
                )}
              </div>
              <div>
                <span className="text-[11px] text-hospital-textSubtle block">
                  Nearest Expiry
                </span>
                <span className="font-medium text-hospital-textMain">
                  {formatDisplayDate(item.nearest_expiry_date)}
                </span>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!item.is_active}
                onClick={() => onAddStock(item)}
                className="flex-1 min-w-[120px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Add Stock</span>
              </button>
              <button
                type="button"
                onClick={() => onViewItem(item)}
                className="flex-1 min-w-[140px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface transition-colors cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5 text-hospital-textMuted" aria-hidden="true" />
                <span>View Batches / Ledger</span>
              </button>
            </div>
          </Card>
        );
      }}
    />
  );
}
