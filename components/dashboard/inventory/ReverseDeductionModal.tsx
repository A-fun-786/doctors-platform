"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, RotateCcw } from "lucide-react";
import {
  reverseInventoryTransaction,
  type InventoryTransaction,
  type InventoryTransactionReversePayload,
  type InventoryTransactionReverseResponse,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import { AdaptiveModal } from "@/components/layout";
import StatusBanner from "@/components/ui/StatusBanner";
import {
  formatQuantity,
  generateIdempotencyKey,
  parseNonNegativeQuantity,
  toNumericQuantity,
} from "./inventoryConstants";

export type ReversalMode = "full" | "correct";

export const REVERSE_REASON_CHIPS: readonly string[] = [
  "Wrong quantity entered",
  "Wrong item / batch picked",
  "Patient order cancelled",
  "Returned at counter",
];

const MILLI_FACTOR = 1000;

export interface ReversalTransactionMetrics {
  originalQty: number;
  alreadyReturned: number;
  remainingReversible: number;
}

export function getTransactionReversalMetrics(
  tx: Pick<
    InventoryTransaction,
    "quantity_delta" | "reversed_quantity" | "net_quantity_delta"
  >
): ReversalTransactionMetrics {
  const originalMilli = Math.round(
    Math.abs(toNumericQuantity(tx.quantity_delta)) * MILLI_FACTOR
  );
  const returnedMilli = Math.max(
    0,
    Math.round(toNumericQuantity(tx.reversed_quantity ?? 0) * MILLI_FACTOR)
  );
  const remainingMilli =
    tx.net_quantity_delta !== undefined && tx.net_quantity_delta !== null
      ? Math.max(
          0,
          Math.round(Math.abs(toNumericQuantity(tx.net_quantity_delta)) * MILLI_FACTOR)
        )
      : Math.max(0, originalMilli - returnedMilli);

  return {
    originalQty: originalMilli / MILLI_FACTOR,
    alreadyReturned: returnedMilli / MILLI_FACTOR,
    remainingReversible: remainingMilli / MILLI_FACTOR,
  };
}

export function validateReversalDraft(params: {
  mode: ReversalMode;
  actualQtyRaw: string;
  reason: string;
  remainingReversible: number;
}): {
  returnQuantity: number | null;
  error: string | null;
  payload: InventoryTransactionReversePayload | null;
} {
  const { mode, actualQtyRaw, reason, remainingReversible } = params;
  const remainingMilli = Math.max(0, Math.round(remainingReversible * MILLI_FACTOR));
  const trimmedReason = reason.trim();

  if (remainingMilli <= 0) {
    return {
      returnQuantity: null,
      error: "No reversible quantity remains on this dispatch transaction.",
      payload: null,
    };
  }

  let returnMilli = remainingMilli;

  if (mode === "correct") {
    const trimmedQty = actualQtyRaw.trim();
    if (!trimmedQty) {
      return {
        returnQuantity: null,
        error: "Enter the actual quantity dispensed.",
        payload: null,
      };
    }
    const parsedActual = parseNonNegativeQuantity(trimmedQty);
    if (parsedActual === null) {
      return {
        returnQuantity: null,
        error: "Actual quantity must be 0 or greater (up to 3 decimals).",
        payload: null,
      };
    }
    const actualMilli = Math.round(parsedActual * MILLI_FACTOR);
    if (actualMilli >= remainingMilli) {
      return {
        returnQuantity: null,
        error: `Actual quantity must be less than current net (${formatQuantity(
          remainingReversible
        )}).`,
        payload: null,
      };
    }
    returnMilli = remainingMilli - actualMilli;
  }

  const returnQuantity = returnMilli / MILLI_FACTOR;
  if (!trimmedReason) {
    return {
      returnQuantity,
      error: "Reason is required to reverse or correct a dispatch.",
      payload: null,
    };
  }

  return {
    returnQuantity,
    error: null,
    payload: {
      return_quantity: returnQuantity,
      reason: trimmedReason,
    },
  };
}

export interface ReverseDeductionModalProps {
  isOpen: boolean;
  onClose: () => void;
  transaction: InventoryTransaction | null;
  onSuccess: (response: InventoryTransactionReverseResponse) => void;
}

export default function ReverseDeductionModal({
  isOpen,
  onClose,
  transaction,
  onSuccess,
}: ReverseDeductionModalProps) {
  const txId = transaction?.id ?? "";
  const [mode, setMode] = useState<ReversalMode>("full");
  const [actualQtyRaw, setActualQtyRaw] = useState<string>("");
  const [reason, setReason] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const submittingRef = useRef(false);
  const idempotencyKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setMode("full");
    setActualQtyRaw("");
    setReason("");
    setErrorMsg(null);
    setSubmitting(false);
    submittingRef.current = false;
    idempotencyKeyRef.current = null;
  }, [isOpen, txId]);

  const metrics = useMemo(() => {
    if (!transaction) {
      return { originalQty: 0, alreadyReturned: 0, remainingReversible: 0 };
    }
    return getTransactionReversalMetrics(transaction);
  }, [transaction]);

  const previewReturnQty = useMemo(() => {
    if (mode === "full") return metrics.remainingReversible;
    const trimmed = actualQtyRaw.trim();
    if (!trimmed) return null;
    const parsed = parseNonNegativeQuantity(trimmed);
    if (parsed === null) return null;
    const remainingMilli = Math.round(metrics.remainingReversible * MILLI_FACTOR);
    const actualMilli = Math.round(parsed * MILLI_FACTOR);
    if (actualMilli >= remainingMilli) return null;
    return (remainingMilli - actualMilli) / MILLI_FACTOR;
  }, [mode, actualQtyRaw, metrics.remainingReversible]);

  const handleModeChange = (nextMode: ReversalMode) => {
    setMode(nextMode);
    setErrorMsg(null);
    idempotencyKeyRef.current = null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transaction || submittingRef.current || submitting) return;

    const validation = validateReversalDraft({
      mode,
      actualQtyRaw,
      reason,
      remainingReversible: metrics.remainingReversible,
    });
    if (validation.error || !validation.payload) {
      setErrorMsg(validation.error ?? "Invalid reversal request.");
      return;
    }

    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current = generateIdempotencyKey();
    }

    submittingRef.current = true;
    setSubmitting(true);
    setErrorMsg(null);

    try {
      const response = await reverseInventoryTransaction(
        transaction.id,
        validation.payload,
        idempotencyKeyRef.current
      );
      idempotencyKeyRef.current = null;
      onSuccess(response);
      onClose();
    } catch (err) {
      logger.error("Failed to reverse inventory deduction", err);
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to reverse deduction."
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (!isOpen || !transaction) return null;

  const itemName = transaction.item_name ?? "Inventory Item";
  const unit = transaction.item_unit ?? "Unit";
  const batchLabel = transaction.batch_number || "Batch";

  return (
    <AdaptiveModal
      isOpen={isOpen}
      onClose={onClose}
      title="Edit / Reverse Deduction"
      description={`Return dispatched ${itemName} stock back to ${batchLabel}.`}
      size="md"
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {errorMsg && (
          <StatusBanner
            variant="error"
            message={errorMsg}
            onDismiss={() => setErrorMsg(null)}
          />
        )}

        <div className="rounded-xl border border-hospital-border bg-hospital-surface p-3.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-hospital-textMain">
              {itemName}
            </span>
            <span className="text-xs font-semibold text-hospital-textSubtle">
              Batch: {batchLabel}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2 pt-1 text-xs">
            <div className="rounded-lg bg-white border border-hospital-border px-2.5 py-1.5">
              <div className="text-[11px] text-hospital-textSubtle">Original</div>
              <div className="font-bold text-hospital-textMain tabular-nums">
                {formatQuantity(metrics.originalQty)} {unit}
              </div>
            </div>
            <div className="rounded-lg bg-white border border-hospital-border px-2.5 py-1.5">
              <div className="text-[11px] text-hospital-textSubtle">Returned</div>
              <div className="font-bold text-hospital-textMain tabular-nums">
                {formatQuantity(metrics.alreadyReturned)} {unit}
              </div>
            </div>
            <div className="rounded-lg bg-white border border-hospital-border px-2.5 py-1.5">
              <div className="text-[11px] text-hospital-textSubtle">Net Dispatched</div>
              <div className="font-bold text-brand-700 tabular-nums">
                {formatQuantity(metrics.remainingReversible)} {unit}
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Reversal mode">
          <button
            type="button"
            disabled={submitting}
            onClick={() => handleModeChange("full")}
            className={`h-10 px-3 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
              mode === "full"
                ? "bg-brand-600 text-white border-brand-600"
                : "bg-white text-hospital-textMain border-hospital-borderDark hover:bg-hospital-surface"
            }`}
          >
            Full Reverse
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => handleModeChange("correct")}
            className={`h-10 px-3 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
              mode === "correct"
                ? "bg-brand-600 text-white border-brand-600"
                : "bg-white text-hospital-textMain border-hospital-borderDark hover:bg-hospital-surface"
            }`}
          >
            Correct Actual Qty
          </button>
        </div>

        {mode === "correct" && (
          <div>
            <label
              htmlFor="reverse-actual-qty"
              className="block text-xs font-semibold text-hospital-textMain mb-1"
            >
              Actual Qty Dispensed ({unit}) <span className="text-rose-600">*</span>
            </label>
            <input
              id="reverse-actual-qty"
              type="number"
              min="0"
              step="0.001"
              value={actualQtyRaw}
              onChange={(e) => {
                setActualQtyRaw(e.target.value);
                setErrorMsg(null);
                idempotencyKeyRef.current = null;
              }}
              disabled={submitting}
              placeholder={`Less than ${formatQuantity(metrics.remainingReversible)}`}
              className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
        )}

        <div className="rounded-xl border border-brand-200 bg-brand-50 px-3.5 py-2.5 text-xs font-semibold text-brand-800">
          {previewReturnQty !== null
            ? `Returns +${formatQuantity(previewReturnQty)} ${unit} to ${batchLabel}`
            : `Enter an actual qty below ${formatQuantity(
                metrics.remainingReversible
              )} ${unit} to preview return.`}
        </div>

        <div className="space-y-2">
          <label
            htmlFor="reverse-reason"
            className="block text-xs font-semibold text-hospital-textMain"
          >
            Reason <span className="text-rose-600">*</span>
          </label>
          <div className="flex flex-wrap gap-1.5">
            {REVERSE_REASON_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={submitting}
                onClick={() => {
                  setReason(chip);
                  setErrorMsg(null);
                  idempotencyKeyRef.current = null;
                }}
                className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${
                  reason === chip
                    ? "bg-brand-50 border-brand-300 text-brand-700"
                    : "bg-white border-hospital-borderDark text-hospital-textSubtle hover:bg-hospital-surface"
                }`}
              >
                {chip}
              </button>
            ))}
          </div>
          <input
            id="reverse-reason"
            type="text"
            maxLength={255}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setErrorMsg(null);
              idempotencyKeyRef.current = null;
            }}
            disabled={submitting}
            placeholder="Describe why this deduction is being reversed"
            className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-hospital-border">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="h-10 px-4 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700 disabled:opacity-60 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            {submitting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                <span>Submitting...</span>
              </>
            ) : (
              <>
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Confirm Reversal</span>
              </>
            )}
          </button>
        </div>
      </form>
    </AdaptiveModal>
  );
}
