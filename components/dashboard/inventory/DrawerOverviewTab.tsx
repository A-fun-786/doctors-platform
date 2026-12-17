"use client";

import React from "react";
import { AlertTriangle, Archive, Loader2, RotateCcw, Save, Trash2 } from "lucide-react";
import type {
  InventoryCategory,
  InventoryItemDetail,
  InventoryItemUpdatePayload,
  InventoryUnit,
} from "@/lib/api";
import {
  INVENTORY_CATEGORIES,
  INVENTORY_UNITS,
  parseNonNegativeQuantity,
} from "./inventoryConstants";

export interface DrawerEditState {
  name: string;
  category: InventoryCategory;
  unit: InventoryUnit;
  brand: string;
  sku: string;
  minThreshold: string;
  expiryControlled: boolean;
  genericName: string;
  strength: string;
  formulation: string;
  description: string;
}

export const INITIAL_DRAWER_EDIT_STATE: DrawerEditState = {
  name: "",
  category: "Medicines",
  unit: "Piece",
  brand: "",
  sku: "",
  minThreshold: "0",
  expiryControlled: true,
  genericName: "",
  strength: "",
  formulation: "",
  description: "",
};

export function itemDetailToEditState(item: InventoryItemDetail): DrawerEditState {
  return {
    name: item.name,
    category: item.category,
    unit: item.unit,
    brand: item.brand ?? "",
    sku: item.sku ?? "",
    minThreshold: String(item.min_stock_threshold ?? "0"),
    expiryControlled: Boolean(item.is_expiry_controlled),
    genericName: item.generic_name ?? "",
    strength: item.strength ?? "",
    formulation: item.formulation ?? "",
    description: item.description ?? "",
  };
}

export function buildInventoryUpdatePayload(
  editState: DrawerEditState
): { payload?: InventoryItemUpdatePayload; error?: string } {
  const trimmedName = editState.name.trim();
  if (!trimmedName) {
    return { error: "Item name cannot be blank." };
  }
  const parsedThreshold = parseNonNegativeQuantity(editState.minThreshold);
  if (parsedThreshold === null) {
    return {
      error: "Minimum stock threshold must be 0 or greater (up to 3 decimal places).",
    };
  }
  return {
    payload: {
      name: trimmedName,
      category: editState.category,
      unit: editState.unit,
      brand: editState.brand.trim() || null,
      sku: editState.sku.trim() || null,
      min_stock_threshold: parsedThreshold,
      is_expiry_controlled: editState.expiryControlled,
      generic_name: editState.genericName.trim() || null,
      strength: editState.strength.trim() || null,
      formulation: editState.formulation.trim() || null,
      description: editState.description.trim() || null,
    },
  };
}

export interface DrawerOverviewTabProps {
  detail: InventoryItemDetail;
  editState: DrawerEditState;
  onChangeEdit: (patch: Partial<DrawerEditState>) => void;
  savingEdit: boolean;
  togglingActive: boolean;
  deletable: boolean;
  confirmDelete: boolean;
  deleting: boolean;
  onSaveEdit: (e: React.FormEvent) => void;
  onToggleActive: () => void;
  onRequestDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
}

