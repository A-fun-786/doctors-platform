"use client";

import React from "react";
import {
  BarChart3,
  CreditCard,
  ExternalLink,
  Loader2,
  Lock,
  LogOut,
  Sparkles,
} from "lucide-react";
import BrandLogo from "@/components/brand/BrandLogo";
import Badge from "@/components/ui/Badge";
import type { OwnerPortalResponse } from "@/lib/api";
import type { PortalTab } from "./portalConfig";

export interface PortalHeaderProps {
  clinicName?: string | null;
  status: OwnerPortalResponse["status"];
  launchingDashboard: boolean;
  onOpenClinicDashboard: () => void;
  onSignOut: () => void;
}

export default function PortalHeader({
  clinicName,
  status,
  launchingDashboard,
  onOpenClinicDashboard,
  onSignOut,
}: PortalHeaderProps) {
  return (
    <header className="bg-white/90 backdrop-blur-md border-b border-hospital-border sticky top-0 z-20">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <BrandLogo size="sm" />
          <div className="hidden sm:block h-5 w-px bg-slate-200" />
          <div className="min-w-0 flex items-center gap-2">
            <span className="text-sm font-bold text-hospital-textMain truncate">
              {clinicName || "Owner Portal"}
            </span>
            <Badge
              variant={
                status === "active"
                  ? "default"
                  : status === "suspended"
                    ? "warning"
                    : "outline"
              }
              className="rounded-full font-semibold capitalize shrink-0"
            >
              {status}
            </Badge>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onOpenClinicDashboard}
            disabled={status !== "active" || launchingDashboard}
            className="inline-flex items-center gap-1.5 px-4 h-10 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs sm:text-sm font-semibold shadow-xs transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            {launchingDashboard ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <ExternalLink className="w-4 h-4" />
            )}
            <span>Open clinic dashboard</span>
          </button>
          <button
            type="button"
            onClick={onSignOut}
            title="Log out everywhere"
            className="inline-flex items-center gap-1.5 px-3 h-10 rounded-xl border border-hospital-border bg-white hover:bg-slate-50 text-xs font-semibold text-hospital-textMain transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4 text-hospital-textSubtle" />
            <span className="hidden sm:inline">Sign out</span>
          </button>
        </div>
      </div>
    </header>
  );
}

export interface PortalTabBarProps {
  status: OwnerPortalResponse["status"];
  activeTab: PortalTab;
  onSelectTab: (tab: PortalTab) => void;
}

const PORTAL_TAB_ITEMS: readonly {
  id: PortalTab;
  label: string;
  icon: typeof BarChart3;
  pendingOnly?: boolean;
}[] = [
  { id: "setup", label: "Clinic Setup", icon: Sparkles, pendingOnly: true },
  { id: "overview", label: "Overview", icon: BarChart3 },
  { id: "billing", label: "Plan, Services & Account", icon: CreditCard },
];

export function PortalTabBar({
  status,
  activeTab,
  onSelectTab,
}: PortalTabBarProps) {
  const visibleTabs = PORTAL_TAB_ITEMS.filter(
    (tab) => !tab.pendingOnly || status === "pending"
  );

  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div
        role="tablist"
        aria-label="Owner Portal Sections"
        className="inline-flex flex-wrap gap-1.5 p-1.5 bg-white border border-hospital-border rounded-2xl shadow-2xs self-start"
      >
        {visibleTabs.map((tab) => {
          const Icon = tab.icon;
          const isSelected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => onSelectTab(tab.id)}
              className={`px-4 h-9 rounded-xl text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                isSelected
                  ? "bg-brand-600 text-white shadow-xs"
                  : "text-hospital-textMuted hover:text-hospital-textMain hover:bg-slate-50"
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white border border-hospital-border text-xs text-hospital-textMuted shadow-2xs self-start sm:self-auto">
        <Lock className="w-3.5 h-3.5 text-brand-600 shrink-0" />
        <span className="font-medium">Private Clinic Operations Portal</span>
      </div>
    </div>
  );
}
