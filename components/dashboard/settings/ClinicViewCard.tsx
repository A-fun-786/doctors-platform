"use client";

import React, { useState, useEffect } from "react";
import { Loader2 } from "lucide-react";

export interface ClinicViewCardProps {
  isStaff: boolean;
  loading?: boolean;
  clinicName: string;
  email: string;
  clinicLogoUrl: string | null;
  subdomainHost?: string;
  isEditing?: boolean;
  profileControlsId?: string;
  onEditClick: () => void;
}

export function getClinicInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "CL";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

/**
 * Compact clinic identity summary card rendered at the top of Settings.
 * Displays clinic logo or initials, clinic name, email, subdomain,
 * and an owner-only Edit trigger.
 */
export default function ClinicViewCard({
  isStaff,
  loading = false,
  clinicName,
  email,
  clinicLogoUrl,
  subdomainHost,
  isEditing = false,
  profileControlsId,
  onEditClick,
}: ClinicViewCardProps) {
  const normalizedName = clinicName?.trim() || "";
  const normalizedEmail = email?.trim() || "";
  const normalizedLogoUrl = clinicLogoUrl?.trim() || null;
  const normalizedSubdomain = subdomainHost?.trim() || "";

  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [normalizedLogoUrl]);

  const showCustomLogo = Boolean(normalizedLogoUrl && !imgFailed);
  const clinicInitials = getClinicInitials(normalizedName || "Clinic");

  const avatarInner = (
    <>
      {showCustomLogo && normalizedLogoUrl ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={normalizedLogoUrl}
          alt={normalizedName || "Clinic logo"}
          onError={() => setImgFailed(true)}
          className="w-full h-full rounded-full object-cover"
        />
      ) : (
        <span className="font-display font-semibold text-sm sm:text-base tracking-tight select-none">
          {clinicInitials}
        </span>
      )}
      <span
        className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full bg-brand-500 ring-2 ring-white"
        aria-hidden="true"
      />
    </>
  );

  return (
    <section
      aria-label="Clinic identity"
      className="bg-hospital-card border border-hospital-border rounded-2xl p-4 shadow-xs flex items-center justify-between gap-3 sm:gap-4"
    >
      <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
        {!isStaff && !isEditing ? (
          <button
            type="button"
            disabled={loading}
            onClick={onEditClick}
            aria-label="Edit clinic logo"
            title="Click to upload or edit clinic logo"
            className="relative w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-brand-100 text-brand-800 border-2 border-hospital-card ring-2 ring-brand-200 inline-flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            {avatarInner}
          </button>
        ) : (
          <div className="relative w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-brand-100 text-brand-800 border-2 border-hospital-card ring-2 ring-brand-200 inline-flex items-center justify-center shrink-0">
            {avatarInner}
          </div>
        )}

        <div className="flex flex-col min-w-0">
          {loading && !normalizedName ? (
            <div className="space-y-1.5">
              <div className="h-5 w-40 bg-hospital-surface rounded-md animate-pulse" />
              <div className="h-3.5 w-32 bg-hospital-surface rounded animate-pulse" />
            </div>
          ) : (
            <>
              <h2
                className="text-base font-semibold text-hospital-textMain truncate"
                title={normalizedName || undefined}
              >
                {normalizedName || "Clinic Name"}
              </h2>
              {normalizedEmail ? (
                <a
                  href={`mailto:${normalizedEmail}`}
                  className="text-xs text-hospital-textMuted hover:text-brand-700 transition-colors truncate"
                  title={normalizedEmail}
                >
                  {normalizedEmail}
                </a>
              ) : (
                <span className="text-xs text-hospital-textSubtle italic">Not specified</span>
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
          aria-label={
            loading
              ? "Loading clinic profile"
              : isEditing
                ? "Cancel editing clinic profile"
                : "Edit Clinic Profile"
          }
          title={
            loading
              ? "Loading..."
              : isEditing
                ? "Cancel editing clinic profile"
                : "Edit Clinic Profile"
          }
          className="shrink-0 inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 sm:py-2 rounded-xl bg-hospital-surface hover:bg-brand-50 text-hospital-textMain hover:text-brand-700 border border-hospital-border text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        >
          {loading ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Loading...</span>
            </>
          ) : (
            <span>{isEditing ? "Cancel" : "Edit"}</span>
          )}
        </button>
      )}
    </section>
  );
}
