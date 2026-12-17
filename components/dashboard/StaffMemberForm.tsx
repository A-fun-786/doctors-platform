"use client";

import React from "react";
import {
  AlertCircle,
  ArrowLeft,
  Briefcase,
  ChevronDown,
  Mail,
  Plus,
  Save,
  Stethoscope,
  User,
  UserPlus,
} from "lucide-react";
import { isDoctorRole } from "@/lib/api";
import { Card } from "@/components/ui/Card";
import Badge from "@/components/ui/Badge";
import StatusBanner from "@/components/ui/StatusBanner";
import { CountryPhoneInput } from "@/components/ui/CountryPhoneInput";
import PortalLoginAccessCard from "@/components/dashboard/PortalLoginAccessCard";

export interface StaffMemberFormState {
  full_name: string;
  role: string;
  custom_role: string;
  speciality: string;
  phone: string;
  email: string;
  can_login: boolean;
  can_manage_inventory: boolean;
  username: string;
  employment_type: string;
  base_salary_rupees: string;
  emergency_contact: string;
  notes: string;
}

export interface StaffMemberFormProps {
  form: StaffMemberFormState;
  setForm: React.Dispatch<React.SetStateAction<StaffMemberFormState>>;
  touched: { phone?: boolean; email?: boolean };
  setTouched: React.Dispatch<React.SetStateAction<{ phone?: boolean; email?: boolean }>>;
  emailWarning: string | null;
  onUsernameManualChange: (manual: boolean) => void;
  clinicName?: string | null;
  clinicSlug?: string | null;
  roleOptions: readonly string[];
  specialityOptions: readonly string[];
  errorMsg: string | null;
  onDismissError: () => void;
  onBack: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export default function StaffMemberForm({
  form,
  setForm,
  touched,
  setTouched,
  emailWarning,
  onUsernameManualChange,
  clinicName,
  clinicSlug,
  roleOptions,
  specialityOptions,
  errorMsg,
  onDismissError,
  onBack,
  onSubmit,
}: StaffMemberFormProps) {
  const effectiveRole = form.role === "Other" ? form.custom_role : form.role;
  const isDoctor = isDoctorRole(effectiveRole);

  return (
    <Card className="overflow-hidden animate-in fade-in duration-150">
      {/* Header Toolbar */}
      <div className="p-4 sm:p-5 border-b border-slate-200/80 flex items-center justify-between gap-3 bg-gradient-to-r from-slate-50/90 via-white to-brand-50/30">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="w-9 h-9 rounded-xl bg-white border border-slate-200/80 flex items-center justify-center text-slate-600 hover:text-slate-900 hover:bg-slate-50 shadow-2xs transition-colors cursor-pointer shrink-0"
            title="Back to Staff Directory"
            aria-label="Back to Staff Directory"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <div className="hidden sm:flex items-center gap-2">
              <button
                type="button"
                onClick={onBack}
                className="text-xs font-semibold text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
              >
                Staff Directory
              </button>
              <span className="text-xs text-slate-300">/</span>
              <Badge variant="default" className="font-semibold rounded-md">
                Add New Member
              </Badge>
            </div>
            <div className="flex items-center gap-2 sm:mt-0.5">
              <h2 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">Add Staff Member</h2>
              <span className="hidden sm:inline text-xs text-slate-400 font-normal">
                — Register new clinic doctors or personnel
              </span>
            </div>
          </div>
        </div>

        <div className="hidden sm:flex items-center gap-2.5">
          <button
            type="button"
            onClick={onBack}
            className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-xl border border-slate-200/80 bg-white shadow-2xs transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="add-staff-form"
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-brand-700 hover:bg-brand-800 active:scale-[0.99] text-white text-xs font-semibold rounded-xl shadow-xs hover:shadow-sm transition-all cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Staff Member</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="m-4 sm:m-5 mb-0">
          <StatusBanner variant="error" message={errorMsg} onDismiss={onDismissError} />
        </div>
      )}

