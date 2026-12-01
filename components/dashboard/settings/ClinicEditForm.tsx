"use client";

import React, { useRef } from "react";
import {
  Save,
  Loader2,
  Building2,
  MapPin,
  Phone,
  Edit3,
  Camera,
  RotateCcw,
} from "lucide-react";
import { DEFAULT_CLINIC_LOGO } from "@/lib/api";

const ALLOWED_ICON_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

export interface ClinicEditFormProps {
  clinicName: string;
  location: string;
  phone: string;
  bio: string;
  displayIconUrl: string | null;
  saving: boolean;
  onClinicNameChange: (val: string) => void;
  onLocationChange: (val: string) => void;
  onPhoneChange: (val: string) => void;
  onBioChange: (val: string) => void;
  onSelectIconFile: (file: File) => void;
  onResetIcon: () => void;
  onCancel: () => void;
  onSubmit: (e: React.FormEvent) => void;
  onIconError: (msg: string) => void;
}

/**
 * Clinic-centric edit form for updating clinic logo/icon, name, location,
 * contact phone, and clinic overview.
 */
export default function ClinicEditForm({
  clinicName,
  location,
  phone,
  bio,
  displayIconUrl,
  saving,
  onClinicNameChange,
  onLocationChange,
  onPhoneChange,
  onBioChange,
  onSelectIconFile,
  onResetIcon,
  onCancel,
  onSubmit,
  onIconError,
}: ClinicEditFormProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
    if (!file) return;

    if (!ALLOWED_ICON_TYPES.has(file.type)) {
      onIconError("Please select a valid image file (PNG, JPG, or WebP).");
      return;
    }

    if (file.size > 2 * 1024 * 1024) {
      onIconError("Image file size should be less than 2MB.");
      return;
    }

    onSelectIconFile(file);
  };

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
            Update your clinic branding, contact details, and services visible to patients.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="px-4 py-2 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors min-h-[38px] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-5 py-2 bg-brand-600 hover:bg-brand-700 text-white text-xs sm:text-sm font-semibold rounded-xl shadow-xs transition-colors disabled:opacity-50 min-h-[38px]"
          >
            {saving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Saving...</span>
              </>
            ) : (
              <>
                <Save className="w-4 h-4" />
                <span>Save Profile</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Clinic Logo / Icon Uploader (Default icon or custom upload) */}
      <div className="p-4 sm:p-5 rounded-xl bg-slate-50 border border-slate-200">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png, image/jpeg, image/webp"
          className="hidden"
          onChange={handleFileChange}
        />

        <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-3">
          Clinic Logo / Icon
        </label>

        <div className="flex flex-col sm:flex-row items-center gap-4">
          <div className="relative w-16 h-16 sm:w-20 sm:h-20 rounded-2xl overflow-hidden border-2 border-brand-200 shadow-xs shrink-0 bg-brand-50 flex items-center justify-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={displayIconUrl || DEFAULT_CLINIC_LOGO}
              alt="Clinic Logo Preview"
              onError={(e) => {
                e.currentTarget.onerror = null;
                e.currentTarget.src = DEFAULT_CLINIC_LOGO;
              }}
              className="w-full h-full object-cover"
            />
          </div>

          <div className="flex-1 space-y-1.5 text-center sm:text-left">
            <div className="flex flex-wrap items-center gap-2 justify-center sm:justify-start">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-lg border border-slate-200 shadow-2xs cursor-pointer transition-colors disabled:opacity-50"
              >
                <Camera className="w-3.5 h-3.5 text-brand-600" />
                <span>{displayIconUrl ? "Change Logo" : "Upload Logo"}</span>
              </button>

              {displayIconUrl && (
                <button
                  type="button"
                  onClick={onResetIcon}
                  disabled={saving}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-slate-500 hover:text-slate-700 font-medium transition-colors disabled:opacity-50"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Use Default Icon</span>
                </button>
              )}
            </div>
            <p className="text-[11px] text-slate-500">
              Uses the default clinic icon unless a custom logo is uploaded. Square PNG, JPG, or WebP under 2MB.
            </p>
          </div>
        </div>
      </div>

      {/* Core Clinic Details Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {/* Clinic Name */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
            Clinic / Hospital Name <span className="text-red-500">*</span>
          </label>
          <div className="relative flex items-center group">
            <Building2 className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0" />
            <input
              type="text"
              required
              maxLength={100}
              value={clinicName}
              onChange={(e) => onClinicNameChange(e.target.value)}
              className="w-full h-11 pl-11 pr-3.5 border border-slate-200 hover:border-slate-300 rounded-xl text-sm text-slate-900 bg-slate-50/60 hover:bg-white focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-all shadow-2xs"
              placeholder="e.g. Apex Polyclinic & Care"
            />
          </div>
        </div>

        {/* Clinic Location */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
            Clinic Location / City
          </label>
          <div className="relative flex items-center group">
            <MapPin className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0" />
            <input
              type="text"
              maxLength={100}
              value={location}
              onChange={(e) => onLocationChange(e.target.value)}
              className="w-full h-11 pl-11 pr-3.5 border border-slate-200 hover:border-slate-300 rounded-xl text-sm text-slate-900 bg-slate-50/60 hover:bg-white focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-all shadow-2xs"
              placeholder="e.g. Indiranagar, Bangalore"
            />
          </div>
        </div>

        {/* Contact Phone */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
            Contact Phone
          </label>
          <div className="relative flex items-center group">
            <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0" />
            <input
              type="tel"
              maxLength={20}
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
      </div>

      {/* Clinic Overview Textarea */}
      <div>
        <div className="flex items-center justify-between mb-1.5">
          <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider">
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
