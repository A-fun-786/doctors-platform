"use client";

import React from "react";
import {
  Building2,
  CreditCard,
  ExternalLink,
  Globe,
  LayoutDashboard,
  Loader2,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Sparkles,
  X,
} from "lucide-react";
import type { OwnerPortalResponse } from "@/lib/api";
import { SERVICE_MODULES, type PortalTab } from "./portalConfig";

export interface PortalNavItem {
  id: PortalTab;
  label: string;
  icon: typeof LayoutDashboard;
  pendingOnly?: boolean;
}

export const PORTAL_NAV_ITEMS: readonly PortalNavItem[] = [
  { id: "setup", label: "Clinic Setup", icon: Sparkles, pendingOnly: true },
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "billing", label: "Plan & Services", icon: CreditCard },
] as const;

export function ClinicBrandEmblem({
  clinicLogoUrl,
  clinicName,
  sizeClass = "w-9 h-9",
}: {
  clinicLogoUrl?: string | null;
  clinicName: string;
  sizeClass?: string;
}) {
  if (clinicLogoUrl) {
    return (
      <span
        className={`shrink-0 ${sizeClass} rounded-xl border border-hospital-border bg-white p-0.5 shadow-2xs flex items-center justify-center overflow-hidden`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={clinicLogoUrl}
          alt={clinicName}
          className="w-full h-full object-contain"
        />
      </span>
    );
  }

  return (
    <span
      className={`shrink-0 ${sizeClass} rounded-xl bg-brand-600 text-white shadow-2xs flex items-center justify-center`}
    >
      <Building2 className="w-4 h-4" aria-hidden="true" />
    </span>
  );
}

export interface PortalSidebarProps {
  clinicName: string;
  clinicLogoUrl?: string | null;
  workspaceDomain?: string | null;
  status: OwnerPortalResponse["status"];
  activeTab: PortalTab;
  visibleNavItems: readonly PortalNavItem[];
  enabledModulesCount: number;
  isCollapsed: boolean;
  launchingDashboard: boolean;
  onToggleCollapse: () => void;
  onSelectTab: (tab: PortalTab) => void;
  onOpenClinicDashboard: () => void;
  onSignOut: () => void;
}

export function PortalSidebar({
  clinicName,
  clinicLogoUrl,
  workspaceDomain,
  status,
  activeTab,
  visibleNavItems,
  enabledModulesCount,
  isCollapsed,
  launchingDashboard,
  onToggleCollapse,
  onSelectTab,
  onOpenClinicDashboard,
  onSignOut,
}: PortalSidebarProps) {
  return (
    <aside
      className={`hidden md:flex h-full shrink-0 flex-col bg-white border-r border-hospital-border transition-all duration-200 ease-in-out ${
        isCollapsed ? "w-20" : "w-64"
      }`}
    >
      <div
        className={`h-16 shrink-0 border-b border-hospital-border flex items-center ${
          isCollapsed ? "justify-center px-2" : "px-4"
        }`}
      >
        <button
          type="button"
          onClick={() => onSelectTab(status === "pending" ? "setup" : "overview")}
          aria-label={`${clinicName} overview`}
          className="flex items-center gap-2.5 min-w-0 text-left rounded-xl cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        >
          <ClinicBrandEmblem
            clinicLogoUrl={clinicLogoUrl}
            clinicName={clinicName}
          />
          {!isCollapsed && (
            <span className="min-w-0 flex flex-col leading-tight">
              <span
                className="text-sm font-bold text-hospital-textMain truncate"
                title={clinicName}
              >
                {clinicName}
              </span>
              {workspaceDomain && (
                <span
                  className="text-[11px] font-medium text-hospital-textMuted truncate"
                  title={workspaceDomain}
                >
                  {workspaceDomain}
                </span>
              )}
            </span>
          )}
        </button>
      </div>

      <div
        className={`pt-5 pb-2 flex items-center shrink-0 ${
          isCollapsed ? "justify-center px-2" : "justify-between px-4"
        }`}
      >
        {!isCollapsed && (
          <span className="text-[11px] font-semibold uppercase tracking-wider text-hospital-textMuted">
            Workspace
          </span>
        )}
        <button
          type="button"
          onClick={onToggleCollapse}
          className="w-7 h-7 inline-flex items-center justify-center rounded-lg border border-hospital-border text-hospital-textMuted hover:text-hospital-textMain hover:bg-slate-50 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          title={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {isCollapsed ? (
            <PanelLeftOpen className="w-4 h-4" aria-hidden="true" />
          ) : (
            <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
          )}
        </button>
      </div>

      <nav
        aria-label="Owner Portal Navigation"
        className="flex-1 min-h-0 overflow-y-auto px-3 py-1 flex flex-col gap-1"
      >
        {visibleNavItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          const showModuleCount = item.id === "billing" && !isCollapsed;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              title={item.label}
              aria-current={isActive ? "page" : undefined}
              className={`relative flex items-center rounded-xl text-sm transition-colors text-left w-full shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                isCollapsed ? "justify-center p-2.5" : "gap-3 px-3 py-2"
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
              {!isCollapsed && (
                <span className="flex-1 truncate">{item.label}</span>
              )}
              {showModuleCount && (
                <span className="min-w-[20px] h-5 px-1.5 inline-flex items-center justify-center rounded-full bg-brand-100 text-brand-700 text-[11px] font-semibold tabular-nums">
                  {enabledModulesCount}/{SERVICE_MODULES.length}
                </span>
              )}
              {!isCollapsed && !showModuleCount && isActive && (
                <span
                  className="w-1.5 h-1.5 rounded-full bg-brand-600 shrink-0"
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-3 border-t border-hospital-border space-y-2 shrink-0">
        <button
          type="button"
          onClick={onOpenClinicDashboard}
          disabled={status !== "active" || launchingDashboard}
          title="Open clinic dashboard"
          className={`w-full flex items-center rounded-xl text-sm font-semibold text-brand-700 hover:bg-brand-50 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:opacity-50 disabled:cursor-not-allowed ${
            isCollapsed ? "justify-center p-2.5" : "justify-between px-3 py-2"
          }`}
        >
          <span className="flex items-center gap-3 min-w-0">
            {launchingDashboard ? (
              <Loader2 className="w-4 h-4 shrink-0 animate-spin text-brand-600" />
            ) : (
              <LayoutDashboard
                className="w-4 h-4 shrink-0 text-brand-600"
                aria-hidden="true"
              />
            )}
            {!isCollapsed && <span className="truncate">Clinic Dashboard</span>}
          </span>
          {!isCollapsed && (
            <ExternalLink
              className="w-3.5 h-3.5 shrink-0 text-brand-600"
              aria-hidden="true"
            />
          )}
        </button>

        <button
          type="button"
          onClick={onSignOut}
          title="Sign Out"
          className={`w-full flex items-center rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-sm font-semibold text-rose-700 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 ${
            isCollapsed ? "justify-center p-2.5" : "gap-3 px-3 py-2"
          }`}
        >
          <LogOut className="w-4 h-4 shrink-0 text-rose-600" aria-hidden="true" />
          {!isCollapsed && <span>Sign Out</span>}
        </button>
      </div>
    </aside>
  );
}

export interface PortalMobileDrawerProps {
  isOpen: boolean;
  clinicName: string;
  clinicLogoUrl?: string | null;
  ownerName: string;
  workspaceDomain?: string | null;
  status: OwnerPortalResponse["status"];
  activeTab: PortalTab;
  visibleNavItems: readonly PortalNavItem[];
  enabledModulesCount: number;
  launchingDashboard: boolean;
  onClose: () => void;
  onSelectTab: (tab: PortalTab) => void;
  onOpenClinicDashboard: () => void;
  onSignOut: () => void;
}

export function PortalMobileDrawer({
  isOpen,
  clinicName,
  clinicLogoUrl,
  ownerName,
  workspaceDomain,
  status,
  activeTab,
  visibleNavItems,
  enabledModulesCount,
  launchingDashboard,
  onClose,
  onSelectTab,
  onOpenClinicDashboard,
  onSignOut,
}: PortalMobileDrawerProps) {
  if (!isOpen) return null;

  return (
    <div
      className="md:hidden fixed inset-0 z-50 overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="Portal Navigation Menu"
    >
      <div
        className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="fixed inset-y-0 left-0 max-w-xs w-full bg-white shadow-2xl flex flex-col z-10">
        <div className="px-5 py-3.5 border-b border-hospital-border/60 flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-hospital-textSubtle">
            Workspace
          </span>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 -mr-1.5 text-hospital-textMuted hover:text-hospital-textMain hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
            aria-label="Close navigation menu"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="px-5 py-4 border-b border-hospital-border/60 space-y-3">
          <div className="flex items-center gap-3">
            <ClinicBrandEmblem
              clinicLogoUrl={clinicLogoUrl}
              clinicName={clinicName}
              sizeClass="w-11 h-11"
            />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-hospital-textMain truncate">
                {clinicName}
              </p>
              <p className="text-xs text-hospital-textMuted font-medium truncate">
                {ownerName}
              </p>
            </div>
          </div>

          {workspaceDomain && (
            <div className="flex items-center gap-2 px-3 py-2 rounded-xl border border-hospital-border bg-hospital-surface">
              <Globe className="w-4 h-4 text-brand-600 shrink-0" aria-hidden="true" />
              <span className="text-xs font-mono text-hospital-textMain truncate">
                {workspaceDomain}
              </span>
            </div>
          )}
        </div>

        <nav className="p-3 flex-1 overflow-y-auto space-y-1">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectTab(item.id);
                  onClose();
                }}
                aria-current={isActive ? "page" : undefined}
                className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-sm transition-colors text-left w-full cursor-pointer ${
                  isActive
                    ? "bg-brand-50 text-brand-700 font-semibold"
                    : "text-hospital-textMain font-medium hover:bg-slate-50"
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon
                    className={`w-5 h-5 shrink-0 ${
                      isActive ? "text-brand-600" : "text-hospital-textSubtle"
                    }`}
                    aria-hidden="true"
                  />
                  <span>{item.label}</span>
                </span>
                {item.id === "billing" && (
                  <span className="px-2 py-0.5 rounded-full bg-brand-100 text-brand-700 text-[11px] font-semibold tabular-nums">
                    {enabledModulesCount}/{SERVICE_MODULES.length}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-hospital-border/60 space-y-2">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenClinicDashboard();
            }}
            disabled={status !== "active" || launchingDashboard}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold text-brand-800 bg-brand-50 hover:bg-brand-100 rounded-xl border border-brand-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            <LayoutDashboard className="w-4 h-4 text-brand-700" aria-hidden="true" />
            <span>Open clinic dashboard</span>
            <ExternalLink className="w-3.5 h-3.5 text-brand-700" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onSignOut();
            }}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-rose-700 bg-white hover:bg-rose-50 rounded-xl border border-rose-200 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4 text-rose-600" aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export default PortalSidebar;
