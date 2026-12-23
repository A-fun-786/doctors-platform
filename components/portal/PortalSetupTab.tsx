"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Eye,
  ImagePlus,
  Loader2,
  Rocket,
  Upload,
  X,
} from "lucide-react";
import Badge from "@/components/ui/Badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { CountryPhoneInput } from "@/components/ui/CountryPhoneInput";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  validateImageUploadFile,
} from "@/components/ui/ImageUploader";
import Modal from "@/components/ui/Modal";
import { useBufferedImageUpload } from "@/hooks/useBufferedImageUpload";
import {
  checkTenantSlugAvailability,
  getOwnerPortal,
  submitOwnerOnboarding,
  uploadOwnerClinicLogo,
  type OwnerPortalResponse,
  type SlugAvailabilityResponse,
} from "@/lib/api";
import { validateStaffPhoneValue } from "@/lib/phone";
import {
  isValidClinicSlug,
  normalizeSlugValue,
  sanitizeSlugInput,
} from "@/lib/slugUtils";
import PortalSetupPreviewCard from "./PortalSetupPreviewCard";

export interface PortalSetupTabProps {
  initialClinicName: string;
  initialLocation: string;
  initialClinicPhone: string;
  initialSlug: string;
  initialClinicLogoUrl?: string | null;
  baseDomain: string;
  onSetupComplete: (portal: OwnerPortalResponse, successMessage: string) => void;
  onError: (message: string | null) => void;
}

const INPUT_CLASS =
  "w-full h-10 px-3.5 bg-slate-50/80 border border-hospital-border rounded-xl text-sm text-hospital-textMain placeholder:text-hospital-textSubtle focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-colors";

