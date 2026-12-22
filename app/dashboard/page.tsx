"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { Activity, Loader2, AlertTriangle, ExternalLink } from "lucide-react";
import {
  ApiError,
  buildApexDomainUrl,
  clearLegacyAuthStorage,
  getCurrentDoctor,
  getDoctorProfile,
  hasInventoryAccess,
  logoutSession,
  subscribeToAuthSessionChanges,
  subscribeToForbiddenResponses,
  ClinicSettingsResponse,
  DoctorMeResponse,
  DoctorProfileResponse,
} from "@/lib/api";
import DashboardShell, { DashboardTabId } from "@/components/dashboard/DashboardShell";
import type { ClinicModuleSectionId } from "@/components/dashboard/clinic-module/clinicModuleTypes";
import OverviewTab from "@/components/dashboard/OverviewTab";
import ErrorBoundary from "@/components/ui/ErrorBoundary";
import Toast from "@/components/ui/Toast";
import { logger } from "@/lib/logger";
import { resetOverlayStack } from "@/lib/historyStack";
import { useUrlTabState } from "@/hooks/useUrlTabState";

const TabLoader = () => (
  <div className="flex items-center justify-center py-16 text-slate-500 text-sm gap-2">
    <Loader2 className="w-4 h-4 animate-spin text-brand-600" />
    <span>Loading view...</span>
  </div>
);

const NewAppointmentsTab = dynamic(() => import("@/components/dashboard/appointments-v2/NewAppointmentsTab"), { loading: TabLoader });
const InventoryTab = dynamic(() => import("@/components/dashboard/inventory-v2/InventoryV2Tab"), { loading: TabLoader });
const StaffTab = dynamic(() => import("@/components/dashboard/StaffRedesignTab"), { loading: TabLoader });
const SettingsTab = dynamic(() => import("@/components/dashboard/ClinicModuleTab"), { loading: TabLoader });
const ProfileTab = dynamic(() => import("@/components/dashboard/ProfileTab"), { loading: TabLoader });
const AndroidAppTab = dynamic(() => import("@/components/dashboard/AndroidAppTab"), { loading: TabLoader });
const MandatoryChangePasswordModal = dynamic(
  () => import("@/components/auth/MandatoryChangePasswordModal"),
  { loading: TabLoader }
);

const ENABLE_ANDROID_BUILD = process.env.NEXT_PUBLIC_ENABLE_ANDROID_BUILD === "true";

const ALLOWED_DASHBOARD_TABS = new Set<DashboardTabId>([
  "overview",
  "appointment",
  "inventory",
  "staff",
  "settings",
  "profile",
  "android",
]);

function parseDashboardTab(raw: string | null): DashboardTabId {
  if (!raw) return "overview";
  const candidate = raw as DashboardTabId;
  if (!ALLOWED_DASHBOARD_TABS.has(candidate)) return "overview";
  if (candidate === "android" && !ENABLE_ANDROID_BUILD) return "overview";
  return candidate;
}

