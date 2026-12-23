"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  Loader2,
  PlayCircle,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import StatusBanner from "@/components/ui/StatusBanner";
import {
  createAuthHandoff,
  getClientTenantBaseDomain,
  getCurrentDoctor,
  getOwnerPortal,
  logoutSession,
  updateOwnerClinicStatus,
  type OwnerPortalResponse,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import PortalAccountTab from "./PortalAccountTab";
import PortalHeader from "./PortalHeader";
import PortalOverviewTab from "./PortalOverviewTab";
import PortalSetupTab from "./PortalSetupTab";
import {
  computePortalMetrics,
  type PortalTab,
} from "./portalConfig";

export default function OwnerPortal() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [portal, setPortal] = useState<OwnerPortalResponse | null>(null);
  const [ownerName, setOwnerName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [ownerAvatarUrl, setOwnerAvatarUrl] = useState<string | null>(null);
  const [ownerPhoneFallback, setOwnerPhoneFallback] = useState("");
  const [activeTab, setActiveTab] = useState<PortalTab>("overview");
  const [error, setError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [launchingDashboard, setLaunchingDashboard] = useState(false);
  const [reactivating, setReactivating] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const baseDomain = getClientTenantBaseDomain();

  const loadPortalData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const me = await getCurrentDoctor(undefined, { silentAuth: true });
      if (!me || me.user_type === "staff") {
        router.replace("/login");
        return;
      }

      const data = await getOwnerPortal();
      setPortal(data);
      setOwnerName(me.full_name || "");
      setOwnerEmail(me.email || "");
      setOwnerAvatarUrl(me.avatar_url || null);
      setOwnerPhoneFallback(me.phone || "");
      setActiveTab(data.status === "pending" ? "setup" : "overview");
    } catch (err: unknown) {
      const status = (err as { status?: number })?.status;
      if (status === 401 || status === 403) {
        router.replace("/login");
        return;
      }
      setError(
        err instanceof Error ? err.message : "Unable to load Owner Portal."
      );
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    void loadPortalData();
  }, [loadPortalData]);

  const handleOpenClinicDashboard = async () => {
    if (!portal || portal.status !== "active") return;
    setLaunchingDashboard(true);
    setError(null);
    try {
      logger.action("Portal", "Creating owner dashboard handoff", {
        slug: portal.clinic.slug,
      });
      const res = await createAuthHandoff("tenant");
      const targetUrl = res.redirect_url.includes("#code=")
        ? res.redirect_url
        : `${res.redirect_url}#code=${encodeURIComponent(res.code)}`;
      window.location.assign(targetUrl);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not open clinic dashboard. Please try again."
      );
      setLaunchingDashboard(false);
    }
  };

  const handleReactivateClinic = async () => {
    if (!portal) return;
    setReactivating(true);
    setError(null);
    setBannerSuccess(null);
    try {
      await updateOwnerClinicStatus({ status: "active" });
      const refreshed = await getOwnerPortal();
      setPortal(refreshed);
      setBannerSuccess(
        "Clinic reactivated! Your private clinic workspace and staff portal are live again."
      );
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Failed to update clinic status."
      );
    } finally {
      setReactivating(false);
    }
  };

  const handleCopyUrl = async (urlText: string) => {
    try {
      await navigator.clipboard.writeText(urlText);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleSignOut = async () => {
    await logoutSession({ everywhere: true });
    router.replace("/login");
  };

  const handleAccountDeleted = async () => {
    await logoutSession({ everywhere: true });
    router.replace("/");
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-hospital-surface px-4">
        <div className="flex flex-col items-center gap-3.5 text-hospital-textMuted">
          <div className="w-12 h-12 rounded-2xl bg-white border border-hospital-border shadow-xs flex items-center justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-brand-600" />
          </div>
          <p className="text-sm font-medium">Loading Owner Portal…</p>
        </div>
      </div>
    );
  }

  if (!portal) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-hospital-surface px-4">
        <Card className="max-w-md w-full border-hospital-border bg-hospital-card shadow-sm p-6 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-100 flex items-center justify-center mx-auto">
            <AlertCircle className="w-6 h-6 text-rose-600" />
          </div>
          <div className="space-y-1">
            <h1 className="text-base font-bold text-hospital-textMain">
              Could not load Owner Portal
            </h1>
            <p className="text-sm text-hospital-textMuted">
              {error || "Unable to load owner portal."}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadPortalData()}
            className="px-5 h-10 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold shadow-xs transition-colors cursor-pointer"
          >
            Retry
          </button>
        </Card>
      </div>
    );
  }

  const metrics = computePortalMetrics(portal, baseDomain);

  return (
    <PortalHeader
      clinicName={portal.clinic.clinic_name}
      clinicLogoUrl={portal.clinic.clinic_logo_url}
      workspaceDomain={metrics.workspaceDomain}
      ownerName={ownerName}
      ownerEmail={ownerEmail}
      ownerAvatarUrl={ownerAvatarUrl}
      status={portal.status}
      activeTab={activeTab}
      enabledModulesCount={metrics.enabledModulesCount}
      launchingDashboard={launchingDashboard}
      onSelectTab={setActiveTab}
      onOpenClinicDashboard={() => void handleOpenClinicDashboard()}
      onSignOut={() => void handleSignOut()}
    >
      <div className="space-y-4 sm:space-y-5">
        {portal.status === "suspended" && (
          <div className="p-4 sm:p-5 rounded-xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-2xs">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <p className="text-sm font-bold text-amber-950">
                  Your clinic workspace is currently suspended
                </p>
                <p className="text-xs text-amber-800 mt-0.5">
                  Clinic workspace access and staff dashboard logins are paused until you reactivate your clinic.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleReactivateClinic()}
              disabled={reactivating}
              className="inline-flex items-center justify-center gap-1.5 px-4 h-10 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold shrink-0 transition-colors cursor-pointer"
            >
              <PlayCircle className="w-4 h-4" />
              <span>{reactivating ? "Reactivating…" : "Reactivate Clinic"}</span>
            </button>
          </div>
        )}

        {error && (
          <StatusBanner
            variant="error"
            message={error}
            onDismiss={() => setError(null)}
          />
        )}

        {bannerSuccess && (
          <StatusBanner
            variant="success"
            message={bannerSuccess}
            onDismiss={() => setBannerSuccess(null)}
          />
        )}

        {activeTab === "setup" && portal.status === "pending" && (
          <PortalSetupTab
            initialClinicName={portal.clinic.clinic_name || ""}
            initialLocation={portal.clinic.location || ""}
            initialClinicPhone={
              portal.clinic.clinic_phone || ownerPhoneFallback
            }
            initialSlug={portal.suggested_slugs?.[0] || ""}
            initialClinicLogoUrl={portal.clinic.clinic_logo_url || null}
            baseDomain={baseDomain}
            onSetupComplete={(refreshed, successMessage) => {
              setPortal(refreshed);
              setActiveTab("overview");
              setBannerSuccess(successMessage);
            }}
            onError={setError}
          />
        )}

        {activeTab === "overview" && (
          <PortalOverviewTab
            portal={portal}
            metrics={metrics}
            copiedUrl={copiedUrl}
            launchingDashboard={launchingDashboard}
            onCopyUrl={(urlText) => void handleCopyUrl(urlText)}
            onOpenClinicDashboard={() => void handleOpenClinicDashboard()}
            onNavigateSetup={() => setActiveTab("setup")}
            onNavigateAccount={() => setActiveTab("billing")}
          />
        )}

        {activeTab === "billing" && (
          <PortalAccountTab
            portal={portal}
            baseDomain={baseDomain}
            workspaceDomain={metrics.workspaceDomain}
            enabledModulesCount={metrics.enabledModulesCount}
            onPortalUpdated={(nextPortal, successMessage) => {
              setPortal(nextPortal);
              if (successMessage) setBannerSuccess(successMessage);
            }}
            onAccountDeleted={handleAccountDeleted}
            onError={setError}
          />
        )}
      </div>
    </PortalHeader>
  );
}
