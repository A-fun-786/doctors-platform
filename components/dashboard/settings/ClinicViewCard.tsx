"use client";

import React, { useState, useEffect } from "react";
import {
  Building2,
  Camera,
  MapPin,
  Phone,
  Mail,
  Edit3,
  FileText,
  Loader2,
} from "lucide-react";
import { DEFAULT_CLINIC_LOGO } from "@/lib/api";

export interface ClinicViewCardProps {
  isStaff: boolean;
  loading?: boolean;
  clinicName: string;
  location: string;
  phone: string;
  email: string;
  bio: string;
  clinicLogoUrl: string | null;
  onEditClick: () => void;
}

/**
 * Clinic-centric profile card rendered inside the Settings tab.
 * Displays clinic identity, default clinic logo or uploaded logo,
 * contact details, and clinic overview.
 */
export default function ClinicViewCard({
  isStaff,
  loading = false,
  clinicName,
  location,
  phone,
  email,
  bio,
  clinicLogoUrl,
  onEditClick,
}: ClinicViewCardProps) {
  const normalizedName = clinicName?.trim() || "";
  const normalizedLocation = location?.trim() || "";
  const normalizedPhone = phone?.trim() || "";
  const normalizedEmail = email?.trim() || "";
  const normalizedBio = bio?.trim() || "";
  const normalizedLogoUrl = clinicLogoUrl?.trim() || null;

  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [normalizedLogoUrl]);

  const resolvedLogoSrc =
    !imgFailed && normalizedLogoUrl ? normalizedLogoUrl : DEFAULT_CLINIC_LOGO;

  const sanitizedTel = normalizedPhone.replace(/[^\d+()-]/g, "");
  const hasDialablePhone = /\d/.test(sanitizedTel);

  const logoContent = (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={resolvedLogoSrc}
        alt={normalizedName || "Clinic logo"}
        onError={() => setImgFailed(true)}
        className="w-full h-full object-contain transition-transform duration-300 group-hover:scale-105"
      />
      {!isStaff && (
        <div className="absolute inset-0 bg-slate-900/40 text-white opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
          <Camera className="w-5 h-5" />
        </div>
      )}
    </>
  );

  return (
    <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden">
      {/* Subtle Branded Header */}
      <div className="px-5 py-4 sm:px-7 sm:py-5 bg-gradient-to-r from-brand-50/80 via-slate-50/70 to-white border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-white border border-brand-100 shadow-2xs flex items-center justify-center text-brand-600 shrink-0">
            <Building2 className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">
              Clinic Profile
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              Manage your clinic identity, contact details, and shared branding.
            </p>
          </div>
        </div>

        {!isStaff && (
          <button
            type="button"
            disabled={loading}
            onClick={onEditClick}
            aria-label={loading ? "Loading clinic profile" : "Edit Clinic Profile"}
            title={loading ? "Loading..." : "Edit Clinic Profile"}
            className="inline-flex items-center justify-center w-9 h-9 bg-brand-600 hover:bg-brand-700 text-white rounded-xl shadow-xs hover:shadow transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0 self-start sm:self-auto"
          >
            {loading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Edit3 className="w-4 h-4" />
            )}
          </button>
        )}
      </div>

      {/* Clinic Identity Block */}
      <div className="p-5 sm:p-7 md:p-8">
        <div className="flex flex-col sm:flex-row items-center gap-5 text-center sm:text-left">
          <div className="relative shrink-0">
            {!isStaff ? (
              <button
                type="button"
                disabled={loading}
                onClick={onEditClick}
                aria-label="Edit clinic logo"
                title="Click to upload or edit clinic logo"
                className="relative w-24 h-24 sm:w-28 sm:h-28 rounded-2xl overflow-hidden border border-slate-200 ring-4 ring-slate-50 shadow-sm bg-white p-1.5 flex items-center justify-center cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed group focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-500"
              >
                {logoContent}
              </button>
            ) : (
              <div className="relative w-24 h-24 sm:w-28 sm:h-28 rounded-2xl overflow-hidden border border-slate-200 ring-4 ring-slate-50 shadow-sm bg-white p-1.5 flex items-center justify-center">
                {logoContent}
              </div>
            )}
            {!isStaff && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -bottom-1.5 -right-1.5 w-7 h-7 rounded-full bg-white border border-slate-200 shadow-xs flex items-center justify-center text-slate-600"
              >
                <Camera className="w-3.5 h-3.5" />
              </span>
            )}
          </div>

          {/* Clinic Name & Quick Subtitle */}
          <div className="flex-1 min-w-0 w-full sm:w-auto space-y-1.5">
            {loading && !normalizedName ? (
              <div className="space-y-2 flex flex-col items-center sm:items-start">
                <div className="h-7 w-48 bg-slate-100 rounded-lg animate-pulse" />
                <div className="h-4 w-32 bg-slate-100 rounded-md animate-pulse" />
              </div>
            ) : (
              <>
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-brand-50 border border-brand-100 text-[11px] font-semibold text-brand-700">
                  <span>Active Clinic</span>
                </div>
                <h3
                  className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight truncate"
                  title={normalizedName || undefined}
                >
                  {normalizedName || "Clinic Name"}
                </h3>
                {normalizedLocation && (
                  <p className="text-xs sm:text-sm text-slate-500 flex items-center justify-center sm:justify-start gap-1.5 truncate">
                    <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="truncate">{normalizedLocation}</span>
                  </p>
                )}
              </>
            )}
          </div>
        </div>

        {/* Contact & Location Details Grid */}
        <div className="mt-8 pt-6 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3.5 sm:gap-4">
          <div className="p-4 rounded-xl bg-slate-50/80 hover:bg-slate-50 border border-slate-200/70 hover:border-slate-300/80 transition-colors flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-brand-50 border border-brand-100/80 text-brand-600 flex items-center justify-center shrink-0">
              <MapPin className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1 space-y-0.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                Clinic Location
              </span>
              {loading && !normalizedLocation ? (
                <div className="h-4 w-28 bg-slate-200/70 rounded animate-pulse mt-1" />
              ) : (
                <p className="text-xs sm:text-sm font-semibold text-slate-800 break-words">
                  {normalizedLocation || (
                    <span className="text-slate-400 font-normal italic">Not specified</span>
                  )}
                </p>
              )}
            </div>
          </div>

          <div className="p-4 rounded-xl bg-slate-50/80 hover:bg-slate-50 border border-slate-200/70 hover:border-slate-300/80 transition-colors flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-100/80 text-emerald-600 flex items-center justify-center shrink-0">
              <Phone className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1 space-y-0.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                Contact Phone
              </span>
              {loading && !normalizedPhone ? (
                <div className="h-4 w-24 bg-slate-200/70 rounded animate-pulse mt-1" />
              ) : normalizedPhone ? (
                hasDialablePhone ? (
                  <a
                    href={`tel:${sanitizedTel}`}
                    className="text-xs sm:text-sm font-semibold text-slate-800 hover:text-brand-600 transition-colors block truncate"
                    title={normalizedPhone}
                  >
                    {normalizedPhone}
                  </a>
                ) : (
                  <p
                    className="text-xs sm:text-sm font-semibold text-slate-800 truncate"
                    title={normalizedPhone}
                  >
                    {normalizedPhone}
                  </p>
                )
              ) : (
                <p className="text-xs sm:text-sm text-slate-400 font-normal italic">
                  Not specified
                </p>
              )}
            </div>
          </div>

          <div className="p-4 rounded-xl bg-slate-50/80 hover:bg-slate-50 border border-slate-200/70 hover:border-slate-300/80 transition-colors flex items-start gap-3 sm:col-span-2 md:col-span-1">
            <div className="w-9 h-9 rounded-xl bg-indigo-50 border border-indigo-100/80 text-indigo-600 flex items-center justify-center shrink-0">
              <Mail className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1 space-y-0.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                Clinic Email
              </span>
              {loading && !normalizedEmail ? (
                <div className="h-4 w-32 bg-slate-200/70 rounded animate-pulse mt-1" />
              ) : normalizedEmail ? (
                <a
                  href={`mailto:${normalizedEmail}`}
                  className="text-xs sm:text-sm font-semibold text-slate-800 hover:text-brand-600 transition-colors block truncate"
                  title={normalizedEmail}
                >
                  {normalizedEmail}
                </a>
              ) : (
                <p className="text-xs sm:text-sm text-slate-400 font-normal italic">
                  Not specified
                </p>
              )}
            </div>
          </div>
        </div>

        {/* About Clinic */}
        <div className="mt-6 pt-6 border-t border-slate-100 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5 text-slate-400" />
              <span>About Clinic</span>
            </span>
            {!normalizedBio && !isStaff && !loading && (
              <button
                type="button"
                onClick={onEditClick}
                className="text-xs font-semibold text-brand-600 hover:text-brand-700 cursor-pointer"
              >
                + Add Description
              </button>
            )}
          </div>
          {loading && !normalizedBio ? (
            <div className="bg-slate-50 p-4 rounded-xl border border-slate-100 space-y-2">
              <div className="h-3.5 w-full bg-slate-200/70 rounded animate-pulse" />
              <div className="h-3.5 w-4/5 bg-slate-200/70 rounded animate-pulse" />
            </div>
          ) : normalizedBio ? (
            <p className="text-xs sm:text-sm text-slate-700 leading-relaxed whitespace-pre-line break-words bg-slate-50/80 p-4 sm:p-5 rounded-xl border border-slate-200/70">
              {normalizedBio}
            </p>
          ) : (
            <div className="bg-slate-50/60 p-4 sm:p-5 rounded-xl border border-dashed border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <p className="text-xs text-slate-500 italic">
                No clinic description provided yet. Share your specialties, care philosophy, or patient guidance.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
