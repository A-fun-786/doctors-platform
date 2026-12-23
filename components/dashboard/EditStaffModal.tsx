"use client";

import React, { useEffect } from "react";
import {
  Briefcase,
  ChevronDown,
  CreditCard,
  FileText,
  Loader2,
  Phone,
  Save,
  Trash2,
  UserCheck,
  X,
} from "lucide-react";
import { StaffMember } from "@/lib/api";
import { parseSalaryRupeesToPaise } from "@/lib/staffUtils";
import { Card } from "@/components/ui/Card";
import StatusBanner from "@/components/ui/StatusBanner";
import PortalLoginAccessCard from "@/components/dashboard/PortalLoginAccessCard";
import StaffProfileContactCard from "@/components/dashboard/StaffProfileContactCard";

export interface EditStaffModalProps {
  staff: StaffMember;
  setStaff: React.Dispatch<React.SetStateAction<StaffMember | null>>;
  customRole: string;
  setCustomRole: (role: string) => void;
  emailWarning: string | null;
  clinicName?: string | null;
  clinicSlug?: string | null;
  roleOptions: readonly string[];
  specialityOptions: readonly string[];
  errorMsg: string | null;
  onDismissError: () => void;
  onCancel: () => void;
  onDelete: (staffId: string, fullName: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  submitting?: boolean;
}

const STATUS_OPTIONS = [
  { value: "active", label: "Active (On Duty)" },
  { value: "on_leave", label: "On Leave (Off Duty)" },
  { value: "inactive", label: "Inactive (Archived)" },
] as const;

const EMPLOYMENT_OPTIONS = [
  { value: "full_time", label: "Full Time" },
  { value: "part_time", label: "Part Time" },
  { value: "contract", label: "Contract" },
  { value: "shift", label: "Shift Based" },
] as const;

export default function EditStaffModal({
  staff,
  setStaff,
  customRole,
  setCustomRole,
  emailWarning,
  clinicName,
  clinicSlug,
  roleOptions,
  specialityOptions,
  errorMsg,
  onDismissError,
  onCancel,
  onDelete,
  onSubmit,
  submitting = false,
}: EditStaffModalProps) {
  useEffect(() => {
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) onCancel();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = originalOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onCancel, submitting]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
      <div
        className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs"
        onClick={() => {
          if (!submitting) onCancel();
        }}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-staff-modal-title"
        className="relative z-10 w-full max-w-md sm:max-w-xl lg:max-w-2xl max-h-[92vh] bg-hospital-surface border border-hospital-border rounded-2xl shadow-xl overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-150"
      >
        {/* Modal Header */}
        <header className="h-14 shrink-0 bg-hospital-card border-b border-hospital-border px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <h2
              id="edit-staff-modal-title"
              className="font-display text-base sm:text-lg font-bold text-hospital-textMain tracking-tight truncate"
            >
              Edit Staff Member
            </h2>
            {staff.username && (
              <span className="hidden sm:inline-block font-mono text-[11px] font-semibold text-brand-800 bg-brand-50 border border-brand-200 px-2 py-0.5 rounded-md truncate max-w-[220px]">
                {staff.username}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            aria-label="Close modal"
            className="w-9 h-9 rounded-xl inline-flex items-center justify-center text-hospital-textMuted hover:text-hospital-textMain hover:bg-hospital-surface transition-colors cursor-pointer shrink-0 disabled:opacity-50"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </header>

        {/* Scrollable Modal Body */}
        <form
          id="edit-staff-form"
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
            fullName={staff.full_name}
            onFullNameChange={(value) =>
              setStaff((prev) => (prev ? { ...prev, full_name: value } : prev))
            }
            role={staff.role}
            onRoleChange={(nextRole, isDoc) => {
              if (nextRole !== "Other") setCustomRole("");
              setStaff((prev) =>
                prev
                  ? {
                      ...prev,
                      role: nextRole,
                      speciality: isDoc ? prev.speciality || "General Physician" : undefined,
                      qualification: isDoc ? (prev.qualification || "") : "",
                      registration_number: isDoc ? (prev.registration_number || "") : "",
                    }
                  : prev
              );
            }}
            customRole={customRole}
            onCustomRoleChange={(val, isDoc) => {
              setCustomRole(val);
              setStaff((prev) =>
                prev
                  ? {
                      ...prev,
                      speciality: isDoc ? prev.speciality || "General Physician" : undefined,
                      qualification: isDoc ? (prev.qualification || "") : "",
                      registration_number: isDoc ? (prev.registration_number || "") : "",
                    }
                  : prev
              );
            }}
            speciality={staff.speciality || ""}
            onSpecialityChange={(value) =>
              setStaff((prev) => (prev ? { ...prev, speciality: value } : prev))
            }
            qualification={staff.qualification || ""}
            onQualificationChange={(value) =>
              setStaff((prev) => (prev ? { ...prev, qualification: value } : prev))
            }
            registrationNumber={staff.registration_number || ""}
            onRegistrationNumberChange={(value) =>
              setStaff((prev) => (prev ? { ...prev, registration_number: value } : prev))
            }
            phone={staff.phone || ""}
            phoneTouched={true}
            onPhoneChange={(formatted) =>
              setStaff((prev) => (prev ? { ...prev, phone: formatted } : prev))
            }
            email={staff.email || ""}
            onEmailChange={(value) =>
              setStaff((prev) => (prev ? { ...prev, email: value } : prev))
            }
            emailWarning={emailWarning}
            roleOptions={roleOptions}
            specialityOptions={specialityOptions}
          />

          {/* Card 2: Duty Status, Employment & HR Details */}
          <Card className="p-4 sm:p-6 space-y-4 shadow-2xs">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-brand-50 text-brand-700 border border-brand-200 flex items-center justify-center shrink-0">
                <Briefcase className="w-5 h-5" aria-hidden="true" />
              </div>
              <div>
                <h3 className="font-display text-sm sm:text-base font-bold text-hospital-textMain">
                  Employment &amp; Duty Status
                </h3>
                <p className="text-[11px] sm:text-xs text-hospital-textMuted">
                  Manage roster availability, shift type, compensation, and emergency details
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Duty Status */}
              <div>
                <div className="h-5 flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="edit-staff-status"
                    className="text-[11px] font-semibold uppercase tracking-wider text-hospital-textMuted"
                  >
                    Duty Status
                  </label>
                </div>
                <div className="relative flex items-center group">
                  <UserCheck
                    className="w-4 h-4 text-hospital-textSubtle absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0"
                    aria-hidden="true"
                  />
                  <select
                    id="edit-staff-status"
                    value={staff.status}
                    onChange={(e) =>
                      setStaff((prev) =>
                        prev ? { ...prev, status: e.target.value } : prev
                      )
                    }
                    className="w-full h-10 pl-11 pr-9 bg-hospital-surface hover:bg-hospital-card focus:bg-hospital-card border border-hospital-border focus:border-brand-600 focus:ring-4 focus:ring-brand-500/10 rounded-xl text-xs text-hospital-textMain font-semibold transition-all appearance-none cursor-pointer"
                  >
                    {STATUS_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="w-4 h-4 text-hospital-textSubtle absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0"
                    aria-hidden="true"
                  />
                </div>
              </div>

              {/* Employment Type */}
              <div>
                <div className="h-5 flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="edit-staff-employment"
                    className="text-[11px] font-semibold uppercase tracking-wider text-hospital-textMuted"
                  >
                    Employment Type
                  </label>
                </div>
                <div className="relative flex items-center group">
                  <Briefcase
                    className="w-4 h-4 text-hospital-textSubtle absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0"
                    aria-hidden="true"
                  />
                  <select
                    id="edit-staff-employment"
                    value={staff.employment_type}
                    onChange={(e) =>
                      setStaff((prev) =>
                        prev
                          ? { ...prev, employment_type: e.target.value }
                          : prev
                      )
                    }
                    className="w-full h-10 pl-11 pr-9 bg-hospital-surface hover:bg-hospital-card focus:bg-hospital-card border border-hospital-border focus:border-brand-600 focus:ring-4 focus:ring-brand-500/10 rounded-xl text-xs text-hospital-textMain font-semibold transition-all appearance-none cursor-pointer"
                  >
                    {EMPLOYMENT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="w-4 h-4 text-hospital-textSubtle absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0"
                    aria-hidden="true"
                  />
                </div>
              </div>

              {/* Monthly Salary */}
              <div>
                <div className="h-5 flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="edit-staff-salary"
                    className="text-[11px] font-semibold uppercase tracking-wider text-hospital-textMuted"
                  >
                    Monthly Salary (₹)
                  </label>
                </div>
                <div className="relative flex items-center group">
                  <CreditCard
                    className="w-4 h-4 text-hospital-textSubtle absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0"
                    aria-hidden="true"
                  />
                  <input
                    id="edit-staff-salary"
                    type="number"
                    min="0"
                    step="1"
                    value={Math.round((staff.base_salary_paise ?? 0) / 100)}
                    onChange={(e) => {
                      const paise = parseSalaryRupeesToPaise(e.target.value);
                      setStaff((prev) =>
                        prev ? { ...prev, base_salary_paise: paise } : prev
                      );
                    }}
                    className="w-full h-10 pl-11 pr-3.5 bg-hospital-surface hover:bg-hospital-card focus:bg-hospital-card border border-hospital-border focus:border-brand-600 focus:ring-4 focus:ring-brand-500/10 rounded-xl text-xs text-hospital-textMain font-medium transition-all"
                  />
                </div>
              </div>

              {/* Emergency Contact */}
              <div>
                <div className="h-5 flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="edit-staff-emergency"
                    className="text-[11px] font-semibold uppercase tracking-wider text-hospital-textMuted"
                  >
                    Emergency Contact{" "}
                    <span className="text-hospital-textSubtle font-normal lowercase">
                      (optional)
                    </span>
                  </label>
                </div>
                <div className="relative flex items-center group">
                  <Phone
                    className="w-4 h-4 text-hospital-textSubtle absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0"
                    aria-hidden="true"
                  />
                  <input
                    id="edit-staff-emergency"
                    type="text"
                    maxLength={100}
                    placeholder="Name & phone number"
                    value={staff.emergency_contact || ""}
                    onChange={(e) =>
                      setStaff((prev) =>
                        prev
                          ? { ...prev, emergency_contact: e.target.value }
                          : prev
                      )
                    }
                    className="w-full h-10 pl-11 pr-3.5 bg-hospital-surface hover:bg-hospital-card focus:bg-hospital-card border border-hospital-border focus:border-brand-600 focus:ring-4 focus:ring-brand-500/10 rounded-xl text-xs text-hospital-textMain placeholder:text-hospital-textSubtle font-medium transition-all"
                  />
                </div>
              </div>
            </div>

            {/* Notes */}
            <div>
              <div className="h-5 flex items-center justify-between mb-1.5">
                <label
                  htmlFor="edit-staff-notes"
                  className="text-[11px] font-semibold uppercase tracking-wider text-hospital-textMuted"
                >
                  Notes / Specialization{" "}
                  <span className="text-hospital-textSubtle font-normal lowercase">
                    (optional)
                  </span>
                </label>
              </div>
              <div className="relative flex items-center group">
                <FileText
                  className="w-4 h-4 text-hospital-textSubtle absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:text-brand-600 transition-colors shrink-0"
                  aria-hidden="true"
                />
                <input
                  id="edit-staff-notes"
                  type="text"
                  placeholder="Clinical specialization or HR remarks"
                  value={staff.notes || ""}
                  onChange={(e) =>
                    setStaff((prev) =>
                      prev ? { ...prev, notes: e.target.value } : prev
                    )
                  }
                  className="w-full h-10 pl-11 pr-3.5 bg-hospital-surface hover:bg-hospital-card focus:bg-hospital-card border border-hospital-border focus:border-brand-600 focus:ring-4 focus:ring-brand-500/10 rounded-xl text-xs text-hospital-textMain placeholder:text-hospital-textSubtle font-medium transition-all"
                />
              </div>
            </div>
          </Card>

          {/* Card 3 & Card 4: Portal Access + Inventory Management Access */}
          <PortalLoginAccessCard
            mode="edit"
            canLogin={Boolean(staff.can_login)}
            onToggleCanLogin={(next) =>
              setStaff((prev) =>
                prev ? { ...prev, can_login: next } : prev
              )
            }
            canManageInventory={Boolean(staff.can_manage_inventory)}
            onToggleCanManageInventory={(next) =>
              setStaff((prev) =>
                prev ? { ...prev, can_manage_inventory: next } : prev
              )
            }
            username={staff.username || ""}
            onUsernameChange={(value) =>
              setStaff((prev) =>
                prev ? { ...prev, username: value } : prev
              )
            }
            fullName={staff.full_name}
            clinicName={clinicName}
            clinicSlug={clinicSlug}
          />

          {/* Bottom Action Bar */}
          <Card className="px-4 sm:px-6 py-3.5 shadow-2xs">
            <div className="flex items-center gap-2 sm:gap-3">
              <button
                type="button"
                disabled={submitting}
                onClick={() => onDelete(staff.id, staff.full_name)}
                className="mr-auto h-10 px-3.5 sm:px-4 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Delete</span>
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={onCancel}
                className="flex-1 sm:flex-none h-10 px-4 sm:px-5 text-xs font-semibold text-hospital-textMuted hover:text-hospital-textMain hover:bg-hospital-surface rounded-xl transition-colors cursor-pointer border border-hospital-border bg-hospital-card disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 sm:flex-none h-10 inline-flex items-center justify-center gap-1.5 px-4 sm:px-5 text-xs font-semibold text-white bg-brand-700 hover:bg-brand-800 active:scale-[0.99] rounded-xl shadow-xs hover:shadow-sm transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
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
