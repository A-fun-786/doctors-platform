"use client";

import React, { useEffect, useRef, useState } from "react";
import { AlertTriangle, Loader2, Save } from "lucide-react";
import {
  updateInventoryBatch,
  type InventoryBatch,
  type InventoryBatchMutationResponse,
  type InventoryBatchUpdatePayload,
  type InventoryItem,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import { AdaptiveModal } from "@/components/layout";
import StatusBanner from "@/components/ui/StatusBanner";
import {
  formatQuantity,
  isDateExpired,
  paiseToRupeesInput,
  rupeesToPaise,
} from "./inventoryConstants";

export interface EditBatchModalProps {
  isOpen: boolean;
  onClose: () => void;
  item: InventoryItem;
  batch: InventoryBatch | null;
  onSuccess: (response: InventoryBatchMutationResponse) => void;
}

export interface EditBatchDraft {
  batchNumber: string;
  expiryDate: string;
  unitCostRupees: string;
  supplier: string;
  invoiceNumber: string;
}

export const INITIAL_EDIT_BATCH_DRAFT: EditBatchDraft = {
  batchNumber: "",
  expiryDate: "",
  unitCostRupees: "0",
  supplier: "",
  invoiceNumber: "",
};

export function batchToEditDraft(batch: InventoryBatch | null): EditBatchDraft {
  if (!batch) return INITIAL_EDIT_BATCH_DRAFT;
  return {
    batchNumber: batch.batch_number ?? "",
    expiryDate: batch.expiry_date ?? "",
    unitCostRupees:
      batch.purchase_price_paise > 0
        ? paiseToRupeesInput(batch.purchase_price_paise)
        : "0",
    supplier: batch.supplier ?? "",
    invoiceNumber: batch.invoice_number ?? "",
  };
}

export function validateAndBuildBatchUpdatePayload(
  draft: EditBatchDraft,
  isExpiryControlled: boolean
): { payload?: InventoryBatchUpdatePayload; error?: string } {
  const trimmedExpiry = draft.expiryDate.trim();
  if (isExpiryControlled && !trimmedExpiry) {
    return { error: "Expiry date is required for expiry-controlled items." };
  }
  if (trimmedExpiry && !/^\d{4}-\d{2}-\d{2}$/.test(trimmedExpiry)) {
    return { error: "Enter a valid expiry date." };
  }

  const pricePaise = rupeesToPaise(draft.unitCostRupees);
  if (pricePaise === null) {
    return {
      error: "Unit cost must be a valid non-negative INR amount (up to 2 decimal places).",
    };
  }

  return {
    payload: {
      batch_number: draft.batchNumber.trim() || null,
      expiry_date: trimmedExpiry || null,
      purchase_price_paise: pricePaise,
      supplier: draft.supplier.trim() || null,
      invoice_number: draft.invoiceNumber.trim() || null,
    },
  };
}

export default function EditBatchModal({
  isOpen,
  onClose,
  item,
  batch,
  onSuccess,
}: EditBatchModalProps) {
  const batchId = batch?.id ?? "";
  const batchRef = useRef(batch);
  batchRef.current = batch;

  const [draft, setDraft] = useState<EditBatchDraft>(() => batchToEditDraft(batch));
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const submittingRef = useRef(false);

  useEffect(() => {
    if (!isOpen) return;
    setDraft(batchToEditDraft(batchRef.current));
    setErrorMsg(null);
    setSubmitting(false);
    submittingRef.current = false;
  }, [isOpen, batchId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!batch || submittingRef.current || submitting) return;

    const { payload, error } = validateAndBuildBatchUpdatePayload(
      draft,
      Boolean(item.is_expiry_controlled)
    );
    if (error || !payload) {
      setErrorMsg(error ?? "Invalid batch metadata.");
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setErrorMsg(null);

    try {
      const response = await updateInventoryBatch(batch.id, payload);
      onSuccess(response);
      onClose();
    } catch (err) {
      logger.error("Failed to update inventory batch metadata", err);
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to update batch metadata."
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (!isOpen || !batch) return null;

  return (
    <AdaptiveModal
      isOpen={isOpen}
      onClose={onClose}
      title="Edit Batch Details"
      description={`Update metadata for ${item.name} without altering stock quantities.`}
      size="md"
    >
      <form noValidate onSubmit={handleSubmit} className="space-y-4">
        {errorMsg && (
          <StatusBanner
            variant="error"
            message={errorMsg}
            onDismiss={() => setErrorMsg(null)}
          />
        )}

        <div className="rounded-xl border border-hospital-border bg-hospital-surface px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-hospital-textMain">
            Stock Balance (Read-Only)
          </span>
          <span className="font-bold text-hospital-textMain tabular-nums">
            {formatQuantity(batch.remaining_quantity)} / {formatQuantity(batch.initial_quantity)}{" "}
            {item.unit}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label
              htmlFor="edit-batch-number"
              className="block text-xs font-semibold text-hospital-textMain mb-1"
            >
              Batch #
            </label>
            <input
              id="edit-batch-number"
              type="text"
              maxLength={100}
              value={draft.batchNumber}
              onChange={(e) => setDraft((p) => ({ ...p, batchNumber: e.target.value }))}
              disabled={submitting}
              placeholder="e.g., B-2026-01"
              className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          <div>
            <label
              htmlFor="edit-batch-cost"
              className="block text-xs font-semibold text-hospital-textMain mb-1"
            >
              Unit Cost (₹ / {item.unit})
            </label>
            <input
              id="edit-batch-cost"
              type="number"
              min="0"
              step="0.5"
              value={draft.unitCostRupees}
              onChange={(e) => setDraft((p) => ({ ...p, unitCostRupees: e.target.value }))}
              disabled={submitting}
              placeholder="0.00"
              className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          <div className="sm:col-span-2">
            <div className="flex items-center justify-between gap-2 mb-1">
              <label
                htmlFor="edit-batch-expiry"
                className="text-xs font-semibold text-hospital-textMain"
              >
                Expiry Date{" "}
                {item.is_expiry_controlled && (
                  <span className="text-rose-600">* Required</span>
                )}
              </label>
              {!item.is_expiry_controlled && (
                <span className="text-[11px] text-hospital-textSubtle">
                  Optional for non-expiry item
                </span>
              )}
            </div>
            <input
              id="edit-batch-expiry"
              type="date"
              required={Boolean(item.is_expiry_controlled)}
              value={draft.expiryDate}
              onChange={(e) => setDraft((p) => ({ ...p, expiryDate: e.target.value }))}
              disabled={submitting}
              className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
            {isDateExpired(draft.expiryDate) && (
              <div className="mt-2 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  This expiry date is in the past; saving will classify this batch as expired.
                </span>
              </div>
            )}
          </div>

          <div>
            <label
              htmlFor="edit-batch-supplier"
              className="block text-xs font-semibold text-hospital-textMain mb-1"
            >
              Supplier
            </label>
            <input
              id="edit-batch-supplier"
              type="text"
              maxLength={200}
              value={draft.supplier}
              onChange={(e) => setDraft((p) => ({ ...p, supplier: e.target.value }))}
              disabled={submitting}
              placeholder="Distributor / vendor"
              className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          <div>
            <label
              htmlFor="edit-batch-invoice"
              className="block text-xs font-semibold text-hospital-textMain mb-1"
            >
              Invoice #
            </label>
            <input
              id="edit-batch-invoice"
              type="text"
              maxLength={100}
              value={draft.invoiceNumber}
              onChange={(e) => setDraft((p) => ({ ...p, invoiceNumber: e.target.value }))}
              disabled={submitting}
              placeholder="e.g., INV-8821"
              className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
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
                <span>Saving...</span>
              </>
            ) : (
              <>
                <Save className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Save Details</span>
              </>
            )}
          </button>
        </div>
      </form>
    </AdaptiveModal>
  );
}
