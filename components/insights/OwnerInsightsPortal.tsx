"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  FileText,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  Package,
  PauseCircle,
  Phone,
  PlayCircle,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingUp,
  Users,
  Video,
} from "lucide-react";
import BrandLogo from "@/components/brand/BrandLogo";
import Badge from "@/components/ui/Badge";
import StatusBanner from "@/components/ui/StatusBanner";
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
        `Your private clinic workspace (${refreshed.clinic.slug}.${baseDomain}) is active.`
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
          ? "Clinic suspended. Workspace access and staff logins are now paused."
          : "Clinic reactivated! Your private clinic workspace and staff portal are live again."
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
      <div className="min-h-screen flex items-center justify-center bg-hospital-surface px-4">
        <div className="flex flex-col items-center gap-3.5 text-hospital-textMuted">
          <div className="w-12 h-12 rounded-2xl bg-white border border-hospital-border shadow-xs flex items-center justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-brand-600" />
          </div>
          <p className="text-sm font-medium">Loading Owner Insights…</p>
        </div>
      </div>
    );
  }

  if (!insights) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-hospital-surface px-4">
        <div className="max-w-md w-full bg-hospital-card rounded-2xl border border-hospital-border shadow-sm p-6 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-100 flex items-center justify-center mx-auto">
            <AlertCircle className="w-6 h-6 text-rose-600" />
          </div>
          <div className="space-y-1">
            <h1 className="text-base font-bold text-hospital-textMain">
              Could not load Owner Portal
            </h1>
            <p className="text-sm text-hospital-textMuted">
              {error || "Unable to load account insights."}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadPortalData()}
            className="px-5 h-10 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold shadow-xs transition-colors cursor-pointer"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  const workspaceDomain = insights.clinic.slug
    ? `${insights.clinic.slug}.${baseDomain}`
    : null;
  const staffLoginUrl =
    insights.status !== "pending" && insights.clinic.slug
      ? buildClinicSubdomainUrl(insights.clinic.slug, "/login")
      : null;

  const total30dBreakdown =
    insights.kpis.booked_30d +
    insights.kpis.completed_30d +
    insights.kpis.cancelled_30d;
  const bookedPct =
    total30dBreakdown > 0
      ? Math.round((insights.kpis.booked_30d / total30dBreakdown) * 100)
      : 0;
  const completedPct =
    total30dBreakdown > 0
      ? Math.round((insights.kpis.completed_30d / total30dBreakdown) * 100)
      : 0;
  const cancelledPct =
    total30dBreakdown > 0
      ? Math.max(0, 100 - bookedPct - completedPct)
      : 0;
  const clampedUtilisation = Math.max(
    0,
    Math.min(100, insights.kpis.staff_utilisation_30d)
  );

  const serviceModules = [
    {
      key: "service_appointment",
      label: "Appointment Scheduling",
      desc: "Clinic visit booking, calendar slots, and daily queue management",
      icon: Calendar,
    },
    {
      key: "service_video_consultation",
      label: "Video Consultation",
      desc: "Remote follow-up visits and tele-consult workflows",
      icon: Video,
    },
    {
      key: "service_medicine_inventory",
      label: "Medicine Inventory",
      desc: "In-clinic pharmacy dispensing and stock tracking",
      icon: Package,
    },
    {
      key: "service_lab_reports",
      label: "Lab Reports",
      desc: "Diagnostic order tracking and clinical summaries",
      icon: FileText,
    },
  ] as const;

  const enabledModulesCount = serviceModules.filter(
    (m) => insights.services[m.key]
  ).length;

  return (
    <div className="min-h-screen bg-hospital-surface relative">
      {/* Subtle clinical atmosphere top gradient */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-gradient-to-b from-brand-50/60 via-brand-50/20 to-transparent"
      />

      {/* Top Navigation Bar */}
      <header className="bg-white/90 backdrop-blur-md border-b border-hospital-border sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <BrandLogo size="sm" />
            <div className="hidden sm:block h-5 w-px bg-slate-200" />
            <div className="min-w-0 flex items-center gap-2">
              <span className="text-sm font-bold text-hospital-textMain truncate">
                {insights.clinic.clinic_name || "Owner Insights Portal"}
              </span>
              <Badge
                variant={
                  insights.status === "active"
                    ? "default"
                    : insights.status === "suspended"
                      ? "warning"
                      : "outline"
                }
                className="rounded-full font-semibold capitalize shrink-0"
              >
                {insights.status}
              </Badge>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleOpenClinicDashboard}
              disabled={insights.status !== "active" || launchingDashboard}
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
              onClick={handleSignOut}
              title="Log out everywhere"
              className="inline-flex items-center gap-1.5 px-3 h-10 rounded-xl border border-hospital-border bg-white hover:bg-slate-50 text-xs font-semibold text-hospital-textMain transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4 text-hospital-textSubtle" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="relative max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {insights.status === "suspended" && (
          <div className="p-4 sm:p-5 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-2xs">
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
              onClick={() => void handleStatusChange("active")}
              disabled={updatingStatus}
              className="inline-flex items-center justify-center gap-1.5 px-4 h-10 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold shrink-0 transition-colors cursor-pointer"
            >
              <PlayCircle className="w-4 h-4" />
              <span>Reactivate Clinic</span>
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

        {/* Section Header + Navigation Tabs */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div
            role="tablist"
            aria-label="Owner Insights Sections"
            className="inline-flex flex-wrap gap-1.5 p-1.5 bg-white border border-hospital-border rounded-2xl shadow-2xs self-start"
          >
            {insights.status === "pending" && (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "setup"}
                onClick={() => setActiveTab("setup")}
                className={`px-4 h-9 rounded-xl text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                  activeTab === "setup"
                    ? "bg-brand-600 text-white shadow-xs"
                    : "text-hospital-textMuted hover:text-hospital-textMain hover:bg-slate-50"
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
                  ? "bg-brand-600 text-white shadow-xs"
                  : "text-hospital-textMuted hover:text-hospital-textMain hover:bg-slate-50"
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
                  ? "bg-brand-600 text-white shadow-xs"
                  : "text-hospital-textMuted hover:text-hospital-textMain hover:bg-slate-50"
              }`}
            >
              <CreditCard className="w-4 h-4" />
              <span>Plan, Services &amp; Account</span>
            </button>
          </div>

          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white border border-hospital-border text-xs text-hospital-textMuted shadow-2xs self-start sm:self-auto">
            <Lock className="w-3.5 h-3.5 text-brand-600 shrink-0" />
            <span className="font-medium">Private Clinic Operations Portal</span>
          </div>
        </div>

        {/* TAB 1: Clinic Setup (only when status === pending) */}
        {activeTab === "setup" && insights.status === "pending" && (
          <div className="grid lg:grid-cols-12 gap-6 items-start">
            <section className="lg:col-span-7 bg-hospital-card rounded-2xl border border-hospital-border shadow-xs p-6 sm:p-8 space-y-6">
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-brand-50 border border-brand-100 text-brand-700 text-[11px] font-semibold">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Step 1 of 1 — Workspace Provisioning</span>
                </div>
                <h1 className="text-xl sm:text-2xl font-bold text-hospital-textMain tracking-tight">
                  Set Up Your Private Clinic Workspace
                </h1>
                <p className="text-sm text-hospital-textMuted leading-relaxed">
                  Configure your clinic details and reserve your dedicated workspace subdomain for your clinical dashboard and staff sign-in portal.
                </p>
              </div>

              <form onSubmit={handleSetupSubmit} noValidate className="space-y-4">
                <div>
                  <label
                    htmlFor="setup-clinic-name"
                    className="block text-xs font-semibold text-hospital-textMain mb-1.5"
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
                      className="w-full h-10 pl-11 pr-3.5 bg-slate-50 border border-hospital-border rounded-xl text-sm text-hospital-textMain focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-colors"
                    />
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="setup-location"
                      className="block text-xs font-semibold text-hospital-textMain mb-1.5"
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
                        className="w-full h-10 pl-11 pr-3.5 bg-slate-50 border border-hospital-border rounded-xl text-sm text-hospital-textMain focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-colors"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="setup-phone"
                      className="block text-xs font-semibold text-hospital-textMain mb-1.5"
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
                        className="w-full h-10 pl-11 pr-3.5 bg-slate-50 border border-hospital-border rounded-xl text-sm text-hospital-textMain focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-colors"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="setup-slug"
                    className="block text-xs font-semibold text-hospital-textMain mb-1.5"
                  >
                    Workspace Subdomain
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
                        className="w-full h-10 pl-11 pr-3.5 bg-slate-50 border border-hospital-border rounded-xl text-sm font-mono text-hospital-textMain focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-colors"
                      />
                    </div>
                    <span className="text-xs font-mono text-hospital-textMuted bg-slate-100 border border-hospital-border px-3 h-10 inline-flex items-center rounded-xl shrink-0">
                      .{baseDomain}
                    </span>
                  </div>

                  <div className="mt-2 min-h-[20px] flex flex-wrap items-center gap-2 text-xs">
                    {checkingSlug && (
                      <span className="inline-flex items-center gap-1 text-hospital-textSubtle">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Checking availability…</span>
                      </span>
                    )}
                    {!checkingSlug && slugCheck && slugCheck.available && (
                      <span className="inline-flex items-center gap-1 text-brand-700 font-semibold">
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
                            <span className="text-hospital-textSubtle">Try:</span>
                            {slugCheck.suggestions.map((suggestion) => (
                              <button
                                key={suggestion}
                                type="button"
                                onClick={() => {
                                  setSlugEditedManually(true);
                                  setSlug(suggestion);
                                }}
                                className="px-2.5 py-1 rounded-lg bg-brand-50 hover:bg-brand-100 text-brand-800 font-mono text-[11px] font-semibold border border-brand-200 cursor-pointer"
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
                  className="w-full h-11 rounded-xl bg-gradient-to-r from-brand-600 to-brand-700 hover:from-brand-700 hover:to-brand-800 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-sm disabled:opacity-50 transition-all cursor-pointer"
                >
                  {submittingSetup && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>Activate Clinic Workspace</span>
                </button>
              </form>
            </section>

            {/* Live Workspace Preview Card */}
            <aside className="lg:col-span-5 bg-hospital-card rounded-2xl border border-hospital-border shadow-xs p-6 space-y-5">
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-brand-700">
                  Workspace Preview
                </p>
                <h2 className="text-base font-bold text-hospital-textMain">
                  What You Unlock Next
                </h2>
                <p className="text-xs text-hospital-textMuted leading-relaxed">
                  Your subdomain creates an isolated environment for your clinic staff and daily operations.
                </p>
              </div>

              <div className="rounded-xl bg-gradient-to-br from-brand-800 via-brand-700 to-brand-900 p-4 text-white space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-brand-100 truncate">
                    {clinicName.trim() || "Your Clinic Name"}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-white/15 border border-white/20 text-[10px] font-semibold">
                    Private Portal
                  </span>
                </div>
                <div className="px-3 py-2 rounded-lg bg-white/10 border border-white/15 font-mono text-xs text-white truncate">
                  {slug.trim() || "your-clinic"}.{baseDomain}/login
                </div>
              </div>

              <ul className="space-y-3 text-xs">
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-brand-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-hospital-textMain">
                      Clinical Dashboard &amp; Calendar
                    </p>
                    <p className="text-hospital-textMuted">
                      Manage doctor schedules, appointments, and daily visits.
                    </p>
                  </div>
                </li>
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-brand-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-hospital-textMain">
                      Dedicated Staff Sign-In Portal
                    </p>
                    <p className="text-hospital-textMuted">
                      Issue clinic-scoped User IDs for receptionists and staff doctors.
                    </p>
                  </div>
                </li>
                <li className="flex items-start gap-2.5">
                  <Clock className="w-4 h-4 text-hospital-textSubtle shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-hospital-textMain">
                      Public Clinic Website (Coming Soon)
                    </p>
                    <p className="text-hospital-textMuted">
                      Public patient-facing clinic websites are not enabled yet—your internal workspace is ready immediately.
                    </p>
                  </div>
                </li>
              </ul>
            </aside>
          </div>
        )}

        {/* TAB 2: Overview KPIs */}
        {activeTab === "overview" && (
          <div className="space-y-6">
            {insights.status === "pending" ? (
              <div className="bg-hospital-card rounded-2xl border border-hospital-border shadow-xs p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <h2 className="text-base font-bold text-hospital-textMain">
                    Finish Clinic Setup to Activate Your Workspace
                  </h2>
                  <p className="text-xs sm:text-sm text-hospital-textMuted">
                    Claim your workspace subdomain in Clinic Setup to unlock your clinical dashboard and staff sign-in portal.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab("setup")}
                  className="inline-flex items-center justify-center gap-1.5 px-5 h-10 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs sm:text-sm font-semibold shrink-0 transition-colors cursor-pointer"
                >
                  <span>Complete Clinic Setup</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            ) : (
              /* Private Clinic Workspace Hero Banner */
              <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-brand-800 via-brand-700 to-brand-900 p-6 sm:p-8 text-white shadow-sm">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -right-12 -bottom-16 w-72 h-72 rounded-full bg-white/10 blur-2xl"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute right-24 -top-16 w-48 h-48 rounded-full bg-brand-400/20 blur-2xl"
                />

                <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                  <div className="space-y-3 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/15 backdrop-blur-md border border-white/20 text-[11px] font-semibold text-white">
                        <ShieldCheck className="w-3.5 h-3.5 text-brand-200" />
                        <span>Private Workspace Active</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-brand-950/35 border border-white/15 text-[11px] font-medium text-brand-100">
                        <Clock className="w-3 h-3 text-brand-200" />
                        <span>Public Website: Coming Soon</span>
                      </span>
                    </div>

                    <div className="flex items-start sm:items-center gap-3.5">
                      <div className="w-12 h-12 rounded-2xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0 overflow-hidden">
                        {insights.clinic.clinic_logo_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={insights.clinic.clinic_logo_url}
                            alt={insights.clinic.clinic_name || "Clinic logo"}
                            className="w-full h-full object-contain bg-white p-1"
                          />
                        ) : (
                          <Building2 className="w-6 h-6 text-white" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight truncate">
                          {insights.clinic.clinic_name || "Your Clinic Workspace"}
                        </h1>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-brand-100 mt-1">
                          {workspaceDomain && (
                            <span className="inline-flex items-center gap-1 font-mono text-white/95">
                              <Globe className="w-3.5 h-3.5 text-brand-200 shrink-0" />
                              <span>{workspaceDomain}</span>
                            </span>
                          )}
                          {insights.clinic.location && (
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="w-3.5 h-3.5 text-brand-200 shrink-0" />
                              <span>{insights.clinic.location}</span>
                            </span>
                          )}
                          {insights.clinic.clinic_phone && (
                            <span className="inline-flex items-center gap-1">
                              <Phone className="w-3.5 h-3.5 text-brand-200 shrink-0" />
                              <span>{insights.clinic.clinic_phone}</span>
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row lg:flex-col xl:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
                    {staffLoginUrl && (
                      <button
                        type="button"
                        onClick={() => void handleCopyUrl(staffLoginUrl)}
                        className="inline-flex items-center justify-center gap-1.5 px-4 h-10 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-semibold transition-colors cursor-pointer"
                      >
                        {copiedUrl ? (
                          <Check className="w-3.5 h-3.5 text-brand-200" />
                        ) : (
                          <Copy className="w-3.5 h-3.5 text-brand-100" />
                        )}
                        <span>
                          {copiedUrl ? "Staff Login Copied" : "Copy Staff Login URL"}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleOpenClinicDashboard}
                      disabled={insights.status !== "active" || launchingDashboard}
                      className="inline-flex items-center justify-center gap-2 px-5 h-10 rounded-xl bg-white text-brand-900 hover:bg-brand-50 text-xs sm:text-sm font-bold shadow-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                    >
                      {launchingDashboard ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <ExternalLink className="w-4 h-4" />
                      )}
                      <span>Open clinic dashboard</span>
                    </button>
                  </div>
                </div>
              </section>
            )}

            {/* KPI Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-hospital-card rounded-2xl border border-hospital-border p-5 shadow-2xs hover:shadow-sm transition-shadow space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-hospital-textMuted">
                    Appointments Today
                  </span>
                  <div className="w-9 h-9 rounded-xl bg-brand-50 border border-brand-100 flex items-center justify-center shrink-0">
                    <Calendar className="w-4 h-4 text-brand-700" />
                  </div>
                </div>
                <div>
                  <p className="text-2xl sm:text-3xl font-extrabold text-hospital-textMain tabular-nums">
                    {insights.kpis.appointments_today}
                  </p>
                  <p className="text-[11px] text-hospital-textSubtle mt-1">
                    Active visits scheduled today
                  </p>
                </div>
              </div>

              <div className="bg-hospital-card rounded-2xl border border-hospital-border p-5 shadow-2xs hover:shadow-sm transition-shadow space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-hospital-textMuted">
                    Last 7 Days
                  </span>
                  <div className="w-9 h-9 rounded-xl bg-brand-50 border border-brand-100 flex items-center justify-center shrink-0">
                    <Activity className="w-4 h-4 text-brand-700" />
                  </div>
                </div>
                <div>
                  <p className="text-2xl sm:text-3xl font-extrabold text-hospital-textMain tabular-nums">
                    {insights.kpis.appointments_7d}
                  </p>
                  <p className="text-[11px] text-hospital-textSubtle mt-1">
                    Rolling weekly visit volume
                  </p>
                </div>
              </div>

              <div className="bg-hospital-card rounded-2xl border border-hospital-border p-5 shadow-2xs hover:shadow-sm transition-shadow space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-hospital-textMuted">
                    Last 30 Days
                  </span>
                  <div className="w-9 h-9 rounded-xl bg-brand-50 border border-brand-100 flex items-center justify-center shrink-0">
                    <BarChart3 className="w-4 h-4 text-brand-700" />
                  </div>
                </div>
                <div>
                  <p className="text-2xl sm:text-3xl font-extrabold text-hospital-textMain tabular-nums">
                    {insights.kpis.appointments_30d}
                  </p>
                  <p className="text-[11px] text-hospital-textSubtle mt-1">
                    Monthly active consultations
                  </p>
                </div>
              </div>

              <div className="bg-hospital-card rounded-2xl border border-hospital-border p-5 shadow-2xs hover:shadow-sm transition-shadow space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-hospital-textMuted">
                    Completion Rate
                  </span>
                  <div className="w-9 h-9 rounded-xl bg-brand-50 border border-brand-100 flex items-center justify-center shrink-0">
                    <TrendingUp className="w-4 h-4 text-brand-700" />
                  </div>
                </div>
                <div>
                  <p className="text-2xl sm:text-3xl font-extrabold text-hospital-textMain tabular-nums">
                    {insights.kpis.completion_rate_30d.toFixed(1)}%
                  </p>
                  <p className="text-[11px] text-hospital-textSubtle mt-1">
                    Completed vs booked (30d)
                  </p>
                </div>
              </div>
            </div>

            {/* Booked vs Completed + Staff Utilization */}
            <div className="grid md:grid-cols-2 gap-4">
              <div className="bg-hospital-card rounded-2xl border border-hospital-border p-5 sm:p-6 shadow-2xs space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-hospital-textMain">
                      30-Day Appointment Breakdown
                    </h2>
                    <p className="text-xs text-hospital-textSubtle mt-0.5">
                      Visit outcomes across the past 30 days
                    </p>
                  </div>
                  <span className="text-xs font-semibold text-hospital-textMuted tabular-nums bg-slate-100 px-2.5 py-1 rounded-lg">
                    {total30dBreakdown} total
                  </span>
                </div>

                {/* Proportional outcome bar */}
                <div className="space-y-1.5">
                  <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
                    {total30dBreakdown > 0 ? (
                      <>
                        <div
                          style={{ width: `${completedPct}%` }}
                          className="bg-brand-600 h-full transition-all"
                          title={`Completed: ${insights.kpis.completed_30d}`}
                        />
                        <div
                          style={{ width: `${bookedPct}%` }}
                          className="bg-slate-400 h-full transition-all"
                          title={`Booked: ${insights.kpis.booked_30d}`}
                        />
                        <div
                          style={{ width: `${cancelledPct}%` }}
                          className="bg-rose-400 h-full transition-all"
                          title={`Cancelled: ${insights.kpis.cancelled_30d}`}
                        />
                      </>
                    ) : (
                      <div className="w-full h-full bg-slate-200" />
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3 text-center">
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100">
                    <p className="text-xs font-medium text-hospital-textMuted">Booked</p>
                    <p className="text-xl font-bold text-hospital-textMain mt-1 tabular-nums">
                      {insights.kpis.booked_30d}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-xl bg-brand-50 border border-brand-100">
                    <p className="text-xs font-medium text-brand-700">Completed</p>
                    <p className="text-xl font-bold text-brand-800 mt-1 tabular-nums">
                      {insights.kpis.completed_30d}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-100">
                    <p className="text-xs font-medium text-rose-700">Cancelled</p>
                    <p className="text-xl font-bold text-rose-800 mt-1 tabular-nums">
                      {insights.kpis.cancelled_30d}
                    </p>
                  </div>
                </div>
              </div>

              <div className="bg-hospital-card rounded-2xl border border-hospital-border p-5 sm:p-6 shadow-2xs space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-hospital-textMain">
                      Team &amp; Practitioner Utilisation
                    </h2>
                    <p className="text-xs text-hospital-textSubtle mt-0.5">
                      Active team roster and 30-day slot capacity usage
                    </p>
                  </div>
                  <div className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                    <Users className="w-4 h-4 text-hospital-textMuted" />
                  </div>
                </div>

                {/* Utilisation progress bar */}
                <div className="space-y-1.5">
                  <div className="h-2.5 w-full rounded-full bg-brand-100 overflow-hidden">
                    <div
                      style={{ width: `${clampedUtilisation}%` }}
                      className="h-full rounded-full bg-brand-600 transition-all"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3 text-center">
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100">
                    <p className="text-xs font-medium text-hospital-textMuted">Active Staff</p>
                    <p className="text-xl font-bold text-hospital-textMain mt-1 tabular-nums">
                      {insights.kpis.active_staff_count}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100">
                    <p className="text-xs font-medium text-hospital-textMuted">Staff Doctors</p>
                    <p className="text-xl font-bold text-hospital-textMain mt-1 tabular-nums">
                      {insights.kpis.active_doctors_count}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-xl bg-brand-50 border border-brand-100">
                    <p className="text-xs font-medium text-brand-700">Utilisation</p>
                    <p className="text-xl font-bold text-brand-800 mt-1 tabular-nums">
                      {insights.kpis.staff_utilisation_30d.toFixed(0)}%
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Operational Summary Footer Card (Staff Access + Enabled Modules) */}
            {insights.status !== "pending" && (
              <div className="grid md:grid-cols-2 gap-4">
                <div className="bg-hospital-card rounded-2xl border border-hospital-border p-5 shadow-2xs flex flex-col justify-between gap-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <KeyRound className="w-4 h-4 text-brand-700 shrink-0" />
                        <h3 className="text-sm font-bold text-hospital-textMain">
                          Staff Sign-In Portal
                        </h3>
                      </div>
                      <p className="text-xs text-hospital-textMuted">
                        Share this private login address with receptionists and staff doctors.
                      </p>
                    </div>
                  </div>
                  {staffLoginUrl && (
                    <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-hospital-border">
                      <span className="text-xs font-mono text-hospital-textMain truncate">
                        {staffLoginUrl}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyUrl(staffLoginUrl)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-hospital-border text-xs font-semibold text-hospital-textMain shrink-0 transition-colors cursor-pointer"
                      >
                        {copiedUrl ? (
                          <Check className="w-3.5 h-3.5 text-brand-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5 text-hospital-textSubtle" />
                        )}
                        <span>{copiedUrl ? "Copied" : "Copy"}</span>
                      </button>
                    </div>
                  )}
                </div>

                <div className="bg-hospital-card rounded-2xl border border-hospital-border p-5 shadow-2xs flex flex-col justify-between gap-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <h3 className="text-sm font-bold text-hospital-textMain">
                        Active Clinic Modules ({enabledModulesCount}/{serviceModules.length})
                      </h3>
                      <p className="text-xs text-hospital-textMuted">
                        Internal capabilities enabled for your clinic dashboard.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab("billing")}
                      className="text-xs font-semibold text-brand-700 hover:text-brand-800 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      <span>Configure</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {serviceModules.map((mod) => {
                      const active = insights.services[mod.key];
                      return (
                        <Badge
                          key={mod.key}
                          variant={active ? "default" : "outline"}
                          className="rounded-full px-2.5 py-1 font-medium"
                        >
                          {mod.label}
                        </Badge>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: Plan, Services & Account Lifecycle */}
        {activeTab === "billing" && (
          <div className="space-y-6">
            <section className="bg-hospital-card rounded-2xl border border-hospital-border shadow-2xs p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-hospital-textMain">
                    Clinic Services &amp; Modules
                  </h2>
                  <p className="text-xs text-hospital-textMuted mt-0.5">
                    Control which internal workflows and clinical capabilities are active in your clinic dashboard.
                  </p>
                </div>
                <Badge variant="outline" className="rounded-full px-3 py-1 self-start sm:self-auto">
                  {enabledModulesCount} of {serviceModules.length} enabled
                </Badge>
              </div>

              <div className="grid sm:grid-cols-2 gap-3.5">
                {serviceModules.map((item) => {
                  const enabled = insights.services[item.key];
                  const Icon = item.icon;
                  return (
                    <label
                      key={item.key}
                      className={`flex items-start justify-between gap-3 p-4 rounded-xl border transition-colors cursor-pointer ${
                        enabled
                          ? "bg-brand-50/40 border-brand-200 hover:bg-brand-50/70"
                          : "bg-white border-hospital-border hover:bg-slate-50/70"
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <div
                          className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${
                            enabled
                              ? "bg-brand-50 border-brand-200 text-brand-700"
                              : "bg-slate-50 border-slate-200 text-slate-500"
                          }`}
                        >
                          <Icon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-sm font-semibold text-hospital-textMain">
                              {item.label}
                            </p>
                            <Badge
                              variant={enabled ? "default" : "outline"}
                              className="rounded-full text-[10px]"
                            >
                              {enabled ? "Active" : "Off"}
                            </Badge>
                          </div>
                          <p className="text-xs text-hospital-textMuted mt-1">
                            {item.desc}
                          </p>
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={enabled}
                        disabled={savingServiceKey === item.key}
                        onChange={(e) =>
                          void handleToggleService(item.key, e.target.checked)
                        }
                        className="h-4 w-4 accent-brand-600 mt-1 shrink-0 cursor-pointer"
                      />
                    </label>
                  );
                })}
              </div>

              <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-slate-50 border border-hospital-border text-xs text-hospital-textMuted">
                <Clock className="w-4 h-4 text-hospital-textSubtle shrink-0 mt-0.5" />
                <span>
                  Public-facing clinic websites and online patient self-booking are currently disabled. These toggles configure your internal clinical dashboard and team workflows.
                </span>
              </div>
            </section>

            {/* Plan Card */}
            <section className="bg-hospital-card rounded-2xl border border-hospital-border shadow-2xs p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <Badge variant="default" className="rounded-full px-2.5 font-semibold">
                  Standard Clinic Plan
                </Badge>
                <h3 className="text-base font-bold text-hospital-textMain">
                  Private Clinic Workspace &amp; Team Portal
                </h3>
                <p className="text-xs text-hospital-textMuted">
                  Includes {workspaceDomain || `*.${baseDomain}`}, isolated staff access, and audit logging. Public clinic website support coming soon.
                </p>
              </div>
              <div className="text-left sm:text-right shrink-0">
                <p className="text-sm font-semibold text-hospital-textMain">Active Plan</p>
                <p className="text-xs text-hospital-textSubtle">Billing managed cleanly on apex</p>
              </div>
            </section>

            {/* Account Suspension & Deletion */}
            <section className="bg-hospital-card rounded-2xl border border-rose-200/80 shadow-2xs p-6 space-y-5">
              <div>
                <h2 className="text-base font-bold text-hospital-textMain">
                  Clinic Workspace Status
                </h2>
                <p className="text-xs text-hospital-textMuted mt-0.5">
                  Temporarily pause your clinic workspace or permanently close your clinic account.
                </p>
              </div>

              {insights.status === "active" && (
                <div className="space-y-3">
                  {!showSuspendConfirm ? (
                    <button
                      type="button"
                      onClick={() => setShowSuspendConfirm(true)}
                      className="inline-flex items-center gap-2 px-4 h-10 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-xs font-semibold text-amber-900 transition-colors cursor-pointer"
                    >
                      <PauseCircle className="w-4 h-4" />
                      <span>Suspend Clinic</span>
                    </button>
                  ) : (
                    <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-3">
                      <p className="text-xs font-semibold text-amber-950">
                        Suspending your clinic pauses clinic workspace access and all staff dashboard logins. You can reactivate anytime from here.
                      </p>
                      <input
                        type="text"
                        value={statusReason}
                        onChange={(e) => setStatusReason(e.target.value)}
                        placeholder="Optional reason (e.g. seasonal maintenance)"
                        className="w-full h-10 px-3.5 rounded-xl border border-amber-200 bg-white text-xs text-hospital-textMain"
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
                          className="px-3 h-9 rounded-lg border border-hospital-border bg-white text-xs font-medium text-hospital-textMain cursor-pointer"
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
                  className="inline-flex items-center gap-2 px-4 h-10 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold transition-colors cursor-pointer"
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
                    className="inline-flex items-center gap-2 px-4 h-10 rounded-xl border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold transition-colors cursor-pointer"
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
                      className="w-full h-10 px-3.5 rounded-xl border border-rose-200 bg-white text-xs font-mono text-hospital-textMain"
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
                        className="px-3 h-9 rounded-lg border border-hospital-border bg-white text-xs font-medium text-hospital-textMain cursor-pointer"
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
