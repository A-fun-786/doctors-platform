"use client";

import React from "react";
import { Package, SearchX, ShieldCheck } from "lucide-react";
import type { InventoryItem } from "@/lib/api";
import Badge from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import EmptyState from "@/components/ui/EmptyState";
import PaginationBar from "@/components/ui/PaginationBar";
import QuantityStepper from "@/components/ui/QuantityStepper";
import SelectionDot from "@/components/ui/SelectionDot";
import DispatchMobileCards, { deriveDispatchRowMeta } from "./DispatchMobileCards";
import { formatQuantity } from "./inventoryConstants";

export interface DispatchItemsTableProps {
  items: InventoryItem[];
  loading?: boolean;
  hasActiveFilters: boolean;
  showInactive: boolean;
  canDispatch: boolean;
  selectedItemIds: readonly string[];
  selectedQuantities?: Readonly<Record<string, number>>;
  onToggleSelect: (item: InventoryItem) => void;
  onStepQuantity?: (item: InventoryItem, delta: number) => void;
  onQuickDeduct?: (item: InventoryItem) => void;
  onViewItem: (item: InventoryItem) => void;
  onClearFilters: () => void;
  page?: number;
  pageSize?: number;
  totalItems?: number;
  onPageChange?: (nextPage: number) => void;
  onPageSizeChange?: (nextSize: number) => void;
}

/**
 * Integrated Stitch Inventory List Card across all 5 viewports,
 * powered by shared SelectionDot, QuantityStepper, EmptyState, and PaginationBar primitives.
 */
