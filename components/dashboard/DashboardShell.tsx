"use client";

import React, { useState, useEffect, useRef } from "react";
import {
  LayoutDashboard,
  Calendar,
  Smartphone,
  LogOut,
  Menu,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Activity,
  Users,
  Settings,
  BarChart3,
  ExternalLink,
  Package,
  History,
  Building2,
  Clock,
  IndianRupee,
  LayoutGrid,
  Bell,
} from "lucide-react";
import {
  DoctorMeResponse,
  DoctorProfileResponse,
  DEFAULT_CLINIC_LOGO,
  buildApexDomainUrl,
  createAuthHandoff,
  hasInventoryAccess,
} from "@/lib/api";
import BrandLogo from "@/components/brand/BrandLogo";
import UserAvatar from "./UserAvatar";
import { useBackOverlay } from "@/hooks/useBackOverlay";
import { resolveProfileIdentity } from "./profileIdentity";
import type { InventoryV2SectionId } from "./inventory-v2/types";
import type { ClinicModuleSectionId } from "./clinic-module/clinicModuleTypes";

export type DashboardTabId =
  | "overview"
  | "appointment"
  | "inventory"
  | "staff"
  | "settings"
  | "profile"
  | "android";

export type InventorySubSectionId = InventoryV2SectionId;

interface SubNavItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const INVENTORY_SUB_ITEMS: SubNavItem[] = [
  { id: "items", label: "My stock", icon: Package },
  { id: "history", label: "Past entries", icon: History },
];

const SETTINGS_SUB_ITEMS: SubNavItem[] = [
  { id: "clinic", label: "Clinic details", icon: Building2 },
  { id: "schedules", label: "Schedules", icon: Clock },
  { id: "fees", label: "Fees & billing", icon: IndianRupee },
  { id: "modules", label: "Modules", icon: LayoutGrid },
  { id: "notifications", label: "Notifications", icon: Bell },
];

interface CollapsibleNavGroupProps {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  items: SubNavItem[];
  isActive: boolean;
  isExpanded: boolean;
  activeSubId: string;
  variant: "desktop" | "mobile";
  onSelectParent: () => void;
  onToggleExpand: () => void;
  onSelectSub: (subId: string) => void;
}

