"use client";

import React from "react";
import {
  AlertCircle,
  Package,
  SearchX,
  ShieldCheck,
  Zap,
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

export interface DispatchItemsTableProps {
  items: InventoryItem[];
  loading?: boolean;
  hasActiveFilters: boolean;
  showInactive: boolean;
  canDispatch: boolean;
  selectedItemIds: readonly string[];
  onToggleSelect: (item: InventoryItem) => void;
  onQuickDeduct: (item: InventoryItem) => void;
  onViewItem: (item: InventoryItem) => void;
  onClearFilters: () => void;
}

function buildCategorySubline(item: InventoryItem): string {
  const details: string[] = [];
  if (item.brand) details.push(item.brand);
  if (item.strength) details.push(item.strength);
  if (item.sku) details.push(`SKU: ${item.sku}`);
  return details.length > 0
    ? `${item.category} · ${details.join(" • ")}`
    : item.category;
}

function isDispatchable(item: InventoryItem): boolean {
  return item.is_active && toNumericQuantity(item.usable_quantity) > 0;
}

export default function DispatchItemsTable({
  items,
  loading = false,
  hasActiveFilters,
  showInactive,
  canDispatch,
  selectedItemIds,
  onToggleSelect,
  onQuickDeduct,
  onViewItem,
  onClearFilters,
}: DispatchItemsTableProps) {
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

  const selectedSet = new Set(selectedItemIds);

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
        Items received into clinic stock will appear here for counter dispatch and batch inspection.
      </p>
    </Card>
  );

  return (
    <AdaptiveDataView<InventoryItem>
      data={items}
      emptyState={emptyState}
      renderDesktopTable={() => (
        <div className="w-full overflow-x-hidden">
          <table className="table-fixed w-full text-left border-collapse">
            <colgroup>
              <col className="w-[6%]" />
              <col className="w-[46%]" />
              <col className="w-[20%]" />
              <col className="w-[14%]" />
              <col className="w-[14%]" />
            </colgroup>
            <thead>
              <tr className="border-b border-hospital-border bg-hospital-surface text-[11px] font-semibold uppercase tracking-wider text-hospital-textSubtle">
                <th className="py-3 px-3 text-center" scope="col">
                  {canDispatch ? <span className="sr-only">Select</span> : null}
                </th>
                <th className="py-3 px-4" scope="col">
                  Item
                </th>
                <th className="py-3 px-3 text-right" scope="col">
                  Available
                </th>
                <th className="py-3 px-3" scope="col">
                  Status
                </th>
                <th className="py-3 px-3 text-right" scope="col">
                  {canDispatch ? "Actions" : "Details"}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hospital-border text-sm">
              {items.map((item) => {
                const dispatchable = isDispatchable(item);
                const selected = dispatchable && selectedSet.has(item.id);
                const subline = buildCategorySubline(item);
                const expiredQty = toNumericQuantity(item.expired_quantity);
                const expiringSoonQty = toNumericQuantity(item.expiring_soon_quantity);
                const statusMeta = getStockStatusMeta(item.stock_status);

                return (
                  <tr
                    key={item.id}
                    className={`transition-colors hover:bg-hospital-surface/70 ${
                      canDispatch && selected ? "bg-brand-50/40" : ""
                    } ${!item.is_active ? "opacity-70 bg-slate-50/60" : ""}`}
                  >
                    <td className="py-3.5 px-3 align-top text-center">
                      {canDispatch ? (
                        <input
                          type="checkbox"
                          checked={selected}
                          disabled={!dispatchable}
                          onChange={() => {
                            if (dispatchable) onToggleSelect(item);
                          }}
                          aria-label={`Select ${item.name}`}
                          className="mt-1 h-4 w-4 rounded border-hospital-borderDark accent-brand-600 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        />
                      ) : null}
                    </td>

                    <td className="py-3.5 px-4 align-top min-w-0">
                      <div className="flex items-start gap-1.5 min-w-0">
                        <button
                          type="button"
                          onClick={() => onViewItem(item)}
                          className="line-clamp-2 font-semibold text-hospital-textMain hover:text-brand-700 text-left cursor-pointer break-words"
                        >
                          {item.name}
                        </button>
                        {item.is_expiry_controlled && (
                          <span
                            title="Expiry controlled"
                            aria-label="Expiry controlled"
                            className="mt-0.5 shrink-0 text-brand-600"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                          </span>
                        )}
                        {!item.is_active && (
                          <Badge
                            variant="outline"
                            className="shrink-0 text-[10px] px-1.5 py-0 bg-slate-100 text-slate-600 border-slate-300"
                          >
                            Inactive
                          </Badge>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-hospital-textSubtle truncate">
                        {subline}
                      </p>
                    </td>

                    <td className="py-3.5 px-3 align-top text-right">
                      <div className="font-semibold text-hospital-textMain tabular-nums truncate">
                        {formatQuantity(item.usable_quantity)} {item.unit}
                      </div>
                      {item.nearest_expiry_date && (
                        <div className="mt-0.5 text-[11px] text-hospital-textSubtle truncate">
                          Exp: {formatDisplayDate(item.nearest_expiry_date)}
                        </div>
                      )}
                      {expiringSoonQty > 0 && (
                        <div className="mt-0.5 text-[11px] font-medium text-amber-700 truncate">
                          {formatQuantity(expiringSoonQty)} expiring soon
                        </div>
                      )}
                      {expiredQty > 0 && (
                        <div className="mt-0.5 inline-flex items-center justify-end gap-1 text-[11px] font-medium text-rose-700 max-w-full truncate">
                          <AlertCircle className="w-3 h-3 shrink-0" aria-hidden="true" />
                          <span className="truncate">
                            {formatQuantity(expiredQty)} expired
                          </span>
                        </div>
                      )}
                    </td>

                    <td className="py-3.5 px-3 align-top">
                      <Badge
                        variant="outline"
                        className={`gap-1.5 max-w-full ${statusMeta.badgeClassName}`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusMeta.dotClassName}`}
                          aria-hidden="true"
                        />
                        <span className="truncate">{statusMeta.label}</span>
                      </Badge>
                    </td>

                    <td className="py-3.5 px-3 align-top text-right">
                      {canDispatch ? (
                        dispatchable ? (
                          <div className="flex flex-col items-end gap-1">
                            <button
                              type="button"
                              onClick={() => onToggleSelect(item)}
                              aria-pressed={selected}
                              className={`inline-flex items-center justify-center px-2 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                                selected
                                  ? "bg-brand-600 text-white hover:bg-brand-700"
                                  : "border border-hospital-borderDark bg-white text-hospital-textMain hover:bg-hospital-surface"
                              }`}
                            >
                              {selected ? "✓ Selected" : "Select"}
                            </button>
                            <button
                              type="button"
                              onClick={() => onQuickDeduct(item)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-brand-50 text-brand-700 border border-brand-200 text-[11px] font-semibold hover:bg-brand-100 transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <Zap className="w-3 h-3 shrink-0" aria-hidden="true" />
                              <span>Quick Deduct</span>
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] font-medium text-hospital-textSubtle">
                            {!item.is_active ? "Inactive" : "Out of stock"}
                          </span>
                        )
                      ) : (
                        <button
                          type="button"
                          onClick={() => onViewItem(item)}
                          className="inline-flex items-center justify-center px-2.5 py-1 rounded-lg border border-hospital-borderDark bg-white text-[11px] font-semibold text-hospital-textMain hover:bg-hospital-surface transition-colors cursor-pointer whitespace-nowrap"
                        >
                          View
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      renderMobileCard={(item) => {
        const dispatchable = isDispatchable(item);
        const selected = dispatchable && selectedSet.has(item.id);
        const subline = buildCategorySubline(item);
        const expiredQty = toNumericQuantity(item.expired_quantity);
        const expiringSoonQty = toNumericQuantity(item.expiring_soon_quantity);
        const statusMeta = getStockStatusMeta(item.stock_status);

        return (
          <Card
            className={`p-4 bg-hospital-card border-hospital-border ${
              canDispatch && selected ? "ring-1 ring-brand-500 border-brand-300" : ""
            } ${!item.is_active ? "opacity-75 bg-slate-50/70" : ""}`}
          >
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-start gap-2.5 min-w-0">
                {canDispatch && (
                  <input
                    type="checkbox"
                    checked={selected}
                    disabled={!dispatchable}
                    onChange={() => {
                      if (dispatchable) onToggleSelect(item);
                    }}
                    aria-label={`Select ${item.name}`}
                    className="mt-1 h-4 w-4 shrink-0 rounded border-hospital-borderDark accent-brand-600 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  />
                )}
                <div className="min-w-0">
                  <div className="flex items-start gap-1.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => onViewItem(item)}
                      className="line-clamp-2 text-sm font-bold text-hospital-textMain hover:text-brand-700 text-left cursor-pointer break-words"
                    >
                      {item.name}
                    </button>
                    {item.is_expiry_controlled && (
                      <ShieldCheck
                        className="w-3.5 h-3.5 mt-0.5 shrink-0 text-brand-600"
                        aria-label="Expiry controlled"
                      />
                    )}
                    {!item.is_active && (
                      <Badge
                        variant="outline"
                        className="shrink-0 text-[10px] px-1.5 py-0 bg-slate-100 text-slate-600 border-slate-300"
                      >
                        Inactive
                      </Badge>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-hospital-textSubtle truncate">
                    {subline}
                  </p>
                </div>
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

            <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-hospital-surface border border-hospital-border px-3 py-2 text-xs">
              <div>
                <span className="text-[11px] text-hospital-textSubtle block">
                  Available Qty
                </span>
                <span className="font-bold text-hospital-textMain tabular-nums">
                  {formatQuantity(item.usable_quantity)} {item.unit}
                </span>
                {expiringSoonQty > 0 && (
                  <span className="block text-[11px] font-medium text-amber-700">
                    {formatQuantity(expiringSoonQty)} expiring soon
                  </span>
                )}
                {expiredQty > 0 && (
                  <span className="block text-[11px] font-medium text-rose-700">
                    {formatQuantity(expiredQty)} expired
                  </span>
                )}
              </div>
              <div className="text-right">
                <span className="text-[11px] text-hospital-textSubtle block">
                  Nearest Expiry
                </span>
                <span className="font-medium text-hospital-textMain">
                  {formatDisplayDate(item.nearest_expiry_date)}
                </span>
              </div>
            </div>

            {canDispatch && dispatchable && (
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onToggleSelect(item)}
                  aria-pressed={selected}
                  className={`flex-1 min-w-[110px] inline-flex items-center justify-center px-3 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                    selected
                      ? "bg-brand-600 text-white hover:bg-brand-700"
                      : "border border-hospital-borderDark bg-white text-hospital-textMain hover:bg-hospital-surface"
                  }`}
                >
                  {selected ? "✓ Selected" : "Select"}
                </button>
                <button
                  type="button"
                  onClick={() => onQuickDeduct(item)}
                  className="flex-1 min-w-[120px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-brand-50 text-brand-700 border border-brand-200 text-xs font-semibold hover:bg-brand-100 transition-colors cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Quick Deduct</span>
                </button>
              </div>
            )}
          </Card>
        );
      }}
    />
  );
}