      {/* Form Content */}
      <form id="add-staff-form" onSubmit={onSubmit} className="p-4 sm:p-6 space-y-5 text-xs">
        {/* Card 1: Staff Profile & Contact */}
        <Card className="bg-slate-50/50 border-slate-200/80 p-4 sm:p-5 space-y-4 shadow-2xs">
          <div className="flex items-center gap-2.5 pb-2.5 border-b border-slate-200/70">
            <div className="w-7 h-7 rounded-lg bg-brand-50 text-brand-700 border border-brand-100 flex items-center justify-center font-bold shrink-0">
              <UserPlus className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">Staff Profile & Contact</h3>
              <p className="text-[11px] text-slate-500">Personal identity and primary communication channels</p>
            </div>
          </div>

          {/* Row 1: Name, Role, Specialist (Doctor Only) */}
          <div className={`grid grid-cols-1 ${isDoctor ? "md:grid-cols-3" : "md:grid-cols-2"} gap-4 sm:gap-5`}>
            {/* Full Name */}
            <div>
              <div className="h-5 flex items-center justify-between mb-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  Full Name <span className="text-brand-600">*</span>
                </label>
              </div>
              <div className="relative flex items-center group">
                <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0" />
                <input
                  type="text"
                  required
                  placeholder="e.g. Dr. Rajesh Verma or Priya Sharma"
                  value={form.full_name}
                  onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                  className="w-full h-10 pl-11 pr-3.5 bg-white hover:bg-slate-50/50 focus:bg-white border border-slate-200 hover:border-slate-300 focus:border-brand-600 focus:ring-4 focus:ring-brand-500/10 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 transition-all shadow-2xs font-medium"
                />
              </div>
            </div>

