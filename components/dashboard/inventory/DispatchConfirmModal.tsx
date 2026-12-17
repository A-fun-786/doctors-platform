"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Minus, PackageMinus, Plus, RefreshCw } from "lucide-react";
import {
  dispatchInventoryStock, getInventoryItemBatches,
  type InventoryBatch, type InventoryDispatchPayload, type InventoryDispatchResponse, type InventoryItem,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import { AdaptiveModal } from "@/components/layout";
import Badge from "@/components/ui/Badge";
import StatusBanner from "@/components/ui/StatusBanner";
import {
  formatDisplayDate, formatQuantity, generateIdempotencyKey, parsePositiveQuantity, toNumericQuantity,
} from "./inventoryConstants";
import { computeFefoBatchSplits, DISPATCH_QUICK_QUANTITIES, type FefoBatchSplitResult } from "./inventoryDispatchUtils";

export interface DispatchConfirmModalProps {
  isOpen: boolean;
  onClose: () => void;
  items: InventoryItem[];
  onSuccess: (response: InventoryDispatchResponse) => void;
}

export interface DispatchLineAnalysis {
  item: InventoryItem;
  rawQuantity: string;
  parsedQuantity: number | null;
  availableQuantity: number;
  batchesLoaded: boolean;
  splitsResult: FefoBatchSplitResult;
  error: string | null;
}

export interface DispatchDraftValidation {
  lines: DispatchLineAnalysis[];
  hasErrors: boolean;
  payload: InventoryDispatchPayload | null;
}

const MILLI_FACTOR = 1000;

function toMilli(val: string | number | null | undefined): number {
  const num = toNumericQuantity(val);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * MILLI_FACTOR);
}

export function buildInitialDispatchQuantities(items: readonly InventoryItem[]): Record<string, string> {
  const next: Record<string, string> = {};
  for (const item of items) {
    const usableMilli = toMilli(item.usable_quantity);
    next[item.id] = String((usableMilli > 0 ? Math.min(MILLI_FACTOR, usableMilli) : 0) / MILLI_FACTOR);
  }
  return next;
}

export function stepDispatchQuantity(currentRaw: string, delta: number, maxAvailable: number): string {
  const currentMilli = toMilli(currentRaw);
  const deltaMilli = Math.round(delta * MILLI_FACTOR);
  const maxMilli = toMilli(maxAvailable);
  let nextMilli = currentMilli + deltaMilli;
  if (deltaMilli > 0) {
    if (maxMilli > 0) nextMilli = Math.min(maxMilli, nextMilli);
  } else if (nextMilli <= 0) {
    nextMilli = maxMilli > 0 ? Math.min(MILLI_FACTOR, maxMilli) : 1;
  }
  return String(nextMilli / MILLI_FACTOR);
}

export function selectQuickDispatchQuantity(chipQty: number, maxAvailable: number): string {
  const chipMilli = Math.max(0, Math.round(chipQty * MILLI_FACTOR));
  const maxMilli = toMilli(maxAvailable);
  return String((maxMilli > 0 ? Math.min(chipMilli, maxMilli) : chipMilli) / MILLI_FACTOR);
}

export function validateDispatchDraft(params: {
  items: readonly InventoryItem[];
  quantities: Record<string, string>;
  batchesByItem: Record<string, InventoryBatch[]>;
  referenceNumber: string;
  notes: string;
}): DispatchDraftValidation {
  const { items, quantities, batchesByItem, referenceNumber, notes } = params;
  const lines: DispatchLineAnalysis[] = items.map((item) => {
    const rawQuantity = (quantities[item.id] ?? "").trim();
    const itemBatches = batchesByItem[item.id];
    const batchesLoaded = Array.isArray(itemBatches);
    const parsedQuantity = parsePositiveQuantity(rawQuantity);
    const splitsResult = computeFefoBatchSplits(
      batchesLoaded ? itemBatches : [],
      parsedQuantity ?? 0
    );
    const availableQuantity = batchesLoaded
      ? splitsResult.totalAvailable
      : toNumericQuantity(item.usable_quantity);

    let error: string | null = null;
    if (!rawQuantity) {
      error = "Enter quantity to dispatch.";
    } else if (parsedQuantity === null) {
      error = "Enter a valid positive quantity (up to 3 decimals).";
    } else if (batchesLoaded && splitsResult.hasShortage) {
      error = `Insufficient usable stock: short by ${formatQuantity(splitsResult.shortage)} ${item.unit} (${formatQuantity(availableQuantity)} available).`;
    } else if (!batchesLoaded && parsedQuantity > availableQuantity) {
      error = `Exceeds available stock (${formatQuantity(availableQuantity)} ${item.unit} available).`;
    }

    return { item, rawQuantity, parsedQuantity, availableQuantity, batchesLoaded, splitsResult, error };
  });

  if (lines.length === 0 || lines.some((line) => line.error !== null)) {
    return { lines, hasErrors: true, payload: null };
  }

  return {
    lines,
    hasErrors: false,
    payload: {
      items: lines.map((line) => ({ item_id: line.item.id, quantity: line.rawQuantity })),
      reference_number: referenceNumber.trim() || null,
      notes: notes.trim() || null,
    },
  };
}

