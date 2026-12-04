"use client";

import React, { useState, useEffect } from "react";
import {
  Building2,
  Camera,
  MapPin,
  Phone,
  Mail,
  Edit3,
  Loader2,
  Quote,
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
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [clinicLogoUrl]);

  const resolvedLogoSrc =
    !imgFailed && clinicLogoUrl ? clinicLogoUrl : DEFAULT_CLINIC_LOGO;

  const logoContent = (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={resolvedLogoSrc}
        alt={clinicName || "Clinic logo"}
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
    <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
      {/* Card Header with icon-only Edit button */}
      <div className="px-4 py-3.5 sm:px-5 sm:py-4 border-b border-slate-100 bg-gradient-to-r from-brand-50/50 via-white to-slate-50/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-brand-600/10 text-brand-700 flex items-center justify-center shrink-0">
            <Building2 className="w-4.5 h-4.5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900 tracking-tight leading-tight">
              Clinic Profile
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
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

      {/* Clinic Identity & Details */}
      <div className="p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row items-center gap-4 text-center sm:text-left">
          {!isStaff ? (
            <button
              type="button"
              disabled={loading}
              onClick={onEditClick}
              aria-label="Edit clinic logo"
              title="Click to upload or edit clinic logo"
              className="relative w-20 h-20 sm:w-22 sm:h-22 rounded-2xl overflow-hidden border-2 border-slate-200 shadow-xs shrink-0 bg-white p-1 flex items-center justify-center cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed group focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-500"
            >
              {logoContent}
            </button>
          ) : (
            <div className="relative w-20 h-20 sm:w-22 sm:h-22 rounded-2xl overflow-hidden border-2 border-slate-200 shadow-xs shrink-0 bg-white p-1 flex items-center justify-center">
              {logoContent}
            </div>
          )}

          {/* Clinic Name & Quick Metadata */}
          <div className="flex-1 min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
              <h3
                className="text-lg sm:text-xl font-bold text-slate-900 truncate"
                title={clinicName || undefined}
              >
                {clinicName || "Clinic Name"}
              </h3>
            </div>

            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-1.5 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-slate-50 border border-slate-200/80 italic text-slate-600">
                <Quote className="w-3 h-3 text-brand-600 shrink-0" />
                <span className="truncate max-w-[320px]">
                  &ldquo;Compassionate care, every patient, every day.&rdquo;
                </span>
              </span>
            </div>
          </div>
        </div>

        {/* Contact & Location Details Grid */}
        <div className="pt-4 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
          <div className="p-3 rounded-xl bg-slate-50/80 border border-slate-100 flex items-start gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-brand-600/10 text-brand-700 flex items-center justify-center shrink-0 mt-0.5">
              <MapPin className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400 block">
                Location
              </span>
              <p className="text-xs sm:text-sm font-semibold text-slate-800 mt-0.5 break-words">
                {location || (
                  <span className="text-slate-400 font-normal italic">Not specified</span>
                )}
              </p>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50/80 border border-slate-100 flex items-start gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-brand-600/10 text-brand-700 flex items-center justify-center shrink-0 mt-0.5">
              <Phone className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400 block">
                Contact Phone
              </span>
              <p className="text-xs sm:text-sm font-semibold text-slate-800 mt-0.5">
                {phone || (
                  <span className="text-slate-400 font-normal italic">Not specified</span>
                )}
              </p>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50/80 border border-slate-100 flex items-start gap-2.5 sm:col-span-2 md:col-span-1">
            <div className="w-7 h-7 rounded-lg bg-brand-600/10 text-brand-700 flex items-center justify-center shrink-0 mt-0.5">
              <Mail className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400 block">
                Clinic Email
              </span>
              <p
                className="text-xs sm:text-sm font-semibold text-slate-800 mt-0.5 truncate"
                title={email || undefined}
              >
                {email || (
                  <span className="text-slate-400 font-normal italic">Not specified</span>
                )}
              </p>
            </div>
          </div>
        </div>

        {/* About Clinic */}
        <div className="pt-4 border-t border-slate-100 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              About Clinic
            </span>
            {!bio && !isStaff && (
              <button
                type="button"
                onClick={onEditClick}
                className="text-xs font-semibold text-brand-600 hover:text-brand-700 cursor-pointer"
              >
                + Add Description
              </button>
            )}
          </div>
          {bio ? (
            <p className="text-xs sm:text-sm text-slate-700 leading-relaxed whitespace-pre-line bg-slate-50/80 p-3.5 rounded-xl border border-slate-100">
              {bio}
            </p>
          ) : (
            <p className="text-xs text-slate-400 italic bg-slate-50/50 p-3.5 rounded-xl border border-dashed border-slate-200">
              No clinic description provided yet.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
