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
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  ownerOnly: boolean;
}> = [
  {
    id: "dispatch",
    label: "Dispatch",
    description: "Deduct and dispense stock",
    icon: Truck,
    ownerOnly: false,
  },
  {
    id: "intake",
    label: "Stock Intake",
    description: "Receive or register stock",
    icon: PackagePlus,
    ownerOnly: true,
  },
  {
    id: "history",
    label: "History",
    description: "Audit movements & reversals",
    icon: History,
    ownerOnly: false,
  },
];

/**
 * Mobile (< md) floating action button matching Stitch mobile Dispatch & History views.
 * Opens a compact popover to switch between Inventory sections.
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
          className="absolute bottom-16 right-0 w-56 rounded-2xl bg-white border border-hospital-border shadow-xl p-1.5 space-y-0.5"
        >
          {visibleItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                aria-current={active ? "page" : undefined}
                onClick={() => {
                  onSelectTab(item.id);
                  setOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-left transition-colors cursor-pointer ${
                  active
                    ? "bg-brand-50 text-brand-800"
                    : "text-hospital-textMain hover:bg-hospital-surface"
                }`}
              >
                <span
                  className={`w-8 h-8 rounded-lg inline-flex items-center justify-center shrink-0 ${
                    active ? "bg-brand-700 text-white" : "bg-hospital-surface text-hospital-textMuted"
                  }`}
                >
                  <Icon className="w-4 h-4" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-bold leading-tight">{item.label}</span>
                  <span className="block text-[10px] text-hospital-textSubtle truncate">
                    {item.description}
                  </span>
                </span>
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
        className="w-12 h-12 rounded-full bg-brand-700 hover:bg-brand-800 active:scale-95 text-white shadow-lg shadow-brand-900/25 flex items-center justify-center transition-all cursor-pointer"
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
