"use client";

import React from "react";
import { ArrowLeft, CheckCircle2, Loader2, PackagePlus, Plus } from "lucide-react";
import type { InventoryCategory, InventoryItem, InventoryUnit } from "@/lib/api";
import Badge from "@/components/ui/Badge";
import StatusBanner from "@/components/ui/StatusBanner";
import type { AddItemFormDraft } from "./AddItemModal";
import { INVENTORY_CATEGORIES, INVENTORY_UNITS } from "./inventoryConstants";

export interface AddItemStepReviewProps {
  draft: AddItemFormDraft;
  onUpdateDraft: (patch: Partial<AddItemFormDraft>) => void;
  selectedCatalogueCode: string | null;
  submitting: boolean;
  submitError: string | null;
  onDismissError: () => void;
  onBack: () => void;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function AddItemStepReview({
  draft,
  onUpdateDraft,
  selectedCatalogueCode,
  submitting,
  submitError,
  onDismissError,
  onBack,
  onClose,
  onSubmit,
}: AddItemStepReviewProps) {
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-hospital-border">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-hospital-textMuted hover:text-hospital-textMain cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Back to Catalogue Search</span>
        </button>
        {selectedCatalogueCode && (
          <Badge variant="default" className="text-[10px]">
            Catalogue: {selectedCatalogueCode}
          </Badge>
        )}
      </div>

      {submitError && (
        <StatusBanner
          variant="error"
          message={submitError}
          onDismiss={onDismissError}
        />
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <div className="sm:col-span-2">
          <label
            htmlFor="inv-add-name"
            className="block text-xs font-semibold text-hospital-textMain mb-1"
          >
            Item Name <span className="text-rose-600">*</span>
          </label>
          <input
            id="inv-add-name"
            type="text"
            required
            maxLength={200}
            value={draft.name}
            onChange={(e) => onUpdateDraft({ name: e.target.value })}
            placeholder="e.g., Paracetamol 500mg Tablet"
            className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>

        <div>
          <label
            htmlFor="inv-add-category"
            className="block text-xs font-semibold text-hospital-textMain mb-1"
          >
            Category <span className="text-rose-600">*</span>
          </label>
          <select
            id="inv-add-category"
            value={draft.category}
            onChange={(e) =>
              onUpdateDraft({ category: e.target.value as InventoryCategory })
            }
            className="w-full h-10 px-3 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            {INVENTORY_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="inv-add-unit"
            className="block text-xs font-semibold text-hospital-textMain mb-1"
          >
            Unit <span className="text-rose-600">*</span>
          </label>
          <select
            id="inv-add-unit"
            value={draft.unit}
            onChange={(e) =>
              onUpdateDraft({ unit: e.target.value as InventoryUnit })
            }
            className="w-full h-10 px-3 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            {INVENTORY_UNITS.map((unit) => (
              <option key={unit} value={unit}>
                {unit}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="inv-add-threshold"
            className="block text-xs font-semibold text-hospital-textMain mb-1"
          >
            Min Stock Threshold ({draft.unit})
          </label>
          <input
            id="inv-add-threshold"
            type="number"
            min="0"
            step="any"
            value={draft.min_stock_threshold}
            onChange={(e) =>
              onUpdateDraft({ min_stock_threshold: e.target.value })
            }
            className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>

        <div>
          <label
            htmlFor="inv-add-sku"
            className="block text-xs font-semibold text-hospital-textMain mb-1"
          >
            SKU / Clinic Code
          </label>
          <input
            id="inv-add-sku"
            type="text"
            maxLength={64}
            value={draft.sku}
            onChange={(e) => onUpdateDraft({ sku: e.target.value })}
            placeholder="Optional unique SKU"
            className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>

        <div>
          <label
            htmlFor="inv-add-brand"
            className="block text-xs font-semibold text-hospital-textMain mb-1"
          >
            Brand
          </label>
          <input
            id="inv-add-brand"
            type="text"
            maxLength={120}
            value={draft.brand}
            onChange={(e) => onUpdateDraft({ brand: e.target.value })}
            placeholder="Optional brand name"
            className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>

        <div>
          <label
            htmlFor="inv-add-strength"
            className="block text-xs font-semibold text-hospital-textMain mb-1"
          >
            Strength / Size
          </label>
          <input
            id="inv-add-strength"
            type="text"
            maxLength={100}
            value={draft.strength}
            onChange={(e) => onUpdateDraft({ strength: e.target.value })}
            placeholder="e.g., 500mg or 5ml"
            className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>

        <div className="sm:col-span-2">
          <label className="flex items-start gap-3 p-3 rounded-xl border border-hospital-border bg-hospital-surface cursor-pointer">
            <input
              type="checkbox"
              checked={draft.is_expiry_controlled}
              onChange={(e) =>
                onUpdateDraft({ is_expiry_controlled: e.target.checked })
              }
              className="mt-0.5 h-4 w-4 rounded border-hospital-borderDark text-brand-600 focus:ring-brand-500"
            />
            <div>
              <span className="text-xs font-semibold text-hospital-textMain block">
                Expiry Controlled Item
              </span>
              <span className="text-[11px] text-hospital-textSubtle">
                Require an expiry date whenever receiving stock batches for this item.
              </span>
            </div>
          </label>
        </div>
      </div>

      <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-hospital-border">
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
          disabled={submitting}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700 disabled:opacity-60 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          {submitting ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              <span>Saving Item...</span>
            </>
          ) : (
            <>
              <PackagePlus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Save Item</span>
            </>
          )}
        </button>
      </div>
    </form>
  );
}

export interface AddItemStepDoneProps {
  createdItem: InventoryItem;
  onAddInitialStock: (item: InventoryItem) => void;
  onClose: () => void;
}

export function AddItemStepDone({
  createdItem,
  onAddInitialStock,
  onClose,
}: AddItemStepDoneProps) {
  return (
    <div className="py-4 text-center space-y-4">
      <div className="mx-auto w-12 h-12 rounded-2xl bg-brand-50 text-brand-700 border border-brand-200 flex items-center justify-center">
        <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
      </div>

      <div>
        <h3 className="text-base font-bold text-hospital-textMain">
          {createdItem.name}
        </h3>
        <p className="mt-1 text-xs text-hospital-textSubtle">
          Added to your clinic inventory under {createdItem.category} (
          {createdItem.unit}) with 0 stock.
        </p>
      </div>

      <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-2">
        <button
          type="button"
          onClick={() => {
            onClose();
            onAddInitialStock(createdItem);
          }}
          className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-xl bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700 transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          <span>Add Initial Stock</span>
        </button>
        <button
          type="button"
          onClick={onClose}
          className="w-full sm:w-auto px-5 py-2.5 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface transition-colors cursor-pointer"
        >
          Done
        </button>
      </div>
    </div>
  );
}