            {/* Role */}
            <div>
              <div className="h-5 flex items-center justify-between mb-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  Role / Designation <span className="text-brand-600">*</span>
                </label>
              </div>
              <div className="relative flex items-center group">
                <Stethoscope className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0" />
                <select
                  value={form.role}
                  onChange={(e) => {
                    const newRole = e.target.value;
                    const resolved = newRole === "Other" ? form.custom_role : newRole;
                    const isDoc = isDoctorRole(resolved);
                    setForm({
                      ...form,
                      role: newRole,
                      custom_role: newRole === "Other" ? form.custom_role : "",
                      speciality: isDoc ? form.speciality || "General Physician" : "",
                    });
                  }}
                  className="w-full h-10 pl-11 pr-9 bg-white hover:bg-slate-50/50 focus:bg-white border border-slate-200 hover:border-slate-300 focus:border-brand-600 focus:ring-4 focus:ring-brand-500/10 rounded-xl text-xs text-slate-900 font-semibold transition-all shadow-2xs appearance-none cursor-pointer"
                >
                  {roleOptions.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0" />
              </div>
              {form.role === "Other" && (
                <div className="relative flex items-center group mt-2 animate-in fade-in duration-150">
                  <Briefcase className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0" />
                  <input
                    type="text"
                    required
                    maxLength={50}
                    placeholder="Enter role / designation (e.g. Physiotherapist)"
                    value={form.custom_role}
                    onChange={(e) => {
                      const val = e.target.value;
                      const isDoc = isDoctorRole(val);
                      setForm({
                        ...form,
                        custom_role: val,
                        speciality: isDoc ? form.speciality || "General Physician" : "",
                      });
                    }}
                    className="w-full h-10 pl-11 pr-3.5 bg-white hover:bg-slate-50/50 focus:bg-white border border-slate-200 hover:border-slate-300 focus:border-brand-600 focus:ring-4 focus:ring-brand-500/10 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 transition-all shadow-2xs font-medium"
                  />
                </div>
              )}
            </div>

            {/* Specialist / Medical Speciality (Doctor Only) */}
            {isDoctor && (
              <div className="animate-in fade-in duration-150">
                <div className="h-5 flex items-center justify-between mb-1.5">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-purple-700 flex items-center gap-1">
                    <span>Specialist</span>
                    <span className="text-brand-600">*</span>
                  </label>
                  <Badge variant="purple" className="text-[10px] font-semibold px-1.5 py-0.5">
                    Required
                  </Badge>
                </div>
                <div className="relative flex items-center group">
                  <Stethoscope className="w-4 h-4 text-purple-600 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0" />
                  <select
                    required
                    value={form.speciality || "General Physician"}
                    onChange={(e) => setForm({ ...form, speciality: e.target.value })}
                    className="w-full h-10 pl-11 pr-9 bg-purple-50/20 hover:bg-white focus:bg-white border border-purple-200 hover:border-purple-300 focus:border-brand-600 focus:ring-4 focus:ring-brand-500/10 rounded-xl text-xs text-slate-900 font-semibold transition-all shadow-2xs appearance-none cursor-pointer"
                  >
                    {specialityOptions.map((spec) => (
                      <option key={spec} value={spec}>
                        {spec}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0" />
                </div>
              </div>
            )}
          </div>

          {/* Row 2: Phone & Email */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-5 pt-1">
            {/* Phone Number */}
            <div>
              <div className="h-5 flex items-center justify-between mb-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  Phone Number <span className="text-slate-400 font-normal lowercase">(optional)</span>
                </label>
              </div>
              <CountryPhoneInput
                value={form.phone}
                required={false}
                touched={Boolean(touched.phone)}
                onBlur={() => setTouched((prev) => ({ ...prev, phone: true }))}
                onChange={(formatted) => {
                  setTouched((prev) => ({ ...prev, phone: true }));
                  setForm((prev) => ({ ...prev, phone: formatted }));
                }}
              />
            </div>

            {/* Email Address */}
            <div>
              <div className="h-5 flex items-center justify-between mb-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  Email Address <span className="text-slate-400 font-normal lowercase">(optional)</span>
                </label>
              </div>
              <div className="relative flex items-center group">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0" />
                <input
                  type="email"
                  placeholder="doctor@clinic.com"
                  value={form.email}
                  onBlur={() => setTouched((prev) => ({ ...prev, email: true }))}
                  onChange={(e) => {
                    setTouched((prev) => ({ ...prev, email: true }));
                    setForm({ ...form, email: e.target.value });
                  }}
                  className={`w-full h-10 pl-11 pr-3.5 bg-white hover:bg-slate-50/50 focus:bg-white border rounded-xl text-xs font-medium transition-all shadow-2xs ${
                    emailWarning
                      ? "border-rose-400 focus:border-rose-500 focus:ring-4 focus:ring-rose-400/20 bg-rose-50/20 text-rose-900"
                      : "border-slate-200 hover:border-slate-300 focus:border-brand-600 focus:ring-4 focus:ring-brand-500/10 text-slate-900"
                  }`}
                />
              </div>
              {emailWarning && (
                <p className="mt-1 text-[11px] text-rose-600 flex items-center gap-1 font-medium animate-in fade-in">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 text-rose-500" />
                  <span>{emailWarning}</span>
                </p>
              )}
            </div>
          </div>
        </Card>

        {/* Card 2: Portal Login Access & Credentials */}
        <PortalLoginAccessCard
          mode="add"
          canLogin={form.can_login}
          onToggleCanLogin={(next) => setForm((prev) => ({ ...prev, can_login: next }))}
          canManageInventory={form.can_manage_inventory}
          onToggleCanManageInventory={(next) =>
            setForm((prev) => ({ ...prev, can_manage_inventory: next }))
          }
          username={form.username}
          onUsernameChange={(value) => {
            onUsernameManualChange(value.trim().length > 0);
            setForm((prev) => ({ ...prev, username: value }));
          }}
          fullName={form.full_name}
          clinicName={clinicName}
          clinicSlug={clinicSlug}
        />

        {/* Bottom Unified Actions */}
        <div className="pt-4 border-t border-slate-200/80 grid grid-cols-2 gap-3 sm:flex sm:items-center sm:justify-end bg-slate-50/50 p-4 sm:p-5 -mx-4 -mb-4 sm:-mx-6 sm:-mb-6 rounded-b-2xl">
          <button
            type="button"
            onClick={onBack}
            className="w-full sm:w-auto px-4 py-2.5 sm:py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer border border-slate-200/80 bg-white shadow-2xs"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-5 py-2.5 text-xs font-semibold text-white bg-brand-700 hover:bg-brand-800 active:scale-[0.99] rounded-xl shadow-xs hover:shadow-sm transition-all cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save</span>
          </button>
        </div>
      </form>
    </Card>
  );
}
