"use client";

import React, { useEffect, useRef, useState } from "react";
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
import AddItemStepCatalogue from "./AddItemStepCatalogue";
import { AddItemStepDone, AddItemStepReview } from "./AddItemStepReview";
import { parseNonNegativeQuantity } from "./inventoryConstants";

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
        <AddItemStepCatalogue
          searchInputRef={searchInputRef}
          searchTerm={searchTerm}
          onSearchTermChange={setSearchTerm}
          categoryFilter={categoryFilter}
          onCategoryFilterChange={setCategoryFilter}
          catalogueItems={catalogueItems}
          catalogueLoading={catalogueLoading}
          catalogueError={catalogueError}
          onDismissCatalogueError={() => setCatalogueError(null)}
          onSelectCatalogueItem={handleSelectCatalogueItem}
          onCreateCustomItem={handleCreateCustomItem}
          onViewExistingItem={onViewExistingItem}
          onClose={onClose}
        />
      )}

      {step === 2 && (
        <AddItemStepReview
          draft={draft}
          onUpdateDraft={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
          selectedCatalogueCode={selectedCatalogueCode}
          submitting={submitting}
          submitError={submitError}
          onDismissError={() => setSubmitError(null)}
          onBack={() => setStep(1)}
          onClose={onClose}
          onSubmit={handleSaveItem}
        />
      )}

      {step === 3 && createdItem && (
        <AddItemStepDone
          createdItem={createdItem}
          onAddInitialStock={onAddInitialStock}
          onClose={onClose}
        />
      )}
    </AdaptiveModal>
  );
}