export default function DashboardPage() {
  const router = useRouter();
  const [doctor, setDoctor] = useState<DoctorMeResponse | null>(null);
  const [profile, setProfile] = useState<DoctorProfileResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, pushActiveTab, setActiveTab] = useUrlTabState<DashboardTabId>({
    paramName: "tab",
    defaultValue: "overview",
    parse: parseDashboardTab,
    serialize: (tab) => (tab === "overview" ? null : tab),
    stateKey: "__dpTab",
  });
  const [inventorySection, setInventorySection] = useState<"items" | "history">(() => {
    if (typeof window === "undefined") return "items";
    const param = new URLSearchParams(window.location.search).get("section");
    return param === "history" ? "history" : "items";
  });
  const [settingsSection, setSettingsSection] = useState<ClinicModuleSectionId>(() => {
    if (typeof window === "undefined") return "clinic";
    const param = new URLSearchParams(window.location.search).get("settings_section");
    return param === "schedules" ||
      param === "fees" ||
      param === "modules" ||
      param === "notifications"
      ? param
      : "clinic";
  });
  const [sessionToast, setSessionToast] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    let dirty = false;

    if (activeTab === "inventory" && inventorySection === "history") {
      if (url.searchParams.get("section") !== "history") {
        url.searchParams.set("section", "history");
        dirty = true;
      }
    } else {
      if (activeTab !== "inventory" && inventorySection !== "items") {
        setInventorySection("items");
      }
      if (url.searchParams.has("section")) {
        url.searchParams.delete("section");
        dirty = true;
      }
    }

    if (activeTab === "settings" && settingsSection !== "clinic") {
      if (url.searchParams.get("settings_section") !== settingsSection) {
        url.searchParams.set("settings_section", settingsSection);
        dirty = true;
      }
    } else {
      if (activeTab !== "settings" && settingsSection !== "clinic") {
        setSettingsSection("clinic");
      }
      if (url.searchParams.has("settings_section")) {
        url.searchParams.delete("settings_section");
        dirty = true;
      }
    }

    if (dirty) {
      window.history.replaceState(window.history.state, "", url.toString());
    }
  }, [activeTab, inventorySection, settingsSection]);
  const doctorRef = React.useRef<DoctorMeResponse | null>(null);
  const syncInFlightRef = React.useRef<Promise<void> | null>(null);
  const toastTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const showSessionToast = React.useCallback((message: string) => {
    setSessionToast(message);
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => {
      setSessionToast(null);
    }, 5000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const loadDoctor = React.useCallback(
    async (reason: "initial" | "broadcast" | "visibility" | "forbidden" = "initial") => {
      if (syncInFlightRef.current) {
        return syncInFlightRef.current;
      }

      const task = (async () => {
        try {
          clearLegacyAuthStorage();
          const meData = await getCurrentDoctor();
          const prevDoctor = doctorRef.current;
          const actorChanged = Boolean(
            prevDoctor &&
              (prevDoctor.id !== meData.id ||
                prevDoctor.user_type !== meData.user_type ||
                prevDoctor.role !== meData.role)
          );

          doctorRef.current = meData;
          setDoctor(meData);

          if (actorChanged) {
            logger.warn("Dashboard", "Cross-tab session change detected", {
              reason,
              prevActorType: prevDoctor?.user_type,
              nextActorType: meData.user_type,
            });
            setProfile(null);
            setActiveTab("overview");
            showSessionToast(
              "Session updated in another tab. Dashboard synced to your active account."
            );
          }

          // Attach doctor & tenant identity to production logger
          logger.setUserContext({
            userId: meData.id,
            email: meData.email || undefined,
            tenantSlug: meData.tenant?.slug || undefined,
            role: meData.user_type === "staff" ? "staff" : "doctor",
          });

          // If password change is required, hold portal loading until password is set
          if (meData.must_change_password) {
            logger.info("Dashboard", "Staff member must change password before loading portal", {
              userId: meData.id,
            });
            return;
          }

          // Only load clinic doctor profile for non-staff doctor owners (non-blocking so OverviewTab mounts immediately)
          if (meData.user_type !== "staff") {
            getDoctorProfile()
              .then((profileData) => {
                if (profileData && doctorRef.current?.id === meData.id) {
                  setProfile(profileData);
                }
              })
              .catch(() => null);
          } else {
            setProfile(null);
          }

          logger.info("Dashboard", "Doctor portal initialized successfully", {
            doctorId: meData.id,
            email: meData.email || undefined,
            tenantSlug: meData.tenant?.slug,
            onboardingCompleted: meData.onboarding_completed,
          });
        } catch (err: unknown) {
          if (err instanceof DOMException && err.name === "AbortError") {
            logger.debug("Dashboard", "Session verification aborted", { reason });
            return;
          }

          const isAuthFailure =
            (err instanceof ApiError && (err.status === 401 || err.status === 403)) ||
            (err instanceof Error && err.message.includes("Session expired"));

          if (doctorRef.current && !isAuthFailure) {
            logger.warn("Dashboard", "Transient error verifying session; keeping active view", {
              reason,
              error: err instanceof Error ? err.message : String(err),
            });
            showSessionToast("Connection interrupted. Showing your active workspace.");
            return;
          }

          logger.warn("Dashboard", "Failed to verify session, redirecting to login", {
            error: err instanceof Error ? err.message : String(err),
          });
          doctorRef.current = null;
          setDoctor(null);
          resetOverlayStack();
          router.replace("/login");
        } finally {
          setLoading(false);
          syncInFlightRef.current = null;
        }
      })();

      syncInFlightRef.current = task;
      return task;
    },
    [router, setActiveTab, showSessionToast]
  );

  useEffect(() => {
    void loadDoctor("initial");
  }, [loadDoctor]);

  useEffect(() => {
    const unsubscribeSession = subscribeToAuthSessionChanges((event) => {
      if (event.type === "logout") {
        logger.warn("Dashboard", "Session logged out or expired, redirecting to login");
        doctorRef.current = null;
        setDoctor(null);
        resetOverlayStack();
        router.replace("/login");
        return;
      }
      if (event.type === "session_refreshed") {
        return;
      }
      void loadDoctor("broadcast");
    });

    const handleVisibilityChange = () => {
      if (document.visibilityState !== "visible") return;
      void loadDoctor("visibility");
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    const unsubscribeForbidden = subscribeToForbiddenResponses(() => {
      void loadDoctor("forbidden");
    });

    return () => {
      unsubscribeSession();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      unsubscribeForbidden();
    };
  }, [loadDoctor, router]);

  useEffect(() => {
    if (
      doctor?.user_type === "staff" &&
      (activeTab === "settings" || activeTab === "android")
    ) {
      setActiveTab("overview");
      return;
    }
    if (doctor && activeTab === "inventory" && !hasInventoryAccess(doctor)) {
      setActiveTab("overview");
    }
  }, [doctor, activeTab, setActiveTab]);

  const handleTabChange = (newTab: DashboardTabId) => {
    if (newTab === "settings" && doctor?.user_type === "staff") {
      return;
    }
    if (newTab === "android" && doctor?.user_type === "staff") {
      return;
    }
    if (newTab === "inventory" && !hasInventoryAccess(doctor)) {
      return;
    }
    if (newTab !== activeTab) {
      logger.action("Dashboard", `Tab changed to "${newTab}"`, {
        from: activeTab,
        to: newTab,
      });
      pushActiveTab(newTab);
    }
  };

  const handleClinicSettingsUpdated = React.useCallback(
    (updated: ClinicSettingsResponse) => {
      logger.action("Dashboard", "Clinic settings updated in UI state", {
        clinicName: updated.clinic_name,
      });
      setProfile((prev) =>
        prev
          ? {
              ...prev,
              clinic_name: updated.clinic_name,
              location: updated.location,
            }
          : prev
      );
      setDoctor((prev) =>
        prev
          ? {
              ...prev,
              tenant: prev.tenant
                ? {
                    ...prev.tenant,
                    clinic_name: updated.clinic_name,
                    location: updated.location,
                    clinic_phone: updated.clinic_phone,
                    clinic_email: updated.clinic_email,
                    clinic_bio: updated.clinic_bio,
                    clinic_logo_url: updated.clinic_logo_url,
                    service_appointment: updated.services.appointment,
                    service_video_consultation:
                      updated.services.video_consultation,
                    service_medicine_inventory:
                      updated.services.medicine_inventory,
                    service_lab_reports: updated.services.lab_reports,
                  }
                : prev.tenant,
            }
          : prev
      );
    },
    []
  );

  const handleProfileUpdated = React.useCallback(
    (updated: DoctorProfileResponse) => {
      logger.action("Dashboard", "Doctor profile updated in UI state", {
        fullName: updated.full_name,
      });
      setProfile(updated);
      setDoctor((prev) =>
        prev
          ? {
              ...prev,
              full_name: updated.full_name,
              phone: updated.phone,
              avatar_url: updated.avatar_url,
              tenant: prev.tenant
                ? {
                    ...prev.tenant,
                    clinic_name: updated.clinic_name,
                    location: updated.location,
                    service_appointment: updated.services.appointment,
                    service_video_consultation:
                      updated.services.video_consultation,
                    service_medicine_inventory:
                      updated.services.medicine_inventory,
                    service_lab_reports: updated.services.lab_reports,
                  }
                : prev.tenant,
            }
          : prev
      );
    },
    []
  );

  const handleAvatarUpdated = React.useCallback(
    (newAvatarUrl: string | null) => {
      setDoctor((prev) => (prev ? { ...prev, avatar_url: newAvatarUrl } : prev));
      setProfile((prev) =>
        prev && doctor?.user_type !== "staff"
          ? { ...prev, avatar_url: newAvatarUrl }
          : prev
      );
    },
    [doctor?.user_type]
  );

  const handleLogout = async () => {
    const isOwner = doctorRef.current?.user_type !== "staff";
    logger.action("Dashboard", "Doctor initiated logout", {
      doctorId: doctor?.id,
      email: doctor?.email,
      everywhere: isOwner,
    });
    doctorRef.current = null;
    setDoctor(null);
    resetOverlayStack();
    await logoutSession({ everywhere: isOwner });
    router.replace("/login");
  };

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50">
        <div className="flex flex-col items-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-brand-600 flex items-center justify-center text-white shadow-md">
            <Activity className="w-6 h-6 animate-pulse" />
          </div>
          <div className="flex items-center gap-2 text-slate-600 font-medium text-sm">
            <Loader2 className="w-4 h-4 animate-spin text-brand-600" />
            <span>Verifying session and loading doctor portal...</span>
          </div>
        </div>
      </div>
    );
  }

  if (!doctor) {
    return null;
  }

  // Security Gate: If password change is required, do NOT render clinical dashboard into the DOM
  if (doctor.must_change_password) {
    return (
      <MandatoryChangePasswordModal
        doctor={doctor}
        onSuccess={() => {
          setDoctor((prev) => (prev ? { ...prev, must_change_password: false } : null));
          loadDoctor();
        }}
      />
    );
  }

  return (
    <DashboardShell
      doctor={doctor}
      profile={profile}
      activeTab={activeTab}
      onTabChange={handleTabChange}
      activeInventorySection={inventorySection}
      onInventorySectionChange={setInventorySection}
      activeSettingsSection={settingsSection}
      onSettingsSectionChange={setSettingsSection}
      onLogout={handleLogout}
      enableAndroidBuild={ENABLE_ANDROID_BUILD}
    >
      <Toast message={sessionToast} type="info" />
      <div
        className={
          activeTab === "inventory" || activeTab === "settings"
            ? "flex-1 h-full min-h-0 flex flex-col gap-4 overflow-hidden"
            : "space-y-6"
        }
      >
        {/* Incomplete Onboarding Alert Banner (Doctors only) */}
        {!doctor.onboarding_completed && doctor.user_type !== "staff" && (
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0 mt-0.5">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-amber-900">
                  Finish Practice Setup &amp; Launch Patient Webpage
                </h3>
                <p className="text-xs text-amber-700 mt-0.5 leading-relaxed">
                  Your profile and practice services are not yet published. Complete the setup wizard to launch your patient portal.
                </p>
              </div>
            </div>
            <a
              href={buildApexDomainUrl("/portal")}
              onClick={() =>
                logger.action("Dashboard", "Doctor clicked 'Complete Setup' banner button")
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold rounded-lg shadow-sm transition-colors shrink-0"
            >
              <span>Complete Setup</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        )}

        {/* Tab Views wrapped in modular ErrorBoundary */}
        <ErrorBoundary
          key={`${activeTab}:${doctor.user_type || "doctor"}:${doctor.id}`}
          moduleName={`Tab:${activeTab}`}
          fallbackTitle={`${activeTab.charAt(0).toUpperCase() + activeTab.slice(1)} Error`}
          fallbackMessage="An unexpected error occurred in this section. You can try refreshing the tab or view diagnostic logs."
        >
          {activeTab === "overview" && (
            <OverviewTab doctor={doctor} profile={profile} onNavigateTab={handleTabChange} />
          )}

          {activeTab === "appointment" && (
            <NewAppointmentsTab doctor={doctor} onNavigateTab={handleTabChange} />
          )}

          {activeTab === "inventory" && hasInventoryAccess(doctor) && (
            <InventoryTab
              doctor={doctor}
              section={inventorySection}
            />
          )}

          {activeTab === "staff" && (
            <StaffTab doctor={doctor} />
          )}

          {activeTab === "settings" && doctor.user_type !== "staff" && (
            <SettingsTab
              doctor={doctor}
              profile={profile}
              activeSection={settingsSection}
              onClinicSettingsUpdated={handleClinicSettingsUpdated}
            />
          )}

          {activeTab === "profile" && (
            <ProfileTab
              doctor={doctor}
              initialProfile={profile}
              onProfileUpdated={handleProfileUpdated}
              onAvatarUpdated={handleAvatarUpdated}
            />
          )}

          {activeTab === "android" && ENABLE_ANDROID_BUILD && (
            <AndroidAppTab doctor={doctor} profile={profile} />
          )}
        </ErrorBoundary>
      </div>
    </DashboardShell>
  );
}
