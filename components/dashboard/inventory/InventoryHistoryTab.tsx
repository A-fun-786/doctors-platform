"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Link2, Loader2, Pencil, RotateCcw, Search } from "lucide-react";
import {
  getInventoryItem, getInventoryTransactions, isInventoryOwner, listStaff,
  type DoctorMeResponse, type InventoryBatch, type InventoryItemDetail, type InventoryTransaction,
  type InventoryTransactionDirectionFilter, type InventoryTransactionReversalStatus, type StaffMember,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import Badge from "@/components/ui/Badge";
import Card from "@/components/ui/Card";
import StatusBanner from "@/components/ui/StatusBanner";
import EditBatchModal from "./EditBatchModal";
import ReverseDeductionModal from "./ReverseDeductionModal";
import { formatDisplayDateTime, formatQuantity, INVENTORY_TRANSACTION_LABELS, toNumericQuantity } from "./inventoryConstants";
import {
  getNetDispatchedAbs, getReversalStatusBadgeProps, groupTransactionsByDispatch, HISTORY_DIRECTION_FILTERS,
} from "./inventoryDispatchUtils";

const HISTORY_PAGE_SIZE = 25;
const DATE_CLS = "w-full sm:w-auto h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500";
const SELECT_CLS = "w-full sm:w-auto h-10 pl-3.5 pr-9 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain appearance-none cursor-pointer focus:outline-none focus:ring-2 focus:ring-brand-500";

export type HistoryViewMode = "linear" | "grouped";

export interface InventoryHistoryTabProps {
  doctor?: DoctorMeResponse;
  canDispatch: boolean;
  refreshSignal?: number;
  onTransactionsUpdated?: () => void;
}

function renderReversalStatusBadge(
  status: InventoryTransactionReversalStatus | null | undefined,
  netQtyAbs: number,
  showActive = false
): React.ReactNode {
  const badge = getReversalStatusBadgeProps(status, netQtyAbs, showActive);
  return badge ? <Badge variant="outline" className={badge.className}>{badge.label}</Badge> : null;
}

export default function InventoryHistoryTab({
  doctor, canDispatch, refreshSignal = 0, onTransactionsUpdated,
}: InventoryHistoryTabProps) {
  const isOwner = isInventoryOwner(doctor);
  const [viewMode, setViewMode] = useState<HistoryViewMode>("linear");
  const [direction, setDirection] = useState<InventoryTransactionDirectionFilter>("all");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [actorId, setActorId] = useState("");
  const [page, setPage] = useState(1);
  const [reloadTick, setReloadTick] = useState(0);

  const [transactions, setTransactions] = useState<InventoryTransaction[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [staffMembers, setStaffMembers] = useState<StaffMember[]>([]);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [reversingTx, setReversingTx] = useState<InventoryTransaction | null>(null);
  const [loadingEditTxId, setLoadingEditTxId] = useState<string | null>(null);
  const [editingIntake, setEditingIntake] = useState<{ item: InventoryItemDetail; batch: InventoryBatch } | null>(null);
  const fetchSeqRef = useRef(0);

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === debouncedSearch) return;
    const timer = globalThis.setTimeout(() => { setDebouncedSearch(trimmed); setPage(1); }, 250);
    return () => globalThis.clearTimeout(timer);
  }, [searchInput, debouncedSearch]);

  useEffect(() => {
    let active = true;
    listStaff()
      .then((rows) => { if (active && Array.isArray(rows)) setStaffMembers(rows); })
      .catch((err) => {
        logger.warn("Failed to load staff actors for inventory history filter", err);
        if (active) setStaffMembers([]);
      });
    return () => { active = false; };
  }, [doctor?.id]);

  useEffect(() => {
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    setErrorMsg(null);
    getInventoryTransactions({
      direction,
      search: debouncedSearch || undefined,
      date_from: dateFrom || undefined,
      date_to: dateTo || undefined,
      performed_by_id: actorId || undefined,
      page,
      page_size: HISTORY_PAGE_SIZE,
    })
      .then((res) => {
        if (seq !== fetchSeqRef.current) return;
        setTransactions(res.items);
        setTotal(res.total);
      })
      .catch((err) => {
        if (seq !== fetchSeqRef.current) return;
        logger.error("Failed to load inventory transaction history", err);
        setErrorMsg(err instanceof Error ? err.message : "Failed to load transaction history.");
      })
      .finally(() => { if (seq === fetchSeqRef.current) setLoading(false); });
  }, [direction, debouncedSearch, dateFrom, dateTo, actorId, page, refreshSignal, reloadTick]);

  const actorOptions = useMemo(() => {
    const seen = new Set<string>();
    const options: Array<{ id: string; label: string }> = [];
    if (doctor && doctor.user_type !== "staff") {
      seen.add(doctor.id);
      options.push({ id: doctor.id, label: `${doctor.full_name} (${doctor.role || "Owner"})` });
    }
    for (const m of staffMembers) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      options.push({ id: m.id, label: `${m.full_name} (${m.role})` });
    }
    return options;
  }, [doctor, staffMembers]);

  const groupedEntries = useMemo(
    () => (viewMode === "grouped" ? groupTransactionsByDispatch(transactions) : []),
    [viewMode, transactions]
  );

  const hasActiveFilters = direction !== "all" || Boolean(searchInput) || Boolean(dateFrom) || Boolean(dateTo) || Boolean(actorId);
  const totalPages = Math.max(1, Math.ceil(total / HISTORY_PAGE_SIZE));

  const clearFilters = () => {
    setDirection("all"); setSearchInput(""); setDebouncedSearch(""); setDateFrom(""); setDateTo(""); setActorId(""); setPage(1);
  };

  const handleOpenEditIntake = async (tx: InventoryTransaction) => {
    if (!isOwner || loadingEditTxId) return;
    setLoadingEditTxId(tx.id);
    setErrorMsg(null);
    try {
      const detail = await getInventoryItem(tx.item_id);
      const batch = detail.batches.find((b) => b.id === tx.batch_id) ?? null;
      if (!batch) {
        setErrorMsg("Batch details could not be found for this stock receipt.");
        return;
      }
      setEditingIntake({ item: detail, batch });
    } catch (err) {
      logger.error("Failed to load batch details for stock intake edit", err);
      setErrorMsg(err instanceof Error ? err.message : "Failed to load batch details.");
    } finally {
      setLoadingEditTxId(null);
    }
  };

  const renderTransactionRow = (tx: InventoryTransaction, nested = false) => {
    const txMeta = INVENTORY_TRANSACTION_LABELS[tx.transaction_type];
    const isPositive = toNumericQuantity(tx.quantity_delta) > 0;
    const unit = tx.item_unit ?? "";
    const reversedQty = toNumericQuantity(tx.reversed_quantity ?? 0);
    const netAbs = getNetDispatchedAbs(tx);
    const canReverseRow = canDispatch && tx.transaction_type === "STOCK_DISPATCHED" && tx.reversal_status !== "REVERSED";
    const canEditIntakeRow = isOwner && (tx.transaction_type === "STOCK_RECEIVED" || tx.transaction_type === "OPENING_STOCK");
    const actionBtnCls = "inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border border-hospital-border bg-hospital-surface/80 text-[11px] font-semibold text-hospital-textMain hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700 disabled:opacity-50 transition-colors cursor-pointer";
    const childReversals = tx.child_reversal_ids ?? [];
    const hasLinkage =
      (tx.transaction_type === "STOCK_DISPATCHED" && childReversals.length > 0) ||
      (tx.transaction_type === "STOCK_RETURN" && Boolean(tx.parent_transaction_id));

    return (
      <div key={tx.id} className={`rounded-2xl border border-hospital-border p-3.5 space-y-2 ${nested ? "bg-hospital-surface" : "bg-white"}`}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className={txMeta.badgeClassName}>{txMeta.label}</Badge>
              {tx.transaction_type === "STOCK_DISPATCHED" && renderReversalStatusBadge(tx.reversal_status, netAbs)}
              <span className="text-xs font-bold text-hospital-textMain">{tx.item_name || "Inventory Item"}</span>
              <span className="text-xs text-hospital-textSubtle">Batch: {tx.batch_number || "Batch"}</span>
            </div>
            {tx.reason && <p className="text-xs text-hospital-textMain">{tx.reason}</p>}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <div className="text-right">
              <div className={`text-sm font-bold tabular-nums ${isPositive ? "text-brand-700" : "text-rose-700"}`}>
                {isPositive ? "+" : ""}{formatQuantity(tx.quantity_delta)}{unit ? ` ${unit}` : ""}
              </div>
              {tx.transaction_type === "STOCK_DISPATCHED" && reversedQty > 0 && (
                <div className="text-[11px] text-hospital-textSubtle tabular-nums">
                  Returned {formatQuantity(reversedQty)} • Net {formatQuantity(netAbs)}
                </div>
              )}
            </div>
            {canReverseRow && (
              <button type="button" onClick={() => setReversingTx(tx)} className={actionBtnCls}>
                <RotateCcw className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span>Reverse</span>
              </button>
            )}
            {canEditIntakeRow && (
              <button type="button" disabled={loadingEditTxId === tx.id} onClick={() => { void handleOpenEditIntake(tx); }} className={actionBtnCls}>
                {loadingEditTxId === tx.id ? (
                  <Loader2 className="w-3 h-3 animate-spin shrink-0" aria-hidden="true" />
                ) : (
                  <Pencil className="w-3 h-3 shrink-0" aria-hidden="true" />
                )}
                <span>Edit</span>
              </button>
            )}
          </div>
        </div>

        {hasLinkage && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-hospital-textSubtle">
            <Link2 className="w-3 h-3 text-brand-600 shrink-0" aria-hidden="true" />
            {tx.transaction_type === "STOCK_DISPATCHED" && childReversals.length > 0 ? (
              <span>Child return: {childReversals.join(", ")}</span>
            ) : (
              <span>Return for dispatch: {tx.parent_transaction_id}</span>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-hospital-textSubtle">
          <span>
            By {tx.performed_by_name}{tx.performed_by_role ? ` (${tx.performed_by_role})` : ""}
            {tx.reference_number ? ` • Ref: ${tx.reference_number}` : ""}
          </span>
          <span>
            Balance after:{" "}
            <strong className="text-hospital-textMain tabular-nums">{formatQuantity(tx.balance_after_batch)}{unit ? ` ${unit}` : ""}</strong>{" "}
            • {formatDisplayDateTime(tx.created_at)}
          </span>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Direction filters">
            {HISTORY_DIRECTION_FILTERS.map((opt) => {
              const active = direction === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => { setDirection(opt.value); setPage(1); }}
                  className={`h-9 px-3 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                    active ? "bg-brand-600 text-white border-brand-600" : "bg-white text-hospital-textMain border-hospital-borderDark hover:bg-hospital-surface"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          <div className="inline-flex rounded-xl border border-hospital-borderDark bg-hospital-surface p-0.5" role="group" aria-label="Ledger view mode">
            {(["linear", "grouped"] as const).map((modeOption) => {
              const active = viewMode === modeOption;
              return (
                <button
                  key={modeOption}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setViewMode(modeOption)}
                  className={`h-8 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    active ? "bg-white text-hospital-textMain shadow-2xs" : "text-hospital-textSubtle hover:text-hospital-textMain"
                  }`}
                >
                  {modeOption === "linear" ? "Linear" : "Grouped"}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-hospital-textSubtle absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            <input
              id="history-search"
              type="text"
              aria-label="Search ledger"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search item, batch, Rx #, note..."
              className="w-full h-10 pl-10 pr-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain placeholder:text-hospital-textSubtle focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <input id="history-date-from" type="date" aria-label="From date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setPage(1); }} className={DATE_CLS} />
            <input id="history-date-to" type="date" aria-label="To date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); setPage(1); }} className={DATE_CLS} />
            <div className="relative inline-flex items-center w-full sm:w-auto">
              <select id="history-actor-filter" aria-label="Filter by staff actor" value={actorId} onChange={(e) => { setActorId(e.target.value); setPage(1); }} className={SELECT_CLS}>
                <option value="">All Staff Actors</option>
                {actorOptions.map((actor) => <option key={actor.id} value={actor.id}>{actor.label}</option>)}
              </select>
              <ChevronDown className="w-4 h-4 text-hospital-textSubtle absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            </div>
          </div>
        </div>

        {hasActiveFilters && (
          <div className="flex justify-end">
            <button type="button" onClick={clearFilters} className="text-xs font-semibold text-brand-700 hover:text-brand-800 cursor-pointer">Clear filters</button>
          </div>
        )}
      </Card>

      {errorMsg && <StatusBanner variant="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />}

      {loading && transactions.length === 0 ? (
        <div className="py-10 flex items-center justify-center gap-2 text-xs text-hospital-textSubtle">
          <Loader2 className="w-4 h-4 animate-spin text-brand-600" aria-hidden="true" />
          <span>Loading ledger...</span>
        </div>
      ) : transactions.length === 0 ? (
        <Card className="p-8 text-center">
          <p className="text-sm font-semibold text-hospital-textMain">No transactions found</p>
          <p className="mt-1 text-xs text-hospital-textSubtle">
            {hasActiveFilters ? "Try adjusting your direction, date, or actor filters." : "Stock receipts, dispatches, and reversals will appear here permanently."}
          </p>
        </Card>
      ) : viewMode === "linear" ? (
        <div className="space-y-2.5">{transactions.map((tx) => renderTransactionRow(tx))}</div>
      ) : (
        <div className="space-y-2.5">
          {groupedEntries.map((entry) => {
            if (entry.kind === "standalone") return renderTransactionRow(entry.transaction);
            const isExpanded = Boolean(expandedGroups[entry.dispatchGroupId]);
            return (
              <div key={entry.key} className="rounded-2xl border border-hospital-border bg-white overflow-hidden">
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  onClick={() => setExpandedGroups((prev) => ({ ...prev, [entry.dispatchGroupId]: !prev[entry.dispatchGroupId] }))}
                  className="w-full p-3.5 text-left flex flex-wrap items-start justify-between gap-3 hover:bg-hospital-surface transition-colors cursor-pointer"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-hospital-textMain">
                        Dispatch Group ({entry.dispatchedCount} {entry.dispatchedCount === 1 ? "item" : "items"})
                      </span>
                      {renderReversalStatusBadge(entry.reversalStatus, entry.netDispatched, true)}
                      {entry.referenceNumber && <span className="text-xs font-semibold text-hospital-textSubtle">Ref: {entry.referenceNumber}</span>}
                    </div>
                    {entry.reason && <p className="text-xs text-hospital-textMain">{entry.reason}</p>}
                    <div className="text-[11px] text-hospital-textSubtle">
                      By {entry.performedByName}{entry.performedByRole ? ` (${entry.performedByRole})` : ""} • {formatDisplayDateTime(entry.createdAt)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="text-right text-xs tabular-nums">
                      <div className="font-bold text-rose-700">{formatQuantity(entry.totalDispatched)} dispatched</div>
                      {entry.totalReversed > 0 && (
                        <div className="text-[11px] text-hospital-textSubtle">
                          {formatQuantity(entry.totalReversed)} reversed • {formatQuantity(entry.netDispatched)} net
                        </div>
                      )}
                    </div>
                    <ChevronDown className={`w-4 h-4 text-hospital-textSubtle transition-transform ${isExpanded ? "rotate-180" : ""}`} aria-hidden="true" />
                  </div>
                </button>
                {isExpanded && (
                  <div className="p-3 pt-0 space-y-2 border-t border-hospital-border bg-hospital-surface/40">
                    <div className="pt-2.5 space-y-2">{entry.transactions.map((tx) => renderTransactionRow(tx, true))}</div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {total > HISTORY_PAGE_SIZE && (
        <div className="flex items-center justify-between gap-2 pt-2 border-t border-hospital-border text-xs text-hospital-textSubtle">
          <span>Page {page} of {totalPages} ({total} entries)</span>
          <div className="flex items-center gap-1.5">
            <button type="button" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="inline-flex items-center gap-1 h-9 px-3 rounded-xl border border-hospital-borderDark bg-white font-semibold text-hospital-textMain disabled:opacity-45 cursor-pointer">
              <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Prev</span>
            </button>
            <button type="button" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))} className="inline-flex items-center gap-1 h-9 px-3 rounded-xl border border-hospital-borderDark bg-white font-semibold text-hospital-textMain disabled:opacity-45 cursor-pointer">
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      <ReverseDeductionModal
        isOpen={Boolean(reversingTx)}
        onClose={() => setReversingTx(null)}
        transaction={reversingTx}
        onSuccess={() => { setReloadTick((t) => t + 1); onTransactionsUpdated?.(); }}
      />

      {isOwner && editingIntake && (
        <EditBatchModal
          isOpen={Boolean(editingIntake)}
          onClose={() => setEditingIntake(null)}
          item={editingIntake.item}
          batch={editingIntake.batch}
          onSuccess={() => { setEditingIntake(null); setReloadTick((t) => t + 1); onTransactionsUpdated?.(); }}
        />
      )}
    </div>
  );
}
