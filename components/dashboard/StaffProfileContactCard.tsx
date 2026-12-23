"use client";

import React from "react";
import {
  AlertCircle,
  BadgeCheck,
  Briefcase,
  ChevronDown,
  GraduationCap,
  Mail,
  Stethoscope,
  User,
  UserPlus,
} from "lucide-react";
import { isDoctorRole } from "@/lib/api";
import { Card } from "@/components/ui/Card";
import Badge from "@/components/ui/Badge";
import { CountryPhoneInput } from "@/components/ui/CountryPhoneInput";

export interface StaffProfileContactCardProps {
  fullName: string;
  onFullNameChange: (value: string) => void;
  role: string;
  onRoleChange: (nextRole: string, isDoctor: boolean) => void;
  customRole: string;
  onCustomRoleChange: (nextCustomRole: string, isDoctor: boolean) => void;
  speciality: string;
  onSpecialityChange: (value: string) => void;
  qualification?: string;
  onQualificationChange?: (value: string) => void;
  registrationNumber?: string;
  onRegistrationNumberChange?: (value: string) => void;
  phone: string;
  onPhoneChange: (formatted: string) => void;
  onPhoneBlur?: () => void;
  phoneTouched: boolean;
  email: string;
  onEmailChange: (value: string) => void;
  onEmailBlur?: () => void;
  emailWarning: string | null;
  roleOptions: readonly string[];
  specialityOptions: readonly string[];
}

