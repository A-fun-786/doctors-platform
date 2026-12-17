"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Minus, Plus, SlidersHorizontal } from "lucide-react";
import {
  adjustInventoryStock,
  type InventoryAdjustType,
  type InventoryBatch,
  type InventoryItem,
  type InventoryStockAdjustPayload,
  type InventoryStockMutationResponse,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import { AdaptiveModal } from "@/components/layout";
import StatusBanner from "@/components/ui/StatusBanner";
import {
  filterAndSortBatchesForAdjustment,
  formatDisplayDate,
  formatQuantity,
  generateIdempotencyKey,
  getBatchExpiryStatus,
  INVENTORY_ADJUST_REASON_CHIPS,
  INVENTORY_ADJUST_TYPES,
  parsePositiveQuantity,
  toNumericQuantity,
} from "./inventoryConstants";

export interface StockAdjustmentModalProps {
  isOpen: boolean;
  onClose: () => void;
  item: InventoryItem;
  batches: InventoryBatch[];
  preselectedBatchId?: string | null;
  onSuccess: (response: InventoryStockMutationResponse) => void;
}

export interface StockAdjustValidationInput {
  item: InventoryItem;
  transactionType: InventoryAdjustType;
  direction: "add" | "deduct";
  selectedBatchId: string;
  eligibleBatches: InventoryBatch[];
  quantityRaw: string;
  reason: string;
  referenceNumber: string;
}

export function validateAndBuildAdjustPayload(
  input: StockAdjustValidationInput
): { payload?: InventoryStockAdjustPayload; error?: string } {
  const effectiveDirection: "add" | "deduct" =
    input.transactionType === "STOCK_ADJUSTMENT" ? input.direction : "deduct";

  if (input.eligibleBatches.length === 0) {
    return {
      error:
        input.transactionType === "EXPIRED_STOCK"
          ? "No expired batches with remaining stock are available for write-off."
          : "No eligible batches are available for this adjustment.",
    };
  }

  const parsedQty = parsePositiveQuantity(input.quantityRaw);
  if (parsedQty === null) {
    return {
      error: "Adjustment quantity must be greater than 0 (up to 3 decimal places).",
    };
  }

  const trimmedReason = input.reason.trim();
  if (!trimmedReason) {
    return { error: "Reason is required for stock adjustments." };
  }

  const chosenBatch = input.selectedBatchId
    ? input.eligibleBatches.find((b) => b.id === input.selectedBatchId) ?? null
    : input.eligibleBatches[0] ?? null;

  if (!chosenBatch) {
    return { error: "Please select an eligible batch for this adjustment." };
  }

  if (effectiveDirection === "deduct") {
    const remaining = toNumericQuantity(chosenBatch.remaining_quantity);
    if (parsedQty > remaining) {
      return {
        error: `Cannot deduct ${formatQuantity(parsedQty)} ${input.item.unit}; selected batch only has ${formatQuantity(remaining)} ${input.item.unit} remaining.`,
      };
    }
  }

  const quantityDelta = effectiveDirection === "add" ? parsedQty : -parsedQty;

  return {
    payload: {
      item_id: input.item.id,
      batch_id: chosenBatch.id,
      transaction_type: input.transactionType,
      quantity_delta: quantityDelta,
      reason: trimmedReason,
      reference_number: input.referenceNumber.trim() || null,
    },
  };
}

export default function StockAdjustmentModal({
  isOpen,
  onClose,
  item,
  batches,
  preselectedBatchId = null,
  onSuccess,
}: StockAdjustmentModalProps) {
  const preselectedBatch = useMemo(
    () => batches.find((b) => b.id === preselectedBatchId) ?? null,
    [batches, preselectedBatchId]
  );

  const [transactionType, setTransactionType] = useState<InventoryAdjustType>(
    preselectedBatch?.is_expired ? "EXPIRED_STOCK" : "STOCK_ADJUSTMENT"
  );
  const [direction, setDirection] = useState<"add" | "deduct">("deduct");
  const [selectedBatchId, setSelectedBatchId] = useState<string>("");
  const [quantityRaw, setQuantityRaw] = useState<string>("");
  const [reason, setReason] = useState<string>("");
  const [referenceNumber, setReferenceNumber] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const idempotencyKeyRef = useRef<string>(generateIdempotencyKey());

  useEffect(() => {
    if (!isOpen) return;
    const defaultType: InventoryAdjustType = preselectedBatch?.is_expired
      ? "EXPIRED_STOCK"
      : "STOCK_ADJUSTMENT";
    setTransactionType(defaultType);
    setDirection("deduct");
    setQuantityRaw("");
    setReason("");
    setReferenceNumber("");
    setErrorMsg(null);
    setSubmitting(false);
    idempotencyKeyRef.current = generateIdempotencyKey();
  }, [isOpen, preselectedBatch]);

  const effectiveDirection: "add" | "deduct" =
    transactionType === "STOCK_ADJUSTMENT" ? direction : "deduct";

  const eligibleBatches = useMemo(
    () =>
      filterAndSortBatchesForAdjustment(
        batches,
        transactionType,
        effectiveDirection
      ),
    [batches, transactionType, effectiveDirection]
  );

  useEffect(() => {
    if (!isOpen) return;
    if (
      preselectedBatchId &&
      eligibleBatches.some((b) => b.id === preselectedBatchId)
    ) {
      setSelectedBatchId(preselectedBatchId);
      return;
    }
    setSelectedBatchId((current) =>
      eligibleBatches.some((b) => b.id === current)
        ? current
        : eligibleBatches[0]?.id ?? ""
    );
  }, [isOpen, eligibleBatches, preselectedBatchId]);

  const resetIdempotencyKey = () => {
    idempotencyKeyRef.current = generateIdempotencyKey();
  };

  const selectedBatch = useMemo(
    () => eligibleBatches.find((b) => b.id === selectedBatchId) ?? null,
    [eligibleBatches, selectedBatchId]
  );

  const reasonChips = INVENTORY_ADJUST_REASON_CHIPS[transactionType];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const { payload, error } = validateAndBuildAdjustPayload({
      item,
      transactionType,
      direction: effectiveDirection,
      selectedBatchId,
      eligibleBatches,
      quantityRaw,
      reason,
      referenceNumber,
    });

    if (error || !payload) {
      setErrorMsg(error ?? "Please verify the stock adjustment fields.");
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);

    try {
      const response = await adjustInventoryStock(
        payload,
        idempotencyKeyRef.current
      );
      idempotencyKeyRef.current = generateIdempotencyKey();
      onSuccess(response);
      onClose();
    } catch (err) {
      logger.error("Failed to adjust inventory stock", err);
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to save stock adjustment."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AdaptiveModal
      isOpen={isOpen}
      onClose={onClose}
      title="Record Adjustment / Write-Off"
      description={`${item.name} • Available: ${formatQuantity(item.usable_quantity)} ${item.unit}`}
      size="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {errorMsg && (
          <StatusBanner
            variant="error"
            message={errorMsg}
            onDismiss={() => setErrorMsg(null)}
          />
        )}

        <div>
          <label className="block text-xs font-semibold text-hospital-textMain mb-1.5">
            Adjustment Type <span className="text-rose-600">*</span>
          </label>
          <div className="grid grid-cols-2 gap-2">
            {INVENTORY_ADJUST_TYPES.map((opt) => {
              const active = transactionType === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setTransactionType(opt.value);
                    if (!opt.allowsAdd) {
                      setDirection("deduct");
                    }
                    resetIdempotencyKey();
                  }}
                  className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                    active
                      ? "bg-brand-50 border-brand-500 text-brand-900 ring-1 ring-brand-400"
                      : "bg-white border-hospital-borderDark text-hospital-textMain hover:bg-hospital-surface"
                  }`}
                >
                  <span className="block text-xs font-semibold">{opt.label}</span>
                  <span className="block text-[11px] text-hospital-textSubtle mt-0.5 leading-snug">
                    {opt.description}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {transactionType === "STOCK_ADJUSTMENT" && (
          <div>
            <label className="block text-xs font-semibold text-hospital-textMain mb-1.5">
              Direction
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                aria-pressed={direction === "add"}
                onClick={() => {
                  setDirection("add");
                  resetIdempotencyKey();
                }}
                className={`h-10 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  direction === "add"
                    ? "bg-brand-600 text-white border-brand-600"
                    : "bg-white text-hospital-textMain border-hospital-borderDark hover:bg-hospital-surface"
                }`}
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Add (+)</span>
              </button>
              <button
                type="button"
                aria-pressed={direction === "deduct"}
                onClick={() => {
                  setDirection("deduct");
                  resetIdempotencyKey();
                }}
                className={`h-10 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  direction === "deduct"
                    ? "bg-rose-600 text-white border-rose-600"
                    : "bg-white text-hospital-textMain border-hospital-borderDark hover:bg-hospital-surface"
                }`}
              >
                <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Deduct (-)</span>
              </button>
            </div>
          </div>
        )}

        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <label
              htmlFor="inv-adjust-batch"
              className="text-xs font-semibold text-hospital-textMain"
            >
              Target Batch (FEFO Order) <span className="text-rose-600">*</span>
            </label>
            {selectedBatch && (
              <span className="text-[11px] font-medium text-hospital-textSubtle tabular-nums">
                Batch remaining: {formatQuantity(selectedBatch.remaining_quantity)}{" "}
                {item.unit}
              </span>
            )}
          </div>
          <select
            id="inv-adjust-batch"
            value={selectedBatchId}
            onChange={(e) => {
              setSelectedBatchId(e.target.value);
              resetIdempotencyKey();
            }}
            disabled={eligibleBatches.length === 0}
            className="w-full h-10 px-3 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            {eligibleBatches.length === 0 ? (
              <option value="">
                {transactionType === "EXPIRED_STOCK"
                  ? "No expired batches available"
                  : "No eligible batches available"}
              </option>
            ) : (
              eligibleBatches.map((batch) => {
                const expiryMeta = getBatchExpiryStatus(batch);
                const label = batch.batch_number || "Unnumbered Batch";
                const expiryText = batch.expiry_date
                  ? formatDisplayDate(batch.expiry_date)
                  : "No expiry";
                return (
                  <option key={batch.id} value={batch.id}>
                    {label} • {expiryText} ({expiryMeta.label}) •{" "}
                    {formatQuantity(batch.remaining_quantity)} {item.unit}
                  </option>
                );
              })
            )}
          </select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label
              htmlFor="inv-adjust-qty"
              className="block text-xs font-semibold text-hospital-textMain mb-1"
            >
              Quantity ({item.unit}) <span className="text-rose-600">*</span>
            </label>
            <input
              id="inv-adjust-qty"
              type="number"
              min="0.001"
              step="any"
              required
              value={quantityRaw}
              onChange={(e) => {
                setQuantityRaw(e.target.value);
                resetIdempotencyKey();
              }}
              placeholder="e.g., 2"
              className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          <div>
            <label
              htmlFor="inv-adjust-ref"
              className="block text-xs font-semibold text-hospital-textMain mb-1"
            >
              Reference Number
            </label>
            <input
              id="inv-adjust-ref"
              type="text"
              maxLength={100}
              value={referenceNumber}
              onChange={(e) => {
                setReferenceNumber(e.target.value);
                resetIdempotencyKey();
              }}
              placeholder="Optional slip / audit ID"
              className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="inv-adjust-reason"
            className="block text-xs font-semibold text-hospital-textMain mb-1"
          >
            Reason <span className="text-rose-600">*</span>
          </label>
          <input
            id="inv-adjust-reason"
            type="text"
            required
            maxLength={255}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              resetIdempotencyKey();
            }}
            placeholder="Mandatory reason for audit ledger"
            className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {reasonChips.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => {
                  setReason(chip);
                  resetIdempotencyKey();
                }}
                className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                  reason === chip
                    ? "bg-brand-50 text-brand-700 border-brand-300"
                    : "bg-hospital-surface text-hospital-textMuted border-hospital-border hover:bg-slate-100"
                }`}
              >
                {chip}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-hospital-border">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="px-4 py-2 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || eligibleBatches.length === 0}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-white text-xs font-semibold disabled:opacity-60 disabled:cursor-not-allowed transition-colors cursor-pointer ${
              effectiveDirection === "add"
                ? "bg-brand-600 hover:bg-brand-700"
                : "bg-rose-600 hover:bg-rose-700"
            }`}
          >
            {submitting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                <span>Submitting...</span>
              </>
            ) : (
              <>
                <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Submit Adjustment</span>
              </>
            )}
          </button>
        </div>
      </form>
    </AdaptiveModal>
  );
}