function CollapsibleNavGroup({
  label,
  icon: Icon,
  items,
  isActive,
  isExpanded,
  activeSubId,
  variant,
  onSelectParent,
  onToggleExpand,
  onSelectSub,
}: CollapsibleNavGroupProps) {
  const isMobile = variant === "mobile";
  return (
    <div className={isMobile ? "space-y-0.5" : "flex flex-col gap-0.5"}>
      <div
        className={`flex items-center rounded-xl transition-all shrink-0 ${
          isActive
            ? "bg-brand-50/70 text-brand-800"
            : isMobile
            ? "text-slate-700 hover:bg-slate-50 hover:text-slate-900"
            : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
        }`}
      >
        <button
          type="button"
          onClick={onSelectParent}
          title={label}
          aria-current={isActive ? "page" : undefined}
          className={`flex-1 min-w-0 flex items-center gap-3 px-3.5 text-sm text-left rounded-l-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
            isMobile ? "py-3" : "py-2.5"
          } ${isActive ? "font-bold" : "font-medium"}`}
        >
          <Icon
            className={`${isMobile ? "w-5 h-5" : "w-4 h-4"} shrink-0 ${
              isActive ? "text-brand-600" : "text-slate-400"
            }`}
            aria-hidden="true"
          />
          <span className="truncate">{label}</span>
        </button>
        <button
          type="button"
          onClick={onToggleExpand}
          aria-label={isExpanded ? `Collapse ${label} submenu` : `Expand ${label} submenu`}
          aria-expanded={isExpanded}
          className={`${
            isMobile ? "p-2.5" : "p-1.5"
          } mr-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100/80 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500`}
        >
          {isExpanded ? (
            <ChevronUp className={isMobile ? "w-4 h-4" : "w-3.5 h-3.5"} aria-hidden="true" />
          ) : (
            <ChevronDown className={isMobile ? "w-4 h-4" : "w-3.5 h-3.5"} aria-hidden="true" />
          )}
        </button>
      </div>

      {isExpanded && (
        <div
          className={`${
            isMobile ? "ml-6 space-y-0.5" : "ml-5 flex flex-col gap-0.5"
          } pl-3 border-l border-slate-200 py-0.5`}
        >
          {items.map((sub) => {
            const SubIcon = sub.icon;
            const isSubActive = isActive && activeSubId === sub.id;
            return (
              <button
                key={sub.id}
                type="button"
                onClick={() => onSelectSub(sub.id)}
                aria-current={isSubActive ? "page" : undefined}
                className={`flex items-center gap-2.5 px-3 rounded-xl transition-all text-left w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                  isMobile ? "py-2.5 text-sm" : "py-2 text-[13px]"
                } ${
                  isSubActive
                    ? "bg-brand-50 text-brand-800 font-bold"
                    : "text-slate-600 font-medium hover:text-slate-900 hover:bg-slate-50"
                }`}
              >
                <SubIcon
                  className={`${isMobile ? "w-4 h-4" : "w-3.5 h-3.5"} shrink-0 ${
                    isSubActive ? "text-brand-600" : "text-slate-400"
                  }`}
                  aria-hidden="true"
                />
                <span className="truncate">{sub.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function buildDashboardNavItems(
  doctor: Pick<
    DoctorMeResponse,
    "user_type" | "can_manage_staff" | "can_manage_inventory" | "scope"
  >,
  enableAndroidBuild = false
): {
  desktopNavItems: {
    id: DashboardTabId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[];
  navItems: {
    id: DashboardTabId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[];
} {
  const isStaff = doctor.user_type === "staff";
  const canManageStaff = doctor.can_manage_staff !== false;
  const canManageInventory = hasInventoryAccess(doctor);

  // Desktop sidebar navigation: Android App is excluded
  const desktopNavItems: {
    id: DashboardTabId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    { id: "overview", label: "Overview", icon: LayoutDashboard },
    { id: "appointment", label: "Appointments", icon: Calendar },
  ];

  if (canManageInventory) {
    desktopNavItems.push({
      id: "inventory",
      label: "Pharmacy & Inventory",
      icon: Package,
    });
  }

  if (canManageStaff) {
    desktopNavItems.push({ id: "staff", label: "Manage Staff", icon: Users });
  }

  if (!isStaff) {
    desktopNavItems.push({ id: "settings", label: "Clinic Settings", icon: Settings });
  }

  // Mobile navigation: Preserves Android App if enabled
  const navItems: {
    id: DashboardTabId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [...desktopNavItems];

  if (enableAndroidBuild && !isStaff) {
    navItems.push({ id: "android", label: "Android App", icon: Smartphone });
  }

  return { desktopNavItems, navItems };
}

interface DashboardShellProps {
  doctor: DoctorMeResponse;
  profile: DoctorProfileResponse | null;
  activeTab: DashboardTabId;
  onTabChange: (tab: DashboardTabId) => void;
  activeInventorySection?: InventorySubSectionId;
  onInventorySectionChange?: (section: InventorySubSectionId) => void;
  activeSettingsSection?: ClinicModuleSectionId;
  onSettingsSectionChange?: (section: ClinicModuleSectionId) => void;
  onLogout: () => void;
  onOpenDiagnostics?: () => void;
  enableAndroidBuild: boolean;
  children: React.ReactNode;
}

function handleClinicLogoError(e: React.SyntheticEvent<HTMLImageElement>) {
  const target = e.currentTarget;
  target.onerror = null;
  if (target.getAttribute("src") !== DEFAULT_CLINIC_LOGO) {
    target.src = DEFAULT_CLINIC_LOGO;
  }
}

interface ProfileDropdownMenuProps {
  clinicLogo: string;
  clinicName: string;
  formattedDoctorName: string;
  designation: string;
  secondaryIdentifier: string;
  avatarUrl?: string | null;
  initials: string;
  isStaff?: boolean;
  onNavigateProfile: () => void;
  onOpenPortal?: () => void;
  onLogout: () => void;
  className?: string;
}

function ProfileDropdownMenu({
  clinicLogo,
  clinicName,
  formattedDoctorName,
  designation,
  secondaryIdentifier,
  avatarUrl,
  initials,
  isStaff = false,
  onNavigateProfile,
  onOpenPortal,
  onLogout,
  className = "w-[268px] mt-2.5",
}: ProfileDropdownMenuProps) {
  return (
    <div
      className={`absolute right-0 bg-white/95 backdrop-blur-xl rounded-2xl shadow-xl border border-slate-200 p-2 z-50 animate-in fade-in zoom-in-95 duration-150 origin-top-right space-y-1.5 ${className}`}
    >
      {/* 1. Active Clinic Context Header */}
      <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50/70 border border-slate-100">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={clinicLogo}
          alt={clinicName}
          className="w-5 h-5 rounded-md border border-slate-200 object-contain bg-white p-0.5 shrink-0"
          onError={handleClinicLogoError}
        />
        <span
          className="text-[11px] font-semibold text-slate-600 truncate"
          title={clinicName}
        >
          {clinicName}
        </span>
      </div>

      {/* 2. Clickable Personal Profile Identity Card (navigates to Profile) */}
      <button
        type="button"
        onClick={onNavigateProfile}
        aria-label={isStaff ? "Open My Profile" : "Open Admin Profile and clinic settings"}
        title={isStaff ? "View My Profile" : "View & edit Admin Profile"}
        className="w-full p-2.5 bg-slate-50/90 hover:bg-brand-50/80 rounded-xl border border-slate-100 hover:border-brand-200/80 text-left transition-all duration-150 group cursor-pointer shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="relative shrink-0">
              <UserAvatar
                src={avatarUrl}
                alt={formattedDoctorName}
                initials={initials}
                sizeClass="w-10 h-10"
                textSizeClass="text-sm"
                className="border border-slate-200 group-hover:border-brand-300 shadow-2xs transition-colors"
              />
              <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white" />
            </div>
            <div className="min-w-0 flex-1">
              <div
                className="text-xs font-bold text-slate-900 group-hover:text-brand-700 truncate transition-colors"
                title={formattedDoctorName}
              >
                {formattedDoctorName}
              </div>
              <div
                className="text-[11px] text-slate-600 font-medium truncate"
                title={designation}
              >
                {designation}
              </div>
              {secondaryIdentifier && (
                <div
                  className="text-[10px] text-slate-400 truncate"
                  title={secondaryIdentifier}
                >
                  {secondaryIdentifier}
                </div>
              )}
            </div>
          </div>
          <ChevronRight
            className="w-4 h-4 text-slate-400 group-hover:text-brand-600 group-hover:translate-x-0.5 transition-all shrink-0"
            aria-hidden="true"
          />
        </div>
      </button>

      <div className="border-t border-slate-100 my-1" />

      {!isStaff && onOpenPortal && (
        <button
          type="button"
          onClick={onOpenPortal}
          className="w-full flex items-center justify-between p-2 rounded-xl text-left transition-all duration-150 group cursor-pointer hover:bg-brand-50 border border-slate-100 hover:border-brand-200/80 shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-brand-50 text-brand-700 flex items-center justify-center shrink-0">
              <BarChart3 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-900">Owner Portal</div>
              <div className="text-[10px] text-slate-500 truncate">
                Plan, analytics &amp; billing
              </div>
            </div>
          </div>
          <ExternalLink className="w-3.5 h-3.5 text-slate-400 group-hover:text-brand-700 shrink-0 ml-1.5" />
        </button>
      )}

      {/* 3. Sign Out Action Button */}
      <button
        type="button"
        onClick={onLogout}
        className="w-full flex items-center justify-between p-2 rounded-xl text-left transition-all duration-150 group cursor-pointer hover:bg-rose-50 border border-slate-100 hover:border-rose-200/80 shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center shrink-0 group-hover:bg-rose-600 group-hover:text-white transition-colors shadow-2xs">
            <LogOut className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-bold text-rose-700 group-hover:text-rose-800 transition-colors">
              {isStaff ? "Sign Out" : "Log out everywhere"}
            </div>
            <div className="text-[10px] text-rose-500/80 truncate">
              {isStaff ? "End your session" : "Sign out of all portals"}
            </div>
          </div>
        </div>
        <ChevronRight className="w-4 h-4 text-rose-300 group-hover:text-rose-600 group-hover:translate-x-0.5 transition-all shrink-0 ml-1.5" />
      </button>
    </div>
  );
}

export default function DashboardShell({
  doctor,
  profile,
  activeTab,
  onTabChange,
  activeInventorySection = "items",
  onInventorySectionChange,
  activeSettingsSection = "clinic",
  onSettingsSectionChange,
  onLogout,
  onOpenDiagnostics,
  enableAndroidBuild,
  children,
}: DashboardShellProps) {
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  useBackOverlay(isMobileMenuOpen, () => setIsMobileMenuOpen(false));
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isInventoryExpanded, setIsInventoryExpanded] = useState(
    activeTab === "inventory"
  );
  const [isSettingsExpanded, setIsSettingsExpanded] = useState(
    activeTab === "settings"
  );
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
  const [openingPortal, setOpeningPortal] = useState(false);

  useEffect(() => {
    if (activeTab === "inventory") {
      setIsInventoryExpanded(true);
    }
    if (activeTab === "settings") {
      setIsSettingsExpanded(true);
    }
  }, [activeTab]);

  const handleOpenOwnerPortal = async () => {
    if (isStaff || openingPortal) return;
    setOpeningPortal(true);
    try {
      const res = await createAuthHandoff("owner_portal");
      const targetUrl = res.redirect_url.includes("#code=")
        ? res.redirect_url
        : `${res.redirect_url}#code=${encodeURIComponent(res.code)}`;
      window.location.assign(targetUrl);
    } catch {
      window.location.assign(buildApexDomainUrl("/portal"));
    } finally {
      setOpeningPortal(false);
    }
  };
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const mobileProfileMenuRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const scrollTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Reveal scrollbar on scroll, auto-hide when idle
  const handleMainScroll = () => {
    if (mainRef.current && !mainRef.current.classList.contains("is-scrolling")) {
      mainRef.current.classList.add("is-scrolling");
    }
    if (scrollTimeoutRef.current) {
      clearTimeout(scrollTimeoutRef.current);
    }
    scrollTimeoutRef.current = setTimeout(() => {
      if (mainRef.current) {
        mainRef.current.classList.remove("is-scrolling");
      }
    }, 900);
  };

  useEffect(() => {
    return () => {
      if (scrollTimeoutRef.current) {
        clearTimeout(scrollTimeoutRef.current);
      }
    };
  }, []);

  // Close profile dropdown on click outside or Escape key
  useEffect(() => {
    if (!isProfileMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      const isOutsideDesktop = !profileMenuRef.current || !profileMenuRef.current.contains(target);
      const isOutsideMobile = !mobileProfileMenuRef.current || !mobileProfileMenuRef.current.contains(target);

      if (isOutsideDesktop && isOutsideMobile) {
        setIsProfileMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsProfileMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isProfileMenuOpen]);

  const isStaff = doctor.user_type === "staff";
  const isMobileCustomHeaderTab = activeTab === "staff";
  const { desktopNavItems, navItems } = buildDashboardNavItems(doctor, enableAndroidBuild);

  const {
    clinicLogo,
    clinicName,
    displayName: formattedDoctorName,
    designation,
    initials,
    avatarUrl,
    secondaryIdentifier,
  } = resolveProfileIdentity(doctor, profile);

  // Close mobile drawer on Escape key
  useEffect(() => {
    if (!isMobileMenuOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsMobileMenuOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isMobileMenuOpen]);

  // Trap body scroll when mobile drawer is open
  useEffect(() => {
    if (isMobileMenuOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [isMobileMenuOpen]);

  const handleTabSelect = (tab: DashboardTabId) => {
    onTabChange(tab);
    setIsMobileMenuOpen(false);
  };

  return (
    <div className="h-screen w-full bg-slate-50 flex flex-col text-slate-900 selection:bg-brand-100 selection:text-brand-900 overflow-hidden overscroll-none">
      {/* =========================================================================
          MOBILE TOP BAR (< md)
          Fixed full-width header with backdrop blur
          ========================================================================= */}
      <header className="md:hidden fixed top-0 left-0 right-0 z-40 w-full bg-white/80 backdrop-blur-md border-b border-slate-200/80 shadow-2xs">
        <div className="px-4 h-14 flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            {isMobileCustomHeaderTab ? (
              <>
                <button
                  type="button"
                  onClick={() => onTabChange("overview")}
                  className="p-1.5 -ml-1.5 text-slate-700 hover:text-brand-600 hover:bg-slate-100 rounded-xl transition-colors"
                  aria-label="Back to overview"
                >
                  <ChevronRight className="w-5 h-5 rotate-180" aria-hidden="true" />
                </button>
                <h1 className="text-lg font-bold text-slate-900 truncate">
                  Manage Staff
                </h1>
              </>
            ) : (
              <>
                {/* Hamburger Menu Toggle Button */}
                <button
                  type="button"
                  onClick={() => setIsMobileMenuOpen(true)}
                  className="p-1.5 -ml-1.5 text-slate-700 hover:text-brand-600 hover:bg-slate-100 rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                  aria-label="Open navigation menu"
                  aria-expanded={isMobileMenuOpen}
                >
                  <Menu className="w-5 h-5" aria-hidden="true" />
                </button>
                <BrandLogo size="sm" />
              </>
            )}
          </div>

          {/* Mobile Profile Avatar Trigger & Dropdown */}
          <div className="relative" ref={mobileProfileMenuRef}>
            <button
              type="button"
              onClick={() => setIsProfileMenuOpen((prev) => !prev)}
              className={`flex items-center gap-1.5 p-1 pr-2 rounded-full transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 shadow-2xs cursor-pointer ${
                isProfileMenuOpen
                  ? "bg-white border-2 border-brand-500 ring-2 ring-brand-500/20"
                  : "bg-white/95 hover:bg-white border border-slate-300 hover:border-slate-400"
              }`}
              aria-expanded={isProfileMenuOpen}
              aria-haspopup="true"
              aria-label="Personal profile and clinic session menu"
            >
              <div className="relative shrink-0">
                <UserAvatar
                  src={avatarUrl}
                  alt={formattedDoctorName}
                  initials={initials}
                  sizeClass="w-8 h-8"
                  textSizeClass="text-xs"
                  className="border-2 border-white ring-2 ring-slate-300 shadow-xs"
                />
                <span className="absolute bottom-0 right-0 w-2 h-2 rounded-full bg-emerald-500 ring-1.5 ring-white" />
              </div>
              <ChevronDown
                className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-200 ${
                  isProfileMenuOpen ? "rotate-180 text-brand-600" : ""
                }`}
              />
            </button>

            {/* Mobile Dropdown Popover */}
            {isProfileMenuOpen && (
              <ProfileDropdownMenu
                clinicLogo={clinicLogo}
                clinicName={clinicName}
                formattedDoctorName={formattedDoctorName}
                designation={designation}
                secondaryIdentifier={secondaryIdentifier}
                avatarUrl={avatarUrl}
                initials={initials}
                isStaff={isStaff}
                onNavigateProfile={() => {
                  setIsProfileMenuOpen(false);
                  onTabChange("profile");
                }}
                onOpenPortal={() => {
                  setIsProfileMenuOpen(false);
                  void handleOpenOwnerPortal();
                }}
                onLogout={() => {
                  setIsProfileMenuOpen(false);
                  onLogout();
                }}
                className="mt-2 w-[264px]"
              />
            )}
          </div>
        </div>
      </header>

      {/* =========================================================================
          DESKTOP TOP BAR (>= md)
          Fixed full-width header with backdrop blur
          ========================================================================= */}
      <header className="hidden md:block fixed top-0 left-0 right-0 z-40 w-full bg-white/80 backdrop-blur-md border-b border-slate-200/80 shadow-2xs">
        <div className="w-full px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <BrandLogo size="sm" />
          </div>

          {/* Profile Avatar Pill & Dropdown Popover */}
          <div className="relative" ref={profileMenuRef}>
            <button
              type="button"
              onClick={() => setIsProfileMenuOpen((prev) => !prev)}
              className={`flex items-center gap-3 p-1.5 pr-3.5 rounded-full transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 shadow-xs group cursor-pointer ${
                isProfileMenuOpen
                  ? "bg-white border-2 border-brand-500 ring-2 ring-brand-500/20"
                  : "bg-white/95 hover:bg-white border border-slate-300 hover:border-slate-400"
              }`}
              aria-expanded={isProfileMenuOpen}
              aria-haspopup="true"
              aria-label="Personal profile and clinic session menu"
            >
              {/* Personal Avatar with Active Status Dot */}
              <div className="relative shrink-0">
                <UserAvatar
                  src={avatarUrl}
                  alt={formattedDoctorName}
                  initials={initials}
                  sizeClass="w-8 h-8"
                  textSizeClass="text-xs"
                  className="border-2 border-white ring-2 ring-slate-300 group-hover:ring-brand-500 shadow-xs transition-all"
                />
                <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white" />
              </div>

              {/* Personal Name & Designation Text */}
              <div className="text-left hidden sm:block min-w-0">
                <p
                  className="text-xs font-bold text-slate-900 leading-tight truncate max-w-[150px] lg:max-w-[200px]"
                  title={formattedDoctorName}
                >
                  {formattedDoctorName}
                </p>
                <p
                  className="text-[10px] text-slate-500 font-medium leading-tight truncate max-w-[150px] lg:max-w-[200px]"
                  title={designation}
                >
                  {designation}
                </p>
              </div>

              {/* Caret Chevron */}
              <ChevronDown
                className={`w-3.5 h-3.5 text-slate-400 group-hover:text-slate-600 transition-transform duration-200 ${
                  isProfileMenuOpen ? "rotate-180 text-brand-600" : ""
                }`}
              />
            </button>

            {/* Profile Dropdown Popover Menu */}
            {isProfileMenuOpen && (
              <ProfileDropdownMenu
                clinicLogo={clinicLogo}
                clinicName={clinicName}
                formattedDoctorName={formattedDoctorName}
                designation={designation}
                secondaryIdentifier={secondaryIdentifier}
                avatarUrl={avatarUrl}
                initials={initials}
                isStaff={isStaff}
                onNavigateProfile={() => {
                  setIsProfileMenuOpen(false);
                  onTabChange("profile");
                }}
                onOpenPortal={() => {
                  setIsProfileMenuOpen(false);
                  void handleOpenOwnerPortal();
                }}
                onLogout={() => {
                  setIsProfileMenuOpen(false);
                  onLogout();
                }}
                className="mt-2.5 w-[268px]"
              />
            )}
          </div>
        </div>
      </header>

      {/* =========================================================================
          MOBILE HAMBURGER SLIDE-OUT DRAWER (< md)
          Accessible, smooth slide-out drawer with backdrop
          ========================================================================= */}
      {isMobileMenuOpen && (
        <div
          className="md:hidden fixed inset-0 z-50 overflow-hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation Menu"
        >
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs transition-opacity animate-in fade-in duration-200"
            onClick={() => setIsMobileMenuOpen(false)}
            aria-hidden="true"
          />

          {/* Drawer Body */}
          <div className="fixed inset-y-0 left-0 max-w-xs w-full bg-white shadow-2xl flex flex-col z-10 animate-in slide-in-from-left duration-250 ease-out">
            {/* Drawer Header */}
            <div className="p-4 border-b border-slate-100 flex items-center justify-between">
              <BrandLogo size="sm" />
              <button
                type="button"
                onClick={() => setIsMobileMenuOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                aria-label="Close navigation menu"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            {/* Clickable Clinic & Doctor Info Card (navigates to Profile) */}
            <button
              type="button"
              onClick={() => handleTabSelect("profile")}
              aria-label={isStaff ? "Open My Profile" : "Open Admin Profile and clinic settings"}
              title={isStaff ? "View My Profile" : "View & edit Admin Profile"}
              className="w-full p-4 bg-slate-50/70 hover:bg-brand-50/70 border-b border-slate-100 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={clinicLogo}
                  alt={clinicName}
                  className="w-10 h-10 rounded-full border-2 border-brand-200 object-contain bg-white p-0.5 shrink-0"
                  onError={handleClinicLogoError}
                />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-slate-900 group-hover:text-brand-700 truncate transition-colors" title={clinicName}>
                    {clinicName}
                  </p>
                  <p className="text-xs text-slate-600 font-medium truncate">
                    {formattedDoctorName}
                  </p>
                  {secondaryIdentifier && (
                    <p className="text-[11px] text-slate-400 truncate">
                      {secondaryIdentifier}
                    </p>
                  )}
                </div>
              </div>
              <ChevronRight
                className="w-4 h-4 text-slate-400 group-hover:text-brand-600 group-hover:translate-x-0.5 transition-all shrink-0"
                aria-hidden="true"
              />
            </button>

            {/* Drawer Navigation Links */}
            <nav className="p-3 flex-1 overflow-y-auto space-y-1 custom-scrollbar">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;

                if (item.id === "inventory") {
                  return (
                    <CollapsibleNavGroup
                      key={item.id}
                      label={item.label}
                      icon={Icon}
                      items={INVENTORY_SUB_ITEMS}
                      isActive={isActive}
                      isExpanded={isInventoryExpanded}
                      activeSubId={activeInventorySection}
                      variant="mobile"
                      onSelectParent={() => {
                        setIsInventoryExpanded(true);
                        if (activeTab !== "inventory") {
                          onInventorySectionChange?.("items");
                        }
                        handleTabSelect(item.id);
                      }}
                      onToggleExpand={() => setIsInventoryExpanded((prev) => !prev)}
                      onSelectSub={(subId) => {
                        onInventorySectionChange?.(subId as InventorySubSectionId);
                        handleTabSelect("inventory");
                      }}
                    />
                  );
                }

                if (item.id === "settings") {
                  return (
                    <CollapsibleNavGroup
                      key={item.id}
                      label={item.label}
                      icon={Icon}
                      items={SETTINGS_SUB_ITEMS}
                      isActive={isActive}
                      isExpanded={isSettingsExpanded}
                      activeSubId={activeSettingsSection}
                      variant="mobile"
                      onSelectParent={() => {
                        setIsSettingsExpanded(true);
                        if (activeTab !== "settings") {
                          onSettingsSectionChange?.("clinic");
                        }
                        handleTabSelect(item.id);
                      }}
                      onToggleExpand={() => setIsSettingsExpanded((prev) => !prev)}
                      onSelectSub={(subId) => {
                        onSettingsSectionChange?.(subId as ClinicModuleSectionId);
                        handleTabSelect("settings");
                      }}
                    />
                  );
                }

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleTabSelect(item.id)}
                    aria-current={isActive ? "page" : undefined}
                    className={`flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-medium transition-all text-left w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                      isActive
                        ? "bg-brand-50 text-brand-800 font-bold border-l-4 border-brand-600 shadow-2xs"
                        : "text-slate-700 hover:text-slate-900 hover:bg-slate-50"
                    }`}
                  >
                    <Icon className={`w-5 h-5 shrink-0 ${isActive ? "text-brand-600" : "text-slate-400"}`} aria-hidden="true" />
                    <span>{item.label}</span>
                  </button>
                );
              })}

              {onOpenDiagnostics && (
                <button
                  type="button"
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    onOpenDiagnostics();
                  }}
                  className="flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-50 transition-all text-left w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                >
                  <Activity className="w-5 h-5 shrink-0 text-slate-400" aria-hidden="true" />
                  <span>Diagnostics</span>
                </button>
              )}
            </nav>

            {/* Drawer Footer Logout */}
            <div className="p-4 border-t border-slate-100 pb-safe space-y-2">
              {!isStaff && (
                <button
                  type="button"
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    void handleOpenOwnerPortal();
                  }}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold text-brand-800 bg-brand-50 hover:bg-brand-100 rounded-xl border border-brand-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                >
                  <BarChart3 className="w-4 h-4 text-brand-700" aria-hidden="true" />
                  <span>Owner Portal</span>
                </button>
              )}
              <button
                type="button"
                onClick={onLogout}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold text-red-700 bg-red-50 hover:bg-red-100 rounded-xl border border-red-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
              >
                <LogOut className="w-4 h-4 text-red-600" aria-hidden="true" />
                <span>{isStaff ? "Logout" : "Log out everywhere"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          MAIN WORKSPACE (Responsive Container)
          ========================================================================= */}
      <div className="w-full flex-1 min-h-0 flex flex-col md:flex-row gap-6 overflow-hidden px-3 sm:px-6 lg:px-8">
        {/* =========================================================================
            DESKTOP / TABLET SIDEBAR (>= md)
            Persistent, collapsible (compact icon-rail or full width) navigation panel
            ========================================================================= */}
        <aside
            className={`hidden md:flex shrink-0 flex-col gap-3 self-start pt-20 pb-6 transition-all duration-200 ease-in-out ${
              isSidebarCollapsed ? "w-20" : "w-60"
            }`}
          >
          {/* Collapse Toggle Card */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs px-3.5 py-2.5 flex items-center justify-between shrink-0">
            {!isSidebarCollapsed && (
              <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Menu
              </span>
            )}
            <button
              type="button"
              onClick={() => setIsSidebarCollapsed((prev) => !prev)}
              className={`p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                isSidebarCollapsed ? "mx-auto" : ""
              }`}
              title={isSidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-label={isSidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
              {isSidebarCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" aria-hidden="true" />
              ) : (
                <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
          </div>

          {/* Desktop Nav Items */}
          <nav
            aria-label="Main Navigation"
            className="bg-white rounded-2xl border border-slate-200 shadow-xs p-2 flex flex-col gap-1.5"
          >
            {desktopNavItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;

              if (item.id === "inventory" && !isSidebarCollapsed) {
                return (
                  <CollapsibleNavGroup
                    key={item.id}
                    label={item.label}
                    icon={Icon}
                    items={INVENTORY_SUB_ITEMS}
                    isActive={isActive}
                    isExpanded={isInventoryExpanded}
                    activeSubId={activeInventorySection}
                    variant="desktop"
                    onSelectParent={() => {
                      setIsInventoryExpanded(true);
                      if (activeTab !== "inventory") {
                        onInventorySectionChange?.("items");
                      }
                      onTabChange(item.id);
                    }}
                    onToggleExpand={() => setIsInventoryExpanded((prev) => !prev)}
                    onSelectSub={(subId) => {
                      onInventorySectionChange?.(subId as InventorySubSectionId);
                      onTabChange("inventory");
                    }}
                  />
                );
              }

              if (item.id === "settings" && !isSidebarCollapsed) {
                return (
                  <CollapsibleNavGroup
                    key={item.id}
                    label={item.label}
                    icon={Icon}
                    items={SETTINGS_SUB_ITEMS}
                    isActive={isActive}
                    isExpanded={isSettingsExpanded}
                    activeSubId={activeSettingsSection}
                    variant="desktop"
                    onSelectParent={() => {
                      setIsSettingsExpanded(true);
                      if (activeTab !== "settings") {
                        onSettingsSectionChange?.("clinic");
                      }
                      onTabChange(item.id);
                    }}
                    onToggleExpand={() => setIsSettingsExpanded((prev) => !prev)}
                    onSelectSub={(subId) => {
                      onSettingsSectionChange?.(subId as ClinicModuleSectionId);
                      onTabChange("settings");
                    }}
                  />
                );
              }

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onTabChange(item.id)}
                  title={item.label}
                  aria-current={isActive ? "page" : undefined}
                  className={`flex items-center rounded-xl text-sm font-medium transition-all text-left w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 shrink-0 ${
                    isSidebarCollapsed
                      ? "justify-center p-3"
                      : "gap-3 px-3.5 py-2.5"
                  } ${
                    isActive
                      ? "bg-brand-50 text-brand-800 font-bold shadow-2xs border-l-4 border-brand-600"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${isActive ? "text-brand-600" : "text-slate-400"}`} aria-hidden="true" />
                  {!isSidebarCollapsed && <span className="truncate">{item.label}</span>}
                </button>
              );
            })}
            {!isStaff && (
              <button
                type="button"
                onClick={() => void handleOpenOwnerPortal()}
                disabled={openingPortal}
                title="Owner Portal"
                className={`flex items-center rounded-xl text-sm font-medium transition-all text-left w-full text-brand-700 hover:text-brand-800 hover:bg-brand-50/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 shrink-0 cursor-pointer ${
                  isSidebarCollapsed
                    ? "justify-center p-3"
                    : "justify-between px-3.5 py-2.5"
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <BarChart3 className="w-4 h-4 shrink-0 text-brand-600" aria-hidden="true" />
                  {!isSidebarCollapsed && <span className="truncate">Owner Portal</span>}
                </span>
                {!isSidebarCollapsed && (
                  <ExternalLink className="w-3.5 h-3.5 shrink-0 text-brand-500" aria-hidden="true" />
                )}
              </button>
            )}
          </nav>
        </aside>

        {/* =========================================================================
            DYNAMIC CONTENT VIEWPORT
            Independent scroll container with overscroll containment.
            NOTE: <main> acts as the viewport scroll container (overflow-y-auto).
            Child tab logic targeting programmatic scroll should target this container
            rather than window.scrollTo().
            ========================================================================= */}
        <main
          ref={mainRef}
          onScroll={handleMainScroll}
          className={`flex-1 min-w-0 min-h-0 h-full overscroll-contain auto-hide-scrollbar pr-1 ${
            isMobileCustomHeaderTab || activeTab === "inventory" || activeTab === "settings"
              ? "overflow-hidden flex flex-col pt-[72px] md:pt-20 pb-2 md:pb-4"
              : "overflow-y-auto pt-16 md:pt-20 pb-4 md:pb-8"
          }`}
        >
          {children}
        </main>
      </div>
    </div>
  );
}