export default function DrawerOverviewTab({
  detail,
  editState,
  onChangeEdit,
  savingEdit,
  togglingActive,
  deletable,
  confirmDelete,
  deleting,
  onSaveEdit,
  onToggleActive,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
}: DrawerOverviewTabProps) {
  return (
    <div className="space-y-5">
      <form onSubmit={onSaveEdit} className="space-y-3.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="sm:col-span-2">
            <label
              htmlFor="inv-edit-name"
              className="block text-xs font-semibold text-hospital-textMain mb-1"
            >
              Item Name <span className="text-rose-600">*</span>
            </label>
            <input
              id="inv-edit-name"
              type="text"
              required
              maxLength={200}
              value={editState.name}
              onChange={(e) => onChangeEdit({ name: e.target.value })}
              className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          <div>
            <label
              htmlFor="inv-edit-category"
              className="block text-xs font-semibold text-hospital-textMain mb-1"
            >
              Category
            </label>
            <select
              id="inv-edit-category"
              value={editState.category}
              onChange={(e) =>
                onChangeEdit({ category: e.target.value as InventoryCategory })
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
              htmlFor="inv-edit-unit"
              className="block text-xs font-semibold text-hospital-textMain mb-1"
            >
              Unit
            </label>
            <select
              id="inv-edit-unit"
              value={editState.unit}
              onChange={(e) =>
                onChangeEdit({ unit: e.target.value as InventoryUnit })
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
              htmlFor="inv-edit-threshold"
              className="block text-xs font-semibold text-hospital-textMain mb-1"
            >
              Min Stock Threshold ({editState.unit})
            </label>
            <input
              id="inv-edit-threshold"
              type="number"
              min="0"
              step="any"
              value={editState.minThreshold}
              onChange={(e) => onChangeEdit({ minThreshold: e.target.value })}
              className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          <div>
            <label
              htmlFor="inv-edit-sku"
              className="block text-xs font-semibold text-hospital-textMain mb-1"
            >
              SKU / Clinic Code
            </label>
            <input
              id="inv-edit-sku"
              type="text"
              maxLength={64}
              value={editState.sku}
              onChange={(e) => onChangeEdit({ sku: e.target.value })}
              className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          <div>
            <label
              htmlFor="inv-edit-brand"
              className="block text-xs font-semibold text-hospital-textMain mb-1"
            >
              Brand
            </label>
            <input
              id="inv-edit-brand"
              type="text"
              maxLength={120}
              value={editState.brand}
              onChange={(e) => onChangeEdit({ brand: e.target.value })}
              className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          <div>
            <label
              htmlFor="inv-edit-strength"
              className="block text-xs font-semibold text-hospital-textMain mb-1"
            >
              Strength
            </label>
            <input
              id="inv-edit-strength"
              type="text"
              maxLength={100}
              value={editState.strength}
              onChange={(e) => onChangeEdit({ strength: e.target.value })}
              className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          <div>
            <label
              htmlFor="inv-edit-generic"
              className="block text-xs font-semibold text-hospital-textMain mb-1"
            >
              Generic Name
            </label>
            <input
              id="inv-edit-generic"
              type="text"
              maxLength={200}
              value={editState.genericName}
              onChange={(e) => onChangeEdit({ genericName: e.target.value })}
              className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          <div>
            <label
              htmlFor="inv-edit-formulation"
              className="block text-xs font-semibold text-hospital-textMain mb-1"
            >
              Formulation
            </label>
            <input
              id="inv-edit-formulation"
              type="text"
              maxLength={100}
              value={editState.formulation}
              onChange={(e) => onChangeEdit({ formulation: e.target.value })}
              className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          <div className="sm:col-span-2">
            <label
              htmlFor="inv-edit-description"
              className="block text-xs font-semibold text-hospital-textMain mb-1"
            >
              Description / Notes
            </label>
            <textarea
              id="inv-edit-description"
              rows={2}
              maxLength={2000}
              value={editState.description}
              onChange={(e) => onChangeEdit({ description: e.target.value })}
              className="w-full px-3.5 py-2 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="flex items-start gap-3 p-3 rounded-xl border border-hospital-border bg-hospital-surface cursor-pointer">
              <input
                type="checkbox"
                checked={editState.expiryControlled}
                onChange={(e) =>
                  onChangeEdit({ expiryControlled: e.target.checked })
                }
                className="mt-0.5 h-4 w-4 rounded border-hospital-borderDark text-brand-600 focus:ring-brand-500"
              />
              <div>
                <span className="text-xs font-semibold text-hospital-textMain block">
                  Expiry Controlled
                </span>
                <span className="text-[11px] text-hospital-textSubtle">
                  Require an expiry date on all incoming stock receipts.
                </span>
              </div>
            </label>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingEdit}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700 disabled:opacity-60 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            {savingEdit ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                <span>Saving...</span>
              </>
            ) : (
              <>
                <Save className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Save Changes</span>
              </>
            )}
          </button>
        </div>
      </form>

      {/* Lifecycle Controls: Deactivate / Reactivate & Delete */}
      <div className="rounded-2xl border border-hospital-border bg-hospital-surface p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-xs font-bold text-hospital-textMain">
              {detail.is_active ? "Deactivate Item" : "Reactivate Item"}
            </h3>
            <p className="text-[11px] text-hospital-textSubtle mt-0.5">
              {detail.is_active
                ? "Hide this item from active inventory while preserving all batch and ledger history."
                : "Restore this item to active inventory so stock can be received."}
            </p>
          </div>
          <button
            type="button"
            disabled={togglingActive}
            onClick={onToggleActive}
            className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain hover:bg-slate-50 disabled:opacity-60 transition-colors cursor-pointer"
          >
            {detail.is_active ? (
              <>
                <Archive className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Deactivate</span>
              </>
            ) : (
              <>
                <RotateCcw className="w-3.5 h-3.5 text-brand-600" aria-hidden="true" />
                <span>Reactivate</span>
              </>
            )}
          </button>
        </div>

        <div className="pt-3 border-t border-hospital-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-xs font-bold text-rose-800">Delete Item</h3>
            <p className="text-[11px] text-hospital-textSubtle mt-0.5">
              {deletable
                ? "Permanently delete this item (no batches or transactions recorded)."
                : `Disabled because this item has ${detail.transaction_count} ledger transaction(s). Deactivate it instead.`}
            </p>
          </div>

          {!confirmDelete ? (
            <button
              type="button"
              disabled={!deletable}
              onClick={onRequestDelete}
              className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-rose-300 bg-rose-50 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Delete Item</span>
            </button>
          ) : (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onCancelDelete}
                disabled={deleting}
                className="px-3 py-1.5 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={onConfirmDelete}
                disabled={deleting || !deletable}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-60 cursor-pointer"
              >
                <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{deleting ? "Deleting..." : "Confirm Delete"}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
