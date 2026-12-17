"use client";

import React, { useState, useEffect } from "react";
import {
  MapPin,
  Phone,
  Mail,
  Loader2,
  FileText,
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
  subdomainHost?: string;
  isEditing?: boolean;
  profileControlsId?: string;
  onEditClick: () => void;
}

/**
 * Compact clinic identity summary card rendered at the top of Settings.
 * Displays clinic logo/avatar, name, email, subdomain, contact details,
 * and an owner-only Edit trigger.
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
  subdomainHost,
  isEditing = false,
  profileControlsId,
  onEditClick,
}: ClinicViewCardProps) {
  const normalizedName = clinicName?.trim() || "";
  const normalizedLocation = location?.trim() || "";
  const normalizedPhone = phone?.trim() || "";
  const normalizedEmail = email?.trim() || "";
  const normalizedBio = bio?.trim() || "";
  const normalizedLogoUrl = clinicLogoUrl?.trim() || null;
  const normalizedSubdomain = subdomainHost?.trim() || "";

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
        className="w-full h-full rounded-full object-cover"
      />
      <span
        className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-brand-500 ring-2 ring-white"
        aria-hidden="true"
      />
    </>
  );

  return (
    <section
      aria-label="Clinic identity"
      className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col gap-3.5"
    >
      <div className="flex items-center justify-between gap-3 sm:gap-4">
        <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
          {!isStaff ? (
            <button
              type="button"
              disabled={loading}
              onClick={onEditClick}
              aria-label="Edit clinic logo"
              title="Click to upload or edit clinic logo"
              className="relative w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-brand-100 text-brand-800 border-2 border-white ring-2 ring-brand-200 inline-flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            >
              {logoContent}
            </button>
          ) : (
            <div className="relative w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-brand-100 text-brand-800 border-2 border-white ring-2 ring-brand-200 inline-flex items-center justify-center shrink-0">
              {logoContent}
            </div>
          )}

          <div className="flex flex-col min-w-0 w-full sm:w-auto">
            {loading && !normalizedName ? (
              <div className="space-y-1.5">
                <div className="h-5 w-40 bg-slate-100 rounded-md animate-pulse" />
                <div className="h-3.5 w-32 bg-slate-100 rounded animate-pulse" />
              </div>
            ) : (
              <>
                <h2
                  className="text-base font-semibold text-slate-900 truncate"
                  title={normalizedName || undefined}
                >
                  {normalizedName || "Clinic Name"}
                </h2>
                {normalizedEmail ? (
                  <a
                    href={`mailto:${normalizedEmail}`}
                    className="text-xs text-slate-600 hover:text-brand-700 transition-colors truncate"
                    title={normalizedEmail}
                  >
                    {normalizedEmail}
                  </a>
                ) : (
                  <span className="text-xs text-slate-400 italic">Not specified</span>
                )}
                {normalizedSubdomain && (
                  <span className="font-mono text-xs text-brand-700 truncate mt-0.5">
                    {normalizedSubdomain}
                  </span>
                )}
              </>
            )}
          </div>
        </div>

        {!isStaff && (
          <button
            type="button"
            disabled={loading}
            onClick={onEditClick}
            aria-expanded={isEditing}
            aria-controls={profileControlsId}
            aria-label={loading ? "Loading clinic profile" : "Edit Clinic Profile"}
            title={loading ? "Loading..." : "Edit Clinic Profile"}
            className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-1.5 sm:py-2 rounded-lg bg-slate-100 hover:bg-brand-50 text-slate-900 hover:text-brand-700 border border-slate-200 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {loading ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Loading...</span>
              </>
            ) : (
              <span>{isEditing ? "Close" : "Edit"}</span>
            )}
          </button>
        )}
      </div>

      {/* Compact Contact, Location & Overview Strip */}
      <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
        <div className="flex items-start gap-2 min-w-0">
          <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1">
            {loading && !normalizedLocation ? (
              <div className="h-3.5 w-24 bg-slate-100 rounded animate-pulse" />
            ) : (
              <p className="text-slate-700 break-words">
                {normalizedLocation || (
                  <span className="text-slate-400 italic">Not specified</span>
                )}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-start gap-2 min-w-0">
          <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1">
            {loading && !normalizedPhone ? (
              <div className="h-3.5 w-24 bg-slate-100 rounded animate-pulse" />
            ) : normalizedPhone ? (
              hasDialablePhone ? (
                <a
                  href={`tel:${sanitizedTel}`}
                  className="font-mono text-slate-700 hover:text-brand-700 transition-colors truncate block"
                  title={normalizedPhone}
                >
                  {normalizedPhone}
                </a>
              ) : (
                <p
                  className="font-mono text-slate-700 truncate"
                  title={normalizedPhone}
                >
                  {normalizedPhone}
                </p>
              )
            ) : (
              <span className="text-slate-400 italic">Not specified</span>
            )}
          </div>
        </div>

        <div className="flex items-start gap-2 min-w-0">
          <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1">
            {loading && !normalizedEmail ? (
              <div className="h-3.5 w-28 bg-slate-100 rounded animate-pulse" />
            ) : normalizedEmail ? (
              <a
                href={`mailto:${normalizedEmail}`}
                className="text-slate-700 hover:text-brand-700 transition-colors truncate block"
                title={normalizedEmail}
              >
                {normalizedEmail}
              </a>
            ) : (
              <span className="text-slate-400 italic">Not specified</span>
            )}
          </div>
        </div>
      </div>

      {/* Clinic Bio / Description */}
      {(normalizedBio || (!isStaff && !loading)) && (
        <div className="pt-2.5 border-t border-slate-100 flex items-start justify-between gap-3 text-xs">
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
            {loading && !normalizedBio ? (
              <div className="h-3.5 w-48 bg-slate-100 rounded animate-pulse" />
            ) : normalizedBio ? (
              <p className="text-slate-600 leading-relaxed whitespace-pre-line break-words">
                {normalizedBio}
              </p>
            ) : (
              <p className="text-slate-400 italic">
                No clinic description provided yet.
              </p>
            )}
          </div>
          {!normalizedBio && !isStaff && !loading && (
            <button
              type="button"
              onClick={onEditClick}
              className="shrink-0 text-xs font-semibold text-brand-700 hover:text-brand-800 cursor-pointer"
            >
              + Add Description
            </button>
          )}
        </div>
      )}
    </section>
  );
}
