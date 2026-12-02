"use client";

import React, { useState, useEffect } from "react";
import {
  Camera,
  MapPin,
  Phone,
  Mail,
  Edit3,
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
      {/* Card Header with Edit Profile button */}
      <div className="p-5 sm:p-6 md:p-7 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
            Clinic Profile
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Manage your clinic identity, contact details, and shared branding.
          </p>
        </div>

        {!isStaff && (
          <button
            type="button"
            disabled={loading}
            onClick={onEditClick}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-brand-600 hover:bg-brand-700 text-white text-xs sm:text-sm font-semibold rounded-xl shadow-xs hover:shadow transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed min-h-[42px] shrink-0"
          >
            <Edit3 className="w-4 h-4" />
            <span>{loading ? "Loading..." : "Edit Clinic Profile"}</span>
          </button>
        )}
      </div>

      {/* Clinic Identity Block */}
      <div className="p-5 sm:p-7 md:p-8">
        <div className="flex flex-col sm:flex-row items-center gap-5 text-center sm:text-left">
          {!isStaff ? (
            <button
              type="button"
              disabled={loading}
              onClick={onEditClick}
              aria-label="Edit clinic logo"
              title="Click to upload or edit clinic logo"
              className="relative w-24 h-24 sm:w-28 sm:h-28 rounded-2xl overflow-hidden border-2 border-slate-200 shadow-sm shrink-0 bg-white p-1 flex items-center justify-center cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed group focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-500"
            >
              {logoContent}
            </button>
          ) : (
            <div className="relative w-24 h-24 sm:w-28 sm:h-28 rounded-2xl overflow-hidden border-2 border-slate-200 shadow-sm shrink-0 bg-white p-1 flex items-center justify-center">
              {logoContent}
            </div>
          )}

          {/* Clinic Name */}
          <div className="flex-1 min-w-0">
            <h3
              className="text-xl sm:text-2xl font-bold text-slate-900 truncate"
              title={clinicName || undefined}
            >
              {clinicName || "Clinic Name"}
            </h3>
          </div>
        </div>

        {/* Contact & Location Details Grid */}
        <div className="mt-8 pt-6 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100 space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
              <MapPin className="w-3 h-3 text-slate-400" />
              <span>Clinic Location</span>
            </span>
            <p className="text-xs font-semibold text-slate-800 break-words">
              {location || (
                <span className="text-slate-400 font-normal italic">Not specified</span>
              )}
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100 space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
              <Phone className="w-3 h-3 text-slate-400" />
              <span>Contact Phone</span>
            </span>
            <p className="text-xs font-semibold text-slate-800">
              {phone || (
                <span className="text-slate-400 font-normal italic">Not specified</span>
              )}
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100 space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
              <Mail className="w-3 h-3 text-slate-400" />
              <span>Clinic Email</span>
            </span>
            <p
              className="text-xs font-semibold text-slate-800 truncate"
              title={email || undefined}
            >
              {email || (
                <span className="text-slate-400 font-normal italic">Not specified</span>
              )}
            </p>
          </div>
        </div>

        {/* About Clinic */}
        <div className="mt-6 pt-6 border-t border-slate-100 space-y-2">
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
            <p className="text-xs sm:text-sm text-slate-700 leading-relaxed whitespace-pre-line bg-slate-50 p-4 rounded-xl border border-slate-100">
              {bio}
            </p>
          ) : (
            <p className="text-xs text-slate-400 italic bg-slate-50/50 p-4 rounded-xl border border-dashed border-slate-200">
              No clinic description provided yet.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
