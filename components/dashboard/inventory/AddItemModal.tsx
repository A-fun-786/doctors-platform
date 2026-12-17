"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  Loader2,
  PackagePlus,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import {
  createInventoryItem,
  getInventoryCatalogue,
  type InventoryCatalogueItem,
  type InventoryCategory,
  type InventoryItem,
  type InventoryItemCreatePayload,
  type InventoryUnit,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import { AdaptiveModal } from "@/components/layout";
import Badge from "@/components/ui/Badge";
import StatusBanner from "@/components/ui/StatusBanner";
import {
  INVENTORY_CATEGORIES,
  INVENTORY_UNITS,
  parseNonNegativeQuantity,
} from "./inventoryConstants";

export interface AddItemModalProps {
  isOpen: boolean;
  onClose: () => void;
  onItemCreated: (item: InventoryItem) => void;
  onAddInitialStock: (item: InventoryItem) => void;
  onViewExistingItem?: (itemId: string) => void;
}

export interface AddItemFormDraft {
  catalogue_item_id: string | null;
  name: string;
  category: InventoryCategory;
  unit: InventoryUnit;
  brand: string;
  sku: string;
  min_stock_threshold: string;
  is_expiry_controlled: boolean;
  generic_name: string;
  strength: string;
  formulation: string;
  composition: string;
  description: string;
}

export type AddItemWizardStep = 1 | 2 | 3;

export function buildItemDraftFromCatalogue(
  item?: InventoryCatalogueItem | null
): AddItemFormDraft {
  if (!item) {
    return {
      catalogue_item_id: null,
      name: "",
      category: "Medicines",
      unit: "Piece",
      brand: "",
      sku: "",
      min_stock_threshold: "0",
      is_expiry_controlled: true,
      generic_name: "",
      strength: "",
      formulation: "",
      composition: "",
      description: "",
    };
  }

  return {
    catalogue_item_id: item.id,
    name: item.name,
    category: item.category,
    unit: item.default_unit,
    brand: item.brand ?? "",
    sku: "",
    min_stock_threshold: "0",
    is_expiry_controlled: Boolean(item.is_expiry_controlled),
    generic_name: item.generic_name ?? "",
    strength: item.strength ?? "",
    formulation: item.formulation ?? "",
    composition: item.composition ?? "",
    description: item.description ?? "",
  };
}

export default function AddItemModal({
  isOpen,
  onClose,
  onItemCreated,
  onAddInitialStock,
  onViewExistingItem,
}: AddItemModalProps) {
  const [step, setStep] = useState<AddItemWizardStep>(1);
  const [searchTerm, setSearchTerm] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<InventoryCategory | "ALL">("ALL");
  const [catalogueItems, setCatalogueItems] = useState<InventoryCatalogueItem[]>([]);
  const [catalogueLoading, setCatalogueLoading] = useState(false);
  const [catalogueError, setCatalogueError] = useState<string | null>(null);

  const [draft, setDraft] = useState<AddItemFormDraft>(() =>
    buildItemDraftFromCatalogue(null)
  );
  const [selectedCatalogueCode, setSelectedCatalogueCode] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [createdItem, setCreatedItem] = useState<InventoryItem | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const catalogueSeqRef = useRef(0);

  useEffect(() => {
    if (!isOpen) return;
    setStep(1);
    setSearchTerm("");
    setDebouncedQuery("");
    setCategoryFilter("ALL");
    setCatalogueError(null);
    setSubmitError(null);
    setCreatedItem(null);
    setSelectedCatalogueCode(null);
    setDraft(buildItemDraftFromCatalogue(null));

    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 50);
    return () => window.clearTimeout(timer);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchTerm.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [isOpen, searchTerm]);

  useEffect(() => {
    if (!isOpen || step !== 1) return;
    const seq = ++catalogueSeqRef.current;
    setCatalogueLoading(true);
    setCatalogueError(null);

    getInventoryCatalogue({
      q: debouncedQuery || undefined,
      category: categoryFilter === "ALL" ? undefined : categoryFilter,
      page: 1,
      page_size: 25,
    })
      .then((res) => {
        if (seq !== catalogueSeqRef.current) return;
        setCatalogueItems(res.items);
      })
      .catch((err) => {
        if (seq !== catalogueSeqRef.current) return;
        logger.error("Failed to search inventory catalogue", err);
        setCatalogueError(
          err instanceof Error ? err.message : "Could not load global catalogue."
        );
      })
      .finally(() => {
        if (seq === catalogueSeqRef.current) {
          setCatalogueLoading(false);
        }
      });
  }, [isOpen, step, debouncedQuery, categoryFilter]);

  const handleSelectCatalogueItem = (item: InventoryCatalogueItem) => {
    if (item.already_added) return;
    setDraft(buildItemDraftFromCatalogue(item));
    setSelectedCatalogueCode(item.catalogue_code);
    setSubmitError(null);
    setStep(2);
  };

  const handleCreateCustomItem = () => {
    const customDraft = buildItemDraftFromCatalogue(null);
    if (categoryFilter !== "ALL") {
      customDraft.category = categoryFilter;
    }
    if (searchTerm.trim()) {
      customDraft.name = searchTerm.trim();
    }
    setDraft(customDraft);
    setSelectedCatalogueCode(null);
    setSubmitError(null);
    setStep(2);
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const trimmedName = draft.name.trim();
    if (!trimmedName) {
      setSubmitError("Item name is required.");
      return;
    }

    const parsedThreshold = parseNonNegativeQuantity(draft.min_stock_threshold);
    if (parsedThreshold === null) {
      setSubmitError(
        "Minimum stock threshold must be 0 or greater (up to 3 decimal places)."
      );
      return;
    }

    const payload: InventoryItemCreatePayload = {
      catalogue_item_id: draft.catalogue_item_id,
      name: trimmedName,
      category: draft.category,
      unit: draft.unit,
      brand: draft.brand.trim() || null,
      sku: draft.sku.trim() || null,
      min_stock_threshold: parsedThreshold,
      is_expiry_controlled: draft.is_expiry_controlled,
      generic_name: draft.generic_name.trim() || null,
      strength: draft.strength.trim() || null,
      formulation: draft.formulation.trim() || null,
      composition: draft.composition.trim() || null,
      description: draft.description.trim() || null,
    };

    setSubmitting(true);
    setSubmitError(null);

    try {
      const saved = await createInventoryItem(payload);
      setCreatedItem(saved);
      onItemCreated(saved);
      setStep(3);
    } catch (err) {
      logger.error("Failed to create inventory item", err);
      setSubmitError(
        err instanceof Error ? err.message : "Failed to save inventory item."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const modalTitle =
    step === 1
      ? "Add Inventory Item"
      : step === 2
      ? draft.catalogue_item_id
        ? "Review Catalogue Item"
        : "Create Custom Inventory Item"
      : "Item Added to Clinic Inventory";

  const modalDescription =
    step === 1
      ? "Step 1 of 3 — Search the standard clinic catalogue first, or create a custom item."
      : step === 2
      ? "Step 2 of 3 — Verify item details and minimum stock threshold before saving."
      : "Step 3 of 3 — Item created with 0 stock. Receive opening stock now or finish.";

  return (
    <AdaptiveModal
      isOpen={isOpen}
      onClose={onClose}
      title={modalTitle}
      description={modalDescription}
      size="lg"
    >
      {step === 1 && (
        <div className="space-y-4">
          <div className="relative">
            <Search
              className="w-4 h-4 text-hospital-textSubtle absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="text"
              autoFocus
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search medicines, consumables, brand, generic, or strength..."
              aria-label="Search global inventory catalogue"
              className="w-full h-10 pl-10 pr-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain placeholder:text-hospital-textSubtle focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500"
            />
          </div>

          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label="Filter catalogue by category"
          >
            <button
              type="button"
              onClick={() => setCategoryFilter("ALL")}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                categoryFilter === "ALL"
                  ? "bg-brand-600 text-white border-brand-600"
                  : "bg-white text-hospital-textMuted border-hospital-borderDark hover:bg-hospital-surface"
              }`}
            >
              All Categories
            </button>
            {INVENTORY_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                  categoryFilter === cat
                    ? "bg-brand-600 text-white border-brand-600"
                    : "bg-white text-hospital-textMuted border-hospital-borderDark hover:bg-hospital-surface"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          {catalogueError && (
            <StatusBanner
              variant="error"
              message={catalogueError}
              onDismiss={() => setCatalogueError(null)}
            />
          )}

          <div className="rounded-2xl border border-hospital-border bg-hospital-surface/60 overflow-hidden">
            <div className="max-h-72 overflow-y-auto divide-y divide-hospital-border">
              {catalogueLoading ? (
                <div className="p-6 text-center text-xs text-hospital-textSubtle flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-brand-600" aria-hidden="true" />
                  <span>Searching clinic catalogue...</span>
                </div>
              ) : catalogueItems.length === 0 ? (
                <div className="p-6 text-center space-y-2">
                  <p className="text-sm font-semibold text-hospital-textMain">
                    No catalogue matches found
                  </p>
                  <p className="text-xs text-hospital-textSubtle">
                    Create a custom item so you can track it in your clinic inventory.
                  </p>
                </div>
              ) : (
                catalogueItems.map((catItem) => {
                  const metaParts = [
                    catItem.generic_name,
                    catItem.strength,
                    catItem.formulation,
                    catItem.brand,
                  ].filter(Boolean);

                  return (
                    <div
                      key={catItem.id}
                      className="p-3.5 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-hospital-surface/50 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-semibold text-hospital-textMain">
                            {catItem.name}
                          </span>
                          <Badge
                            variant="outline"
                            className="text-[10px] bg-slate-50 text-hospital-textMuted border-hospital-border"
                          >
                            {catItem.category}
                          </Badge>
                          <Badge
                            variant="outline"
                            className="text-[10px] bg-slate-50 text-hospital-textMuted border-hospital-border"
                          >
                            {catItem.default_unit}
                          </Badge>
                          {catItem.is_expiry_controlled && (
                            <Badge
                              variant="outline"
                              className="text-[10px] bg-slate-50 text-hospital-textMuted border-hospital-border"
                            >
                              <ShieldCheck className="w-3 h-3 mr-0.5 text-brand-600" aria-hidden="true" />
                              Expiry Controlled
                            </Badge>
                          )}
                          {catItem.already_added && (
                            <Badge variant="default" className="text-[10px]">
                              Already Added
                            </Badge>
                          )}
                        </div>
                        {metaParts.length > 0 && (
                          <p className="mt-1 text-xs text-hospital-textSubtle">
                            {metaParts.join(" • ")}
                          </p>
                        )}
                      </div>

                      <div className="shrink-0 flex items-center gap-2">
                        {catItem.already_added ? (
                          catItem.existing_item_id && onViewExistingItem ? (
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onViewExistingItem(catItem.existing_item_id!);
                              }}
                              className="px-3 py-1.5 rounded-xl border border-brand-200 bg-brand-50 text-brand-700 text-xs font-semibold hover:bg-brand-100 transition-colors cursor-pointer"
                            >
                              Open Item
                            </button>
                          ) : (
                            <span className="text-xs font-medium text-hospital-textSubtle px-2">
                              In Clinic
                            </span>
                          )
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleSelectCatalogueItem(catItem)}
                            className="px-3.5 py-1.5 rounded-xl bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700 transition-colors cursor-pointer"
                          >
                            Select
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-hospital-border">
            <p className="text-xs text-hospital-textSubtle">
              Can&apos;t find an item in the pre-loaded catalogue?
            </p>
            <button
              type="button"
              onClick={handleCreateCustomItem}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl border border-brand-300 bg-brand-50 text-brand-800 text-xs font-semibold hover:bg-brand-100 transition-colors cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Create Custom Item</span>
            </button>
          </div>
        </div>
      )}

      {step === 2 && (
        <form onSubmit={handleSaveItem} className="space-y-4">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-hospital-border">
            <button
              type="button"
              onClick={() => setStep(1)}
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
              onDismiss={() => setSubmitError(null)}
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
                onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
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
                  setDraft((prev) => ({
                    ...prev,
                    category: e.target.value as InventoryCategory,
                  }))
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
                  setDraft((prev) => ({
                    ...prev,
                    unit: e.target.value as InventoryUnit,
                  }))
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
                  setDraft((prev) => ({
                    ...prev,
                    min_stock_threshold: e.target.value,
                  }))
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
                onChange={(e) => setDraft((prev) => ({ ...prev, sku: e.target.value }))}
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
                onChange={(e) => setDraft((prev) => ({ ...prev, brand: e.target.value }))}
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
                onChange={(e) => setDraft((prev) => ({ ...prev, strength: e.target.value }))}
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
                    setDraft((prev) => ({
                      ...prev,
                      is_expiry_controlled: e.target.checked,
                    }))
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
      )}

      {step === 3 && createdItem && (
        <div className="py-4 text-center space-y-4">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-brand-50 text-brand-700 border border-brand-200 flex items-center justify-center">
            <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
          </div>

          <div>
            <h3 className="text-base font-bold text-hospital-textMain">
              {createdItem.name}
            </h3>
            <p className="mt-1 text-xs text-hospital-textSubtle">
              Added to your clinic inventory under {createdItem.category} ({createdItem.unit}) with 0 stock.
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
      )}
    </AdaptiveModal>
  );
}
