"use client";

import React, { useId } from "react";
import {
  Check,
  Loader2,
  Building2,
  MapPin,
  Phone,
  Mail,
} from "lucide-react";
import ImageUploader from "@/components/ui/ImageUploader";
import { DEFAULT_CLINIC_LOGO } from "@/lib/api";

export interface ClinicEditFormProps {
  id?: string;
  clinicName: string;
  location: string;
  phone: string;
  email: string;
  bio: string;
  displayLogoUrl: string | null;
  saving: boolean;
  onClinicNameChange: (val: string) => void;
  onLocationChange: (val: string) => void;
  onPhoneChange: (val: string) => void;
  onEmailChange: (val: string) => void;
  onBioChange: (val: string) => void;
  onSelectLogoFile: (file: File) => void;
  onResetLogo: () => void;
  onCancel: () => void;
  onSubmit: (e: React.FormEvent) => void;
  onLogoError: (msg: string) => void;
}

/**
 * Inline Clinic Profile edit card for updating clinic logo, name, location,
 * mobile/phone, email, and clinic overview.
 */
export default function ClinicEditForm({
  id = "clinic-profile-drawer",
  clinicName,
  location,
  phone,
  email,
  bio,
  displayLogoUrl,
  saving,
  onClinicNameChange,
  onLocationChange,
  onPhoneChange,
  onEmailChange,
  onBioChange,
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
  const bioId = useId();

  return (
    <form
      id={id}
      onSubmit={onSubmit}
      aria-label="Edit Clinic Profile"
      className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-xs flex flex-col gap-4"
    >
      {/* Left-accent section header */}
      <div className="flex items-center gap-2.5">
        <span
          className="w-1 h-5 rounded-full bg-brand-700 shrink-0"
          aria-hidden="true"
        />
        <h2 className="text-base font-bold text-slate-900">Clinic Profile</h2>
      </div>

      {/* Clinic Image Uploader */}
      <ImageUploader
        label="Clinic Image"
        displaySrc={displayLogoUrl || DEFAULT_CLINIC_LOGO}
        fallbackSrc={DEFAULT_CLINIC_LOGO}
        alt="Clinic Logo Preview"
        uploadLabel={displayLogoUrl ? "Change Logo" : "Upload Logo"}
        resetLabel="Use Default Icon"
        showReset={Boolean(displayLogoUrl)}
        helperText="PNG, JPG, or WebP under 2MB."
        disabled={saving}
        imageFit="contain"
        onFileSelect={onSelectLogoFile}
        onReset={onResetLogo}
        onError={onLogoError}
      />

      {/* Core Clinic Details Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
        {/* Clinic Name */}
        <div className="sm:col-span-2">
          <label
            htmlFor={clinicNameId}
            className="block text-[11px] font-semibold text-slate-600 uppercase tracking-wide mb-1"
          >
            Clinic Name <span className="text-rose-500">*</span>
          </label>
          <div className="relative flex items-center group">
            <Building2 className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0" />
            <input
              id={clinicNameId}
              type="text"
              required
              maxLength={255}
              value={clinicName}
              onChange={(e) => onClinicNameChange(e.target.value)}
              className="w-full h-10 pl-11 pr-3.5 border border-slate-200 hover:border-slate-300 rounded-lg text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600 transition-all shadow-2xs"
              placeholder="e.g. CareWell Heart Clinic"
            />
          </div>
        </div>

        {/* Location */}
        <div className="sm:col-span-2">
          <label
            htmlFor={locationId}
            className="block text-[11px] font-semibold text-slate-600 uppercase tracking-wide mb-1"
          >
            Location
          </label>
          <div className="relative flex items-center group">
            <MapPin className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0" />
            <input
              id={locationId}
              type="text"
              maxLength={500}
              value={location}
              onChange={(e) => onLocationChange(e.target.value)}
              className="w-full h-10 pl-11 pr-3.5 border border-slate-200 hover:border-slate-300 rounded-lg text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600 transition-all shadow-2xs"
              placeholder="e.g. 42 MG Road, Indiranagar, Bengaluru"
            />
          </div>
        </div>

        {/* Mobile */}
        <div>
          <label
            htmlFor={phoneId}
            className="block text-[11px] font-semibold text-slate-600 uppercase tracking-wide mb-1"
          >
            Mobile
          </label>
          <div className="relative flex items-center group">
            <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0" />
            <input
              id={phoneId}
              type="tel"
              maxLength={50}
              value={phone}
              onChange={(e) => {
                const val = e.target.value.replace(/[^\d+()\s-]/g, "");
                onPhoneChange(val);
              }}
              className="w-full h-10 pl-11 pr-3.5 border border-slate-200 hover:border-slate-300 rounded-lg font-mono text-xs text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600 transition-all shadow-2xs"
              placeholder="e.g. +91 98765 43210"
            />
          </div>
        </div>

        {/* Email */}
        <div>
          <label
            htmlFor={emailId}
            className="block text-[11px] font-semibold text-slate-600 uppercase tracking-wide mb-1"
          >
            Email
          </label>
          <div className="relative flex items-center group">
            <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0" />
            <input
              id={emailId}
              type="email"
              maxLength={255}
              value={email}
              onChange={(e) => onEmailChange(e.target.value)}
              className="w-full h-10 pl-11 pr-3.5 border border-slate-200 hover:border-slate-300 rounded-lg text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600 transition-all shadow-2xs"
              placeholder="e.g. admin@carewellheart.com"
            />
          </div>
        </div>

        {/* Clinic Overview Textarea */}
        <div className="sm:col-span-2">
          <div className="flex items-center justify-between mb-1">
            <label
              htmlFor={bioId}
              className="block text-[11px] font-semibold text-slate-600 uppercase tracking-wide"
            >
              About Clinic &amp; Care Philosophy
            </label>
            <span
              className={`text-[11px] font-medium ${
                bio.length >= 480 ? "text-amber-600 font-bold" : "text-slate-400"
              }`}
            >
              {bio.length} / 500 characters
            </span>
          </div>
          <textarea
            id={bioId}
            rows={3}
            maxLength={500}
            value={bio}
            onChange={(e) => onBioChange(e.target.value)}
            className="w-full px-3.5 py-2 border border-slate-200 hover:border-slate-300 rounded-lg text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600 transition-all leading-relaxed"
            placeholder="Describe your clinic, facilities, and patient care approach..."
          />
        </div>
      </div>

      {/* Bottom Form Actions */}
      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="px-4 py-2 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-1.5 px-4 sm:px-5 py-2 bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold rounded-lg shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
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
