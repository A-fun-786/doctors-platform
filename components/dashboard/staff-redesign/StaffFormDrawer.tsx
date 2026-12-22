"use client";

import React, { useEffect, useState } from "react";
import { Loader2, X } from "lucide-react";
import {
  isDoctorRole,
  StaffMember,
  StaffMemberCreatePayload,
  StaffMemberUpdatePayload,
} from "@/lib/api";
import {
  derivePreviewUsername,
  STAFF_ROLE_OPTIONS,
  STAFF_SPECIALITY_OPTIONS,
  validatePhoneAndEmail,
} from "@/lib/staffUtils";
import { validateStaffPhoneValue } from "@/lib/phone";
import StaffResetCodeCard from "../StaffResetCodeCard";

const SHIFT_OPTIONS = [
  { value: "full_time", label: "Full Day" },
  { value: "shift", label: "Morning & Evening" },
  { value: "part_time", label: "Part Time" },
  { value: "contract", label: "Contract" },
];

interface StaffFormDrawerProps {
  open: boolean;
  editingMember: StaffMember | null;
  clinicName?: string | null;
  clinicSlug?: string | null;
  saving: boolean;
  deleting: boolean;
  onClose: () => void;
  onSave: (
    payload: StaffMemberCreatePayload | StaffMemberUpdatePayload,
    existingId?: string
  ) => Promise<void>;
  onDelete: (staffId: string) => Promise<void>;
}