export default function DispatchItemsTable({
  items,
  loading = false,
  hasActiveFilters,
  showInactive,
  canDispatch,
  selectedItemIds,
  selectedQuantities,
  onToggleSelect,
  onStepQuantity,
  onViewItem,
  onClearFilters,
  page = 1,
  pageSize = 50,
  totalItems,
  onPageChange,
  onPageSizeChange,
}: DispatchItemsTableProps) {
  if (loading && items.length === 0) {
    return (
      <Card className="p-6 bg-hospital-card border-hospital-border space-y-3">
        {[1, 2, 3, 4].map((row) => (
          <div key={row} className="h-12 rounded-xl bg-slate-100 animate-pulse" aria-hidden="true" />
        ))}
        <p className="text-center text-xs text-hospital-textSubtle">Loading clinic inventory...</p>
      </Card>
    );
  }

  if (items.length === 0) {
    return hasActiveFilters ? (
      <EmptyState
        icon={<SearchX className="w-5 h-5" aria-hidden="true" />}
        title="No matching inventory items"
        description={
          showInactive
            ? "No active or inactive items matched your search or filters."
            : "Try clearing your search or filters, or enable Show Inactive to check deactivated items."
        }
        action={
          <button
            type="button"
            onClick={onClearFilters}
            className="px-4 py-2 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface transition-colors cursor-pointer"
          >
            Clear Filters
          </button>
        }
      />
    ) : (
      <EmptyState
        icon={<Package className="w-6 h-6" aria-hidden="true" />}
        title="No clinic inventory items yet"
        description="Items received into clinic stock will appear here for counter dispatch and batch inspection."
      />
    );
  }

  const selectedSet = new Set(selectedItemIds);
  const resolvedTotal = totalItems ?? items.length;

  return (
    <section
      aria-label="Inventory List"
      className="bg-hospital-card border border-hospital-border rounded-2xl shadow-2xs overflow-hidden"
    >
      <DispatchMobileCards
        items={items}
        canDispatch={canDispatch}
        selectedSet={selectedSet}
        selectedQuantities={selectedQuantities}
        onToggleSelect={onToggleSelect}
        onStepQuantity={onStepQuantity}
        onViewItem={onViewItem}
      />

      <div className="inv-desktop-table-wrap hidden md:block w-full overflow-x-hidden">
        <table className="table-fixed w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-hospital-border bg-hospital-surface/60 text-[11px] font-semibold uppercase tracking-wider text-hospital-textSubtle">
              {canDispatch && (
                <th className="w-14 pl-4 pr-1 py-3" scope="col">
                  Select
                </th>
              )}
              <th className="px-4 py-3 w-[32%] lg:w-[29%] xl:w-[26%]" scope="col">
                <span className="lg:hidden">Item &amp; Batch</span>
                <span className="hidden lg:inline">Item &amp; SKU</span>
              </th>
              <th className="inv-desktop-only-col hidden xl:table-cell px-3 py-3 w-[13%]" scope="col">
                Category
              </th>
              <th className="inv-tablet-landscape-col hidden lg:table-cell px-3 py-3 w-[16%]" scope="col">
                Batch &amp; Expiry
              </th>
              <th className="px-3 py-3 w-[14%]" scope="col">
                Stock
              </th>
              {canDispatch && (
                <th className="px-3 py-3 w-[17%] xl:w-[15%]" scope="col">
                  Quantity
                </th>
              )}
              <th className="px-4 py-3 text-right w-[15%] xl:w-[12%]" scope="col">
                {canDispatch ? "Status" : "Status / View"}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-hospital-border text-sm">
            {items.map((item) => {
              const m = deriveDispatchRowMeta(item, selectedSet, selectedQuantities);

              return (
                <tr
                  key={item.id}
                  className={`transition-colors ${
                    canDispatch && m.selected
                      ? "bg-brand-50/40 hover:bg-brand-50/60"
                      : "hover:bg-hospital-surface/70"
                  } ${!item.is_active ? "opacity-70 bg-slate-50/60" : ""}`}
                >
                  {canDispatch && (
                    <td className="pl-4 pr-1 py-3 align-middle">
                      <SelectionDot
                        selected={m.selected}
                        disabled={!m.dispatchable}
                        ariaLabel={`Select ${item.name} for dispatch`}
                        onToggle={() => onToggleSelect(item)}
                      />
                    </td>
                  )}

                  <td className="px-4 py-3 align-middle min-w-0">
                    <div className="flex items-start gap-1.5 min-w-0">
                      <button
                        type="button"
                        onClick={() => onViewItem(item)}
                        className="min-w-0 line-clamp-2 text-sm font-semibold text-hospital-textMain hover:text-brand-700 text-left cursor-pointer break-words"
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

                    <p className="inv-tablet-portrait-sub lg:hidden mt-0.5 font-mono text-xs text-hospital-textSubtle truncate">
                      {m.skuLabel} • {item.category} •{" "}
                      <span className={m.hasExpiryAlert ? "text-rose-700 font-medium" : ""}>
                        {m.expText.replace("Exp: ", "Exp ")}
                      </span>
                    </p>
                    <p className="hidden lg:block xl:hidden mt-0.5 font-mono text-xs text-hospital-textSubtle truncate">
                      {m.skuLabel} • {item.category}
                    </p>
                    <p className="hidden xl:block mt-0.5 font-mono text-xs text-hospital-textSubtle truncate">
                      {m.skuLabel}
                    </p>
                  </td>

                  <td className="inv-desktop-only-col hidden xl:table-cell px-3 py-3 align-middle text-xs font-medium text-hospital-textMuted truncate">
                    {item.category}
                  </td>

                  <td className="inv-tablet-landscape-col hidden lg:table-cell px-3 py-3 align-middle min-w-0">
                    <p className="font-mono text-xs text-hospital-textMain truncate">
                      {item.batch_count} {item.batch_count === 1 ? "batch" : "batches"}
                    </p>
                    <p
                      className={`text-xs truncate ${
                        m.hasExpiryAlert ? "text-rose-700 font-semibold" : "text-hospital-textSubtle"
                      }`}
                    >
                      {m.expText}
                    </p>
                  </td>

                  <td className="px-3 py-3 align-middle text-xs lg:text-sm font-bold text-hospital-textMain tabular-nums truncate">
                    {formatQuantity(item.usable_quantity)} {item.unit}
                  </td>

                  {canDispatch && (
                    <td className="px-3 py-3 align-middle">
                      <QuantityStepper
                        value={m.qtySelected}
                        displayValue={formatQuantity(m.qtySelected)}
                        min={0}
                        max={m.usable}
                        disabled={!m.dispatchable}
                        itemLabel={item.name}
                        onDecrease={() => {
                          if (onStepQuantity) onStepQuantity(item, -1);
                          else if (m.qtySelected > 0) onToggleSelect(item);
                        }}
                        onIncrease={() => {
                          if (onStepQuantity) onStepQuantity(item, 1);
                          else if (m.qtySelected === 0) onToggleSelect(item);
                        }}
                      />
                    </td>
                  )}

                  <td className="px-4 py-3 align-middle text-right">
                    <div className="inline-flex items-center justify-end gap-2">
                      <Badge
                        variant="outline"
                        className={`gap-1 max-w-full text-[11px] font-semibold px-2.5 py-0.5 ${m.statusMeta.badgeClassName}`}
                      >
                        <span className="truncate">{m.statusMeta.label}</span>
                      </Badge>
                      {!canDispatch && (
                        <button
                          type="button"
                          onClick={() => onViewItem(item)}
                          className="px-2.5 py-1 rounded-lg border border-hospital-borderDark bg-white text-[11px] font-semibold text-hospital-textMain hover:bg-hospital-surface cursor-pointer"
                        >
                          View
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {onPageChange && (
        <PaginationBar
          page={page}
          pageSize={pageSize}
          totalItems={resolvedTotal}
          onPageChange={onPageChange}
          onPageSizeChange={onPageSizeChange}
        />
      )}
    </section>
  );
}
