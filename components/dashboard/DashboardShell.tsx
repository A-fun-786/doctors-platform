"use client";

import React, { useState, useEffect, useRef } from "react";
import {
  LayoutDashboard,
  Calendar,
  Smartphone,
  LogOut,
  Menu,
  X,
  ChevronDown,
  ChevronRight,
  Activity,
  Users,
  Settings,
  BarChart3,
  ExternalLink,
  Globe,
  Package,
  Contact,
} from "lucide-react";
import { MobileTopBar } from "@/components/ui/MobileTopBar";
import {
  DoctorMeResponse,
  DoctorProfileResponse,
  DEFAULT_CLINIC_LOGO,
  buildApexDomainUrl,
  buildClinicSubdomainUrl,
  createAuthHandoff,
  hasInventoryAccess,
  canAccessPatientsDirectory,
} from "@/lib/api";
import UserAvatar from "./UserAvatar";
import DashboardSidebar, { type SidebarInventorySubTabId } from "./DashboardSidebar";
import { useBackOverlay } from "@/hooks/useBackOverlay";
import { resolveProfileIdentity } from "./profileIdentity";

export type DashboardTabId =
  | "overview"
  | "appointment"
  | "patients"
  | "inventory"
  | "staff"
  | "settings"
  | "profile"
  | "android";

export const DASHBOARD_TAB_REGISTRY: Record<
  DashboardTabId,
  { label: string; icon: React.ComponentType<{ className?: string }> }
> = {
  overview: { label: "Overview", icon: LayoutDashboard },
  appointment: { label: "Appointments", icon: Calendar },
  patients: { label: "Patients", icon: Contact },
  inventory: { label: "Inventory", icon: Package },
  staff: { label: "Manage Staff", icon: Users },
  settings: { label: "Settings", icon: Settings },
  profile: { label: "Profile", icon: Activity },
  android: { label: "Android App", icon: Smartphone },
};

export const MOBILE_TAB_TITLES: Record<Exclude<DashboardTabId, "overview">, string> = {
  appointment: DASHBOARD_TAB_REGISTRY.appointment.label,
  patients: DASHBOARD_TAB_REGISTRY.patients.label,
  inventory: "Clinic Inventory",
  staff: DASHBOARD_TAB_REGISTRY.staff.label,
  settings: DASHBOARD_TAB_REGISTRY.settings.label,
  profile: DASHBOARD_TAB_REGISTRY.profile.label,
  android: DASHBOARD_TAB_REGISTRY.android.label,
};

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
  const canViewPatientsDirectory = canAccessPatientsDirectory(doctor);

  // Desktop sidebar navigation: Android App is excluded
  const desktopNavItems: {
    id: DashboardTabId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    { id: "overview", ...DASHBOARD_TAB_REGISTRY.overview },
    { id: "appointment", ...DASHBOARD_TAB_REGISTRY.appointment },
  ];

  if (canViewPatientsDirectory) {
    desktopNavItems.push({ id: "patients", ...DASHBOARD_TAB_REGISTRY.patients });
  }

  if (canManageInventory) {
    desktopNavItems.push({ id: "inventory", ...DASHBOARD_TAB_REGISTRY.inventory });
  }

  if (canManageStaff) {
    desktopNavItems.push({ id: "staff", ...DASHBOARD_TAB_REGISTRY.staff });
  }

  if (!isStaff) {
    desktopNavItems.push({ id: "settings", ...DASHBOARD_TAB_REGISTRY.settings });
  }

  // Mobile navigation: Preserves Android App if enabled
  const navItems: {
    id: DashboardTabId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [...desktopNavItems];

  if (enableAndroidBuild && !isStaff) {
    navItems.push({ id: "android", ...DASHBOARD_TAB_REGISTRY.android });
  }

  return { desktopNavItems, navItems };
}