export default function PortalSetupTab({
  initialClinicName,
  initialLocation,
  initialClinicPhone,
  initialSlug,
  initialClinicLogoUrl = null,
  baseDomain,
  onSetupComplete,
  onError,
}: PortalSetupTabProps) {
  const [clinicName, setClinicName] = useState(initialClinicName);
  const [location, setLocation] = useState(initialLocation);
  const [clinicPhone, setClinicPhone] = useState(initialClinicPhone);
  const [phoneTouched, setPhoneTouched] = useState(false);
  const [slug, setSlug] = useState(initialSlug);
  const [slugEditedManually, setSlugEditedManually] = useState(false);
  const [slugCheck, setSlugCheck] = useState<SlugAvailabilityResponse | null>(
    null
  );
  const [checkingSlug, setCheckingSlug] = useState(false);
  const [submittingSetup, setSubmittingSetup] = useState(false);
  const [showMobilePreview, setShowMobilePreview] = useState(false);
  const [logoImgError, setLogoImgError] = useState(false);

  const {
    pendingFile: pendingLogoFile,
    previewUrl: pendingLogoPreviewUrl,
    selectFile: selectLogoFile,
    clearPending: clearPendingLogo,
  } = useBufferedImageUpload();
  const displayLogoUrl = pendingLogoPreviewUrl || initialClinicLogoUrl || null;

  const logoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setLogoImgError(false);
  }, [displayLogoUrl]);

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

  const handleLogoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    onError(null);
    const validationError = validateImageUploadFile(file);
    if (validationError) {
      onError(validationError);
      return;
    }

    selectLogoFile(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    onError(null);
    setPhoneTouched(true);

    const cleanName = clinicName.trim();
    const cleanLocation = location.trim();
    const cleanSlug = normalizeSlugValue(slug);

    if (cleanName.length < 2) {
      onError("Enter your clinic name (at least 2 characters).");
      return;
    }
    if (cleanLocation.length < 2) {
      onError("Enter your clinic location or city.");
      return;
    }
    const phoneError = validateStaffPhoneValue(clinicPhone, true);
    if (phoneError) {
      onError(phoneError);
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
      let uploadedLogoKey: string | undefined;
      if (pendingLogoFile) {
        const uploadRes = await uploadOwnerClinicLogo(pendingLogoFile);
        uploadedLogoKey = uploadRes.storage_path || uploadRes.clinic_logo_url;
      }

      await submitOwnerOnboarding({
        clinic_name: cleanName,
        location: cleanLocation,
        clinic_phone: clinicPhone.trim(),
        slug: cleanSlug,
        ...(uploadedLogoKey ? { clinic_logo_url: uploadedLogoKey } : {}),
      });
      clearPendingLogo();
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

  const profileReady =
    clinicName.trim().length >= 2 &&
    location.trim().length >= 2 &&
    !validateStaffPhoneValue(clinicPhone, true);
  const normalizedPreviewSlug = normalizeSlugValue(slug) || "your-clinic";
  const subdomainReady =
    isValidClinicSlug(normalizeSlugValue(slug)) &&
    !checkingSlug &&
    slugCheck?.available === true;

  const previewCard = (
    <PortalSetupPreviewCard
      clinicName={clinicName}
      location={location}
      clinicPhone={clinicPhone}
      normalizedSlug={normalizedPreviewSlug}
      baseDomain={baseDomain}
      logoUrl={displayLogoUrl}
      profileReady={profileReady}
      subdomainReady={subdomainReady}
    />
  );

  return (
    <div className="grid lg:grid-cols-12 gap-4 sm:gap-5 items-start">
      <Card className="lg:col-span-7 rounded-2xl border-hospital-border bg-hospital-card shadow-2xs">
        <CardHeader className="p-5 sm:p-6 pb-0 sm:pb-0 space-y-1.5">
          <Badge
            variant="default"
            className="rounded-full px-3 py-1 gap-2 text-xs font-semibold w-fit"
          >
            <span
              className="w-1.5 h-1.5 rounded-full bg-brand-600"
              aria-hidden="true"
            />
            <span>Step 1 of 1 — Workspace Provisioning</span>
          </Badge>
          <CardTitle className="text-xl sm:text-2xl font-bold tracking-tight text-hospital-textMain pt-0.5">
            Set Up Your Private Clinic Workspace
          </CardTitle>
          <CardDescription className="text-xs sm:text-sm text-hospital-textMuted">
            Configure your clinic branding, details, and dedicated workspace subdomain for your clinical dashboard and staff sign-in portal.
          </CardDescription>
        </CardHeader>

        <CardContent className="p-5 sm:p-6 pt-4 sm:pt-4">
          <form
            onSubmit={(e) => void handleSubmit(e)}
            noValidate
            className="space-y-4"
          >
            <div>
              <span className="block text-xs font-semibold text-hospital-textMain mb-1.5">
                Clinic Logo
              </span>
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/50 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-xl bg-brand-50 border border-brand-100 text-brand-600 flex items-center justify-center shrink-0 overflow-hidden">
                    {displayLogoUrl && !logoImgError ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={displayLogoUrl}
                        alt="Clinic logo preview"
                        onError={() => setLogoImgError(true)}
                        className="w-full h-full object-contain bg-white p-0.5"
                      />
                    ) : (
                      <ImagePlus className="w-5 h-5" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-hospital-textMain">
                      Upload your clinic logo
                    </p>
                    <p className="text-[11px] text-hospital-textMuted">
                      PNG, JPG, JPEG, or WebP (max 2 MB)
                    </p>
                  </div>
                </div>

                <input
                  ref={logoInputRef}
                  type="file"
                  accept={ALLOWED_IMAGE_MIME_TYPES.join(",")}
                  onChange={handleLogoFileChange}
                  className="hidden"
                  aria-label="Upload clinic logo file"
                />

                <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
                  {pendingLogoFile && (
                    <button
                      type="button"
                      onClick={() => {
                        clearPendingLogo();
                        onError(null);
                      }}
                      disabled={submittingSetup}
                      className="px-2.5 h-9 rounded-xl bg-white border border-hospital-border hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 text-xs font-semibold text-hospital-textMuted inline-flex items-center justify-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                      aria-label="Remove selected clinic logo"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Remove</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => logoInputRef.current?.click()}
                    disabled={submittingSetup}
                    className="flex-1 sm:flex-initial px-3.5 h-9 rounded-xl bg-white border border-hospital-border hover:bg-slate-50 text-xs font-semibold text-hospital-textMain inline-flex items-center justify-center gap-1.5 shadow-2xs transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Upload className="w-3.5 h-3.5 text-brand-600" />
                    <span>{displayLogoUrl ? "Change Logo" : "Upload Logo"}</span>
                  </button>
                </div>
              </div>
            </div>

            <div>
              <label
                htmlFor="setup-clinic-name"
                className="block text-xs font-semibold text-hospital-textMain mb-1.5"
              >
                Clinic Name
              </label>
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
                placeholder="CareWell Heart Clinic"
                className={INPUT_CLASS}
              />
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="setup-location"
                  className="block text-xs font-semibold text-hospital-textMain mb-1.5"
                >
                  City / Location
                </label>
                <input
                  id="setup-location"
                  type="text"
                  required
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Bengaluru"
                  className={INPUT_CLASS}
                />
              </div>

              <div>
                <label
                  htmlFor="setup-phone"
                  className="block text-xs font-semibold text-hospital-textMain mb-1.5"
                >
                  Official Contact Number
                </label>
                <CountryPhoneInput
                  id="setup-phone"
                  value={clinicPhone}
                  onChange={setClinicPhone}
                  onBlur={() => setPhoneTouched(true)}
                  touched={phoneTouched}
                  required
                  ariaLabel="Official Contact Number"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="setup-slug"
                className="block text-xs font-semibold text-hospital-textMain mb-1.5"
              >
                Workspace Subdomain
              </label>
              <div className="flex items-stretch rounded-xl border border-hospital-border bg-slate-50/80 focus-within:bg-white focus-within:ring-4 focus-within:ring-brand-500/10 focus-within:border-brand-600 overflow-hidden transition-colors">
                <input
                  id="setup-slug"
                  type="text"
                  required
                  value={slug}
                  onChange={(e) => {
                    setSlugEditedManually(true);
                    setSlug(sanitizeSlugInput(e.target.value));
                  }}
                  placeholder="carewell-heart-clinic"
                  className="flex-1 min-w-0 h-10 px-3.5 bg-transparent text-sm font-mono text-hospital-textMain focus:outline-none"
                />
                <span className="px-3.5 h-10 bg-slate-100/80 border-l border-hospital-border inline-flex items-center text-xs font-mono text-hospital-textMuted shrink-0">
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
                  <span className="inline-flex items-center gap-1.5 text-brand-700 font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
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

            <div className="pt-1 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => setShowMobilePreview(true)}
                className="lg:hidden w-full h-11 rounded-xl bg-white border border-hospital-border hover:bg-slate-50 text-hospital-textMain font-semibold text-sm flex items-center justify-center gap-2 shadow-2xs transition-colors cursor-pointer"
              >
                <Eye className="w-4 h-4 text-brand-600" aria-hidden="true" />
                <span>Preview Workspace</span>
              </button>

              <button
                type="submit"
                disabled={
                  submittingSetup || (slugCheck !== null && !slugCheck.available)
                }
                className="w-full lg:w-auto px-6 h-11 rounded-xl bg-gradient-to-r from-brand-600 to-brand-700 hover:from-brand-700 hover:to-brand-800 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-sm disabled:opacity-50 transition-all cursor-pointer"
              >
                {submittingSetup ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Rocket className="w-4 h-4" aria-hidden="true" />
                )}
                <span>Activate Clinic Workspace</span>
              </button>
            </div>
          </form>
        </CardContent>
      </Card>

      <div className="hidden lg:block lg:col-span-5">{previewCard}</div>

      <Modal
        isOpen={showMobilePreview}
        onClose={() => setShowMobilePreview(false)}
        title="Live Clinic Preview"
        maxWidth="md"
      >
        {previewCard}
      </Modal>
    </div>
  );
}
