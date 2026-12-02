"use client";

import React, { useId } from "react";
import {
  Save,
  Loader2,
  Building2,
  MapPin,
  Phone,
  Mail,
  Edit3,
} from "lucide-react";
import ImageUploader from "@/components/ui/ImageUploader";
import { DEFAULT_CLINIC_LOGO } from "@/lib/api";

export interface ClinicEditFormProps {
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
 * Clinic-centric edit form for updating clinic logo, name, location,
 * contact phone, contact email, and clinic overview.
 */
export default function ClinicEditForm({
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
      onSubmit={onSubmit}
      className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 sm:p-7 md:p-8 space-y-6"
    >
      {/* Top Form Header with Cancel and Save Buttons */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-5">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900 flex items-center gap-2">
            <Edit3 className="w-5 h-5 text-brand-600" />
            <span>Edit Clinic Profile</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Update your clinic branding, contact details, and clinic overview.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="px-4 py-2 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors min-h-[38px] disabled:opacity-50 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-5 py-2 bg-brand-600 hover:bg-brand-700 text-white text-xs sm:text-sm font-semibold rounded-xl shadow-xs transition-colors disabled:opacity-50 min-h-[38px] cursor-pointer"
          >
            {saving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Saving...</span>
              </>
            ) : (
              <>
                <Save className="w-4 h-4" />
                <span>Save Clinic Profile</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Clinic Logo / Icon Uploader */}
      <ImageUploader
        label="Clinic Logo / Icon"
        displaySrc={displayLogoUrl || DEFAULT_CLINIC_LOGO}
        fallbackSrc={DEFAULT_CLINIC_LOGO}
        alt="Clinic Logo Preview"
        uploadLabel={displayLogoUrl ? "Change Logo" : "Upload Logo"}
        resetLabel="Use Default Icon"
        showReset={Boolean(displayLogoUrl)}
        helperText="Uses the default clinic icon unless a custom logo is uploaded. Square PNG, JPG, or WebP under 2MB."
        disabled={saving}
        imageFit="contain"
        onFileSelect={onSelectLogoFile}
        onReset={onResetLogo}
        onError={onLogoError}
      />

      {/* Core Clinic Details Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {/* Clinic Name */}
        <div>
          <label
            htmlFor={clinicNameId}
            className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5"
          >
            Clinic / Hospital Name <span className="text-red-500">*</span>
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
              className="w-full h-11 pl-11 pr-3.5 border border-slate-200 hover:border-slate-300 rounded-xl text-sm text-slate-900 bg-slate-50/60 hover:bg-white focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-all shadow-2xs"
              placeholder="e.g. Apex Polyclinic & Care"
            />
          </div>
        </div>

        {/* Clinic Location */}
        <div>
          <label
            htmlFor={locationId}
            className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5"
          >
            Clinic Location / City
          </label>
          <div className="relative flex items-center group">
            <MapPin className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0" />
            <input
              id={locationId}
              type="text"
              maxLength={500}
              value={location}
              onChange={(e) => onLocationChange(e.target.value)}
              className="w-full h-11 pl-11 pr-3.5 border border-slate-200 hover:border-slate-300 rounded-xl text-sm text-slate-900 bg-slate-50/60 hover:bg-white focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-all shadow-2xs"
              placeholder="e.g. Indiranagar, Bangalore"
            />
          </div>
        </div>

        {/* Contact Phone */}
        <div>
          <label
            htmlFor={phoneId}
            className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5"
          >
            Contact Phone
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
              className="w-full h-11 pl-11 pr-3.5 border border-slate-200 hover:border-slate-300 rounded-xl text-sm text-slate-900 bg-slate-50/60 hover:bg-white focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-all shadow-2xs"
              placeholder="e.g. +91 98765 43210"
            />
          </div>
        </div>

        {/* Clinic Email */}
        <div>
          <label
            htmlFor={emailId}
            className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5"
          >
            Clinic Email
          </label>
          <div className="relative flex items-center group">
            <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0" />
            <input
              id={emailId}
              type="email"
              maxLength={255}
              value={email}
              onChange={(e) => onEmailChange(e.target.value)}
              className="w-full h-11 pl-11 pr-3.5 border border-slate-200 hover:border-slate-300 rounded-xl text-sm text-slate-900 bg-slate-50/60 hover:bg-white focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-all shadow-2xs"
              placeholder="e.g. care@apexpolyclinic.com"
            />
          </div>
        </div>
      </div>

      {/* Clinic Overview Textarea */}
      <div>
        <div className="flex items-center justify-between mb-1.5">
          <label
            htmlFor={bioId}
            className="block text-xs font-semibold text-slate-700 uppercase tracking-wider"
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
          rows={4}
          maxLength={500}
          value={bio}
          onChange={(e) => onBioChange(e.target.value)}
          className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500 transition-shadow leading-relaxed"
          placeholder="Describe your clinic, facilities, and patient care approach..."
        />
      </div>
    </form>
  );
}
