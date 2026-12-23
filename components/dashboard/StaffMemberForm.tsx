"use client";

import React, { useEffect } from "react";
import { Loader2, Save, X } from "lucide-react";
import { Card } from "@/components/ui/Card";
import StatusBanner from "@/components/ui/StatusBanner";
import PortalLoginAccessCard from "@/components/dashboard/PortalLoginAccessCard";
import StaffProfileContactCard from "@/components/dashboard/StaffProfileContactCard";

export interface StaffMemberFormState {
  full_name: string;
  role: string;
  custom_role: string;
  speciality: string;
  qualification: string;
  registration_number: string;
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
  submitting?: boolean;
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
  submitting = false,
}: StaffMemberFormProps) {
  useEffect(() => {
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) onBack();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = originalOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onBack, submitting]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
      <div
        className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs"
        onClick={() => {
          if (!submitting) onBack();
        }}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-staff-modal-title"
        className="relative z-10 w-full max-w-md sm:max-w-xl lg:max-w-2xl max-h-[92vh] bg-hospital-surface border border-hospital-border rounded-2xl shadow-xl overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-150"
      >
        {/* Modal Header */}
        <header className="h-14 shrink-0 bg-hospital-card border-b border-hospital-border px-4 sm:px-6 flex items-center justify-between gap-3">
          <h2
            id="add-staff-modal-title"
            className="font-display text-base sm:text-lg font-bold text-hospital-textMain tracking-tight truncate"
          >
            Add Staff Member
          </h2>
          <button
            type="button"
            disabled={submitting}
            onClick={onBack}
            aria-label="Close modal"
            className="w-9 h-9 rounded-xl inline-flex items-center justify-center text-hospital-textMuted hover:text-hospital-textMain hover:bg-hospital-surface transition-colors cursor-pointer shrink-0 disabled:opacity-50"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </header>

        {/* Scrollable Modal Body */}
        <form
          id="add-staff-form"
          onSubmit={onSubmit}
          className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-4 space-y-4 text-xs"
        >
          {errorMsg && (
            <StatusBanner
              variant="error"
              message={errorMsg}
              onDismiss={onDismissError}
            />
          )}

          {/* Card 1: Staff Profile & Contact */}
          <StaffProfileContactCard
            fullName={form.full_name}
            onFullNameChange={(value) => setForm((prev) => ({ ...prev, full_name: value }))}
            role={form.role}
            onRoleChange={(nextRole, isDoc) =>
              setForm((prev) => ({
                ...prev,
                role: nextRole,
                custom_role: nextRole === "Other" ? prev.custom_role : "",
                speciality: isDoc ? prev.speciality || "General Physician" : "",
                qualification: isDoc ? prev.qualification : "",
                registration_number: isDoc ? prev.registration_number : "",
              }))
            }
            customRole={form.custom_role}
            onCustomRoleChange={(nextCustomRole, isDoc) =>
              setForm((prev) => ({
                ...prev,
                custom_role: nextCustomRole,
                speciality: isDoc ? prev.speciality || "General Physician" : "",
                qualification: isDoc ? prev.qualification : "",
                registration_number: isDoc ? prev.registration_number : "",
              }))
            }
            speciality={form.speciality}
            onSpecialityChange={(value) => setForm((prev) => ({ ...prev, speciality: value }))}
            qualification={form.qualification}
            onQualificationChange={(value) => setForm((prev) => ({ ...prev, qualification: value }))}
            registrationNumber={form.registration_number}
            onRegistrationNumberChange={(value) =>
              setForm((prev) => ({ ...prev, registration_number: value }))
            }
            phone={form.phone}
            phoneTouched={Boolean(touched.phone)}
            onPhoneBlur={() => setTouched((prev) => ({ ...prev, phone: true }))}
            onPhoneChange={(formatted) => {
              setTouched((prev) => ({ ...prev, phone: true }));
              setForm((prev) => ({ ...prev, phone: formatted }));
            }}
            email={form.email}
            onEmailBlur={() => setTouched((prev) => ({ ...prev, email: true }))}
            onEmailChange={(value) => {
              setTouched((prev) => ({ ...prev, email: true }));
              setForm((prev) => ({ ...prev, email: value }));
            }}
            emailWarning={emailWarning}
            roleOptions={roleOptions}
            specialityOptions={specialityOptions}
          />

          {/* Card 2 & Card 3: Portal Access + Inventory Management Access */}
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

          {/* Bottom Action Bar */}
          <Card className="px-4 sm:px-6 py-3.5 shadow-2xs">
            <div className="grid grid-cols-2 gap-3 sm:flex sm:items-center sm:justify-end">
              <button
                type="button"
                onClick={onBack}
                disabled={submitting}
                className="w-full sm:w-auto h-10 px-5 text-xs font-semibold text-hospital-textMuted hover:text-hospital-textMain hover:bg-hospital-surface rounded-xl transition-colors cursor-pointer border border-hospital-border bg-hospital-card disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="w-full sm:w-auto h-10 inline-flex items-center justify-center gap-1.5 px-5 text-xs font-semibold text-white bg-brand-700 hover:bg-brand-800 active:scale-[0.99] rounded-xl shadow-xs hover:shadow-sm transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <Save className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Save</span>
                  </>
                )}
              </button>
            </div>
          </Card>
        </form>
      </div>
    </div>
  );
}
