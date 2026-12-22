"use client";

import React, { useEffect, useState } from "react";
import {
  BarChart3,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  History,
  LogOut,
  PackagePlus,
  PanelLeftClose,
  PanelLeftOpen,
  Truck,
} from "lucide-react";
import { DEFAULT_CLINIC_LOGO } from "@/lib/api";
import type { DashboardTabId } from "./DashboardShell";

export type SidebarInventorySubTabId = "dispatch" | "intake" | "history";

export interface DashboardSidebarNavItem {
  id: DashboardTabId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface DashboardSidebarProps {
  navItems: DashboardSidebarNavItem[];
  activeTab: DashboardTabId;
  onTabChange: (tab: DashboardTabId) => void;
  inventorySubTab?: SidebarInventorySubTabId;
  onInventorySubTabChange?: (subTab: SidebarInventorySubTabId) => void;
  showInventoryIntake?: boolean;
  navBadges?: Partial<Record<DashboardTabId, number>>;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  clinicLogo: string;
  clinicName: string;
  clinicDisplayHost: string;
  onLogoError: (e: React.SyntheticEvent<HTMLImageElement>) => void;
  showOwnerPortal: boolean;
  openingPortal: boolean;
  onOpenPortal: () => void;
  onLogout: () => void;
}

const INVENTORY_SUB_ITEMS: ReadonlyArray<{
  id: SidebarInventorySubTabId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  ownerOnly: boolean;
}> = [
  { id: "dispatch", label: "Dispatch", icon: Truck, ownerOnly: false },
  { id: "intake", label: "Stock Intake", icon: PackagePlus, ownerOnly: true },
  { id: "history", label: "History", icon: History, ownerOnly: false },
];

/**
 * Desktop / tablet (>= md) full-height workspace sidebar:
 * clinic brand block, "MENU" navigation with expandable Inventory submenu,
 * Owner Portal link and Sign Out.
 */
export default function DashboardSidebar({
  navItems,
  activeTab,
  onTabChange,
  inventorySubTab = "dispatch",
  onInventorySubTabChange,
  showInventoryIntake = true,
  navBadges,
  collapsed,
  onToggleCollapsed,
  clinicLogo,
  clinicName,
  clinicDisplayHost,
  onLogoError,
  showOwnerPortal,
  openingPortal,
  onOpenPortal,
  onLogout,
}: DashboardSidebarProps) {
  const isDefaultLogo = clinicLogo === DEFAULT_CLINIC_LOGO;
  const [inventoryExpanded, setInventoryExpanded] = useState(activeTab === "inventory");

  useEffect(() => {
    if (activeTab === "inventory") {
      setInventoryExpanded(true);
    }
  }, [activeTab]);

  const visibleSubItems = INVENTORY_SUB_ITEMS.filter(
    (sub) => !sub.ownerOnly || showInventoryIntake
  );

  return (
    <aside
      className={`hidden md:flex h-full shrink-0 flex-col bg-white border-r border-hospital-border transition-all duration-200 ease-in-out ${
        collapsed ? "w-20" : "w-64"
      }`}
    >
      {/* Clinic Brand Block (aligned with top bar height) */}
      <div
        className={`h-16 shrink-0 border-b border-hospital-border flex items-center ${
          collapsed ? "justify-center px-2" : "px-4"
        }`}
      >
        <button
          type="button"
          onClick={() => onTabChange("overview")}
          aria-label={`${clinicName} overview`}
          className="flex items-center gap-2.5 min-w-0 text-left rounded-xl cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        >
          <span
            className={`shrink-0 w-9 h-9 rounded-xl flex items-center justify-center overflow-hidden ${
              isDefaultLogo
                ? "bg-brand-600 p-1.5 shadow-2xs"
                : "border border-hospital-border bg-white p-0.5 shadow-2xs"
            }`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={clinicLogo}
              alt={clinicName}
              className="w-full h-full object-contain"
              onError={onLogoError}
            />
          </span>
          {!collapsed && (
            <span className="min-w-0 flex flex-col leading-tight">
              <span
                className="text-sm font-bold text-hospital-textMain truncate"
                title={clinicName}
              >
                {clinicName}
              </span>
              {clinicDisplayHost && (
                <span
                  className="text-[11px] font-medium text-hospital-textMuted truncate"
                  title={clinicDisplayHost}
                >
                  {clinicDisplayHost}
                </span>
              )}
            </span>
          )}
        </button>
      </div>

      {/* Menu Label & Collapse Toggle */}
      <div
        className={`pt-5 pb-2 flex items-center shrink-0 ${
          collapsed ? "justify-center px-2" : "justify-between px-4"
        }`}
      >
        {!collapsed && (
          <span className="text-[11px] font-semibold uppercase tracking-wider text-hospital-textMuted">
            Menu
          </span>
        )}
        <button
          type="button"
          onClick={onToggleCollapsed}
          className="w-7 h-7 inline-flex items-center justify-center rounded-lg border border-hospital-border text-hospital-textMuted hover:text-hospital-textMain hover:bg-slate-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {collapsed ? (
            <PanelLeftOpen className="w-4 h-4" aria-hidden="true" />
          ) : (
            <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Navigation */}
      <nav
        aria-label="Main Navigation"
        className="flex-1 min-h-0 overflow-y-auto px-3 py-1 flex flex-col gap-1"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const isInventory = item.id === "inventory";
          const isActive = activeTab === item.id;
          const badge = navBadges?.[item.id] ?? 0;
          const showSubmenu = isInventory && !collapsed && inventoryExpanded;

          return (
            <div key={item.id} className="shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (isInventory) {
                    if (activeTab === "inventory" && !collapsed) {
                      setInventoryExpanded((prev) => !prev);
                    } else {
                      setInventoryExpanded(true);
                      onTabChange("inventory");
                    }
                  } else {
                    onTabChange(item.id);
                  }
                }}
                title={item.label}
                aria-current={isActive ? "page" : undefined}
                aria-expanded={isInventory && !collapsed ? inventoryExpanded : undefined}
                className={`relative flex items-center rounded-xl text-sm transition-colors text-left w-full shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 cursor-pointer ${
                  collapsed ? "justify-center p-2.5" : "gap-3 px-3 py-2"
                } ${
                  isActive
                    ? "bg-brand-50 text-brand-700 font-semibold"
                    : "text-hospital-textMain font-medium hover:bg-slate-50"
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    isActive ? "text-brand-700" : "text-hospital-textMuted"
                  }`}
                  aria-hidden="true"
                />
                {!collapsed && <span className="flex-1 truncate">{item.label}</span>}
                {!collapsed && isInventory && (
                  inventoryExpanded ? (
                    <ChevronUp className="w-3.5 h-3.5 shrink-0 text-brand-700" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 shrink-0 text-hospital-textSubtle" aria-hidden="true" />
                  )
                )}
                {!collapsed && !isInventory && badge > 0 && (
                  <span className="min-w-[20px] h-5 px-1.5 inline-flex items-center justify-center rounded-full bg-brand-100 text-brand-700 text-[11px] font-semibold tabular-nums">
                    {badge}
                  </span>
                )}
                {!collapsed && !isInventory && isActive && badge === 0 && (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-brand-600 shrink-0"
                    aria-hidden="true"
                  />
                )}
                {collapsed && badge > 0 && (
                  <span
                    className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-brand-500"
                    aria-hidden="true"
                  />
                )}
              </button>

