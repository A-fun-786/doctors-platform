"use client";

import React from "react";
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
  canEdit?: boolean;
  clinicName: string;
  location: string;
  phone: string;
  email: string;
  bio: string;
  appIconUrl: string | null;
  onEditClick: () => void;
}

/**
 * Clinic-centric profile card rendered inside the Settings tab.
 * Displays clinic identity, default clinic logo or uploaded logo,
 * contact details, and clinic overview.
 */
export default function ClinicViewCard({
  isStaff,
  canEdit = true,
  clinicName,
  location,
  phone,
  email,
  bio,
  appIconUrl,
  onEditClick,
}: ClinicViewCardProps) {
  const allowEdit = !isStaff && canEdit;

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
      {/* Card Header with Edit Profile button */}
      <div className="p-5 sm:p-6 md:p-7 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
            Clinic Profile
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Your active clinic information visible to patients.
          </p>
        </div>

        {!isStaff && (
          <button
            type="button"
            onClick={onEditClick}
            disabled={!allowEdit}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-brand-600 hover:bg-brand-700 text-white text-xs sm:text-sm font-semibold rounded-xl shadow-xs hover:shadow transition-all cursor-pointer min-h-[42px] shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Edit3 className="w-4 h-4" />
            <span>Edit Profile</span>
          </button>
        )}
      </div>

      {/* Clinic Identity Block */}
      <div className="p-5 sm:p-7 md:p-8">
        <div className="flex flex-col sm:flex-row items-center gap-5 text-center sm:text-left">
          {/* Clinic Logo / Default Logo with quick edit click trigger */}
          <div
            onClick={allowEdit ? onEditClick : undefined}
            className={`relative w-24 h-24 sm:w-28 sm:h-28 rounded-2xl overflow-hidden border-2 border-slate-200 shadow-sm shrink-0 bg-brand-50 flex items-center justify-center ${
              allowEdit ? "cursor-pointer group" : ""
            }`}
            title={allowEdit ? "Click to upload or edit clinic logo" : undefined}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={appIconUrl || DEFAULT_CLINIC_LOGO}
              alt={clinicName || "Clinic logo"}
              onError={(e) => {
                e.currentTarget.onerror = null;
                e.currentTarget.src = DEFAULT_CLINIC_LOGO;
              }}
              className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
            />

            {allowEdit && (
              <div className="absolute inset-0 bg-slate-900/40 text-white opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                <Camera className="w-5 h-5" />
              </div>
            )}
          </div>

          {/* Clinic Name */}
          <div className="flex-1 min-w-0">
            <h2 className="text-xl sm:text-2xl font-bold text-slate-900 truncate">
              {clinicName || "Clinic Name"}
            </h2>
          </div>
        </div>

        {/* Contact & Location Details Grid */}
        <div
          className={`mt-8 pt-6 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 ${
            isStaff ? "" : "md:grid-cols-3"
          } gap-4`}
        >
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100 space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
              <MapPin className="w-3 h-3 text-slate-400" />
              <span>Clinic Location</span>
            </span>
            <p className="text-xs font-semibold text-slate-800">
              {location || <span className="text-slate-400 font-normal italic">Not specified</span>}
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100 space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
              <Phone className="w-3 h-3 text-slate-400" />
              <span>Contact Phone</span>
            </span>
            <p className="text-xs font-semibold text-slate-800">
              {phone || <span className="text-slate-400 font-normal italic">Not specified</span>}
            </p>
          </div>

          {!isStaff && (
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100 space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                <Mail className="w-3 h-3 text-slate-400" />
                <span>Registered Email</span>
              </span>
              <p className="text-xs font-semibold text-slate-800 truncate">
                {email || <span className="text-slate-400 font-normal italic">Not specified</span>}
              </p>
            </div>
          )}
        </div>

        {/* About Clinic */}
        <div className="mt-6 pt-6 border-t border-slate-100 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              About Clinic
            </span>
            {!bio && allowEdit && (
              <button
                type="button"
                onClick={onEditClick}
                className="text-xs font-semibold text-brand-600 hover:text-brand-700"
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
            <p className="text-xs text-slate-400 italic bg-slate-50 p-4 rounded-xl border border-slate-100">
              {isStaff
                ? "No clinic description added yet."
                : (
                  <>
                    No clinic description added yet. Click &ldquo;Edit Profile&rdquo; to add your clinic overview and care philosophy.
                  </>
                )}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
