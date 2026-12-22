"use client";

import React, { useMemo, useState } from "react";
import { Search } from "lucide-react";
import {
  InventoryTransaction,
  reverseInventoryTransaction,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import type { InventoryV2DateRange } from "./types";
import {
  formatEntryTime,
  formatExpiryMonth,
  groupHistoryEntriesByDay,
} from "./inventoryV2Utils";

interface InventoryHistorySectionProps {
  transactions: InventoryTransaction[];
  totalCount: number;
  page: number;
  pageSize: number;
  loading: boolean;
  todayStr: string;
  canDispatch: boolean;
  onPageChange: (nextPage: number) => void;
  onMutated: () => void;
}

const TX_PLAIN_LABELS: Record<string, string> = {
  OPENING_STOCK: "Opening stock",
  STOCK_RECEIVED: "Stock added",
  STOCK_DISPATCHED: "Given / Sold",
  STOCK_RETURN: "Returned to stock",
  STOCK_ADJUSTMENT: "Stock adjusted",
  DAMAGED_STOCK: "Marked damaged",
  EXPIRED_STOCK: "Marked expired",
};

const RANGES: { id: InventoryV2DateRange; label: string }[] = [
  { id: "all", label: "All" },
  { id: "today", label: "Today" },
  { id: "week", label: "This week" },
  { id: "month", label: "This month" },
];

export default function InventoryHistorySection({
  transactions,
  totalCount,
  page,
  pageSize,
  loading,
  todayStr,
  canDispatch,
  onPageChange,
  onMutated,
}: InventoryHistorySectionProps) {
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const [query, setQuery] = useState("");
  const [range, setRange] = useState<InventoryV2DateRange>("all");
  const [openTxId, setOpenTxId] = useState<string | null>(null);
  const [returnQty, setReturnQty] = useState("");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const groups = useMemo(
    () => groupHistoryEntriesByDay(transactions, range, query, todayStr),
    [transactions, range, query, todayStr]
  );

  const handleToggleRow = (tx: InventoryTransaction) => {
    if (openTxId === tx.id) {
      setOpenTxId(null);
      return;
    }
    setOpenTxId(tx.id);
    const maxReturnable =
      Math.abs(Number(tx.quantity_delta) || 0) -
      (Number(tx.reversed_quantity) || 0);
    setReturnQty(String(Math.max(1, maxReturnable)));
    setReason("");
    setFormError(null);
  };

  const handleReverse = async (
    e: React.FormEvent,
    tx: InventoryTransaction,
    fullReverse: boolean
  ) => {
    e.preventDefault();
    if (!reason.trim()) {
      setFormError("Please enter a reason.");
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      await reverseInventoryTransaction(tx.id, {
        return_quantity: fullReverse ? null : Number(returnQty),
        reason: reason.trim(),
      });
      setOpenTxId(null);
      onMutated();
    } catch (err: unknown) {
      logger.warn("InventoryHistorySection", "Failed to reverse transaction", {
        txId: tx.id,
        error: err instanceof Error ? err.message : String(err),
      });
      setFormError(
        err instanceof Error ? err.message : "Failed to reverse entry."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="inv2-section">
      <div className="inv2-search-wrap" style={{ flex: "none" }}>
        <Search className="inv2-search-ico w-4 h-4" />
        <input
          type="search"
          className="inv2-search"
          placeholder="Search item, batch, or bill number..."
          aria-label="Search past entries"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div className="inv2-range">
        {RANGES.map((r) => (
          <button
            key={r.id}
            type="button"
            className={`inv2-btn${range === r.id ? " on" : ""}`}
            onClick={() => setRange(r.id)}
          >
            {r.label}
          </button>
        ))}
      </div>

      <div className="inv2-entries">
        {loading ? (
          <div style={{ padding: 20, textAlign: "center", color: "var(--inv2-mute)" }}>
            Loading past entries...
          </div>
        ) : groups.length === 0 ? (
          <p style={{ color: "var(--inv2-mute)", padding: "8px 2px" }}>
            No entries found. Try another search or date.
          </p>
        ) : (
          groups.map((grp) => (
            <div key={grp.dateKey}>
              <h3 className="inv2-day-heading">{grp.label}</h3>
              {grp.entries.map((tx) => {
                const delta = Number(tx.quantity_delta) || 0;
                const isReversed = tx.reversal_status === "REVERSED";
                const isOpen = openTxId === tx.id;
                const canReverseTx =
                  canDispatch &&
                  tx.transaction_type === "STOCK_DISPATCHED" &&
                  !isReversed;
                const unitCost =
                  tx.unit_price_paise != null && tx.unit_price_paise > 0
                    ? `\u20b9${(tx.unit_price_paise / 100).toFixed(2)}`
                    : "\u2014";

                return (
                  <div
                    key={tx.id}
                    className={`inv2-entry${isReversed ? " old" : ""}`}
                  >
                    <button
                      type="button"
                      className="inv2-entry-btn"
                      aria-expanded={isOpen}
                      onClick={() => handleToggleRow(tx)}
                    >
                      <span className="min-w-0">
                        <span className="block truncate">
                          {tx.item_name || "Inventory item"}
                        </span>
                        <small className="truncate">
                          {tx.reason ||
                            TX_PLAIN_LABELS[tx.transaction_type] ||
                            tx.transaction_type.replace(/_/g, " ")}
                          {tx.performed_by_name ? ` \u00b7 by ${tx.performed_by_name}` : ""}
                        </small>
                      </span>
                      <span className="inv2-delta">
                        <span
                          className={`inv2-delta-pill ${delta >= 0 ? "in" : "out"}`}
                        >
                          {delta > 0 ? `+${delta}` : `${delta}`}
                        </span>
                        {tx.reversal_status && tx.reversal_status !== "ACTIVE" && (
                          <small>{tx.reversal_status.replace(/_/g, " ")}</small>
                        )}
                      </span>
                    </button>

                    {isOpen && (
                      <div className="inv2-more-info">
                        <div>
                          Batch: {tx.batch_number || "\u2014"}
                          <br />
                          Expiry: {formatExpiryMonth(tx.expiry_date)}
                          <br />
                          Bill / Ref: {tx.reference_number || "\u2014"}
                          <br />
                          Cost per unit: {unitCost}
                          <br />
                          Entered at {formatEntryTime(tx.created_at)}
                        </div>

                        {canReverseTx && (
                          <form onSubmit={(e) => void handleReverse(e, tx, false)}>
                            <label>
                              Return quantity
                              <input
                                type="number"
                                min={1}
                                step="any"
                                value={returnQty}
                                onChange={(e) => setReturnQty(e.target.value)}
                                required
                              />
                            </label>
                            <label>
                              Reason
                              <input
                                type="text"
                                placeholder="e.g. Patient returned unused strip"
                                value={reason}
                                onChange={(e) => setReason(e.target.value)}
                                required
                              />
                            </label>
                            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                              <button
                                type="submit"
                                className="inv2-btn"
                                disabled={submitting}
                              >
                                {submitting ? "Saving..." : "Return some"}
                              </button>
                              <button
                                type="button"
                                className="inv2-btn"
                                disabled={submitting}
                                onClick={(e) => void handleReverse(e, tx, true)}
                              >
                                Cancel full entry
                              </button>
                            </div>
                            {formError && (
                              <p
                                role="status"
                                style={{ color: "var(--inv2-bad)", margin: 0, fontSize: 12 }}
                              >
                                {formError}
                              </p>
                            )}
                          </form>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))
        )}

        {totalPages > 1 && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "10px 14px",
              marginTop: 8,
              borderRadius: 12,
              border: "1px solid var(--inv2-line)",
              background: "var(--inv2-card)",
            }}
          >
            <span style={{ fontSize: 12, color: "var(--inv2-mute)" }}>
              Page {page} of {totalPages} ({totalCount} entries)
            </span>
            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                className="inv2-btn"
                disabled={page <= 1}
                onClick={() => onPageChange(page - 1)}
              >
                Prev
              </button>
              <button
                type="button"
                className="inv2-btn"
                disabled={page >= totalPages}
                onClick={() => onPageChange(page + 1)}
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
