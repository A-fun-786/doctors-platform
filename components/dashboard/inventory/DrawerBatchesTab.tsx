"use client";

import React from "react";
import { Pencil, SlidersHorizontal } from "lucide-react";
import type { InventoryBatch, InventoryItemDetail } from "@/lib/api";
import Badge from "@/components/ui/Badge";
import {
  formatDisplayDate,
  formatInrFromPaise,
  formatQuantity,
  getBatchExpiryStatus,
  sortBatchesFefo,
  toNumericQuantity,
} from "./inventoryConstants";

export interface DrawerBatchesTabProps {
  detail: InventoryItemDetail;
  isOwner?: boolean;
  showEmptyBatches: boolean;
  onToggleShowEmpty: (show: boolean) => void;
  onAdjustBatch: (item: InventoryItemDetail, batch?: InventoryBatch) => void;
  onEditBatch?: (item: InventoryItemDetail, batch: InventoryBatch) => void;
}

export default function DrawerBatchesTab({
  detail,
  isOwner = false,
  showEmptyBatches,
  onToggleShowEmpty,
  onAdjustBatch,
  onEditBatch,
}: DrawerBatchesTabProps) {
  const sorted = sortBatchesFefo(detail.batches);
  const visibleBatches = showEmptyBatches
    ? sorted
    : sorted.filter((b) => toNumericQuantity(b.remaining_quantity) > 0);
  const emptyBatchCount = detail.batches.filter(
    (b) => toNumericQuantity(b.remaining_quantity) <= 0
  ).length;
  const hasNonEmptyBatch = emptyBatchCount < detail.batches.length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-hospital-textSubtle">
          Batches ordered by FEFO (earliest expiry first).
        </p>
        <div className="flex items-center gap-3">
          {emptyBatchCount > 0 && (
            <label className="inline-flex items-center gap-1.5 text-xs text-hospital-textMuted cursor-pointer">
              <input
                type="checkbox"
                checked={showEmptyBatches}
                onChange={(e) => onToggleShowEmpty(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-hospital-borderDark text-brand-600 focus:ring-brand-500"
              />
              <span>Show empty ({emptyBatchCount})</span>
            </label>
          )}
          {isOwner && hasNonEmptyBatch && (
            <button
              type="button"
              onClick={() => onAdjustBatch(detail)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface transition-colors cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Adjust Stock</span>
            </button>
          )}
        </div>
      </div>

      {visibleBatches.length === 0 ? (
        <div className="rounded-2xl border border-hospital-border bg-hospital-surface p-6 text-center space-y-2">
          <p className="text-sm font-semibold text-hospital-textMain">
            {detail.batches.length === 0
              ? "No stock batches recorded yet"
              : "No active batches with remaining quantity"}
          </p>
          <p className="text-xs text-hospital-textSubtle">
            Receive stock to create the first batch for {detail.name}.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {visibleBatches.map((batch) => {
            const expiryMeta = getBatchExpiryStatus(batch);
            const remaining = toNumericQuantity(batch.remaining_quantity);
            return (
              <div
                key={batch.id}
                className={`rounded-2xl border p-4 transition-colors ${
                  remaining <= 0
                    ? "bg-slate-50 border-hospital-border opacity-75"
                    : "bg-white border-hospital-border"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-bold text-hospital-textMain">
                        {batch.batch_number || "Unnumbered Batch"}
                      </span>
                      <Badge variant="outline" className={expiryMeta.badgeClassName}>
                        {expiryMeta.label}
                      </Badge>
                    </div>
                    <p className="mt-1 text-xs text-hospital-textSubtle">
                      Expiry:{" "}
                      <span className="font-medium text-hospital-textMain">
                        {formatDisplayDate(batch.expiry_date)}
                      </span>{" "}
                      • Received: {formatDisplayDate(batch.received_at)}
                    </p>
                  </div>

                  <div className="text-right">
                    <p className="text-sm font-bold text-hospital-textMain tabular-nums">
                      {formatQuantity(batch.remaining_quantity)} /{" "}
                      {formatQuantity(batch.initial_quantity)} {detail.unit}
                    </p>
                    <p className="text-[11px] text-hospital-textSubtle tabular-nums">
                      Unit price: {formatInrFromPaise(batch.purchase_price_paise)}
                    </p>
                  </div>
                </div>

                {(batch.supplier || batch.invoice_number) && (
                  <p className="mt-2 text-xs text-hospital-textMuted">
                    {batch.supplier ? `Supplier: ${batch.supplier}` : ""}
                    {batch.supplier && batch.invoice_number ? " • " : ""}
                    {batch.invoice_number ? `Invoice: ${batch.invoice_number}` : ""}
                  </p>
                )}

                {isOwner && (
                  <div className="mt-3 pt-2.5 border-t border-hospital-border flex flex-wrap items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => onEditBatch?.(detail, batch)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface transition-colors cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Edit Details</span>
                    </button>
                    {remaining > 0 && (
                      <button
                        type="button"
                        onClick={() => onAdjustBatch(detail, batch)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface transition-colors cursor-pointer"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Adjust Qty</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
