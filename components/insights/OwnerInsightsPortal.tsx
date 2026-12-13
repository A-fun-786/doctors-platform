"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  Globe,
  Loader2,
  LogOut,
  MapPin,
  PauseCircle,
  Phone,
  PlayCircle,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
} from "lucide-react";
import BrandLogo from "@/components/brand/BrandLogo";
import {
  buildClinicSubdomainUrl,
  checkTenantSlugAvailability,
  createAuthHandoff,
  getClientTenantBaseDomain,
  getCurrentDoctor,
  getOwnerInsights,
  logoutSession,
  submitOwnerOnboarding,
  updateOwnerClinicStatus,
  updateOwnerServices,
  type OwnerInsightsResponse,
  type SlugAvailabilityResponse,
} from "@/lib/api";
import { logger } from "@/lib/logger";

type InsightsTab = "setup" | "overview" | "billing";

function sanitizeSlugInput(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+/, "")
    .slice(0, 64);
}

export default function OwnerInsightsPortal() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [insights, setInsights] = useState<OwnerInsightsResponse | null>(null);
  const [activeTab, setActiveTab] = useState<InsightsTab>("overview");
  const [error, setError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [launchingDashboard, setLaunchingDashboard] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Onboarding / Clinic Setup state
  const [clinicName, setClinicName] = useState("");
  const [location, setLocation] = useState("");
  const [clinicPhone, setClinicPhone] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEditedManually, setSlugEditedManually] = useState(false);
  const [slugCheck, setSlugCheck] = useState<SlugAvailabilityResponse | null>(null);
  const [checkingSlug, setCheckingSlug] = useState(false);
  const [submittingSetup, setSubmittingSetup] = useState(false);

  // Services & lifecycle state
  const [savingServiceKey, setSavingServiceKey] = useState<string | null>(null);
  const [statusReason, setStatusReason] = useState("");
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [showSuspendConfirm, setShowSuspendConfirm] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteConfirmSlug, setDeleteConfirmSlug] = useState("");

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

      const data = await getOwnerInsights();
      setInsights(data);
      setClinicName(data.clinic.clinic_name || "");
      setLocation(data.clinic.location || "");
      setClinicPhone(data.clinic.clinic_phone || me.phone || "");
      setSlug(
        data.status === "pending"
          ? data.suggested_slugs?.[0] || ""
          : data.clinic.slug || ""
      );
      setActiveTab(data.status === "pending" ? "setup" : "overview");
    } catch (err: unknown) {
      const status = (err as { status?: number })?.status;
      if (status === 401 || status === 403) {
        router.replace("/login");
        return;
      }
      setError(
        err instanceof Error ? err.message : "Unable to load Owner Insights."
      );
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    void loadPortalData();
  }, [loadPortalData]);

  // Debounced live slug availability probe on setup tab
  useEffect(() => {
    if (activeTab !== "setup") return;
    const trimmed = slug.trim().replace(/-+$/, "");
    if (trimmed.length < 3) {
      setSlugCheck(null);
      return;
    }

    let cancelled = false;
    setCheckingSlug(true);
    const timer = setTimeout(async () => {
      try {
        const res = await checkTenantSlugAvailability(trimmed);
        if (!cancelled) {
          setSlugCheck(res);
        }
      } catch {
        if (!cancelled) {
          setSlugCheck(null);
        }
      } finally {
        if (!cancelled) {
          setCheckingSlug(false);
        }
      }
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeTab, slug]);

  const handleOpenClinicDashboard = async () => {
    if (!insights || insights.status !== "active") return;
    setLaunchingDashboard(true);
    setError(null);
    try {
      logger.action("Insights", "Creating owner dashboard handoff", {
        slug: insights.clinic.slug,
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

  const handleSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBannerSuccess(null);

    const cleanName = clinicName.trim();
    const cleanLocation = location.trim();
    const cleanPhone = clinicPhone.trim();
    const cleanSlug = slug.trim().replace(/-+$/, "").toLowerCase();

    if (cleanName.length < 2) {
      setError("Enter your clinic name (at least 2 characters).");
      return;
    }
    if (cleanLocation.length < 2) {
      setError("Enter your clinic location or city.");
      return;
    }
    if (cleanPhone.replace(/\D/g, "").length < 7) {
      setError("Enter a valid official clinic contact number.");
      return;
    }
    if (cleanSlug.length < 3 || !/^[a-z0-9][a-z0-9-]*[a-z0-9]$/.test(cleanSlug)) {
      setError(
        "Subdomain slug must be at least 3 characters (letters, numbers, and hyphens only)."
      );
      return;
    }

    setSubmittingSetup(true);
    try {
      await submitOwnerOnboarding({
        clinic_name: cleanName,
        location: cleanLocation,
        clinic_phone: cleanPhone,
        slug: cleanSlug,
      });
      const refreshed = await getOwnerInsights();
      setInsights(refreshed);
      setActiveTab("overview");
      setBannerSuccess(
        `Your clinic workspace is live at ${refreshed.clinic.clinic_url || buildClinicSubdomainUrl(refreshed.clinic.slug)}.`
      );
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Could not complete clinic setup."
      );
    } finally {
      setSubmittingSetup(false);
    }
  };

  const handleToggleService = async (
    key:
      | "service_appointment"
      | "service_video_consultation"
      | "service_medicine_inventory"
      | "service_lab_reports",
    nextVal: boolean
  ) => {
    if (!insights) return;
    setSavingServiceKey(key);
    setError(null);
    try {
      const updated = await updateOwnerServices({ [key]: nextVal });
      setInsights({ ...insights, services: updated });
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Failed to update service settings."
      );
    } finally {
      setSavingServiceKey(null);
    }
  };

  const handleStatusChange = async (
    nextStatus: "active" | "suspended" | "deleted"
  ) => {
    if (!insights) return;
    setUpdatingStatus(true);
    setError(null);
    setBannerSuccess(null);
    try {
      await updateOwnerClinicStatus({
        status: nextStatus,
        reason: statusReason.trim() || undefined,
      });
      if (nextStatus === "deleted") {
        await logoutSession({ everywhere: true });
        router.replace("/");
        return;
      }
      const refreshed = await getOwnerInsights();
      setInsights(refreshed);
      setShowSuspendConfirm(false);
      setStatusReason("");
      setBannerSuccess(
        nextStatus === "suspended"
          ? "Clinic suspended. Patient booking and staff sign-in are now paused."
          : "Clinic reactivated! Your subdomain workspace is live again."
      );
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Failed to update clinic status."
      );
    } finally {
      setUpdatingStatus(false);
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

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
        <div className="flex flex-col items-center gap-3 text-slate-600">
          <Loader2 className="w-8 h-8 animate-spin text-emerald-600" />
          <p className="text-sm font-medium">Loading Owner Insights…</p>
        </div>
      </div>
    );
  }

  if (!insights) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
        <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 p-6 text-center space-y-4">
          <AlertCircle className="w-8 h-8 text-rose-600 mx-auto" />
          <p className="text-sm font-medium text-slate-800">
            {error || "Unable to load account insights."}
          </p>
          <button
            type="button"
            onClick={() => void loadPortalData()}
            className="px-4 h-10 rounded-xl bg-emerald-600 text-white text-sm font-semibold cursor-pointer"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  const clinicUrl =
    insights.clinic.clinic_url ||
    (insights.status !== "pending" ? buildClinicSubdomainUrl(insights.clinic.slug) : null);

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Top Bar */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <BrandLogo size="sm" />
            <div className="hidden sm:block h-5 w-px bg-slate-200" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-slate-900 truncate">
                  {insights.clinic.clinic_name || "Owner Insights Portal"}
                </span>
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold capitalize ${
                    insights.status === "active"
                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                      : insights.status === "suspended"
                        ? "bg-amber-50 text-amber-800 border border-amber-200"
                        : "bg-slate-100 text-slate-700 border border-slate-200"
                  }`}
                >
                  {insights.status}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleOpenClinicDashboard}
              disabled={insights.status !== "active" || launchingDashboard}
              className="inline-flex items-center gap-1.5 px-4 h-10 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold shadow-xs transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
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
              onClick={handleSignOut}
              title="Log out everywhere"
              className="inline-flex items-center gap-1.5 px-3 h-10 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
            >
              <LogOut className="w-4 h-4 text-slate-500" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {insights.status === "suspended" && (
          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-bold text-amber-950">
                  Your clinic is currently suspended
                </p>
                <p className="text-xs text-amber-800">
                  Public booking and staff workspace logins are paused until you reactivate your clinic.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleStatusChange("active")}
              disabled={updatingStatus}
              className="inline-flex items-center justify-center gap-1.5 px-4 h-10 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold shrink-0 cursor-pointer"
            >
              <PlayCircle className="w-4 h-4" />
              <span>Reactivate Clinic</span>
            </button>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-sm flex items-start gap-2.5"
          >
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-rose-600" />
            <p className="font-medium">{error}</p>
          </div>
        )}

        {bannerSuccess && (
          <div
            role="status"
            className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm flex items-start gap-2.5"
          >
            <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-emerald-600" />
            <p className="font-medium">{bannerSuccess}</p>
          </div>
        )}

        {/* Navigation Tabs */}
        <div
          role="tablist"
          aria-label="Owner Insights Sections"
          className="inline-flex flex-wrap gap-1.5 p-1.5 bg-white border border-slate-200 rounded-2xl shadow-2xs"
        >
          {insights.status === "pending" && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "setup"}
              onClick={() => setActiveTab("setup")}
              className={`px-4 h-9 rounded-xl text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                activeTab === "setup"
                  ? "bg-emerald-600 text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
              }`}
            >
              <Sparkles className="w-4 h-4" />
              <span>Clinic Setup</span>
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "overview"}
            onClick={() => setActiveTab("overview")}
            className={`px-4 h-9 rounded-xl text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
              activeTab === "overview"
                ? "bg-emerald-600 text-white shadow-xs"
                : "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
            }`}
          >
            <BarChart3 className="w-4 h-4" />
            <span>Overview</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "billing"}
            onClick={() => setActiveTab("billing")}
            className={`px-4 h-9 rounded-xl text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
              activeTab === "billing"
                ? "bg-emerald-600 text-white shadow-xs"
                : "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
            }`}
          >
            <CreditCard className="w-4 h-4" />
            <span>Plan, Services &amp; Account</span>
          </button>
        </div>

        {/* TAB 1: Clinic Setup (only when status === pending) */}
        {activeTab === "setup" && insights.status === "pending" && (
          <section className="bg-white rounded-2xl border border-slate-200 shadow-xs p-6 sm:p-8 max-w-2xl space-y-6">
            <div className="space-y-1">
              <h1 className="text-xl font-bold text-slate-900">
                Launch Your Dedicated Clinic Subdomain
              </h1>
              <p className="text-sm text-slate-600">
                Set your clinic profile and claim your dedicated web address before inviting staff or sharing booking links.
              </p>
            </div>

            <form onSubmit={handleSetupSubmit} noValidate className="space-y-4">
              <div>
                <label
                  htmlFor="setup-clinic-name"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Clinic Name
                </label>
                <div className="relative flex items-center">
                  <Building2 className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
                  <input
                    id="setup-clinic-name"
                    type="text"
                    required
                    value={clinicName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setClinicName(val);
                      if (!slugEditedManually) {
                        setSlug(sanitizeSlugInput(val));
                      }
                    }}
                    placeholder="Apollo Specialty Clinic"
                    className="w-full h-10 pl-11 pr-3.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 focus:bg-white focus:outline-none focus:ring-4 focus:ring-emerald-500/10 focus:border-emerald-600"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="setup-location"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    City / Location
                  </label>
                  <div className="relative flex items-center">
                    <MapPin className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
                    <input
                      id="setup-location"
                      type="text"
                      required
                      value={location}
                      onChange={(e) => setLocation(e.target.value)}
                      placeholder="Bengaluru, IN"
                      className="w-full h-10 pl-11 pr-3.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 focus:bg-white focus:outline-none focus:ring-4 focus:ring-emerald-500/10 focus:border-emerald-600"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="setup-phone"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Official Contact Number
                  </label>
                  <div className="relative flex items-center">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
                    <input
                      id="setup-phone"
                      type="tel"
                      required
                      value={clinicPhone}
                      onChange={(e) => setClinicPhone(e.target.value)}
                      placeholder="+91 9876543210"
                      className="w-full h-10 pl-11 pr-3.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 focus:bg-white focus:outline-none focus:ring-4 focus:ring-emerald-500/10 focus:border-emerald-600"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label
                  htmlFor="setup-slug"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Subdomain Address
                </label>
                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <div className="relative flex-1 flex items-center">
                    <Globe className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
                    <input
                      id="setup-slug"
                      type="text"
                      required
                      value={slug}
                      onChange={(e) => {
                        setSlugEditedManually(true);
                        setSlug(sanitizeSlugInput(e.target.value));
                      }}
                      placeholder="apollo-clinic"
                      className="w-full h-10 pl-11 pr-3.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono text-slate-900 focus:bg-white focus:outline-none focus:ring-4 focus:ring-emerald-500/10 focus:border-emerald-600"
                    />
                  </div>
                  <span className="text-xs font-mono text-slate-600 bg-slate-100 border border-slate-200 px-3 h-10 inline-flex items-center rounded-xl shrink-0">
                    .{baseDomain}
                  </span>
                </div>

                <div className="mt-2 min-h-[20px] flex flex-wrap items-center gap-2 text-xs">
                  {checkingSlug && (
                    <span className="inline-flex items-center gap-1 text-slate-500">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Checking availability…</span>
                    </span>
                  )}
                  {!checkingSlug && slugCheck && slugCheck.available && (
                    <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>
                        {slugCheck.normalized_slug}.{baseDomain} is available
                      </span>
                    </span>
                  )}
                  {!checkingSlug && slugCheck && !slugCheck.available && (
                    <div className="space-y-1.5 w-full">
                      <p className="text-rose-600 font-medium">
                        {slugCheck.reason || "This subdomain is unavailable."}
                      </p>
                      {slugCheck.suggestions.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-slate-500">Try:</span>
                          {slugCheck.suggestions.map((suggestion) => (
                            <button
                              key={suggestion}
                              type="button"
                              onClick={() => {
                                setSlugEditedManually(true);
                                setSlug(suggestion);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-mono text-[11px] font-semibold border border-emerald-200 cursor-pointer"
                            >
                              {suggestion}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <button
                type="submit"
                disabled={submittingSetup || (slugCheck !== null && !slugCheck.available)}
                className="w-full h-11 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-sm disabled:opacity-50 cursor-pointer"
              >
                {submittingSetup && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Activate Clinic Subdomain</span>
              </button>
            </form>
          </section>
        )}

        {/* TAB 2: Overview KPIs */}
        {activeTab === "overview" && (
          <div className="space-y-6">
            {insights.status === "pending" ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Finish Clinic Setup to Activate Your Workspace
                  </h2>
                  <p className="text-xs text-slate-600 mt-1">
                    Claim your subdomain address in the Clinic Setup tab to unlock patient booking and your clinical dashboard.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab("setup")}
                  className="px-4 h-10 rounded-xl bg-emerald-600 text-white text-xs font-semibold shrink-0 cursor-pointer"
                >
                  Complete Clinic Setup
                </button>
              </div>
            ) : (
              clinicUrl && (
                <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Clinic Workspace Address
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={clinicUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-sm sm:text-base font-bold text-emerald-700 hover:underline inline-flex items-center gap-1"
                      >
                        <span>{clinicUrl}</span>
                        <ArrowUpRight className="w-4 h-4" />
                      </a>
                      <button
                        type="button"
                        onClick={() => void handleCopyUrl(clinicUrl)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-medium text-slate-700 cursor-pointer"
                      >
                        {copiedUrl ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>{copiedUrl ? "Copied" : "Copy"}</span>
                      </button>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleOpenClinicDashboard}
                    disabled={insights.status !== "active" || launchingDashboard}
                    className="inline-flex items-center justify-center gap-2 px-5 h-10 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    <ExternalLink className="w-4 h-4" />
                    <span>Open clinic dashboard</span>
                  </button>
                </div>
              )
            )}

            {/* KPI Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                  <span>Appointments Today</span>
                  <Calendar className="w-4 h-4 text-emerald-600" />
                </div>
                <p className="text-2xl font-bold text-slate-900">
                  {insights.kpis.appointments_today}
                </p>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                  <span>Last 7 Days</span>
                  <Activity className="w-4 h-4 text-teal-600" />
                </div>
                <p className="text-2xl font-bold text-slate-900">
                  {insights.kpis.appointments_7d}
                </p>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                  <span>Last 30 Days</span>
                  <BarChart3 className="w-4 h-4 text-sky-600" />
                </div>
                <p className="text-2xl font-bold text-slate-900">
                  {insights.kpis.appointments_30d}
                </p>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                  <span>Completion Rate</span>
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                </div>
                <p className="text-2xl font-bold text-slate-900">
                  {insights.kpis.completion_rate_30d.toFixed(1)}%
                </p>
              </div>
            </div>

            {/* Booked vs Completed + Staff Utilization */}
            <div className="grid md:grid-cols-2 gap-4">
              <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                <h2 className="text-sm font-bold text-slate-900">
                  30-Day Appointment Breakdown
                </h2>
                <div className="grid grid-cols-3 gap-3 text-center">
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                    <p className="text-xs text-slate-500">Booked</p>
                    <p className="text-lg font-bold text-slate-900 mt-1">
                      {insights.kpis.booked_30d}
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-100">
                    <p className="text-xs text-emerald-700">Completed</p>
                    <p className="text-lg font-bold text-emerald-800 mt-1">
                      {insights.kpis.completed_30d}
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-100">
                    <p className="text-xs text-rose-700">Cancelled</p>
                    <p className="text-lg font-bold text-rose-800 mt-1">
                      {insights.kpis.cancelled_30d}
                    </p>
                  </div>
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-slate-900">
                    Team &amp; Practitioner Utilisation
                  </h2>
                  <Users className="w-4 h-4 text-slate-400" />
                </div>
                <div className="grid grid-cols-3 gap-3 text-center">
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                    <p className="text-xs text-slate-500">Active Staff</p>
                    <p className="text-lg font-bold text-slate-900 mt-1">
                      {insights.kpis.active_staff_count}
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                    <p className="text-xs text-slate-500">Staff Doctors</p>
                    <p className="text-lg font-bold text-slate-900 mt-1">
                      {insights.kpis.active_doctors_count}
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-teal-50 border border-teal-100">
                    <p className="text-xs text-teal-700">Utilisation</p>
                    <p className="text-lg font-bold text-teal-800 mt-1">
                      {insights.kpis.staff_utilisation_30d.toFixed(0)}%
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: Plan, Services & Account Lifecycle */}
        {activeTab === "billing" && (
          <div className="space-y-6">
            <section className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Clinic Services &amp; Modules
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Control which capabilities are enabled across your clinic workspace.
                </p>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                {(
                  [
                    {
                      key: "service_appointment",
                      label: "Online Appointments",
                      desc: "Patient self-booking and slot management",
                    },
                    {
                      key: "service_video_consultation",
                      label: "Video Consultation",
                      desc: "Remote follow-up and tele-consults",
                    },
                    {
                      key: "service_medicine_inventory",
                      label: "Medicine Inventory",
                      desc: "Pharmacy and stock workflows",
                    },
                    {
                      key: "service_lab_reports",
                      label: "Lab Reports",
                      desc: "Diagnostic tracking and summaries",
                    },
                  ] as const
                ).map((item) => {
                  const enabled = insights.services[item.key];
                  return (
                    <label
                      key={item.key}
                      className="flex items-start justify-between gap-3 p-4 rounded-xl border border-slate-200 hover:bg-slate-50/70 cursor-pointer"
                    >
                      <div>
                        <p className="text-sm font-semibold text-slate-900">
                          {item.label}
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5">{item.desc}</p>
                      </div>
                      <input
                        type="checkbox"
                        checked={enabled}
                        disabled={savingServiceKey === item.key}
                        onChange={(e) =>
                          void handleToggleService(item.key, e.target.checked)
                        }
                        className="h-4 w-4 accent-emerald-600 mt-1 cursor-pointer"
                      />
                    </label>
                  );
                })}
              </div>
            </section>

            {/* Plan Card */}
            <section className="bg-white rounded-2xl border border-slate-200 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  Standard Clinic Plan
                </span>
                <h3 className="text-base font-bold text-slate-900">
                  Dedicated Subdomain &amp; Team Workspace
                </h3>
                <p className="text-xs text-slate-600">
                  Includes {clinicUrl || `*.${baseDomain}`}, isolated staff access, and audit logging.
                </p>
              </div>
              <div className="text-left sm:text-right">
                <p className="text-sm font-semibold text-slate-900">Active Plan</p>
                <p className="text-xs text-slate-500">Billing managed cleanly on apex</p>
              </div>
            </section>

            {/* Account Suspension & Deletion */}
            <section className="bg-white rounded-2xl border border-rose-200/80 p-6 space-y-5">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Clinic Workspace Status
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Temporarily pause your clinic workspace or permanently close your clinic account.
                </p>
              </div>

              {insights.status === "active" && (
                <div className="space-y-3">
                  {!showSuspendConfirm ? (
                    <button
                      type="button"
                      onClick={() => setShowSuspendConfirm(true)}
                      className="inline-flex items-center gap-2 px-4 h-10 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-xs font-semibold text-amber-900 cursor-pointer"
                    >
                      <PauseCircle className="w-4 h-4" />
                      <span>Suspend Clinic</span>
                    </button>
                  ) : (
                    <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-3">
                      <p className="text-xs font-semibold text-amber-950">
                        Suspending your clinic hides public booking and pauses all staff dashboard logins. You can reactivate anytime from here.
                      </p>
                      <input
                        type="text"
                        value={statusReason}
                        onChange={(e) => setStatusReason(e.target.value)}
                        placeholder="Optional reason (e.g. seasonal maintenance)"
                        className="w-full h-10 px-3.5 rounded-xl border border-amber-200 bg-white text-xs text-slate-900"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={updatingStatus}
                          onClick={() => void handleStatusChange("suspended")}
                          className="px-4 h-9 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold cursor-pointer"
                        >
                          {updatingStatus ? "Suspending…" : "Confirm Suspend"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowSuspendConfirm(false)}
                          className="px-3 h-9 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {insights.status === "suspended" && (
                <button
                  type="button"
                  disabled={updatingStatus}
                  onClick={() => void handleStatusChange("active")}
                  className="inline-flex items-center gap-2 px-4 h-10 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                >
                  <PlayCircle className="w-4 h-4" />
                  <span>Reactivate Clinic</span>
                </button>
              )}

              <div className="pt-4 border-t border-slate-100">
                {!showDeleteConfirm ? (
                  <button
                    type="button"
                    onClick={() => setShowDeleteConfirm(true)}
                    className="inline-flex items-center gap-2 px-4 h-10 rounded-xl border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Delete Clinic Account</span>
                  </button>
                ) : (
                  <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 space-y-3">
                    <p className="text-xs font-semibold text-rose-900">
                      This archives your clinic account and holds{" "}
                      <code className="font-mono">{insights.clinic.slug}</code> for 90 days. Type{" "}
                      <code className="font-mono">{insights.clinic.slug}</code> to confirm.
                    </p>
                    <input
                      type="text"
                      value={deleteConfirmSlug}
                      onChange={(e) => setDeleteConfirmSlug(e.target.value)}
                      placeholder={insights.clinic.slug}
                      className="w-full h-10 px-3.5 rounded-xl border border-rose-200 bg-white text-xs font-mono text-slate-900"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={
                          updatingStatus ||
                          deleteConfirmSlug.trim().toLowerCase() !== insights.clinic.slug
                        }
                        onClick={() => void handleStatusChange("deleted")}
                        className="px-4 h-9 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                      >
                        Permanently Delete Clinic
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowDeleteConfirm(false);
                          setDeleteConfirmSlug("");
                        }}
                        className="px-3 h-9 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
