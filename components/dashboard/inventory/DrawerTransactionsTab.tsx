"use client";

import React from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Loader2, Pencil } from "lucide-react";
import type {
  InventoryItemDetail,
  InventoryTransaction,
  InventoryTransactionType,
} from "@/lib/api";
import Badge from "@/components/ui/Badge";
import {
  formatDisplayDateTime,
  formatQuantity,
  INVENTORY_TRANSACTION_LABELS,
  toNumericQuantity,
} from "./inventoryConstants";
import { getNetDispatchedAbs, getReversalStatusBadgeProps } from "./inventoryDispatchUtils";

export interface DrawerTransactionsTabProps {
  detail: InventoryItemDetail;
  isOwner?: boolean;
  transactions: InventoryTransaction[];
  txLoading: boolean;
  txTypeFilter: InventoryTransactionType | "ALL";
  page: number;
  pageSize: number;
  total: number;
  onChangeTypeFilter: (value: InventoryTransactionType | "ALL") => void;
  onPageChange: (nextPage: number) => void;
  onEditBatchById?: (batchId: string) => void;
}

export default function DrawerTransactionsTab({
  detail,
  isOwner = false,
  transactions,
  txLoading,
  txTypeFilter,
  page,
  pageSize,
  total,
  onChangeTypeFilter,
  onPageChange,
  onEditBatchById,
}: DrawerTransactionsTabProps) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-hospital-textSubtle">
          Immutable stock ledger (newest first).
        </p>
        <div className="relative inline-flex items-center">
          <select
            aria-label="Filter transactions by type"
            value={txTypeFilter}
            onChange={(e) =>
              onChangeTypeFilter(e.target.value as InventoryTransactionType | "ALL")
            }
            className="h-9 pl-3 pr-8 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain appearance-none cursor-pointer focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            <option value="ALL">All Types</option>
            {Object.entries(INVENTORY_TRANSACTION_LABELS).map(([typeKey, meta]) => (
              <option key={typeKey} value={typeKey}>
                {meta.label}
              </option>
            ))}
          </select>
          <ChevronDown className="w-3.5 h-3.5 text-hospital-textSubtle absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
        </div>
      </div>

      {txLoading ? (
        <div className="py-8 flex items-center justify-center gap-2 text-xs text-hospital-textSubtle">
          <Loader2 className="w-4 h-4 animate-spin text-brand-600" aria-hidden="true" />
          <span>Loading ledger...</span>
        </div>
      ) : transactions.length === 0 ? (
        <div className="rounded-2xl border border-hospital-border bg-hospital-surface p-6 text-center">
          <p className="text-sm font-semibold text-hospital-textMain">
            No transactions found
          </p>
          <p className="mt-1 text-xs text-hospital-textSubtle">
            Stock receipts and adjustments will appear here permanently.
          </p>
        </div>
      ) : (
        <>
          <div className="space-y-2">
            {transactions.map((tx) => {
              const txMeta = INVENTORY_TRANSACTION_LABELS[tx.transaction_type];
              const deltaNum = toNumericQuantity(tx.quantity_delta);
              const isPositive = deltaNum > 0;
              const reversalBadge =
                tx.transaction_type === "STOCK_DISPATCHED"
                  ? getReversalStatusBadgeProps(tx.reversal_status, getNetDispatchedAbs(tx))
                  : null;
              const canEditIntake =
                isOwner &&
                Boolean(onEditBatchById) &&
                (tx.transaction_type === "STOCK_RECEIVED" ||
                  tx.transaction_type === "OPENING_STOCK");
              return (
                <div
                  key={tx.id}
                  className="rounded-2xl border border-hospital-border bg-white p-3.5 space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline" className={txMeta.badgeClassName}>
                        {txMeta.label}
                      </Badge>
                      {reversalBadge && (
                        <Badge variant="outline" className={reversalBadge.className}>
                          {reversalBadge.label}
                        </Badge>
                      )}
                      <span className="text-xs text-hospital-textSubtle">
                        {tx.batch_number || "Batch"}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-sm font-bold tabular-nums ${
                          isPositive ? "text-brand-700" : "text-rose-700"
                        }`}
                      >
                        {isPositive ? "+" : ""}
                        {formatQuantity(tx.quantity_delta)} {detail.unit}
                      </span>
                      {canEditIntake && (
                        <button
                          type="button"
                          onClick={() => onEditBatchById?.(tx.batch_id)}
                          className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border border-hospital-border bg-hospital-surface/80 text-[11px] font-semibold text-hospital-textMain hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700 transition-colors cursor-pointer"
                        >
                          <Pencil className="w-3 h-3 shrink-0" aria-hidden="true" />
                          <span>Edit</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {tx.reason && (
                    <p className="text-xs text-hospital-textMain">{tx.reason}</p>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-hospital-textSubtle">
                    <span>
                      By {tx.performed_by_name}
                      {tx.performed_by_role ? ` (${tx.performed_by_role})` : ""}
                      {tx.reference_number ? ` • Ref: ${tx.reference_number}` : ""}
                    </span>
                    <span>
                      Balance after:{" "}
                      <strong className="text-hospital-textMain">
                        {formatQuantity(tx.balance_after_batch)} {detail.unit}
                      </strong>{" "}
                      • {formatDisplayDateTime(tx.created_at)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {total > pageSize && (
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-hospital-border text-xs text-hospital-textSubtle">
              <span>
                Page {page} of {totalPages} ({total} entries)
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => onPageChange(Math.max(1, page - 1))}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-hospital-borderDark bg-white font-semibold text-hospital-textMain disabled:opacity-45 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Prev</span>
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => onPageChange(Math.min(totalPages, page + 1))}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-hospital-borderDark bg-white font-semibold text-hospital-textMain disabled:opacity-45 cursor-pointer"
                >
                  <span>Next</span>
                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