              {showSubmenu && (
                <div
                  role="group"
                  aria-label="Inventory sections"
                  className="ml-5 pl-2.5 mt-1 border-l border-hospital-border flex flex-col gap-0.5"
                >
                  {visibleSubItems.map((sub) => {
                    const SubIcon = sub.icon;
                    const subActive = activeTab === "inventory" && inventorySubTab === sub.id;
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => {
                          onTabChange("inventory");
                          onInventorySubTabChange?.(sub.id);
                        }}
                        aria-current={subActive ? "page" : undefined}
                        className={`flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[13px] transition-colors text-left w-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                          subActive
                            ? "bg-brand-100/80 text-brand-800 font-semibold"
                            : "text-hospital-textMuted font-medium hover:bg-slate-50 hover:text-hospital-textMain"
                        }`}
                      >
                        <SubIcon
                          className={`w-3.5 h-3.5 shrink-0 ${
                            subActive ? "text-brand-700" : "text-hospital-textSubtle"
                          }`}
                          aria-hidden="true"
                        />
                        <span className="flex-1 truncate">{sub.label}</span>
                        {subActive && (
                          <span
                            className="w-1.5 h-1.5 rounded-full bg-brand-700 shrink-0"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      {/* Footer: Owner Portal & Sign Out */}
      <div className="p-3 border-t border-hospital-border space-y-2 shrink-0">
        {showOwnerPortal && (
          <button
            type="button"
            onClick={onOpenPortal}
            disabled={openingPortal}
            title="Owner Portal"
            className={`w-full flex items-center rounded-xl text-sm font-semibold text-brand-700 hover:bg-brand-50 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:opacity-60 ${
              collapsed ? "justify-center p-2.5" : "justify-between px-3 py-2"
            }`}
          >
            <span className="flex items-center gap-3 min-w-0">
              <BarChart3 className="w-4 h-4 shrink-0 text-brand-600" aria-hidden="true" />
              {!collapsed && <span className="truncate">Owner Portal</span>}
            </span>
            {!collapsed && (
              <ExternalLink className="w-3.5 h-3.5 shrink-0 text-brand-600" aria-hidden="true" />
            )}
          </button>
        )}
        <button
          type="button"
          onClick={onLogout}
          title="Sign Out"
          className={`w-full flex items-center rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-sm font-semibold text-rose-700 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 ${
            collapsed ? "justify-center p-2.5" : "gap-3 px-3 py-2"
          }`}
        >
          <LogOut className="w-4 h-4 shrink-0 text-rose-600" aria-hidden="true" />
          {!collapsed && <span>Sign Out</span>}
        </button>
      </div>
    </aside>
  );
}
