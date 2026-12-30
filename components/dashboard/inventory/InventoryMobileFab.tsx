"use client";

import React, { useCallback, useRef, useState } from "react";
import { Archive, History, PackagePlus, Truck, X } from "lucide-react";
import { useDismissable } from "@/hooks/useDismissable";
import type { InventoryWorkspaceTabId } from "./inventoryDispatchUtils";

export interface InventoryMobileFabProps {
  activeTab: InventoryWorkspaceTabId;
  showIntake: boolean;
  offsetBottom?: boolean;
  onSelectTab: (tab: InventoryWorkspaceTabId) => void;
}

const FAB_ITEMS: ReadonlyArray<{
  id: InventoryWorkspaceTabId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  ownerOnly: boolean;
}> = [
  {
    id: "dispatch",
    label: "Dispatch",
    icon: Truck,
    ownerOnly: false,
  },
  {
    id: "intake",
    label: "Stock Intake",
    icon: PackagePlus,
    ownerOnly: true,
  },
  {
    id: "history",
    label: "History",
    icon: History,
    ownerOnly: false,
  },
];

/**
 * Mobile (< md) floating action button matching Stitch mobile Dispatch & History views.
 * Opens a compact icon-only popover to switch between Inventory sections.
 */
export default function InventoryMobileFab({
  activeTab,
  showIntake,
  offsetBottom = false,
  onSelectTab,
}: InventoryMobileFabProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const close = useCallback(() => setOpen(false), []);

  useDismissable({ isOpen: open, onClose: close, containerRef });

  const visibleItems = FAB_ITEMS.filter((item) => !item.ownerOnly || showIntake);

  return (
    <div
      ref={containerRef}
      className={`md:hidden fixed ${offsetBottom ? "bottom-20" : "bottom-5"} right-4 z-40`}
    >
      {open && (
        <div
          role="menu"
          aria-label="Switch inventory section"
          className="absolute bottom-14 right-0 w-12 rounded-full bg-white border border-hospital-border shadow-xl p-1 flex flex-col items-center gap-1.5"
        >
          {visibleItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                aria-label={item.label}
                title={item.label}
                aria-current={active ? "page" : undefined}
                onClick={() => {
                  onSelectTab(item.id);
                  setOpen(false);
                }}
                className={`w-10 h-10 rounded-full inline-flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                  active
                    ? "bg-brand-700 text-white shadow-2xs"
                    : "bg-hospital-surface text-hospital-textMuted hover:bg-brand-50 hover:text-brand-700"
                }`}
              >
                <Icon className="w-5 h-5" aria-hidden="true" />
              </button>
            );
          })}
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={open ? "Close inventory menu" : "Switch inventory section"}
        aria-expanded={open}
        aria-haspopup="menu"
        className="w-12 h-12 rounded-full bg-brand-700 hover:bg-brand-800 active:scale-95 text-white shadow-lg shadow-brand-900/25 flex items-center justify-center transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
      >
        {open ? (
          <X className="w-5 h-5" aria-hidden="true" />
        ) : (
          <Archive className="w-5 h-5" aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
