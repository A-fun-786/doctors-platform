"use client";

import React, { Suspense, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import dynamic from "next/dynamic";
import { Activity, Loader2, AlertTriangle, ExternalLink } from "lucide-react";
import {
  getAuthToken,
  getCurrentDoctor,
  getDoctorProfile,
  removeAuthToken,
  subscribeToAuthSessionChanges,
  subscribeToForbiddenResponses,
  ClinicSettingsResponse,
  DoctorMeResponse,
  DoctorProfileResponse,
} from "@/lib/api";
import DashboardShell, { DashboardTabId } from "@/components/dashboard/DashboardShell";
import OverviewTab from "@/components/dashboard/OverviewTab";
import ErrorBoundary from "@/components/ui/ErrorBoundary";
import Toast from "@/components/ui/Toast";
import { logger } from "@/lib/logger";

const TabLoader = () => (
  <div className="flex items-center justify-center py-16 text-slate-500 text-sm gap-2">
    <Loader2 className="w-4 h-4 animate-spin text-brand-600" />
    <span>Loading view...</span>
  </div>
);

const CalendarTab = dynamic(() => import("@/components/dashboard/CalendarTab"), { loading: TabLoader });
const StaffTab = dynamic(() => import("@/components/dashboard/StaffTab"), { loading: TabLoader });
const SettingsTab = dynamic(() => import("@/components/dashboard/SettingsTab"), { loading: TabLoader });
const ProfileTab = dynamic(() => import("@/components/dashboard/ProfileTab"), { loading: TabLoader });
const AndroidAppTab = dynamic(() => import("@/components/dashboard/AndroidAppTab"), { loading: TabLoader });
const MandatoryChangePasswordModal = dynamic(
  () => import("@/components/auth/MandatoryChangePasswordModal"),
  { loading: TabLoader }
);

const ENABLE_ANDROID_BUILD = process.env.NEXT_PUBLIC_ENABLE_ANDROID_BUILD === "true";

function resolveDashboardTab(tabParam: string | null, isStaff: boolean): DashboardTabId {
  switch (tabParam) {
    case "appointment":
    case "staff":
    case "profile":
    case "overview":
      return tabParam;
    case "settings":
      return isStaff ? "overview" : "settings";
    case "android":
      return ENABLE_ANDROID_BUILD ? "android" : "overview";
    default:
      return "overview";
  }
}

function DashboardLoadingScreen() {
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

function DashboardContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");
  const [doctor, setDoctor] = useState<DoctorMeResponse | null>(null);
  const [profile, setProfile] = useState<DoctorProfileResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<DashboardTabId>(() =>
    resolveDashboardTab(tabParam, false)
  );
  const [sessionToast, setSessionToast] = useState<string | null>(null);
  const activeTokenRef = React.useRef<string | null>(null);
  const doctorRef = React.useRef<DoctorMeResponse | null>(null);
  const activeTabRef = React.useRef<DashboardTabId>(activeTab);
  activeTabRef.current = activeTab;
  const isLoggingOutRef = React.useRef(false);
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
    async (reason: "initial" | "storage" | "visibility" | "forbidden" = "initial") => {
      if (syncInFlightRef.current) {
        return syncInFlightRef.current;
      }

      const task = (async () => {
        try {
          const currentToken = getAuthToken();
          if (!currentToken) {
            activeTokenRef.current = null;
            doctorRef.current = null;
            router.replace("/login");
            return;
          }

          const meData = await getCurrentDoctor();
          activeTokenRef.current = currentToken;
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
            if (typeof window !== "undefined" && new URLSearchParams(window.location.search).has("tab")) {
              router.replace("/dashboard", { scroll: false });
            }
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
          logger.warn("Dashboard", "Failed to verify session, redirecting to login", {
            error: err instanceof Error ? err.message : String(err),
          });
          activeTokenRef.current = null;
          doctorRef.current = null;
          router.replace("/login");
        } finally {
          setLoading(false);
          syncInFlightRef.current = null;
        }
      })();

      syncInFlightRef.current = task;
      return task;
    },
    [router, showSessionToast]
  );

  useEffect(() => {
    void loadDoctor("initial");
  }, [loadDoctor]);

  useEffect(() => {
    const unsubscribeStorage = subscribeToAuthSessionChanges((newToken) => {
      if (!newToken) {
        logger.warn("Dashboard", "Auth token cleared in another tab, redirecting to login");
        activeTokenRef.current = null;
        doctorRef.current = null;
        router.replace("/login");
        return;
      }
      if (newToken !== activeTokenRef.current) {
        void loadDoctor("storage");
      }
    });

    const handleVisibilityChange = () => {
      if (document.visibilityState !== "visible") return;
      const latestToken = getAuthToken();
      if (!latestToken) {
        if (doctorRef.current) {
          activeTokenRef.current = null;
          doctorRef.current = null;
          router.replace("/login");
        }
        return;
      }
      if (latestToken !== activeTokenRef.current) {
        void loadDoctor("visibility");
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    const unsubscribeForbidden = subscribeToForbiddenResponses(() => {
      void loadDoctor("forbidden");
    });

    return () => {
      unsubscribeStorage();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      unsubscribeForbidden();
    };
  }, [loadDoctor, router]);

  useEffect(() => {
    const resolved = resolveDashboardTab(tabParam, doctor?.user_type === "staff");
    setActiveTab(resolved);
  }, [tabParam, doctor?.user_type]);

  // Mobile/browser Back navigation guard:
  // Push the root sentinel only once when initially landing at /dashboard without
  // ?tab=, so secondary ?tab= history entries and sidebar navigation back to
  // Overview can pop normally without re-pushing a trapping guard.
  const rootGuardEvaluatedRef = React.useRef(false);
  useEffect(() => {
    if (!doctor || doctor.must_change_password || typeof window === "undefined") {
      rootGuardEvaluatedRef.current = false;
      return;
    }
    if (rootGuardEvaluatedRef.current) {
      return;
    }
    rootGuardEvaluatedRef.current = true;
    if (tabParam) {
      return;
    }

    const state =
      window.history.state && typeof window.history.state === "object"
        ? (window.history.state as Record<string, unknown>)
        : {};
    if (!state.dpDashboardGuard && !state.dpOverlayId) {
      try {
        window.history.pushState(
          { ...state, dpDashboardGuard: true },
          "",
          window.location.href
        );
      } catch {
        // Ignore history push errors in restricted contexts
      }
    }
  }, [doctor, tabParam]);

  useEffect(() => {
    if (!doctor || doctor.must_change_password || typeof window === "undefined") {
      return;
    }

    const handlePopState = (event: PopStateEvent) => {
      if (isLoggingOutRef.current) return;
      const state =
        event.state && typeof event.state === "object"
          ? (event.state as { dpDashboardGuard?: boolean; dpOverlayId?: string })
          : null;

      // Ignore pops that land on our guard or an active overlay
      if (state?.dpDashboardGuard || state?.dpOverlayId) {
        return;
      }

      // Only intercept if we are still on the dashboard route (e.g. popped the base guard)
      if (window.location.pathname !== pathname) {
        return;
      }

      // Let Next.js searchParams sync handle Back navigation between secondary ?tab= entries
      const params = new URLSearchParams(window.location.search);
      if (params.has("tab")) {
        return;
      }

      if (activeTabRef.current !== "overview") {
        setActiveTab("overview");
        return;
      }

      // User pressed Back at Overview root -> keep them signed in on Overview
      try {
        window.history.pushState(
          { ...(state || {}), dpDashboardGuard: true },
          "",
          window.location.href
        );
      } catch {
        // Ignore history push errors
      }
      showSessionToast("You are on the Dashboard. Use Sign Out in your profile menu to log out.");
    };

    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
    };
  }, [doctor, pathname, showSessionToast]);

  const handleTabChange = (newTab: DashboardTabId) => {
    if (newTab === "settings" && doctor?.user_type === "staff") {
      return;
    }
    if (newTab === "android" && !ENABLE_ANDROID_BUILD) {
      return;
    }
    if (newTab !== activeTab) {
      logger.action("Dashboard", `Tab changed to "${newTab}"`, {
        from: activeTab,
        to: newTab,
      });
      setActiveTab(newTab);
      const targetUrl = newTab === "overview" ? pathname : `${pathname}?tab=${newTab}`;
      router.push(targetUrl, { scroll: false });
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

  const handleLogout = () => {
    logger.action("Dashboard", "Doctor initiated logout", {
      doctorId: doctor?.id,
      email: doctor?.email,
    });
    isLoggingOutRef.current = true;
    activeTokenRef.current = null;
    doctorRef.current = null;
    removeAuthToken();
    router.replace("/login");
  };

  if (loading) {
    return <DashboardLoadingScreen />;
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
      onLogout={handleLogout}
      enableAndroidBuild={ENABLE_ANDROID_BUILD}
    >
      <Toast message={sessionToast} type="info" />
      <div className="space-y-6">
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
            <Link
              href="/onboarding"
              onClick={() =>
                logger.action("Dashboard", "Doctor clicked 'Complete Setup' banner button")
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold rounded-lg shadow-sm transition-colors shrink-0"
            >
              <span>Complete Setup</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </Link>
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
            <CalendarTab doctor={doctor} onNavigateTab={handleTabChange} />
          )}

          {activeTab === "staff" && (
            <StaffTab doctor={doctor} onNavigateTab={handleTabChange} />
          )}

          {activeTab === "settings" && doctor.user_type !== "staff" && (
            <SettingsTab
              doctor={doctor}
              profile={profile}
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

export default function DashboardPage() {
  return (
    <Suspense fallback={<DashboardLoadingScreen />}>
      <DashboardContent />
    </Suspense>
  );
}
