"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { Check, ImagePlus, Loader2, RotateCcw } from "lucide-react";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  DEFAULT_MAX_IMAGE_BYTES,
  validateImageUploadFile,
} from "@/components/ui/ImageUploader";
import { getClinicInitials } from "./ClinicViewCard";

export interface ClinicEditFormProps {
  id?: string;
  clinicName: string;
  location: string;
  phone: string;
  email: string;
  displayLogoUrl: string | null;
  saving: boolean;
  onClinicNameChange: (val: string) => void;
  onLocationChange: (val: string) => void;
  onPhoneChange: (val: string) => void;
  onEmailChange: (val: string) => void;
  onSelectLogoFile: (file: File) => void;
  onResetLogo: () => void;
  onCancel: () => void;
  onSubmit: (e: React.FormEvent) => void;
  onLogoError: (msg: string) => void;
}

/**
 * Inline Clinic Profile edit card for updating clinic logo, name, location,
 * mobile/phone, and email.
 */
export default function ClinicEditForm({
  id = "clinic-profile-drawer",
  clinicName,
  location,
  phone,
  email,
  displayLogoUrl,
  saving,
  onClinicNameChange,
  onLocationChange,
  onPhoneChange,
  onEmailChange,
  onSelectLogoFile,
  onResetLogo,
  onCancel,
  onSubmit,
  onLogoError,
}: ClinicEditFormProps) {
  const clinicNameId = useId();
  const locationId = useId();
  const phoneId = useId();
  const emailId = useId();
  const fileInputId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const normalizedLogo = displayLogoUrl?.trim() || null;

  useEffect(() => {
    setImgFailed(false);
  }, [normalizedLogo]);

  const showLogoImage = Boolean(normalizedLogo && !imgFailed);
  const clinicInitials = getClinicInitials(clinicName || "Clinic");

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset input value unconditionally so re-selecting the same path always fires onChange
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
    if (!file) return;

    const validationError = validateImageUploadFile(file, DEFAULT_MAX_IMAGE_BYTES);
    if (validationError) {
      onLogoError(validationError);
      return;
    }

    onSelectLogoFile(file);
  };

  return (
    <form
      id={id}
      onSubmit={onSubmit}
      aria-label="Edit Clinic Profile"
      className="bg-hospital-card border border-hospital-border rounded-2xl p-4 sm:p-6 shadow-xs flex flex-col gap-4"
    >
      {/* Left-accent section header */}
      <div className="flex items-center gap-2.5">
        <span
          className="w-1 h-5 rounded-full bg-brand-700 shrink-0"
          aria-hidden="true"
        />
        <h2 className="text-base font-bold text-hospital-textMain">Clinic Profile</h2>
      </div>

      {/* Clinic Image Uploader */}
      <div className="flex items-center gap-3.5 sm:gap-4 p-3 sm:p-3.5 rounded-2xl bg-hospital-surface border border-hospital-border">
        <input
          id={fileInputId}
          ref={fileInputRef}
          type="file"
          accept={ALLOWED_IMAGE_MIME_TYPES.join(", ")}
          disabled={saving}
          aria-disabled={saving}
          className="hidden"
          onChange={handleFileChange}
        />

        <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-brand-100 text-brand-800 inline-flex items-center justify-center shrink-0 overflow-hidden">
          {showLogoImage && normalizedLogo ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={normalizedLogo}
              alt="Clinic Logo Preview"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <span className="font-display font-semibold text-base sm:text-lg tracking-tight select-none">
              {clinicInitials}
            </span>
          )}
        </div>

        <div className="flex flex-col gap-1 min-w-0">
          <label
            htmlFor={fileInputId}
            className="text-xs sm:text-sm font-semibold text-hospital-textMain"
          >
            Clinic Image
          </label>
          <div className="flex items-center gap-2.5 flex-wrap">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-hospital-card hover:bg-hospital-surface border border-hospital-border shadow-2xs text-xs font-semibold text-hospital-textMain transition-colors cursor-pointer disabled:opacity-50"
            >
              <ImagePlus
                className="w-3.5 h-3.5 text-hospital-textMuted"
                aria-hidden="true"
              />
              <span>Upload Image</span>
            </button>
            <span className="text-xs text-hospital-textSubtle">PNG, JPG, WebP (max 2MB)</span>
            {normalizedLogo && (
              <button
                type="button"
                onClick={onResetLogo}
                disabled={saving}
                className="inline-flex items-center gap-1 text-xs font-medium text-hospital-textMuted hover:text-hospital-textMain transition-colors cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Core Clinic Details Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
        {/* Clinic Name */}
        <div className="sm:col-span-2">
          <label
            htmlFor={clinicNameId}
            className="block text-[11px] font-semibold text-hospital-textMuted uppercase tracking-wide mb-1"
          >
            Clinic Name
          </label>
          <input
            id={clinicNameId}
            type="text"
            required
            maxLength={255}
            value={clinicName}
            onChange={(e) => onClinicNameChange(e.target.value)}
            className="w-full h-10 px-4 border border-hospital-border hover:border-hospital-borderDark rounded-2xl text-sm text-hospital-textMain bg-hospital-card focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600 transition-all shadow-2xs"
            placeholder="e.g. CareWell Heart Clinic"
          />
        </div>

        {/* Location */}
        <div className="sm:col-span-2">
          <label
            htmlFor={locationId}
            className="block text-[11px] font-semibold text-hospital-textMuted uppercase tracking-wide mb-1"
          >
            Location
          </label>
          <input
            id={locationId}
            type="text"
            maxLength={500}
            value={location}
            onChange={(e) => onLocationChange(e.target.value)}
            className="w-full h-10 px-4 border border-hospital-border hover:border-hospital-borderDark rounded-2xl text-sm text-hospital-textMain bg-hospital-card focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600 transition-all shadow-2xs"
            placeholder="e.g. 42 MG Road, Indiranagar, Bengaluru"
          />
        </div>

        {/* Mobile */}
        <div>
          <label
            htmlFor={phoneId}
            className="block text-[11px] font-semibold text-hospital-textMuted uppercase tracking-wide mb-1"
          >
            Mobile
          </label>
          <input
            id={phoneId}
            type="tel"
            maxLength={50}
            value={phone}
            onChange={(e) => {
              const val = e.target.value.replace(/[^\d+()\s-]/g, "");
              onPhoneChange(val);
            }}
            className="w-full h-10 px-4 border border-hospital-border hover:border-hospital-borderDark rounded-2xl font-mono text-xs text-hospital-textMain bg-hospital-card focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600 transition-all shadow-2xs"
            placeholder="e.g. +91 98765 43210"
          />
        </div>

        {/* Email */}
        <div>
          <label
            htmlFor={emailId}
            className="block text-[11px] font-semibold text-hospital-textMuted uppercase tracking-wide mb-1"
          >
            Email
          </label>
          <input
            id={emailId}
            type="email"
            maxLength={255}
            value={email}
            onChange={(e) => onEmailChange(e.target.value)}
            className="w-full h-10 px-4 border border-hospital-border hover:border-hospital-borderDark rounded-2xl text-sm text-hospital-textMain bg-hospital-card focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600 transition-all shadow-2xs"
            placeholder="e.g. admin@carewellheart.com"
          />
        </div>
      </div>

      {/* Bottom Form Actions */}
      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="px-4 py-2 text-xs font-semibold text-hospital-textMuted hover:text-hospital-textMain bg-hospital-card hover:bg-hospital-surface border border-hospital-border rounded-2xl transition-colors disabled:opacity-50 cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-1.5 px-4 sm:px-5 py-2 bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold rounded-2xl shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
        >
          {saving ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Saving...</span>
            </>
          ) : (
            <>
              <Check className="w-4 h-4" />
              <span>Save Profile</span>
            </>
          )}
        </button>
      </div>
    </form>
  );
}