interface DashboardShellProps {
  doctor: DoctorMeResponse;
  profile: DoctorProfileResponse | null;
  activeTab: DashboardTabId;
  onTabChange: (tab: DashboardTabId) => void;
  inventorySubTab?: SidebarInventorySubTabId;
  onInventorySubTabChange?: (subTab: SidebarInventorySubTabId) => void;
  onLogout: () => void;
  onOpenDiagnostics?: () => void;
  enableAndroidBuild: boolean;
  /** Optional per-tab counters rendered as pills in the desktop sidebar. */
  navBadges?: Partial<Record<DashboardTabId, number>>;
  children: React.ReactNode;
}

function handleClinicLogoError(e: React.SyntheticEvent<HTMLImageElement>) {
  const target = e.currentTarget;
  target.onerror = null;
  if (target.getAttribute("src") !== DEFAULT_CLINIC_LOGO) {
    target.src = DEFAULT_CLINIC_LOGO;
  }
}

interface ClinicHeaderBrandProps {
  clinicLogo: string;
  clinicName: string;
  onClick?: () => void;
}

function ClinicHeaderBrand({
  clinicLogo,
  clinicName,
  onClick,
}: ClinicHeaderBrandProps) {
  const isDefaultLogo = clinicLogo === DEFAULT_CLINIC_LOGO;
  const content = (
    <span className="inline-flex items-center gap-2.5 min-w-0">
      <span
        className={`shrink-0 w-7 h-7 flex items-center justify-center overflow-hidden ${
          isDefaultLogo
            ? ""
            : "rounded-lg border border-slate-200 bg-white p-0.5 shadow-2xs"
        }`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={clinicLogo}
          alt={clinicName}
          className="w-full h-full object-contain"
          onError={handleClinicLogoError}
        />
      </span>
      <span
        className="font-bold tracking-tight text-slate-900 text-base truncate"
        title={clinicName}
      >
        {clinicName}
      </span>
    </span>
  );

  if (!onClick) {
    return content;
  }

  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center min-w-0 text-left rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 cursor-pointer"
      aria-label={`${clinicName} overview`}
    >
      {content}
    </button>
  );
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
              <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-brand-500 ring-2 ring-white" />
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
  inventorySubTab = "dispatch",
  onInventorySubTabChange,
  onLogout,
  onOpenDiagnostics,
  enableAndroidBuild,
  navBadges,
  children,
}: DashboardShellProps) {
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  useBackOverlay(isMobileMenuOpen, () => setIsMobileMenuOpen(false));
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);

  // Default to compact icon-rail sidebar on Tablet Portrait (768px–1023px)
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.innerWidth >= 768 && window.innerWidth < 1024) {
      setIsSidebarCollapsed(true);
    }
  }, []);
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
  const [openingPortal, setOpeningPortal] = useState(false);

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

  const clinicSlug = profile?.tenant_slug?.trim() || doctor.tenant?.slug?.trim() || "";
  const clinicPublicUrl = clinicSlug ? buildClinicSubdomainUrl(clinicSlug, "/") : "";
  const clinicDisplayHost = clinicPublicUrl
    ? clinicPublicUrl.replace(/^https?:\/\//i, "").replace(/\/+$/, "")
    : "";
  const tenantStatus = doctor.tenant?.status;
  const practiceStatusLabel =
    tenantStatus === "pending"
      ? "Setup Pending"
      : tenantStatus === "suspended"
        ? "Practice Suspended"
        : "Practice Active";
  const practiceStatusClass =
    tenantStatus === "pending"
      ? "text-amber-600"
      : tenantStatus === "suspended"
        ? "text-rose-600"
        : "text-brand-600";
  const drawerRoleLabel = isStaff
    ? doctor.role?.trim() || "Staff Member"
    : "Clinic Admin";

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

  const mobileProfileMenu = (
    <div className="relative shrink-0" ref={mobileProfileMenuRef}>
      <button
        type="button"
        onClick={() => setIsProfileMenuOpen((prev) => !prev)}
        className={`flex items-center gap-1.5 p-1 rounded-full transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 shadow-2xs cursor-pointer ${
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
            className="border-2 border-white ring-1 ring-slate-200 shadow-xs"
          />
          <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-brand-500 ring-2 ring-white" />
        </div>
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
  );

  return (
    <div className="h-screen w-full bg-hospital-surface flex text-hospital-textMain selection:bg-brand-100 selection:text-brand-900 overflow-hidden overscroll-none">
      {/* =========================================================================
          DESKTOP / TABLET SIDEBAR (>= md)
          Full-height workspace rail: clinic brand, navigation, portal & sign out
          ========================================================================= */}
      <DashboardSidebar
        navItems={desktopNavItems}
        activeTab={activeTab}
        onTabChange={onTabChange}
        inventorySubTab={inventorySubTab}
        onInventorySubTabChange={onInventorySubTabChange}
        showInventoryIntake={!isStaff && doctor.scope !== "owner_portal"}
        navBadges={navBadges}
        collapsed={isSidebarCollapsed}
        onToggleCollapsed={() => setIsSidebarCollapsed((prev) => !prev)}
        clinicLogo={clinicLogo}
        clinicName={clinicName}
        clinicDisplayHost={clinicDisplayHost}
        onLogoError={handleClinicLogoError}
        showOwnerPortal={!isStaff}
        openingPortal={openingPortal}
        onOpenPortal={() => void handleOpenOwnerPortal()}
        onLogout={onLogout}
      />

      <div className="flex-1 min-w-0 h-full flex flex-col">
      {/* =========================================================================
          MOBILE TOP BAR (< md)
          Fixed full-width header with backdrop blur
          ========================================================================= */}
      <header className="md:hidden fixed top-0 left-0 right-0 z-40 w-full bg-hospital-card/95 backdrop-blur-md border-b border-hospital-border shadow-2xs">
        {activeTab !== "overview" ? (
          <MobileTopBar
            title={MOBILE_TAB_TITLES[activeTab]}
            onBack={() => onTabChange("overview")}
            backAriaLabel="Back to Overview"
            rightAction={mobileProfileMenu}
          />
        ) : (
        <div className="px-4 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {/* Hamburger Menu Toggle Button */}
            <button
              type="button"
              onClick={() => setIsMobileMenuOpen(true)}
              className="p-1.5 -ml-1.5 text-hospital-textMain hover:text-brand-600 hover:bg-hospital-surface rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 shrink-0"
              aria-label="Open navigation menu"
              aria-expanded={isMobileMenuOpen}
            >
              <Menu className="w-5 h-5" aria-hidden="true" />
            </button>
            <ClinicHeaderBrand
              clinicLogo={clinicLogo}
              clinicName={clinicName}
              onClick={() => onTabChange("overview")}
            />
          </div>

          {/* Mobile Profile Avatar Trigger & Dropdown */}
          {mobileProfileMenu}
        </div>
        )}
      </header>

      {/* =========================================================================
          DESKTOP TOP BAR (>= md)
          Fixed full-width header with frosted glassmorphism
          ========================================================================= */}
      <header className="hidden md:block shrink-0 z-40 w-full bg-hospital-card/80 backdrop-blur-md border-b border-hospital-border">
        <div className="w-full px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-end gap-4">

          {/* Profile Avatar Pill & Dropdown Popover */}
          <div className="relative shrink-0" ref={profileMenuRef}>
            <button
              type="button"
              onClick={() => setIsProfileMenuOpen((prev) => !prev)}
              className={`flex items-center gap-2.5 p-1 pr-3 rounded-full transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 shadow-2xs group cursor-pointer ${
                isProfileMenuOpen
                  ? "bg-hospital-card border border-brand-500 ring-2 ring-brand-500/20"
                  : "bg-hospital-card hover:bg-hospital-surface border border-hospital-border"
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
                  className="border border-brand-200"
                />
                <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-brand-500 ring-2 ring-white" />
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
            <div className="px-5 py-3.5 border-b border-hospital-border/60 flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-hospital-textSubtle">
                Menu
              </span>
              <button
                type="button"
                onClick={() => setIsMobileMenuOpen(false)}
                className="p-1.5 -mr-1.5 text-hospital-textMuted hover:text-hospital-textMain hover:bg-slate-100 rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 shrink-0"
                aria-label="Close navigation menu"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            {/* Clinic & Doctor Identity Block */}
            <div className="px-5 py-4 border-b border-hospital-border/60 space-y-3">
              <button
                type="button"
                onClick={() => handleTabSelect("profile")}
                aria-label={isStaff ? "Open My Profile" : "Open Admin Profile and clinic settings"}
                title={isStaff ? "View My Profile" : "View & edit Admin Profile"}
                className="w-full flex items-center gap-3 text-left transition-colors cursor-pointer group rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              >
                <div className="relative shrink-0">
                  <div
                    className={`w-11 h-11 rounded-xl flex items-center justify-center overflow-hidden ${
                      clinicLogo === DEFAULT_CLINIC_LOGO
                        ? "bg-brand-700 p-1.5 shadow-xs"
                        : "border border-hospital-border bg-white p-1 shadow-2xs"
                    }`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={clinicLogo}
                      alt={clinicName}
                      className="w-full h-full object-contain"
                      onError={handleClinicLogoError}
                    />
                  </div>
                  <span
                    className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-brand-500 ring-2 ring-white"
                    aria-hidden="true"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-hospital-textMain group-hover:text-brand-700 truncate transition-colors" title={clinicName}>
                    {clinicName}
                  </p>
                  <p
                    className="text-xs text-hospital-textMuted font-medium truncate"
                    title={formattedDoctorName}
                  >
                    {formattedDoctorName}
                  </p>
                </div>
              </button>

              {clinicDisplayHost && (
                <a
                  href={clinicPublicUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-hospital-border bg-white hover:border-brand-300 hover:bg-brand-50/40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                  title={`Open ${clinicDisplayHost}`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Globe className="w-4 h-4 text-brand-600 shrink-0" aria-hidden="true" />
                    <span className="text-xs font-medium text-hospital-textMain truncate">
                      {clinicDisplayHost}
                    </span>
                  </span>
                  <ExternalLink className="w-3.5 h-3.5 text-brand-600 shrink-0" aria-hidden="true" />
                </a>
              )}

              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-brand-50 text-brand-700 text-[11px] font-semibold">
                  <span className="w-1.5 h-1.5 rounded-full bg-brand-500 shrink-0" aria-hidden="true" />
                  <span className="truncate">{drawerRoleLabel}</span>
                </span>
                <span className={`text-[11px] font-semibold shrink-0 ${practiceStatusClass}`}>
                  {practiceStatusLabel}
                </span>
              </div>
            </div>

            {/* Drawer Navigation Links */}
            <nav className="p-3 flex-1 overflow-y-auto space-y-1 custom-scrollbar">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleTabSelect(item.id)}
                    aria-current={isActive ? "page" : undefined}
                    className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm transition-colors text-left w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                      isActive
                        ? "bg-brand-50 text-brand-700 font-semibold"
                        : "text-hospital-textMain font-medium hover:bg-slate-50"
                    }`}
                  >
                    <Icon
                      className={`w-5 h-5 shrink-0 ${isActive ? "text-brand-600" : "text-hospital-textSubtle"}`}
                      aria-hidden="true"
                    />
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
                  className="flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium text-hospital-textMain hover:bg-slate-50 transition-colors text-left w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                >
                  <Activity className="w-5 h-5 shrink-0 text-hospital-textSubtle" aria-hidden="true" />
                  <span>Diagnostics</span>
                </button>
              )}
            </nav>

            {/* Drawer Footer Logout */}
            <div className="p-4 border-t border-hospital-border/60 pb-safe space-y-2">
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
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-rose-700 bg-white hover:bg-rose-50 rounded-xl border border-rose-200 hover:border-rose-300 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
              >
                <LogOut className="w-4 h-4 text-rose-600" aria-hidden="true" />
                <span>Sign Out</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          MAIN WORKSPACE (Responsive Container)
          ========================================================================= */}
      <div className="w-full flex-1 min-h-0 flex flex-col overflow-hidden">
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
          className="flex-1 min-w-0 min-h-0 overflow-y-auto overscroll-contain auto-hide-scrollbar px-3 sm:px-6 lg:px-8 pt-[72px] md:pt-6 pb-8"
        >
          {children}
        </main>
      </div>
      </div>
    </div>
  );
}