/** Shared Profile & Contact card used by Add Staff and Edit Staff modals. */
export default function StaffProfileContactCard({
  fullName,
  onFullNameChange,
  role,
  onRoleChange,
  customRole,
  onCustomRoleChange,
  speciality,
  onSpecialityChange,
  qualification = "",
  onQualificationChange,
  registrationNumber = "",
  onRegistrationNumberChange,
  phone,
  onPhoneChange,
  onPhoneBlur,
  phoneTouched,
  email,
  onEmailChange,
  onEmailBlur,
  emailWarning,
  roleOptions,
  specialityOptions,
}: StaffProfileContactCardProps) {
  const effectiveRole = role === "Other" ? customRole : role;
  const isDoctor = isDoctorRole(effectiveRole);

  return (
    <Card className="p-4 sm:p-6 space-y-4 shadow-2xs">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-brand-50 text-brand-700 border border-brand-200 flex items-center justify-center shrink-0">
          <UserPlus className="w-5 h-5" aria-hidden="true" />
        </div>
        <div>
          <h3 className="font-display text-sm sm:text-base font-bold text-hospital-textMain">
            Staff Profile &amp; Contact
          </h3>
          <p className="text-[11px] sm:text-xs text-hospital-textMuted">
            Personal identity and primary communication channels
          </p>
        </div>
      </div>

      <div
        className={`grid grid-cols-1 ${
          isDoctor ? "md:grid-cols-3" : "md:grid-cols-2"
        } gap-4`}
      >
        {/* Full Name */}
        <div>
          <div className="h-5 flex items-center justify-between mb-1.5">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-hospital-textMuted">
              Full Name <span className="text-brand-600">*</span>
            </label>
          </div>
          <div className="relative flex items-center group">
            <User
              className="w-4 h-4 text-hospital-textSubtle absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0"
              aria-hidden="true"
            />
            <input
              type="text"
              required
              placeholder="e.g. Dr. Rajesh Verma or Priya Sharma"
              value={fullName}
              onChange={(e) => onFullNameChange(e.target.value)}
              className="w-full h-10 pl-11 pr-3.5 bg-hospital-surface hover:bg-hospital-card focus:bg-hospital-card border border-hospital-border focus:border-brand-600 focus:ring-4 focus:ring-brand-500/10 rounded-xl text-xs text-hospital-textMain placeholder:text-hospital-textSubtle transition-all font-medium"
            />
          </div>
        </div>

        {/* Role */}
        <div>
          <div className="h-5 flex items-center justify-between mb-1.5">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-hospital-textMuted">
              Role / Designation <span className="text-brand-600">*</span>
            </label>
          </div>
          <div className="relative flex items-center group">
            <Stethoscope
              className="w-4 h-4 text-hospital-textSubtle absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0"
              aria-hidden="true"
            />
            <select
              value={role}
              onChange={(e) => {
                const nextRole = e.target.value;
                const resolved = nextRole === "Other" ? customRole : nextRole;
                onRoleChange(nextRole, isDoctorRole(resolved));
              }}
              className="w-full h-10 pl-11 pr-9 bg-hospital-surface hover:bg-hospital-card focus:bg-hospital-card border border-hospital-border focus:border-brand-600 focus:ring-4 focus:ring-brand-500/10 rounded-xl text-xs text-hospital-textMain font-semibold transition-all appearance-none cursor-pointer"
            >
              {roleOptions.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <ChevronDown
              className="w-4 h-4 text-hospital-textSubtle absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0"
              aria-hidden="true"
            />
          </div>
          {role === "Other" && (
            <div className="relative flex items-center group mt-2 animate-in fade-in duration-150">
              <Briefcase
                className="w-4 h-4 text-hospital-textSubtle absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0"
                aria-hidden="true"
              />
              <input
                type="text"
                required
                maxLength={50}
                placeholder="Enter role / designation (e.g. Physiotherapist)"
                value={customRole}
                onChange={(e) => {
                  const val = e.target.value;
                  onCustomRoleChange(val, isDoctorRole(val));
                }}
                className="w-full h-10 pl-11 pr-3.5 bg-hospital-surface hover:bg-hospital-card focus:bg-hospital-card border border-hospital-border focus:border-brand-600 focus:ring-4 focus:ring-brand-500/10 rounded-xl text-xs text-hospital-textMain placeholder:text-hospital-textSubtle transition-all font-medium"
              />
            </div>
          )}
        </div>

        {/* Specialist (Doctor Only) */}
        {isDoctor && (
          <div className="animate-in fade-in duration-150">
            <div className="h-5 flex items-center justify-between mb-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-hospital-textMuted flex items-center gap-1">
                <span>Specialist</span>
                <span className="text-brand-600">*</span>
              </label>
              <Badge
                variant="default"
                className="text-[10px] font-semibold px-2 py-0.5 rounded-md"
              >
                Required
              </Badge>
            </div>
            <div className="relative flex items-center group">
              <Stethoscope
                className="w-4 h-4 text-brand-700 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0"
                aria-hidden="true"
              />
              <select
                required
                value={speciality || "General Physician"}
                onChange={(e) => onSpecialityChange(e.target.value)}
                className="w-full h-10 pl-11 pr-9 bg-hospital-surface hover:bg-hospital-card focus:bg-hospital-card border border-hospital-border focus:border-brand-600 focus:ring-4 focus:ring-brand-500/10 rounded-xl text-xs text-hospital-textMain font-semibold transition-all appearance-none cursor-pointer"
              >
                {specialityOptions.map((spec) => (
                  <option key={spec} value={spec}>
                    {spec}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="w-4 h-4 text-hospital-textSubtle absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0"
                aria-hidden="true"
              />
            </div>
          </div>
        )}
      </div>

      {/* Row 2: Doctor Credentials (Doctor Only) */}
      {isDoctor && onQualificationChange && onRegistrationNumberChange && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1 animate-in fade-in duration-150">
          <div>
            <div className="h-5 flex items-center justify-between mb-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-hospital-textMuted">
                Qualification{" "}
                <span className="text-hospital-textSubtle font-normal lowercase">
                  (optional)
                </span>
              </label>
            </div>
            <div className="relative flex items-center group">
              <GraduationCap
                className="w-4 h-4 text-hospital-textSubtle absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0"
                aria-hidden="true"
              />
              <input
                type="text"
                maxLength={120}
                placeholder="e.g. MBBS, MD"
                value={qualification}
                onChange={(e) => onQualificationChange(e.target.value)}
                className="w-full h-10 pl-11 pr-3.5 bg-hospital-surface hover:bg-hospital-card focus:bg-hospital-card border border-hospital-border focus:border-brand-600 focus:ring-4 focus:ring-brand-500/10 rounded-xl text-xs text-hospital-textMain placeholder:text-hospital-textSubtle transition-all font-medium"
              />
            </div>
          </div>

          <div>
            <div className="h-5 flex items-center justify-between mb-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-hospital-textMuted">
                Registration Number{" "}
                <span className="text-hospital-textSubtle font-normal lowercase">
                  (optional)
                </span>
              </label>
            </div>
            <div className="relative flex items-center group">
              <BadgeCheck
                className="w-4 h-4 text-hospital-textSubtle absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0"
                aria-hidden="true"
              />
              <input
                type="text"
                maxLength={80}
                placeholder="e.g. NMC-123456"
                value={registrationNumber}
                onChange={(e) => onRegistrationNumberChange(e.target.value)}
                className="w-full h-10 pl-11 pr-3.5 bg-hospital-surface hover:bg-hospital-card focus:bg-hospital-card border border-hospital-border focus:border-brand-600 focus:ring-4 focus:ring-brand-500/10 rounded-xl text-xs text-hospital-textMain placeholder:text-hospital-textSubtle transition-all font-medium"
              />
            </div>
          </div>
        </div>
      )}

      {/* Row 3: Phone & Email */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
        <div>
          <div className="h-5 flex items-center justify-between mb-1.5">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-hospital-textMuted">
              Phone Number{" "}
              <span className="text-hospital-textSubtle font-normal lowercase">
                (optional)
              </span>
            </label>
          </div>
          <CountryPhoneInput
            value={phone}
            required={false}
            touched={phoneTouched}
            onBlur={onPhoneBlur}
            onChange={onPhoneChange}
          />
        </div>

        <div>
          <div className="h-5 flex items-center justify-between mb-1.5">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-hospital-textMuted">
              Email Address{" "}
              <span className="text-hospital-textSubtle font-normal lowercase">
                (optional)
              </span>
            </label>
          </div>
          <div className="relative flex items-center group">
            <Mail
              className="w-4 h-4 text-hospital-textSubtle absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0"
              aria-hidden="true"
            />
            <input
              type="email"
              placeholder="doctor@clinic.com"
              value={email}
              onBlur={onEmailBlur}
              onChange={(e) => onEmailChange(e.target.value)}
              className={`w-full h-10 pl-11 pr-3.5 bg-hospital-surface hover:bg-hospital-card focus:bg-hospital-card border rounded-xl text-xs font-medium transition-all ${
                emailWarning
                  ? "border-rose-400 focus:border-rose-500 focus:ring-4 focus:ring-rose-400/20 bg-rose-50/20 text-rose-900"
                  : "border-hospital-border focus:border-brand-600 focus:ring-4 focus:ring-brand-500/10 text-hospital-textMain"
              }`}
            />
          </div>
          {emailWarning && (
            <p className="mt-1 text-[11px] text-rose-600 flex items-center gap-1 font-medium animate-in fade-in">
              <AlertCircle
                className="w-3.5 h-3.5 shrink-0 text-rose-500"
                aria-hidden="true"
              />
              <span>{emailWarning}</span>
            </p>
          )}
        </div>
      </div>
    </Card>
  );
}
