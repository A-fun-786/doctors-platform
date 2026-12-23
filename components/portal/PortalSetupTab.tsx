"use client";

import React, { useEffect, useState } from "react";
import {
  Building2,
  CheckCircle2,
  Clock,
  Globe,
  Loader2,
  MapPin,
  Phone,
  Sparkles,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import {
  checkTenantSlugAvailability,
  getOwnerPortal,
  submitOwnerOnboarding,
  type OwnerPortalResponse,
  type SlugAvailabilityResponse,
} from "@/lib/api";
import {
  isValidClinicSlug,
  normalizeSlugValue,
  sanitizeSlugInput,
} from "@/lib/slugUtils";

export interface PortalSetupTabProps {
  initialClinicName: string;
  initialLocation: string;
  initialClinicPhone: string;
  initialSlug: string;
  baseDomain: string;
  onSetupComplete: (portal: OwnerPortalResponse, successMessage: string) => void;
  onError: (message: string | null) => void;
}

const INPUT_CLASS =
  "w-full h-10 pl-11 pr-3.5 bg-slate-50 border border-hospital-border rounded-xl text-sm text-hospital-textMain focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-colors";

export default function PortalSetupTab({
  initialClinicName,
  initialLocation,
  initialClinicPhone,
  initialSlug,
  baseDomain,
  onSetupComplete,
  onError,
}: PortalSetupTabProps) {
  const [clinicName, setClinicName] = useState(initialClinicName);
  const [location, setLocation] = useState(initialLocation);
  const [clinicPhone, setClinicPhone] = useState(initialClinicPhone);
  const [slug, setSlug] = useState(initialSlug);
  const [slugEditedManually, setSlugEditedManually] = useState(false);
  const [slugCheck, setSlugCheck] = useState<SlugAvailabilityResponse | null>(
    null
  );
  const [checkingSlug, setCheckingSlug] = useState(false);
  const [submittingSetup, setSubmittingSetup] = useState(false);

  useEffect(() => {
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
  }, [slug]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    onError(null);

    const cleanName = clinicName.trim();
    const cleanLocation = location.trim();
    const cleanPhone = clinicPhone.trim();
    const cleanSlug = normalizeSlugValue(slug);

    if (cleanName.length < 2) {
      onError("Enter your clinic name (at least 2 characters).");
      return;
    }
    if (cleanLocation.length < 2) {
      onError("Enter your clinic location or city.");
      return;
    }
    if (cleanPhone.replace(/\D/g, "").length < 7) {
      onError("Enter a valid official clinic contact number.");
      return;
    }
    if (!isValidClinicSlug(cleanSlug)) {
      onError(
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
      const refreshed = await getOwnerPortal();
      onSetupComplete(
        refreshed,
        `Your private clinic workspace (${refreshed.clinic.slug}.${baseDomain}) is active.`
      );
    } catch (err: unknown) {
      onError(
        err instanceof Error ? err.message : "Could not complete clinic setup."
      );
    } finally {
      setSubmittingSetup(false);
    }
  };

  return (
    <div className="grid lg:grid-cols-12 gap-4 sm:gap-5 items-start">
      <Card className="lg:col-span-7 rounded-xl border-hospital-border bg-hospital-card shadow-2xs">
        <CardHeader className="p-5 sm:p-6 pb-0 space-y-1.5">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-brand-50 border border-brand-100 text-brand-700 text-[11px] font-semibold w-fit">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Step 1 of 1 — Workspace Provisioning</span>
          </div>
          <CardTitle className="text-lg sm:text-xl text-hospital-textMain pt-1">
            Set Up Your Private Clinic Workspace
          </CardTitle>
          <CardDescription className="text-xs sm:text-sm text-hospital-textMuted">
            Configure your clinic details and reserve your dedicated workspace subdomain for your clinical dashboard and staff sign-in portal.
          </CardDescription>
        </CardHeader>

        <CardContent className="p-5 sm:p-6 pt-5">
          <form
            onSubmit={(e) => void handleSubmit(e)}
            noValidate
            className="space-y-4"
          >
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
                  className={INPUT_CLASS}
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
                    className={INPUT_CLASS}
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
                    className={INPUT_CLASS}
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
                    className={`${INPUT_CLASS} font-mono`}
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
              disabled={
                submittingSetup || (slugCheck !== null && !slugCheck.available)
              }
              className="w-full h-11 rounded-xl bg-gradient-to-r from-brand-600 to-brand-700 hover:from-brand-700 hover:to-brand-800 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-sm disabled:opacity-50 transition-all cursor-pointer"
            >
              {submittingSetup && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Activate Clinic Workspace</span>
            </button>
          </form>
        </CardContent>
      </Card>

      <Card className="lg:col-span-5 rounded-xl border-hospital-border bg-hospital-card p-5 shadow-2xs space-y-4">
        <div className="space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-brand-700">
            Workspace Preview
          </p>
          <h2 className="text-sm font-bold text-hospital-textMain">
            What You Unlock Next
          </h2>
          <p className="text-xs text-hospital-textMuted leading-relaxed">
            Your subdomain creates an isolated environment for your clinic staff and daily operations.
          </p>
        </div>

        <div className="rounded-xl bg-brand-50/60 border border-brand-200 p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-hospital-textMain truncate">
              {clinicName.trim() || "Your Clinic Name"}
            </span>
            <span className="px-2 py-0.5 rounded-full bg-white border border-brand-200 text-brand-700 text-[10px] font-semibold">
              Private Portal
            </span>
          </div>
          <div className="px-3 py-2 rounded-lg bg-white border border-hospital-border font-mono text-xs text-hospital-textMain truncate">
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
      </Card>
    </div>
  );
}
