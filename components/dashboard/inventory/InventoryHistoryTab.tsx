"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Link2, Loader2, Pencil, Plus } from "lucide-react";
import {
  getInventoryTransactions, listStaff, type DoctorMeResponse, type InventoryTransaction,
  type InventoryTransactionDirectionFilter, type InventoryTransactionReversalStatus,
  type InventoryTransactionType, type StaffMember,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import Badge from "@/components/ui/Badge";
import EmptyState from "@/components/ui/EmptyState";
import PaginationBar from "@/components/ui/PaginationBar";
import SearchFilterPopover, { type FilterPopoverSection } from "@/components/ui/SearchFilterPopover";
import StatusBanner from "@/components/ui/StatusBanner";
import ReverseDeductionModal from "./ReverseDeductionModal";
import { formatDisplayDateTime, formatQuantity, toNumericQuantity } from "./inventoryConstants";
import {
  getNetDispatchedAbs, getReversalStatusBadgeProps, groupTransactionsByDispatch, HISTORY_DIRECTION_FILTERS,
} from "./inventoryDispatchUtils";

const HISTORY_PAGE_SIZE = 25;
const FIELD_CLS = "h-10 px-3 rounded-xl border border-hospital-border bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500";

export type HistoryViewMode = "linear" | "grouped";

export interface InventoryHistoryTabProps {
  doctor?: DoctorMeResponse;
  canDispatch: boolean;
  refreshSignal?: number;
  onTransactionsUpdated?: () => void;
  onAddStockClick?: () => void;
}

function getMovementBadge(type: InventoryTransactionType): { label: string; className: string } {
  switch (type) {
    case "STOCK_DISPATCHED":
      return { label: "Dispatched", className: "bg-amber-50 text-amber-800 border-amber-200" };
    case "STOCK_RECEIVED":
    case "OPENING_STOCK":
      return { label: "Added", className: "bg-brand-50 text-brand-700 border-brand-200" };
    case "STOCK_RETURN":
      return { label: "Returns", className: "bg-brand-50 text-brand-700 border-brand-200" };
    case "STOCK_ADJUSTMENT":
    case "DAMAGED_STOCK":
    case "EXPIRED_STOCK":
      return { label: "Adjustments", className: "bg-rose-50 text-rose-700 border-rose-200" };
  }
}

function toShortDate(iso: string): string {
  if (!iso) return "—";
  if (/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso.slice(0, 10);
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

function renderReversalStatusBadge(
  status: InventoryTransactionReversalStatus | null | undefined,
  netQtyAbs: number,
  showActive = false
): React.ReactNode {
  const badge = getReversalStatusBadgeProps(status, netQtyAbs, showActive);
  return badge ? <Badge variant="outline" className={`text-[10px] px-1.5 py-0 ${badge.className}`}>{badge.label}</Badge> : null;
}

export default function InventoryHistoryTab({
  doctor, canDispatch, refreshSignal = 0, onTransactionsUpdated, onAddStockClick,
}: InventoryHistoryTabProps) {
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

  const filterSections: FilterPopoverSection[] = useMemo(
    () => [
      {
        id: "view-mode",
        title: "View Mode",
        value: viewMode,
        useAriaPressed: true,
        onChange: (val) => setViewMode(val as HistoryViewMode),
        options: [
          { value: "linear", label: "Linear" },
          { value: "grouped", label: "Grouped" },
        ],
      },
      {
        id: "movement",
        title: "Movement Type",
        value: direction,
        useAriaPressed: true,
        onChange: (val) => {
          setDirection(val as InventoryTransactionDirectionFilter);
          setPage(1);
        },
        options: HISTORY_DIRECTION_FILTERS,
      },
    ],
    [viewMode, direction]
  );

  const groupedEntries = useMemo(
    () => (viewMode === "grouped" ? groupTransactionsByDispatch(transactions) : []),
    [viewMode, transactions]
  );

  const hasFilterDot = direction !== "all" || viewMode !== "linear" || Boolean(actorId);
  const hasActiveFilters = hasFilterDot || Boolean(searchInput) || Boolean(dateFrom) || Boolean(dateTo);

  const clearFilters = () => {
    setDirection("all"); setViewMode("linear"); setSearchInput(""); setDebouncedSearch(""); setDateFrom(""); setDateTo(""); setActorId(""); setPage(1);
  };

  const renderTransactionRow = (tx: InventoryTransaction, nested = false) => {
    const move = getMovementBadge(tx.transaction_type);
    const isPositive = toNumericQuantity(tx.quantity_delta) > 0;
    const netAbs = getNetDispatchedAbs(tx);
    const reversedQty = toNumericQuantity(tx.reversed_quantity ?? 0);
    const canReverseRow = canDispatch && tx.transaction_type === "STOCK_DISPATCHED" && tx.reversal_status !== "REVERSED";
    const childReversals = tx.child_reversal_ids ?? [];
    const hasLinkage =
      (tx.transaction_type === "STOCK_DISPATCHED" && childReversals.length > 0) ||
      (tx.transaction_type === "STOCK_RETURN" && Boolean(tx.parent_transaction_id));
    const qtyText = `${isPositive ? "+" : ""}${formatQuantity(tx.quantity_delta)}`;
    const unit = tx.item_unit ?? "";
    const dateText = toShortDate(tx.created_at);
    const refText = tx.reference_number || "—";
    const batchText = tx.batch_number || "Batch";
    const subtitleDesktop = tx.reason ? `${batchText} · ${tx.reason}` : batchText;

    return (
      <div key={tx.id} className={`px-3.5 md:px-4 py-3 transition-colors ${nested ? "bg-hospital-surface/60 rounded-xl border border-hospital-border" : "hover:bg-hospital-surface/50"}`}>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[14%_minmax(0,1fr)_14%_10%_16%_8%] items-center gap-x-2.5 md:gap-x-3">
          <div className="hidden md:block min-w-0">
            <p className="text-xs font-bold text-hospital-textMain tabular-nums truncate">{dateText}</p>
            <p className="font-mono text-[11px] text-hospital-textSubtle truncate">{refText}</p>
          </div>
          <div className="min-w-0">
            <p className="text-[13px] md:text-sm font-bold text-hospital-textMain truncate">{tx.item_name || "Inventory Item"}</p>
            <p className="hidden md:block text-xs text-hospital-textSubtle truncate"><span className="sr-only">Batch: </span>{subtitleDesktop}</p>
            <p className="md:hidden font-mono text-[11px] text-hospital-textSubtle truncate">{dateText} · {refText} · {batchText}</p>
            {hasLinkage && (
              <p className="hidden md:flex items-center gap-1 mt-0.5 text-[10px] text-hospital-textSubtle truncate">
                <Link2 className="w-3 h-3 text-brand-600 shrink-0" aria-hidden="true" />
                {tx.transaction_type === "STOCK_DISPATCHED" && childReversals.length > 0 ? <span>Child return: {childReversals.join(", ")}</span> : <span>Return for dispatch: {tx.parent_transaction_id}</span>}
              </p>
            )}
          </div>
          <div className="hidden md:flex flex-col items-start gap-1 min-w-0">
            <Badge variant="outline" className={`text-[11px] font-semibold px-2.5 py-0.5 ${move.className}`}>{move.label}</Badge>
            {tx.transaction_type === "STOCK_DISPATCHED" && renderReversalStatusBadge(tx.reversal_status, netAbs)}
          </div>
          <div className="hidden md:block min-w-0">
            <span className={`text-sm font-bold tabular-nums ${isPositive ? "text-brand-700" : "text-rose-700"}`}>{qtyText}{unit && <span className="sr-only"> {unit}</span>}</span>
            {tx.transaction_type === "STOCK_DISPATCHED" && reversedQty > 0 && <span className="block text-[10px] text-hospital-textSubtle tabular-nums">Net {formatQuantity(netAbs)}</span>}
          </div>
          <div className="hidden md:block min-w-0">
            <p className="text-xs font-medium text-hospital-textMuted truncate">{tx.performed_by_name}</p>
            {tx.performed_by_role && <p className="text-[10px] text-hospital-textSubtle truncate">{tx.performed_by_role}</p>}
          </div>
          <div className="flex items-center justify-end gap-2 shrink-0">
            <Badge variant="outline" className={`md:hidden text-[11px] font-semibold px-2 py-0.5 ${move.className}`}>{move.label}</Badge>
            <span className={`md:hidden text-xs font-bold tabular-nums min-w-[30px] text-right ${isPositive ? "text-brand-700" : "text-rose-700"}`}>{qtyText}</span>
            {canReverseRow ? (
              <button type="button" onClick={() => setReversingTx(tx)} aria-label={`Edit / Reverse ${tx.item_name || "transaction"}`} title="Edit / Reverse" className="w-8 h-8 rounded-lg text-hospital-textMuted hover:text-brand-700 hover:bg-brand-50 inline-flex items-center justify-center transition-colors cursor-pointer">
                <Pencil className="w-3.5 h-3.5" aria-hidden="true" /><span className="sr-only">Edit / Reverse</span>
              </button>
            ) : <span className="w-8 h-8 hidden md:inline-block" aria-hidden="true" />}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <section aria-label="History Filters" className="relative z-20 bg-hospital-card border border-hospital-border rounded-2xl p-3 sm:p-4 shadow-2xs space-y-2">
        <div className="flex items-center gap-2">
          <SearchFilterPopover
            inputId="history-search"
            searchValue={searchInput}
            onSearchChange={setSearchInput}
            placeholder="Search item, batch, Rx #, note..."
            searchAriaLabel="Search ledger"
            filterAriaLabel="Filter history"
            popoverAriaLabel="Filter transaction history"
            sections={filterSections}
            hasActiveFilters={hasFilterDot}
            popoverClassName="w-64"
            className="min-w-0"
            footer={() => (
              <div className="px-2 py-1.5 space-y-2">
                <div className="sm:hidden grid grid-cols-2 gap-1.5">
                  <input type="date" aria-label="Filter from date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setPage(1); }} className="w-full h-8 px-2 rounded-lg border border-hospital-border bg-white text-[11px]" />
                  <input type="date" aria-label="Filter to date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); setPage(1); }} className="w-full h-8 px-2 rounded-lg border border-hospital-border bg-white text-[11px]" />
                </div>
                <div>
                  <label htmlFor="history-actor-filter" className="block text-[10px] font-bold text-hospital-textSubtle uppercase tracking-wider mb-1">
                    Staff Actor
                  </label>
                  <select id="history-actor-filter" aria-label="Filter by staff actor" value={actorId} onChange={(e) => { setActorId(e.target.value); setPage(1); }} className="w-full h-8 px-2 rounded-lg border border-hospital-border bg-white text-xs text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500">
                    <option value="">All Staff Actors</option>
                    {actorOptions.map((actor) => <option key={actor.id} value={actor.id}>{actor.label}</option>)}
                  </select>
                </div>
              </div>
            )}
          />

          <div className="hidden sm:flex items-center gap-2 shrink-0">
            <input id="history-date-from" type="date" aria-label="From date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setPage(1); }} className={`${FIELD_CLS} w-36`} />
            <input id="history-date-to" type="date" aria-label="To date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); setPage(1); }} className={`${FIELD_CLS} w-36`} />
          </div>

          {onAddStockClick && (
            <button
              type="button"
              onClick={onAddStockClick}
              className="sm:hidden h-10 px-3.5 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold inline-flex items-center gap-1 shrink-0 shadow-2xs cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Add</span>
            </button>
          )}
        </div>

        {hasActiveFilters && (
          <div className="flex items-center justify-between gap-2 text-xs px-0.5">
            <span className="text-hospital-textSubtle">
              Showing {viewMode === "grouped" ? "Grouped" : "Linear"} ·{" "}
              {HISTORY_DIRECTION_FILTERS.find((d) => d.value === direction)?.label ?? "All"}
            </span>
            <button type="button" onClick={clearFilters} className="font-semibold text-brand-700 hover:text-brand-800 cursor-pointer">
              Clear filters
            </button>
          </div>
        )}
      </section>

      {errorMsg && <StatusBanner variant="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />}

      <section aria-label="Transaction Ledger" className="bg-hospital-card border border-hospital-border rounded-2xl shadow-2xs overflow-hidden">
        {viewMode === "linear" && transactions.length > 0 && (
          <div className="hidden md:grid grid-cols-[14%_minmax(0,1fr)_14%_10%_16%_8%] gap-x-3 px-4 py-3 border-b border-hospital-border bg-hospital-surface/60 text-[11px] font-semibold uppercase tracking-wider text-hospital-textSubtle">
            <span>Date &amp; Ref</span>
            <span>Item &amp; Batch</span>
            <span>Movement</span>
            <span>Qty</span>
            <span>Staff Actor</span>
            <span className="text-right">Actions</span>
          </div>
        )}

        {loading && transactions.length === 0 ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-hospital-textSubtle">
            <Loader2 className="w-4 h-4 animate-spin text-brand-600" aria-hidden="true" />
            <span>Loading ledger...</span>
          </div>
        ) : transactions.length === 0 ? (
          <EmptyState
            variant="inline"
            title="No transactions found"
            description={
              hasActiveFilters
                ? "Try adjusting your direction, date, or actor filters."
                : "Stock receipts, dispatches, and reversals will appear here permanently."
            }
          />
        ) : viewMode === "linear" ? (
          <div className="divide-y divide-hospital-border">
            {transactions.map((tx) => renderTransactionRow(tx))}
          </div>
        ) : (
          <div className="divide-y divide-hospital-border">
            {groupedEntries.map((entry) => {
              if (entry.kind === "standalone") return renderTransactionRow(entry.transaction);
              const isExpanded = Boolean(expandedGroups[entry.dispatchGroupId]);
              return (
                <div key={entry.key} className="bg-white">
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() => setExpandedGroups((prev) => ({ ...prev, [entry.dispatchGroupId]: !prev[entry.dispatchGroupId] }))}
                    className="w-full px-3.5 sm:px-4 py-3 text-left flex flex-wrap items-start justify-between gap-3 hover:bg-hospital-surface transition-colors cursor-pointer"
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
                    <div className="px-3.5 sm:px-4 pb-3 pt-2 space-y-2 border-t border-hospital-border bg-hospital-surface/40">
                      {entry.transactions.map((tx) => renderTransactionRow(tx, true))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {total > HISTORY_PAGE_SIZE && (
          <PaginationBar
            page={page}
            pageSize={HISTORY_PAGE_SIZE}
            totalItems={total}
            onPageChange={setPage}
          />
        )}
      </section>

      <ReverseDeductionModal
        isOpen={Boolean(reversingTx)}
        onClose={() => setReversingTx(null)}
        transaction={reversingTx}
        onSuccess={() => { setReloadTick((t) => t + 1); onTransactionsUpdated?.(); }}
      />
    </div>
  );
}