export async function fetchDispatchItemBatches(
  items: readonly InventoryItem[],
  fetchFn: typeof getInventoryItemBatches = getInventoryItemBatches
): Promise<Record<string, InventoryBatch[]>> {
  const entries = await Promise.all(
    items.map(async (item) => {
      const response = await fetchFn(item.id, { include_empty: false });
      return [item.id, response.items ?? []] as const;
    })
  );
  return Object.fromEntries(entries);
}

export default function DispatchConfirmModal({ isOpen, onClose, items, onSuccess }: DispatchConfirmModalProps) {
  const itemIdsKey = items.map((item) => item.id).join("|");
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const [quantities, setQuantities] = useState<Record<string, string>>(() => buildInitialDispatchQuantities(items));
  const [batchesByItem, setBatchesByItem] = useState<Record<string, InventoryBatch[]>>({});
  const [batchesLoading, setBatchesLoading] = useState<boolean>(false);
  const [referenceNumber, setReferenceNumber] = useState<string>("");
  const [notes, setNotes] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const idempotencyKeyRef = useRef<string>(generateIdempotencyKey());
  const firstInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const currentItems = itemsRef.current;
    setQuantities(buildInitialDispatchQuantities(currentItems));
    setBatchesByItem({});
    setReferenceNumber("");
    setNotes("");
    setErrorMsg(null);
    setSubmitting(false);
    idempotencyKeyRef.current = generateIdempotencyKey();

    let cancelled = false;
    if (currentItems.length > 0) {
      setBatchesLoading(true);
      fetchDispatchItemBatches(currentItems)
        .then((loaded) => { if (!cancelled) setBatchesByItem(loaded); })
        .catch((err) => {
          if (!cancelled) setErrorMsg(err instanceof Error ? err.message : "Failed to load batch availability.");
        })
        .finally(() => { if (!cancelled) setBatchesLoading(false); });
    }

    const focusTimer = typeof window !== "undefined"
      ? window.setTimeout(() => { firstInputRef.current?.focus(); }, 50)
      : null;

    return () => {
      cancelled = true;
      if (focusTimer !== null && typeof window !== "undefined") window.clearTimeout(focusTimer);
    };
  }, [isOpen, itemIdsKey]);

  const validation = useMemo(
    () => validateDispatchDraft({ items, quantities, batchesByItem, referenceNumber, notes }),
    [items, quantities, batchesByItem, referenceNumber, notes]
  );

  const handleRefreshAvailability = async () => {
    if (batchesLoading || items.length === 0) return;
    setBatchesLoading(true);
    setErrorMsg(null);
    idempotencyKeyRef.current = generateIdempotencyKey();
    try {
      const loaded = await fetchDispatchItemBatches(items);
      setBatchesByItem(loaded);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to refresh batch availability.");
    } finally {
      setBatchesLoading(false);
    }
  };

  const updateItemQuantity = (itemId: string, nextValue: string) => {
    setQuantities((prev) => ({ ...prev, [itemId]: nextValue }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || batchesLoading) return;
    if (validation.hasErrors || !validation.payload) {
      const firstLineErr = validation.lines.find((l) => l.error)?.error;
      setErrorMsg(firstLineErr ?? "Fix quantity errors before dispatching.");
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const response = await dispatchInventoryStock(
        validation.payload,
        idempotencyKeyRef.current
      );
      onSuccess(response);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to dispatch stock.";
      logger.error("Failed to dispatch inventory stock", err);
      setErrorMsg(msg);
      idempotencyKeyRef.current = generateIdempotencyKey();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AdaptiveModal
      isOpen={isOpen}
      onClose={onClose}
      title="Confirm Stock Dispatch"
      description="Enter quantities to deduct automatically in FEFO order (earliest expiry first)."
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {errorMsg && (
          <StatusBanner variant="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />
        )}

        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-hospital-textSubtle">
            Dispatch Items ({items.length})
          </p>
          <button
            type="button"
            onClick={handleRefreshAvailability}
            disabled={batchesLoading || submitting}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface disabled:opacity-50 cursor-pointer transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${batchesLoading ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>Refresh Availability</span>
          </button>
        </div>

        <div className="space-y-3">
          {validation.lines.map((line, idx) => {
            const { item, rawQuantity, availableQuantity, batchesLoaded, splitsResult, error } = line;
            const currentNum = toNumericQuantity(rawQuantity);

            return (
              <div
                key={item.id}
                className={`rounded-2xl border p-4 space-y-3 ${
                  error ? "border-rose-200 bg-rose-50/40" : "border-hospital-border bg-hospital-surface/50"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-hospital-textMain">{item.name}</h3>
                    <p className="text-xs text-hospital-textSubtle">
                      {item.category} · Unit: {item.unit}
                    </p>
                  </div>
                  <Badge variant="outline" className="bg-white text-hospital-textMain border-hospital-border tabular-nums">
                    Available: {formatQuantity(availableQuantity)} {item.unit}
                  </Badge>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="inline-flex items-center rounded-xl border border-hospital-borderDark bg-white overflow-hidden">
                    <button
                      type="button"
                      onClick={() => updateItemQuantity(item.id, stepDispatchQuantity(rawQuantity, -1, availableQuantity))}
                      disabled={submitting}
                      aria-label={`Decrease quantity for ${item.name}`}
                      className="h-10 w-10 inline-flex items-center justify-center text-hospital-textMain hover:bg-hospital-surface disabled:opacity-40 cursor-pointer transition-colors"
                    >
                      <Minus className="w-4 h-4" aria-hidden="true" />
                    </button>
                    <input
                      ref={idx === 0 ? firstInputRef : undefined}
                      autoFocus={idx === 0}
                      type="text"
                      inputMode="decimal"
                      aria-label={`Quantity for ${item.name}`}
                      value={rawQuantity}
                      onChange={(e) => updateItemQuantity(item.id, e.target.value)}
                      disabled={submitting}
                      className="h-10 w-24 border-x border-hospital-border px-2 text-center text-sm font-bold text-hospital-textMain tabular-nums focus:outline-none focus:ring-2 focus:ring-inset focus:ring-brand-500"
                    />
                    <button
                      type="button"
                      onClick={() => updateItemQuantity(item.id, stepDispatchQuantity(rawQuantity, 1, availableQuantity))}
                      disabled={submitting || (availableQuantity > 0 && currentNum >= availableQuantity)}
                      aria-label={`Increase quantity for ${item.name}`}
                      className="h-10 w-10 inline-flex items-center justify-center text-hospital-textMain hover:bg-hospital-surface disabled:opacity-40 cursor-pointer transition-colors"
                    >
                      <Plus className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {DISPATCH_QUICK_QUANTITIES.map((chipQty) => {
                      const chipDisabled = submitting || chipQty > availableQuantity;
                      const isActive = Math.round(currentNum * MILLI_FACTOR) === chipQty * MILLI_FACTOR;
                      return (
                        <button
                          key={chipQty}
                          type="button"
                          disabled={chipDisabled}
                          onClick={() => updateItemQuantity(item.id, selectQuickDispatchQuantity(chipQty, availableQuantity))}
                          className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold tabular-nums transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                            isActive
                              ? "bg-brand-600 text-white border-brand-600"
                              : "bg-white text-hospital-textMain border-hospital-borderDark hover:bg-hospital-surface"
                          }`}
                        >
                          {chipQty}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {batchesLoading && !batchesLoaded ? (
                  <p className="text-xs text-hospital-textSubtle">Loading FEFO batch preview...</p>
                ) : (
                  splitsResult.splits.length > 0 && (
                    <div className="rounded-xl border border-hospital-border bg-white px-3 py-2 space-y-1">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-hospital-textSubtle">
                        FEFO Batch Split Preview
                      </p>
                      {splitsResult.splits.map((split) => (
                        <div key={split.batchId} className="flex items-center justify-between gap-2 text-xs">
                          <span className="text-hospital-textMuted truncate">
                            {split.batchNumber || "Unnumbered Batch"} ·{" "}
                            {split.expiryDate ? `Exp ${formatDisplayDate(split.expiryDate)}` : "No Expiry"}
                          </span>
                          <span className="font-semibold text-hospital-textMain tabular-nums shrink-0">
                            −{formatQuantity(split.takeQuantity)} {item.unit}{" "}
                            <span className="font-normal text-hospital-textSubtle">
                              ({formatQuantity(split.remainingAfter)} left)
                            </span>
                          </span>
                        </div>
                      ))}
                    </div>
                  )
                )}

                {error && (
                  <p role="alert" className="text-xs font-semibold text-rose-700">
                    {error}
                  </p>
                )}
              </div>
            );
          })}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <div>
            <label htmlFor="dispatch-reference-number" className="block text-xs font-semibold text-hospital-textMain mb-1.5">
              Patient / Rx # (Optional)
            </label>
            <input
              id="dispatch-reference-number"
              type="text"
              maxLength={100}
              value={referenceNumber}
              onChange={(e) => setReferenceNumber(e.target.value)}
              disabled={submitting}
              placeholder="e.g., RX-1042 or Patient Name"
              className="h-10 w-full rounded-xl border border-hospital-borderDark bg-white px-3 text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
          <div>
            <label htmlFor="dispatch-notes" className="block text-xs font-semibold text-hospital-textMain mb-1.5">
              Note (Optional)
            </label>
            <input
              id="dispatch-notes"
              type="text"
              maxLength={300}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              disabled={submitting}
              placeholder="e.g., OPD counter dispense"
              className="h-10 w-full rounded-xl border border-hospital-borderDark bg-white px-3 text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-hospital-border">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="px-4 py-2 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface disabled:opacity-50 cursor-pointer transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || batchesLoading || validation.hasErrors}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors shadow-xs"
          >
            {submitting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                <span>Dispatching...</span>
              </>
            ) : (
              <>
                <PackageMinus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Confirm Dispatch</span>
              </>
            )}
          </button>
        </div>
      </form>
    </AdaptiveModal>
  );
}
