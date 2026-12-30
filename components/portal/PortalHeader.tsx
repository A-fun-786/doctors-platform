"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
} from "lucide-react";
import BrandLogo from "@/components/brand/BrandLogo";
import UserAvatar from "@/components/dashboard/UserAvatar";
import Badge from "@/components/ui/Badge";
import type { OwnerPortalResponse } from "@/lib/api";
import {
  PORTAL_NAV_ITEMS,
  PortalMobileDrawer,
  PortalSidebar,
} from "./PortalSidebar";
import { getOwnerInitials, type PortalTab } from "./portalConfig";

export interface PortalHeaderProps {
  clinicName?: string | null;
  clinicLogoUrl?: string | null;
  workspaceDomain?: string | null;
  ownerName?: string | null;
  ownerEmail?: string | null;
  ownerAvatarUrl?: string | null;
  status: OwnerPortalResponse["status"];
  activeTab: PortalTab;
  enabledModulesCount: number;
  launchingDashboard: boolean;
  onSelectTab: (tab: PortalTab) => void;
  onOpenClinicDashboard: () => void;
  onSignOut: () => void;
  children?: React.ReactNode;
}

function resolveStatusBadgeProps(status: OwnerPortalResponse["status"]): {
  variant: "default" | "warning" | "outline";
  label: string;
} {
  if (status === "active") {
    return { variant: "default", label: "Workspace Active" };
  }
  if (status === "suspended") {
    return { variant: "warning", label: "Suspended" };
  }
  return { variant: "outline", label: "Setup Pending" };
}

