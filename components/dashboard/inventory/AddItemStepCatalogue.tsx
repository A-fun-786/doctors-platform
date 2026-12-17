"use client";

import React from "react";
import { Loader2, Search, ShieldCheck, Sparkles } from "lucide-react";
import type { InventoryCatalogueItem, InventoryCategory } from "@/lib/api";
import Badge from "@/components/ui/Badge";
import StatusBanner from "@/components/ui/StatusBanner";
import { INVENTORY_CATEGORIES } from "./inventoryConstants";

export interface AddItemStepCatalogueProps {
  searchInputRef: React.RefObject<HTMLInputElement>;
  searchTerm: string;
  onSearchTermChange: (value: string) => void;
  categoryFilter: InventoryCategory | "ALL";
  onCategoryFilterChange: (value: InventoryCategory | "ALL") => void;
  catalogueItems: InventoryCatalogueItem[];
  catalogueLoading: boolean;
  catalogueError: string | null;
  onDismissCatalogueError: () => void;
  onSelectCatalogueItem: (item: InventoryCatalogueItem) => void;
  onCreateCustomItem: () => void;
  onViewExistingItem?: (itemId: string) => void;
  onClose: () => void;
}

export default function AddItemStepCatalogue({
  searchInputRef,
  searchTerm,
  onSearchTermChange,
  categoryFilter,
  onCategoryFilterChange,
  catalogueItems,
  catalogueLoading,
  catalogueError,
  onDismissCatalogueError,
  onSelectCatalogueItem,
  onCreateCustomItem,
  onViewExistingItem,
  onClose,
}: AddItemStepCatalogueProps) {
  return (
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
          onChange={(e) => onSearchTermChange(e.target.value)}
          placeholder="Search medicines, consumables, brand, generic, or strength..."
          aria-label="Search global inventory catalogue"
          className="w-full h-10 pl-10 pr-10 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain placeholder:text-hospital-textSubtle focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500"
        />
        {catalogueLoading && (
          <Loader2
            className="w-4 h-4 animate-spin text-brand-600 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
        )}
      </div>

      <div
        className="flex flex-wrap items-center gap-1.5"
        role="group"
        aria-label="Filter catalogue by category"
      >
        <button
          type="button"
          onClick={() => onCategoryFilterChange("ALL")}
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
            onClick={() => onCategoryFilterChange(cat)}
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
          onDismiss={onDismissCatalogueError}
        />
      )}

      <div className="rounded-2xl border border-hospital-border bg-hospital-surface/60 overflow-hidden">
        <div
          className="h-72 overflow-y-auto divide-y divide-hospital-border"
          aria-busy={catalogueLoading}
        >
          {catalogueLoading && catalogueItems.length === 0 ? (
            <div className="h-full p-6 text-center text-xs text-hospital-textSubtle flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-brand-600" aria-hidden="true" />
              <span>Searching clinic catalogue...</span>
            </div>
          ) : catalogueItems.length === 0 ? (
            <div className="h-full p-6 text-center flex flex-col items-center justify-center space-y-2">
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
                          <ShieldCheck
                            className="w-3 h-3 mr-0.5 text-brand-600"
                            aria-hidden="true"
                          />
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
                        onClick={() => onSelectCatalogueItem(catItem)}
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
          onClick={onCreateCustomItem}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl border border-brand-300 bg-brand-50 text-brand-800 text-xs font-semibold hover:bg-brand-100 transition-colors cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Create Custom Item</span>
        </button>
      </div>
    </div>
  );
}