export default function StaffFormDrawer({
  open,
  editingMember,
  clinicName,
  clinicSlug,
  saving,
  deleting,
  onClose,
  onSave,
  onDelete,
}: StaffFormDrawerProps) {
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState<string>("Doctor");
  const [customRoleName, setCustomRoleName] = useState("");
  const [speciality, setSpeciality] = useState("General Physician");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [joiningDate, setJoiningDate] = useState("");
  const [employmentType, setEmploymentType] = useState("full_time");
  const [onDuty, setOnDuty] = useState(true);
  const [canLogin, setCanLogin] = useState(false);
  const [username, setUsername] = useState("");
  const [canManageInventory, setCanManageInventory] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setShowDeleteDialog(false);
    if (editingMember) {
      const knownRole = STAFF_ROLE_OPTIONS.includes(
        editingMember.role as (typeof STAFF_ROLE_OPTIONS)[number]
      );
      setFullName(editingMember.full_name || "");
      setRole(knownRole ? editingMember.role : "Other");
      setCustomRoleName(knownRole ? "" : editingMember.role || "");
      setSpeciality(editingMember.speciality?.trim() || "General Physician");
      setPhone(editingMember.phone || "");
      setEmail(editingMember.email || "");
      setJoiningDate((editingMember.joining_date || "").slice(0, 10));
      setEmploymentType(editingMember.employment_type || "full_time");
      setOnDuty(editingMember.status === "active");
      setCanLogin(Boolean(editingMember.can_login));
      setUsername(editingMember.username || "");
      setCanManageInventory(Boolean(editingMember.can_manage_inventory));
    } else {
      const todayIso = new Date().toISOString().slice(0, 10);
      setFullName("");
      setRole("Doctor");
      setCustomRoleName("");
      setSpeciality("General Physician");
      setPhone("");
      setEmail("");
      setJoiningDate(todayIso);
      setEmploymentType("full_time");
      setOnDuty(true);
      setCanLogin(false);
      setUsername("");
      setCanManageInventory(false);
    }
  }, [open, editingMember]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || saving || deleting) return;
      if (showDeleteDialog) {
        setShowDeleteDialog(false);
      } else {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, showDeleteDialog, saving, deleting, onClose]);

  if (!open) return null;

  const effectiveRole =
    role === "Other" ? customRoleName.trim() || "Other" : role;
  const isDoc = isDoctorRole(effectiveRole);
  const previewUsername =
    username.trim() ||
    derivePreviewUsername(fullName, clinicName, clinicSlug);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!fullName.trim()) {
      setErrorMsg("Enter the staff member's full name.");
      return;
    }
    if (role === "Other" && !customRoleName.trim()) {
      setErrorMsg("Enter the custom role name.");
      return;
    }
    if (isDoc && !speciality.trim()) {
      setErrorMsg("Select a speciality for Doctor roles.");
      return;
    }
    const contactError = validatePhoneAndEmail(phone, email, validateStaffPhoneValue);
    if (contactError) {
      setErrorMsg(contactError);
      return;
    }

    const baseFields = {
      full_name: fullName.trim(),
      role: effectiveRole,
      speciality: isDoc ? speciality.trim() || "General Physician" : undefined,
      department: isDoc ? "Clinical" : "Operations",
      phone: phone.trim() || null,
      email: email.trim().toLowerCase() || null,
      joining_date: joiningDate || undefined,
      employment_type: employmentType,
      status: onDuty ? "active" : "on_leave",
      can_login: canLogin,
      username: canLogin && username.trim() ? username.trim().toLowerCase() : undefined,
      can_manage_inventory: canLogin ? canManageInventory : false,
    };

    try {
      if (editingMember) {
        await onSave(baseFields as StaffMemberUpdatePayload, editingMember.id);
      } else {
        const createPayload: StaffMemberCreatePayload = {
          ...baseFields,
          base_salary_paise: 0,
        };
        await onSave(createPayload);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save staff member.");
    }
  };

  const handleConfirmDelete = async () => {
    if (!editingMember) return;
    setErrorMsg(null);
    try {
      await onDelete(editingMember.id);
      setShowDeleteDialog(false);
    } catch (err) {
      setShowDeleteDialog(false);
      setErrorMsg(err instanceof Error ? err.message : "Failed to delete staff member.");
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-slate-900/45 flex justify-end"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={editingMember ? "Edit staff" : "Add staff"}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:w-[440px] max-w-full h-full bg-hospital-surface overflow-hidden flex flex-col shadow-2xl"
      >
        <div className="shrink-0 px-4 py-3 bg-white border-b border-hospital-border flex items-center justify-between">
          <h2 className="text-lg font-bold text-hospital-textMain">
            {editingMember ? "Edit staff" : "Add staff"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-10 h-10 rounded-xl border border-hospital-border bg-white flex items-center justify-center text-hospital-textMuted hover:text-hospital-textMain"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-3 space-y-3">
          {/* Card 1: Profile & Shift */}
          <section className="bg-white rounded-2xl border border-hospital-border p-4 flex flex-col gap-3">
            <label className="flex flex-col gap-1.5 text-xs font-semibold text-hospital-textMuted">
              <span>Full name</span>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Dr. Priya Nair"
                className="h-11 w-full rounded-2xl border border-hospital-border bg-hospital-surface px-3 text-sm text-hospital-textMain font-normal focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex flex-col gap-1.5 text-xs font-semibold text-hospital-textMuted">
                <span>Role</span>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  className="h-11 w-full rounded-2xl border border-hospital-border bg-hospital-surface px-3 text-sm text-hospital-textMain font-normal focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
                >
                  {STAFF_ROLE_OPTIONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </label>

              {role === "Other" && (
                <label className="flex flex-col gap-1.5 text-xs font-semibold text-hospital-textMuted">
                  <span>Role name</span>
                  <input
                    type="text"
                    value={customRoleName}
                    onChange={(e) => setCustomRoleName(e.target.value)}
                    placeholder="e.g. Lab technician"
                    className="h-11 w-full rounded-2xl border border-hospital-border bg-hospital-surface px-3 text-sm text-hospital-textMain font-normal"
                  />
                </label>
              )}

              {isDoc && (
                <label
                  className={`flex flex-col gap-1.5 text-xs font-semibold text-hospital-textMuted ${
                    role !== "Other" ? "" : "sm:col-span-2"
                  }`}
                >
                  <span>Speciality</span>
                  <select
                    value={speciality}
                    onChange={(e) => setSpeciality(e.target.value)}
                    className="h-11 w-full rounded-2xl border border-hospital-border bg-hospital-surface px-3 text-sm text-hospital-textMain font-normal focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
                  >
                    {STAFF_SPECIALITY_OPTIONS.map((sp) => (
                      <option key={sp} value={sp}>
                        {sp}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex flex-col gap-1.5 text-xs font-semibold text-hospital-textMuted">
                <span>Phone</span>
                <input
                  type="tel"
                  inputMode="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 9876543210"
                  className="h-11 w-full rounded-2xl border border-hospital-border bg-hospital-surface px-3 text-sm text-hospital-textMain font-normal"
                />
              </label>

              <label className="flex flex-col gap-1.5 text-xs font-semibold text-hospital-textMuted">
                <span>Email</span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Optional"
                  className="h-11 w-full rounded-2xl border border-hospital-border bg-hospital-surface px-3 text-sm text-hospital-textMain font-normal"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex flex-col gap-1.5 text-xs font-semibold text-hospital-textMuted">
                <span>Joining date</span>
                <input
                  type="date"
                  value={joiningDate}
                  onChange={(e) => setJoiningDate(e.target.value)}
                  className="h-11 w-full rounded-2xl border border-hospital-border bg-hospital-surface px-3 text-sm text-hospital-textMain font-normal"
                />
              </label>

              <label className="flex flex-col gap-1.5 text-xs font-semibold text-hospital-textMuted">
                <span>Shift</span>
                <select
                  value={employmentType}
                  onChange={(e) => setEmploymentType(e.target.value)}
                  className="h-11 w-full rounded-2xl border border-hospital-border bg-hospital-surface px-3 text-sm text-hospital-textMain font-normal"
                >
                  {SHIFT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="flex items-center justify-between gap-3 pt-1 cursor-pointer">
              <span className="text-sm font-semibold text-hospital-textMain">
                On duty
              </span>
              <input
                type="checkbox"
                checked={onDuty}
                onChange={(e) => setOnDuty(e.target.checked)}
                className="w-5 h-5 accent-brand-600 rounded"
              />
            </label>
          </section>

          {/* Card 2: Login Access & Permissions */}
          <section className="bg-white rounded-2xl border border-hospital-border p-4 flex flex-col gap-3">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <div className="text-sm font-bold text-hospital-textMain">
                  Login access
                </div>
                <div className="text-xs text-hospital-textMuted">
                  Allow this person to sign in to the platform
                </div>
              </div>
              <input
                type="checkbox"
                checked={canLogin}
                onChange={(e) => setCanLogin(e.target.checked)}
                className="w-5 h-5 accent-brand-600 rounded shrink-0"
              />
            </label>

            {canLogin && (
              <div className="flex flex-col gap-3 pt-1 border-t border-hospital-border">
                <label className="flex flex-col gap-1.5 text-xs font-semibold text-hospital-textMuted">
                  <span>User ID</span>
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={previewUsername || "Auto-generated on save"}
                    autoComplete="off"
                    className="h-11 w-full rounded-2xl border border-hospital-border bg-hospital-surface px-3 text-sm text-hospital-textMain font-normal"
                  />
                  {previewUsername && !username.trim() && (
                    <span className="text-[11px] font-normal text-hospital-textSubtle">
                      Preview: {previewUsername}
                    </span>
                  )}
                </label>

                {editingMember && editingMember.can_login && (
                  <StaffResetCodeCard
                    staff={editingMember}
                    clinicSlug={clinicSlug}
                    compact
                  />
                )}

                <div>
                  <div className="text-xs font-semibold text-hospital-textMuted mb-2">
                    Can access
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <label
                      title="Included for all staff with login access"
                      className="inline-flex items-center gap-2 h-9 px-3 rounded-full border text-xs font-semibold bg-brand-50 border-brand-500 text-brand-700 cursor-default"
                    >
                      <input
                        type="checkbox"
                        checked
                        readOnly
                        className="w-4 h-4 accent-brand-600"
                      />
                      <span>Appointments</span>
                    </label>
                    <label
                      className={`inline-flex items-center gap-2 h-9 px-3 rounded-full border text-xs font-semibold cursor-pointer transition-colors ${
                        canManageInventory
                          ? "bg-brand-50 border-brand-500 text-brand-700"
                          : "bg-white border-hospital-border text-hospital-textMain"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={canManageInventory}
                        onChange={(e) => setCanManageInventory(e.target.checked)}
                        className="w-4 h-4 accent-brand-600"
                      />
                      <span>Inventory Management</span>
                    </label>
                  </div>
                </div>
              </div>
            )}
          </section>

          </div>

          {errorMsg && (
            <div
              role="alert"
              className="shrink-0 mx-4 mb-2 rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-700"
            >
              {errorMsg}
            </div>
          )}

          {/* Fixed Footer */}
          <div className="shrink-0 bg-hospital-surface px-4 py-3 flex items-center gap-2 border-t border-hospital-border">
            {editingMember && (
              <button
                type="button"
                disabled={deleting || saving}
                onClick={() => setShowDeleteDialog(true)}
                className="flex-1 h-11 rounded-2xl border bg-white border-hospital-border text-rose-700 hover:bg-rose-50 text-sm font-semibold transition-colors"
              >
                Delete
              </button>
            )}
            <button
              type="submit"
              disabled={saving || deleting}
              className="flex-1 h-11 rounded-2xl bg-brand-600 hover:bg-brand-700 disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-sm transition-colors"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Save</span>
            </button>
          </div>
        </form>
      </div>

      {showDeleteDialog && editingMember && (
        <div
          className="fixed inset-0 z-[70] bg-slate-900/55 flex items-center justify-center p-4"
          onClick={(e) => {
            e.stopPropagation();
            if (!deleting) setShowDeleteDialog(false);
          }}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-staff-title"
            aria-describedby="delete-staff-desc"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-white rounded-2xl border border-hospital-border shadow-2xl p-5 space-y-4"
          >
            <div className="space-y-1.5">
              <h3
                id="delete-staff-title"
                className="text-base font-bold text-hospital-textMain"
              >
                Delete staff member?
              </h3>
              <p
                id="delete-staff-desc"
                className="text-sm text-hospital-textMuted"
              >
                Remove <span className="font-semibold text-hospital-textMain">{editingMember.full_name}</span> from the clinic directory? This action cannot be undone.
              </p>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setShowDeleteDialog(false)}
                className="flex-1 h-11 rounded-xl border border-hospital-border bg-white hover:bg-slate-50 text-sm font-semibold text-hospital-textMain transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="flex-1 h-11 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
              >
                {deleting && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{deleting ? "Deleting..." : "Delete"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