export default function PortalHeader({
  clinicName,
  clinicLogoUrl,
  workspaceDomain,
  ownerName,
  ownerEmail,
  ownerAvatarUrl,
  status,
  activeTab,
  enabledModulesCount,
  launchingDashboard,
  onSelectTab,
  onOpenClinicDashboard,
  onSignOut,
  children,
}: PortalHeaderProps) {
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);

  const desktopProfileRef = useRef<HTMLDivElement>(null);
  const mobileProfileRef = useRef<HTMLDivElement>(null);

  // Default to compact icon-rail sidebar on Tablet Portrait (768px-1023px), matching DashboardShell
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.innerWidth >= 768 && window.innerWidth < 1024) {
      setIsSidebarCollapsed(true);
    }
  }, []);

  useEffect(() => {
    if (!isProfileMenuOpen && !isMobileMenuOpen) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (!isProfileMenuOpen) return;
      const target = e.target as Node;
      const outsideDesktop =
        !desktopProfileRef.current || !desktopProfileRef.current.contains(target);
      const outsideMobile =
        !mobileProfileRef.current || !mobileProfileRef.current.contains(target);
      if (outsideDesktop && outsideMobile) {
        setIsProfileMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsProfileMenuOpen(false);
        setIsMobileMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isProfileMenuOpen, isMobileMenuOpen]);

  const resolvedClinicName = clinicName?.trim() || "Owner Portal";
  const resolvedOwnerName = ownerName?.trim() || "Clinic Admin";
  const initials = getOwnerInitials(resolvedOwnerName);
  const statusBadge = resolveStatusBadgeProps(status);
  const visibleNavItems = PORTAL_NAV_ITEMS.filter(
    (item) => !item.pendingOnly || status === "pending"
  );
  const activeTabLabel =
    visibleNavItems.find((item) => item.id === activeTab)?.label ||
    resolvedClinicName;

  const renderProfileDropdown = (widthClass: string) => (
    <div
      role="menu"
      aria-label="Owner profile menu"
      className={`absolute right-0 bg-white/95 backdrop-blur-xl rounded-2xl shadow-xl border border-hospital-border p-2 z-50 space-y-1.5 ${widthClass}`}
    >
      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-100">
        <BrandLogo size="sm" />
        <Badge
          variant={statusBadge.variant}
          className="rounded-full font-semibold shrink-0"
        >
          {statusBadge.label}
        </Badge>
      </div>

      <button
        type="button"
        onClick={() => {
          setIsProfileMenuOpen(false);
          onSelectTab("billing");
        }}
        className="w-full p-2.5 bg-slate-50/90 hover:bg-brand-50/80 rounded-xl border border-slate-100 hover:border-brand-200/80 text-left transition-all group cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="relative shrink-0">
              <UserAvatar
                src={ownerAvatarUrl}
                alt={resolvedOwnerName}
                initials={initials}
                sizeClass="w-10 h-10"
                textSizeClass="text-sm"
                className="border border-hospital-border"
              />
              <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-brand-500 ring-2 ring-white" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-hospital-textMain group-hover:text-brand-700 truncate">
                {resolvedOwnerName}
              </p>
              <p className="text-[11px] text-hospital-textMuted font-medium truncate">
                Clinic Admin • {resolvedClinicName}
              </p>
              {ownerEmail && (
                <p className="text-[10px] text-hospital-textSubtle truncate">
                  {ownerEmail}
                </p>
              )}
            </div>
          </div>
          <ChevronRight
            className="w-4 h-4 text-hospital-textSubtle group-hover:text-brand-600 shrink-0"
            aria-hidden="true"
          />
        </div>
      </button>

      <div className="border-t border-slate-100 my-1" />

      <button
        type="button"
        onClick={() => {
          setIsProfileMenuOpen(false);
          onOpenClinicDashboard();
        }}
        disabled={status !== "active" || launchingDashboard}
        className="w-full flex items-center justify-between p-2 rounded-xl text-left transition-all group cursor-pointer hover:bg-brand-50 border border-slate-100 hover:border-brand-200/80 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-brand-50 text-brand-700 flex items-center justify-center shrink-0">
            {launchingDashboard ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <LayoutDashboard className="w-4 h-4" />
            )}
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-hospital-textMain">
              Open clinic dashboard
            </p>
            <p className="text-[10px] text-hospital-textMuted truncate">
              {workspaceDomain || "Appointments, staff & inventory"}
            </p>
          </div>
        </div>
        <ExternalLink className="w-3.5 h-3.5 text-hospital-textSubtle group-hover:text-brand-700 shrink-0 ml-1.5" />
      </button>

      <button
        type="button"
        onClick={() => {
          setIsProfileMenuOpen(false);
          onSignOut();
        }}
        className="w-full flex items-center justify-between p-2 rounded-xl text-left transition-all group cursor-pointer hover:bg-rose-50 border border-slate-100 hover:border-rose-200/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center shrink-0 group-hover:bg-rose-600 group-hover:text-white transition-colors">
            <LogOut className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-rose-700 group-hover:text-rose-800">
              Log out everywhere
            </p>
            <p className="text-[10px] text-rose-500/80 truncate">
              Sign out of all portals
            </p>
          </div>
        </div>
        <ChevronRight className="w-4 h-4 text-rose-300 group-hover:text-rose-600 shrink-0 ml-1.5" />
      </button>
    </div>
  );

  return (
    <div className="h-screen w-full bg-hospital-surface flex text-hospital-textMain selection:bg-brand-100 selection:text-brand-900 overflow-hidden overscroll-none">
      <PortalSidebar
        clinicName={resolvedClinicName}
        clinicLogoUrl={clinicLogoUrl}
        workspaceDomain={workspaceDomain}
        status={status}
        activeTab={activeTab}
        visibleNavItems={visibleNavItems}
        enabledModulesCount={enabledModulesCount}
        isCollapsed={isSidebarCollapsed}
        launchingDashboard={launchingDashboard}
        onToggleCollapse={() => setIsSidebarCollapsed((prev) => !prev)}
        onSelectTab={onSelectTab}
        onOpenClinicDashboard={onOpenClinicDashboard}
        onSignOut={onSignOut}
      />

      <div className="flex-1 min-w-0 h-full flex flex-col">
        {/* Mobile Top Bar (< md) */}
        <header className="md:hidden fixed top-0 left-0 right-0 z-40 w-full bg-white/95 backdrop-blur-md border-b border-hospital-border shadow-2xs">
          <div className="px-4 h-14 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <button
                type="button"
                onClick={() => setIsMobileMenuOpen(true)}
                className="w-9 h-9 inline-flex items-center justify-center text-hospital-textMain hover:text-brand-600 bg-white hover:bg-slate-50 border border-hospital-border rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 shrink-0 cursor-pointer"
                aria-label="Open navigation menu"
                aria-expanded={isMobileMenuOpen}
              >
                <Menu className="w-4 h-4" aria-hidden="true" />
              </button>
              <span
                className="font-bold tracking-tight text-hospital-textMain text-base truncate"
                title={activeTabLabel}
              >
                {activeTabLabel}
              </span>
            </div>

            <div className="relative shrink-0" ref={mobileProfileRef}>
              <button
                type="button"
                onClick={() => setIsProfileMenuOpen((prev) => !prev)}
                aria-expanded={isProfileMenuOpen}
                aria-haspopup="true"
                aria-label="Owner profile and clinic session menu"
                className={`flex items-center p-1 rounded-full transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 shadow-2xs cursor-pointer ${
                  isProfileMenuOpen
                    ? "bg-white border-2 border-brand-500 ring-2 ring-brand-500/20"
                    : "bg-white border border-hospital-border"
                }`}
              >
                <div className="relative shrink-0">
                  <UserAvatar
                    src={ownerAvatarUrl}
                    alt={resolvedOwnerName}
                    initials={initials}
                    sizeClass="w-8 h-8"
                    textSizeClass="text-xs"
                    className="border-2 border-white ring-1 ring-hospital-border"
                  />
                  <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-brand-500 ring-2 ring-white" />
                </div>
              </button>
              {isProfileMenuOpen && renderProfileDropdown("mt-2 w-[264px]")}
            </div>
          </div>
        </header>

        {/* Desktop & Tablet Frosted Top Header (>= md) */}
        <header className="hidden md:block shrink-0 z-40 w-full bg-white/80 backdrop-blur-md border-b border-hospital-border">
          <div className="w-full px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5 min-w-0">
              {status !== "pending" && (
                <Badge
                  variant={statusBadge.variant}
                  className="rounded-full font-semibold shrink-0"
                >
                  {statusBadge.label}
                </Badge>
              )}
            </div>

            <div className="relative shrink-0" ref={desktopProfileRef}>
              <button
                type="button"
                onClick={() => setIsProfileMenuOpen((prev) => !prev)}
                aria-expanded={isProfileMenuOpen}
                aria-haspopup="true"
                aria-label="Owner profile and clinic session menu"
                className={`flex items-center gap-2.5 p-1 pr-3 rounded-full transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 shadow-2xs group cursor-pointer ${
                  isProfileMenuOpen
                    ? "bg-white border border-brand-500 ring-2 ring-brand-500/20"
                    : "bg-white hover:bg-slate-50 border border-hospital-border"
                }`}
              >
                <div className="relative shrink-0">
                  <UserAvatar
                    src={ownerAvatarUrl}
                    alt={resolvedOwnerName}
                    initials={initials}
                    sizeClass="w-8 h-8"
                    textSizeClass="text-xs"
                    className="border border-brand-200"
                  />
                  <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-brand-500 ring-2 ring-white" />
                </div>

                <div className="text-left hidden sm:block min-w-0">
                  <p
                    className="text-xs font-bold text-hospital-textMain leading-tight truncate max-w-[160px] lg:max-w-[200px]"
                    title={resolvedOwnerName}
                  >
                    {resolvedOwnerName}
                  </p>
                  <p className="text-[10px] text-hospital-textMuted font-medium leading-tight truncate">
                    Clinic Admin
                  </p>
                </div>

                <ChevronDown
                  className={`w-3.5 h-3.5 text-hospital-textSubtle transition-transform ${
                    isProfileMenuOpen ? "rotate-180 text-brand-600" : ""
                  }`}
                />
              </button>
              {isProfileMenuOpen && renderProfileDropdown("mt-2.5 w-[268px]")}
            </div>
          </div>
        </header>

        <PortalMobileDrawer
          isOpen={isMobileMenuOpen}
          clinicName={resolvedClinicName}
          clinicLogoUrl={clinicLogoUrl}
          ownerName={resolvedOwnerName}
          workspaceDomain={workspaceDomain}
          status={status}
          activeTab={activeTab}
          visibleNavItems={visibleNavItems}
          enabledModulesCount={enabledModulesCount}
          launchingDashboard={launchingDashboard}
          onClose={() => setIsMobileMenuOpen(false)}
          onSelectTab={onSelectTab}
          onOpenClinicDashboard={onOpenClinicDashboard}
          onSignOut={onSignOut}
        />

        {/* Main Scrollable Viewport (matches DashboardShell) */}
        <div className="w-full flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
          <main className="flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain auto-hide-scrollbar px-3 sm:px-6 lg:px-8 pt-[72px] md:pt-6 pb-8">
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}
