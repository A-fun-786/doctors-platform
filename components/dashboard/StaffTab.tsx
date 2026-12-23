"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import { useBackOverlay } from "@/hooks/useBackOverlay";
import StatusBanner from "@/components/ui/StatusBanner";
import StaffMemberForm from "@/components/dashboard/StaffMemberForm";
import EditStaffModal from "@/components/dashboard/EditStaffModal";
import {
  CheckCircle2,
  Phone,
  Mail,
  Edit2,
  Trash2,
  X,
  Stethoscope,
  UserCheck,
  Calendar,
  ShieldAlert,
  Key,
  ShieldCheck,
  Lock,
  Copy,
  Check,
  ArrowLeft,
  User,
  Briefcase,
  CreditCard,
  FileText,
  Package,
  GraduationCap,
  BadgeCheck,
} from "lucide-react";
import {
  DoctorMeResponse,
  ScheduleEntry,
  StaffMember,
  getDoctorSchedule,
  listStaff,
  createStaffMember,
  updateStaffMember,
  deleteStaffMember,
  suggestStaffUsername,
  isDoctorRole,
  buildClinicSubdomainUrl,
  getClientTenantBaseDomain,
} from "@/lib/api";
import StaffResetCodeCard from "./StaffResetCodeCard";
import StaffDirectory from "./StaffDirectory";
import { DashboardTabId } from "./DashboardShell";
import {
  STAFF_ROLE_OPTIONS as ROLE_OPTIONS,
  STAFF_SPECIALITY_OPTIONS as SPECIALITY_OPTIONS,
  StaffQuickFilter,
  formatINR,
  parseSalaryRupeesToPaise,
  derivePreviewUsername,
  getEmailWarning,
  validatePhoneAndEmail as validatePhoneAndEmailHelper,
  computeStaffFilterCounts,
  filterStaffMembers,
  isStaffMemberDirty,
} from "@/lib/staffUtils";

import { validateStaffPhoneValue } from "@/lib/phone";

interface StaffTabProps {
  doctor: DoctorMeResponse;
  onNavigateTab?: (tab: DashboardTabId) => void;
}

export default function StaffTab({ doctor }: StaffTabProps) {
  const isOwner = doctor.user_type !== "staff";
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Staff roster
  const [staffList, setStaffList] = useState<StaffMember[]>([]);

  // Filtering & schedule date states
  const [searchQuery, setSearchQuery] = useState("");
  const [quickFilter, setQuickFilter] = useState<StaffQuickFilter>("all");
  const [selectedDate, setSelectedDate] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  });
  const [daySchedules, setDaySchedules] = useState<ScheduleEntry[]>([]);

  // Modals state
  const [isAddStaffOpen, setIsAddStaffOpen] = useState(false);
  const [selectedStaff, setSelectedStaff] = useState<StaffMember | null>(null);
  const [editingStaff, setEditingStaff] = useState<StaffMember | null>(null);
  const [openedEditFromProfile, setOpenedEditFromProfile] = useState(false);
  const [autoOpenCodeCardForStaffId, setAutoOpenCodeCardForStaffId] = useState<string | null>(null);

  // Login enabled confirmation modal
  const [credentialsModal, setCredentialsModal] = useState<{
    staff: StaffMember;
  } | null>(null);
  const [copiedStaffId, setCopiedStaffId] = useState<string | null>(null);
  const [editCustomRole, setEditCustomRole] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [togglingStaffId, setTogglingStaffId] = useState<string | null>(null);
  const [staffFormTouched, setStaffFormTouched] = useState<{ phone?: boolean; email?: boolean }>({});
  const [isAddUsernameManual, setIsAddUsernameManual] = useState(false);
  const isAddUsernameManualRef = useRef(false);
  const setAddUsernameManual = (manual: boolean) => {
    isAddUsernameManualRef.current = manual;
    setIsAddUsernameManual(manual);
  };

  const startEditingStaff = (staff: StaffMember, fromProfile = false) => {
    setSuccessMsg(null);
    setErrorMsg(null);
    const isDoc = isDoctorRole(staff.role);
    const isPresetRole = ROLE_OPTIONS.some((r) => r !== "Other" && r === staff.role);
    setEditingStaff({
      ...staff,
      role: isPresetRole ? staff.role : "Other",
      speciality: isDoc ? (staff.speciality || "General Physician") : (staff.speciality || ""),
      qualification: isDoc ? (staff.qualification || "") : "",
      registration_number: isDoc ? (staff.registration_number || "") : "",
    });
    setEditCustomRole(isPresetRole ? "" : (staff.role || ""));
    setOpenedEditFromProfile(fromProfile);
    setSelectedStaff(null);
    setAutoOpenCodeCardForStaffId(null);
  };

  const isStaffFormDirty = (editing: StaffMember | null): boolean => {
    if (!editing) return false;
    const original = staffList.find((s) => s.id === editing.id);
    return isStaffMemberDirty(editing, original, editCustomRole, "");
  };

  const cancelEditingStaff = () => {
    if (editingStaff && openedEditFromProfile) {
      const original = staffList.find((s) => s.id === editingStaff.id) || null;
      setSelectedStaff(original);
    }
    setEditingStaff(null);
    setEditCustomRole("");
    setOpenedEditFromProfile(false);
    setErrorMsg(null);
  };

  const closeAddStaffForm = () => {
    setIsAddStaffOpen(false);
    setAddUsernameManual(false);
    setErrorMsg(null);
  };

  useBackOverlay(Boolean(selectedStaff || editingStaff), () => {
    if (editingStaff) {
      cancelEditingStaff();
    } else {
      setSelectedStaff(null);
    }
  });
  useBackOverlay(isAddStaffOpen, closeAddStaffForm);
  useBackOverlay(Boolean(credentialsModal), () => setCredentialsModal(null));

  const copyToClipboard = async (text: string, idKey: string) => {
    if (!text || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedStaffId(idKey);
      setTimeout(() => {
        setCopiedStaffId((prev) => (prev === idKey ? null : prev));
      }, 2000);
    } catch {
      // Clipboard API may be unavailable in non-secure contexts
    }
  };

  const validatePhoneAndEmail = (phone: string, email?: string | null): string | null =>
    validatePhoneAndEmailHelper(phone, email, validateStaffPhoneValue);

  // Form states: New Staff
  const addSuggestSeqRef = useRef(0);
  const [staffForm, setStaffForm] = useState({
    full_name: "",
    username: "",
    email: "",
    phone: "",
    role: "Doctor",
    custom_role: "",
    speciality: "General Physician",
    qualification: "",
    registration_number: "",
    employment_type: "full_time",
    base_salary_rupees: "",
    emergency_contact: "",
    notes: "",
    can_login: false,
    can_manage_inventory: false,
  });

  const requestSuggestedAddUsername = async (fullName: string, forceOverwrite = false) => {
    const seq = ++addSuggestSeqRef.current;
    try {
      const res = await suggestStaffUsername(fullName.trim() || "staff");
      if (addSuggestSeqRef.current !== seq) return;
      if (forceOverwrite || !isAddUsernameManualRef.current) {
        setStaffForm((prev) => ({ ...prev, username: res.username }));
      }
    } catch {
      if (addSuggestSeqRef.current !== seq) return;
      if (forceOverwrite || !isAddUsernameManualRef.current) {
        const fallback = derivePreviewUsername(fullName, doctor.tenant?.clinic_name, doctor.tenant?.slug);
        if (fallback && !fallback.startsWith("username@")) {
          setStaffForm((prev) => ({ ...prev, username: fallback }));
        }
      }
    }
  };

  // Auto-generate unique Staff User ID in Add Staff when Portal Login Access is enabled
  useEffect(() => {
    if (!isAddStaffOpen || !staffForm.can_login || isAddUsernameManual) return;
    const trimmedName = staffForm.full_name.trim();
    if (trimmedName.length < 2) return;
    const timer = setTimeout(() => {
      requestSuggestedAddUsername(trimmedName, false);
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAddStaffOpen, staffForm.can_login, staffForm.full_name, isAddUsernameManual]);

  // Auto-dismiss alerts
  useEffect(() => {
    if (successMsg) {
      const timer = setTimeout(() => setSuccessMsg(null), 3500);
      return () => clearTimeout(timer);
    }
  }, [successMsg]);

  // Load staff list
  const loadData = async (clearOnError = true) => {
    if (clearOnError) {
      setErrorMsg(null);
    }
    try {
      const data = await listStaff();
      setStaffList(data || []);
    } catch (err: unknown) {
      if (clearOnError) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to load staff roster.");
        setStaffList([]);
      }
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    let cancelled = false;
    const yyyy = selectedDate.getFullYear();
    const mm = String(selectedDate.getMonth() + 1).padStart(2, "0");
    const dd = String(selectedDate.getDate()).padStart(2, "0");
    const dateStr = `${yyyy}-${mm}-${dd}`;

    getDoctorSchedule({ from: dateStr, to: dateStr, page: 1, page_size: 20 })
      .then((res) => {
        if (!cancelled) {
          setDaySchedules(Array.isArray(res?.items) ? res.items : []);
        }
      })
      .catch(() => {
        if (!cancelled) setDaySchedules([]);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedDate]);

  // Single-pass memoized KPI & quick-filter counts
  const filterCounts = useMemo(
    () => computeStaffFilterCounts(staffList, isDoctorRole),
    [staffList]
  );

  // Filtered staff roster
  const filteredStaff = useMemo(
    () => filterStaffMembers(staffList, searchQuery, quickFilter, isDoctorRole),
    [staffList, searchQuery, quickFilter]
  );

  // Handle Add Staff
  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const effectiveRole = staffForm.role === "Other" ? staffForm.custom_role.trim() : staffForm.role;
    if (!effectiveRole) {
      setErrorMsg("Please enter a custom role / designation.");
      return;
    }
    const isDoc = isDoctorRole(effectiveRole);
    if (isDoc && !staffForm.speciality?.trim()) {
      setErrorMsg("Specialist field is mandatory for doctors. Please select a speciality.");
      return;
    }

    const validationErr = validatePhoneAndEmail(staffForm.phone, staffForm.email);
    if (validationErr) {
      setErrorMsg(validationErr);
      return;
    }

    const trimmedAddUsername = staffForm.username.trim();
    if (trimmedAddUsername && (trimmedAddUsername.length < 3 || trimmedAddUsername.length > 150 || !/^[a-zA-Z0-9._-]+(?:@[a-zA-Z0-9.-]+(?::\d+)?)?$/.test(trimmedAddUsername))) {
      const domainHint = doctor.tenant?.slug
        ? `${doctor.tenant.slug}.${getClientTenantBaseDomain()}`
        : `clinic.${getClientTenantBaseDomain()}`;
      setErrorMsg(`Staff User ID must be 3-150 characters (e.g. name@${domainHint}).`);
      return;
    }

    try {
      setSubmitting(true);
      const paise = parseSalaryRupeesToPaise(staffForm.base_salary_rupees);
      const created = await createStaffMember({
        full_name: staffForm.full_name,
        username: staffForm.username ? staffForm.username.trim() : undefined,
        email: staffForm.email ? staffForm.email.trim() : undefined,
        phone: staffForm.phone.trim() || undefined,
        role: effectiveRole,
        speciality: isDoc ? (staffForm.speciality || "General Physician") : undefined,
        qualification: isDoc ? (staffForm.qualification.trim() || null) : null,
        registration_number: isDoc ? (staffForm.registration_number.trim() || null) : null,
        employment_type: staffForm.employment_type,
        base_salary_paise: paise,
        emergency_contact: staffForm.emergency_contact || undefined,
        notes: staffForm.notes || undefined,
        can_login: staffForm.can_login,
        can_manage_inventory: staffForm.can_manage_inventory,
      });

      setStaffList((prev) => [created, ...prev]);
      setSuccessMsg(
        created.can_login
          ? `${created.role} ${created.full_name} added with portal User ID ${created.username}.`
          : `${created.role} ${created.full_name} added to staff roster.`
      );
      setIsAddStaffOpen(false);
      setAddUsernameManual(false);

      if (created.can_login) {
        setCredentialsModal({ staff: created });
      }

      setStaffForm({
        full_name: "",
        username: "",
        email: "",
        phone: "",
        role: "Doctor",
        custom_role: "",
        speciality: "General Physician",
        qualification: "",
        registration_number: "",
        employment_type: "full_time",
        base_salary_rupees: "",
        emergency_contact: "",
        notes: "",
        can_login: false,
        can_manage_inventory: false,
      });
      setStaffFormTouched({});
      loadData(false);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to add staff member.");
    } finally {
      setSubmitting(false);
    }
  };

  // Handle Update Staff
  const handleUpdateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || !editingStaff) return;

    const originalStaff = staffList.find((s) => s.id === editingStaff.id);

    const hasChanges = isStaffFormDirty(editingStaff);
    if (!hasChanges) {
      setSuccessMsg(`No changes detected for ${editingStaff.full_name}.`);
      cancelEditingStaff();
      return;
    }

    const validationErr = validatePhoneAndEmail(editingStaff.phone || "", editingStaff.email);
    if (validationErr) {
      setErrorMsg(validationErr);
      return;
    }

    const effectiveRole = editingStaff.role === "Other" ? editCustomRole.trim() : editingStaff.role;
    if (!effectiveRole) {
      setErrorMsg("Please enter a custom role / designation.");
      return;
    }

    const isDoc = isDoctorRole(effectiveRole);
    if (isDoc && !editingStaff.speciality?.trim()) {
      setErrorMsg("Specialist field is mandatory for doctors. Please select a speciality.");
      return;
    }

    const trimmedEditUsername = (editingStaff.username || "").trim();
    if (trimmedEditUsername && (trimmedEditUsername.length < 3 || trimmedEditUsername.length > 150 || !/^[a-zA-Z0-9._-]+(?:@[a-zA-Z0-9.-]+(?::\d+)?)?$/.test(trimmedEditUsername))) {
      const domainHint = doctor.tenant?.slug
        ? `${doctor.tenant.slug}.${getClientTenantBaseDomain()}`
        : `clinic.${getClientTenantBaseDomain()}`;
      setErrorMsg(`Staff User ID must be 3-150 characters (e.g. name@${domainHint}).`);
      return;
    }

    if (!window.confirm(`Save changes for ${editingStaff.full_name}?`)) {
      return;
    }

    try {
      setSubmitting(true);
      const updated = await updateStaffMember(editingStaff.id, {
        full_name: editingStaff.full_name,
        username: editingStaff.username ? editingStaff.username.trim() : undefined,
        email: editingStaff.email?.trim() || null,
        phone: editingStaff.phone?.trim() || null,
        role: effectiveRole,
        speciality: isDoc ? (editingStaff.speciality || "General Physician") : null,
        qualification: isDoc ? (editingStaff.qualification?.trim() || null) : null,
        registration_number: isDoc ? (editingStaff.registration_number?.trim() || null) : null,
        employment_type: editingStaff.employment_type,
        status: editingStaff.status,
        base_salary_paise: editingStaff.base_salary_paise,
        emergency_contact: editingStaff.emergency_contact?.trim() || null,
        notes: editingStaff.notes?.trim() || null,
        can_login: editingStaff.can_login,
        can_manage_inventory: Boolean(editingStaff.can_manage_inventory),
      });
      setStaffList((prev) => prev.map((s) => (s.id === editingStaff.id ? updated : s)));
      setSelectedStaff(openedEditFromProfile ? updated : null);
      setSuccessMsg(`Details updated for ${updated.full_name}.`);

      if (!originalStaff?.can_login && updated.can_login) {
        setCredentialsModal({ staff: updated });
      }

      setEditingStaff(null);
      setEditCustomRole("");
      setOpenedEditFromProfile(false);
      loadData(false);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update staff member.");
    } finally {
      setSubmitting(false);
    }
  };

  // Handle Delete Staff
  const handleDeleteStaff = async (staffId: string, name: string) => {
    if (submitting) return;
    if (!window.confirm(`Are you sure you want to remove ${name} from clinic roster?`)) return;
    try {
      setSubmitting(true);
      await deleteStaffMember(staffId);
      setStaffList((prev) => prev.filter((s) => s.id !== staffId));
      if (selectedStaff?.id === staffId) {
        setSelectedStaff(null);
      }
      if (editingStaff?.id === staffId) {
        setEditingStaff(null);
        setEditCustomRole("");
      }
      setSuccessMsg(`${name} removed from roster.`);
      loadData(false);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to remove staff member.");
    } finally {
      setSubmitting(false);
    }
  };

  // Handle quick On Duty / Off Duty toggle from StaffDirectory (inactive members require Edit modal)
  const handleToggleDutyStatus = async (staff: StaffMember) => {
    if (!isOwner || togglingStaffId || submitting || staff.status === "inactive") return;
    const nextStatus = staff.status === "active" ? "on_leave" : "active";
    try {
      setTogglingStaffId(staff.id);
      setErrorMsg(null);
      const updated = await updateStaffMember(staff.id, { status: nextStatus });
      setStaffList((prev) => prev.map((s) => (s.id === staff.id ? updated : s)));
      if (selectedStaff?.id === staff.id) {
        setSelectedStaff(updated);
      }
      setSuccessMsg(
        `${updated.full_name} marked as ${nextStatus === "active" ? "On Duty" : "Off Duty"}.`
      );
      loadData(false);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update duty status.");
    } finally {
      setTogglingStaffId(null);
    }
  };

  const addEmailWarning = getEmailWarning(staffForm.email);
  const editEmailWarning = editingStaff ? getEmailWarning(editingStaff.email) : null;

  return (
    <div className="space-y-4 animate-in fade-in duration-150">
      {/* Alert Notices (suppressed when Add/Edit modal is open so errors do not duplicate) */}
      {errorMsg && !isAddStaffOpen && !editingStaff && (
        <StatusBanner
          variant="error"
          message={errorMsg}
          onDismiss={() => setErrorMsg(null)}
        />
      )}

      {successMsg && (
        <StatusBanner
          variant="success"
          message={successMsg}
          onDismiss={() => setSuccessMsg(null)}
        />
      )}

      {selectedStaff ? (
        /* =========================================================================
            FULL-SCREEN / FULL-VIEW: VIEW STAFF PROFILE (SINGLE UNIFIED PAGE)
           ========================================================================= */
        <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden animate-in fade-in duration-150">
          {/* Header Bar */}
          <div className="p-4 sm:p-6 border-b border-slate-200/80 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-gradient-to-r from-slate-50/90 via-white to-brand-50/30">
            <div className="flex items-center gap-3.5">
              <button
                type="button"
                onClick={() => setSelectedStaff(null)}
                className="p-2 text-slate-500 hover:text-slate-800 hover:bg-white rounded-xl border border-slate-200 shadow-2xs transition-colors cursor-pointer"
                title="Back to Staff Directory"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div className="flex items-center gap-3.5">
                <div
                  className={`w-12 h-12 rounded-2xl flex items-center justify-center font-bold text-base border shadow-2xs ring-4 ${isDoctorRole(selectedStaff.role)
                      ? "bg-brand-100 text-brand-800 border-brand-200 ring-brand-500/10"
                      : "bg-brand-50 text-brand-700 border-brand-100 ring-brand-500/10"
                    }`}
                >
                  {isDoctorRole(selectedStaff.role) ? (
                    <Stethoscope className="w-6 h-6" />
                  ) : (
                    selectedStaff.full_name.charAt(0).toUpperCase()
                  )}
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setSelectedStaff(null)}
                      className="text-xs font-semibold text-hospital-textSubtle hover:text-hospital-textMain transition-colors cursor-pointer"
                    >
                      Staff Directory
                    </button>
                    <span className="text-xs text-hospital-border">/</span>
                    <span className="text-xs font-semibold text-brand-700 bg-brand-50 px-2 py-0.5 rounded-md border border-brand-200">
                      {selectedStaff.role}
                    </span>
                    {selectedStaff.speciality && (
                      <>
                        <span className="text-xs text-hospital-border">/</span>
                        <span className="text-xs font-semibold text-brand-800 bg-brand-50 px-2 py-0.5 rounded-md border border-brand-200">
                          {selectedStaff.speciality}
                        </span>
                      </>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 mt-1">
                    <h2 className="text-xl font-bold text-slate-900 tracking-tight leading-tight">
                      {selectedStaff.full_name}
                    </h2>
                    {selectedStaff.username && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-mono text-brand-800 bg-brand-50 px-2 py-0.5 rounded-md border border-brand-200 font-semibold">
                        {selectedStaff.username}
                      </span>
                    )}
                    {selectedStaff.can_manage_inventory && (
                      <span
                        data-testid="staff-inventory-access-badge"
                        className="inline-flex items-center gap-1 text-[11px] text-brand-700 bg-brand-50 px-2 py-0.5 rounded-md border border-brand-200 font-semibold"
                      >
                        <Package className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span>Inventory Access</span>
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2.5 self-end sm:self-auto">
              <button
                type="button"
                onClick={() => handleDeleteStaff(selectedStaff.id, selectedStaff.full_name)}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-white hover:bg-rose-50 text-rose-600 hover:text-rose-700 text-xs font-semibold rounded-xl border border-rose-200 hover:border-rose-300 shadow-2xs transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Remove Staff</span>
              </button>
              <button
                type="button"
                onClick={() => startEditingStaff(selectedStaff, true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-brand-700 hover:bg-brand-800 active:scale-[0.99] text-white text-xs font-semibold rounded-xl shadow-xs hover:shadow-sm transition-all cursor-pointer"
              >
                <Edit2 className="w-3.5 h-3.5" />
                <span>Edit Profile</span>
              </button>
            </div>
          </div>

          {/* Quick Stats Banner Row */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 p-4 sm:p-5 bg-slate-50/70 border-b border-slate-200/80 text-xs">
            <div className="p-3.5 bg-white rounded-xl border border-slate-200/80 shadow-2xs flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Employment</span>
                <span className="text-sm font-bold text-slate-900 capitalize mt-0.5 block">
                  {selectedStaff.employment_type.replace("_", " ")}
                </span>
              </div>
              <div className="w-8 h-8 rounded-lg bg-brand-50 text-brand-700 border border-brand-100 flex items-center justify-center shrink-0">
                <Briefcase className="w-4 h-4" />
              </div>
            </div>
            <div className="p-3.5 bg-white rounded-xl border border-slate-200/80 shadow-2xs flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Monthly Salary</span>
                <span className="text-sm font-bold text-slate-900 mt-0.5 block">
                  {selectedStaff.base_salary_paise && selectedStaff.base_salary_paise > 0 ? formatINR(selectedStaff.base_salary_paise) : "—"}
                </span>
              </div>
              <div className="w-8 h-8 rounded-lg bg-brand-50 text-brand-700 border border-brand-100 flex items-center justify-center shrink-0">
                <CreditCard className="w-4 h-4" />
              </div>
            </div>
            <div className="p-3.5 bg-white rounded-xl border border-slate-200/80 shadow-2xs flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Joined Date</span>
                <span className="text-sm font-bold text-slate-900 mt-0.5 block">{selectedStaff.joining_date}</span>
              </div>
              <div className="w-8 h-8 rounded-lg bg-slate-100 text-slate-700 border border-slate-200 flex items-center justify-center shrink-0">
                <Calendar className="w-4 h-4" />
              </div>
            </div>
          </div>

          {/* Body Content */}
          <div className="p-4 sm:p-6 space-y-6 text-xs">
            {/* Section 1: Personal & Contact Information */}
            <div className="space-y-4">
              <div className="flex items-center gap-2.5 pb-2.5 border-b border-slate-100">
                <div className="w-7 h-7 rounded-lg bg-brand-50 text-brand-700 border border-brand-100 flex items-center justify-center font-bold">
                  <User className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Personal & Contact Information</h3>
                  <p className="text-[11px] text-slate-500">Contact details and clinic profile information</p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div className="p-3.5 rounded-xl bg-slate-50/70 border border-slate-200/80 flex items-center justify-between">
                  <div>
                    <span className="text-[10px] text-slate-400 block font-bold uppercase tracking-wider">Phone Number</span>
                    {selectedStaff.phone ? (
                      <a
                        href={`tel:${selectedStaff.phone}`}
                        className="text-xs font-bold text-slate-900 hover:text-brand-700 mt-1 block transition-colors"
                      >
                        {selectedStaff.phone}
                      </a>
                    ) : (
                      <span className="text-xs font-bold text-slate-400 mt-1 block">—</span>
                    )}
                  </div>
                  <Phone className="w-4 h-4 text-slate-400 shrink-0" />
                </div>

                <div className="p-3.5 rounded-xl bg-slate-50/70 border border-slate-200/80 flex items-center justify-between">
                  <div className="min-w-0 pr-2">
                    <span className="text-[10px] text-slate-400 block font-bold uppercase tracking-wider">Email Address</span>
                    {selectedStaff.email ? (
                      <a
                        href={`mailto:${selectedStaff.email}`}
                        className="text-xs font-bold text-slate-900 hover:text-brand-700 mt-1 block truncate transition-colors"
                      >
                        {selectedStaff.email}
                      </a>
                    ) : (
                      <span className="text-xs font-bold text-slate-400 mt-1 block">—</span>
                    )}
                  </div>
                  <Mail className="w-4 h-4 text-slate-400 shrink-0" />
                </div>

                <div className="p-3.5 rounded-xl bg-slate-50/70 border border-slate-200/80 flex items-center justify-between">
                  <div>
                    <span className="text-[10px] text-slate-400 block font-bold uppercase tracking-wider">Duty Status</span>
                    <div className="flex items-center gap-1.5 mt-1">
                      <span className="relative flex h-2 w-2">
                        {selectedStaff.status === "active" && (
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-brand-400 opacity-75" />
                        )}
                        <span
                          className={`relative inline-flex rounded-full h-2 w-2 ${selectedStaff.status === "active"
                              ? "bg-brand-500"
                              : selectedStaff.status === "on_leave"
                                ? "bg-amber-500"
                                : "bg-slate-400"
                            }`}
                        />
                      </span>
                      <span className="font-bold text-slate-800 capitalize">{selectedStaff.status.replace("_", " ")}</span>
                    </div>
                  </div>
                  <UserCheck className="w-4 h-4 text-slate-400 shrink-0" />
                </div>

                <div className="p-3.5 rounded-xl bg-slate-50/70 border border-slate-200/80 flex items-center justify-between">
                  <div className="min-w-0 pr-2">
                    <span className="text-[10px] text-slate-400 block font-bold uppercase tracking-wider">Emergency Contact</span>
                    <span className="text-xs font-bold text-slate-900 mt-1 block truncate">
                      {selectedStaff.emergency_contact || "—"}
                    </span>
                  </div>
                  <ShieldAlert className="w-4 h-4 text-slate-400 shrink-0" />
                </div>
              </div>

              {isDoctorRole(selectedStaff.role) &&
                (selectedStaff.qualification || selectedStaff.registration_number) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div className="p-3.5 rounded-xl bg-slate-50/70 border border-slate-200/80 flex items-center justify-between">
                      <div className="min-w-0 pr-2">
                        <span className="text-[10px] text-slate-400 block font-bold uppercase tracking-wider">Qualification</span>
                        <span className="text-xs font-bold text-slate-900 mt-1 block truncate">
                          {selectedStaff.qualification || "—"}
                        </span>
                      </div>
                      <GraduationCap className="w-4 h-4 text-slate-400 shrink-0" />
                    </div>
                    <div className="p-3.5 rounded-xl bg-slate-50/70 border border-slate-200/80 flex items-center justify-between">
                      <div className="min-w-0 pr-2">
                        <span className="text-[10px] text-slate-400 block font-bold uppercase tracking-wider">Registration Number</span>
                        <span className="text-xs font-bold text-slate-900 mt-1 block truncate">
                          {selectedStaff.registration_number || "—"}
                        </span>
                      </div>
                      <BadgeCheck className="w-4 h-4 text-slate-400 shrink-0" />
                    </div>
                  </div>
                )}

              {selectedStaff.notes && (
                <div className="p-3.5 bg-slate-50/70 rounded-xl border border-slate-200/80 flex items-start gap-3">
                  <FileText className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
                  <div>
                    <span className="text-[10px] text-slate-400 block font-bold uppercase tracking-wider mb-0.5">
                      Notes / Clinical Specialization
                    </span>
                    <p className="text-slate-700 leading-relaxed text-xs font-medium">{selectedStaff.notes}</p>
                  </div>
                </div>
              )}
            </div>

            {/* Section 2: Portal Login Access & Credentials */}
            <div className="pt-5 border-t border-slate-200/80 space-y-4">
              <div className="flex items-center justify-between pb-2.5 border-b border-slate-100">
                <div className="flex items-center gap-2.5">
                  <div className="w-7 h-7 rounded-lg bg-brand-50 text-brand-700 border border-brand-100 flex items-center justify-center font-bold">
                    <Key className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Portal Login Access</h3>
                    <p className="text-[11px] text-slate-500">Staff dashboard credentials &amp; setup status</p>
                  </div>
                </div>
              </div>

              {selectedStaff.can_login ? (
                <div className="p-4 sm:p-5 rounded-xl bg-slate-50/60 border border-slate-200/80 space-y-4">
                  {/* User ID Banner with Copy */}
                  <div className="p-4 bg-white rounded-xl border border-brand-200 flex items-center justify-between shadow-2xs">
                    <div>
                      <span className="text-[10px] font-bold text-brand-800 uppercase tracking-wider block">
                        Staff User ID
                      </span>
                      <div className="flex items-center gap-2 mt-1">
                        <span className="font-mono text-sm font-bold text-slate-900 bg-brand-50/80 px-2.5 py-0.5 rounded-lg border border-brand-200">
                          {selectedStaff.username}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => copyToClipboard(selectedStaff.username || "", "fullscreen-profile-id")}
                      className="h-10 inline-flex items-center gap-1.5 px-3.5 bg-white hover:bg-brand-50 text-brand-800 text-xs font-semibold rounded-xl border border-brand-300 shadow-2xs transition-all cursor-pointer hover:shadow-xs"
                    >
                      {copiedStaffId === "fullscreen-profile-id" ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-brand-600" />
                          <span className="font-bold text-brand-700">Copied!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 text-brand-600" />
                          <span>Copy ID</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Owner-only One-Time Setup / Reset Code Card */}
                  {isOwner && (
                    <StaffResetCodeCard
                      key={selectedStaff.id}
                      staff={selectedStaff}
                      clinicSlug={doctor.tenant?.slug}
                      defaultOpen={autoOpenCodeCardForStaffId === selectedStaff.id}
                    />
                  )}

                  <div className="p-3.5 rounded-xl bg-white border border-slate-200/80 space-y-1 text-slate-600">
                    <div className="font-bold text-slate-800 flex items-center gap-1.5 text-xs">
                      <ShieldCheck className="w-4 h-4 text-brand-600" />
                      <span>Portal Sign In Instructions</span>
                    </div>
                    <p className="text-[11px] text-slate-500 leading-relaxed">
                      Staff members sign in at <code className="text-brand-700 font-semibold">/login</code> on the <strong>Staff</strong> tab using their User ID (<code>{selectedStaff.username}</code>) and their chosen password, or set one at <strong>Forgot / set up password?</strong>.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-slate-50/70 border border-slate-200/80 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-slate-500">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-400 flex items-center justify-center font-bold border border-slate-200">
                      <Lock className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-xs font-bold text-slate-800">No Portal Login Access</p>
                      <p className="text-[11px] text-slate-500">This staff member cannot log in to the clinic dashboard.</p>
                      {selectedStaff.can_manage_inventory && (
                        <p className="text-[11px] text-amber-700 font-medium mt-1">
                          Inventory Access is enabled, but Portal Login Access must be turned on before this staff member can sign in.
                        </p>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => startEditingStaff(selectedStaff, true)}
                    className="px-3.5 py-1.5 text-xs font-semibold text-brand-700 bg-white border border-brand-200 hover:bg-brand-50 rounded-xl shadow-2xs transition-colors cursor-pointer self-start sm:self-auto"
                  >
                    Grant Login Access
                  </button>
                </div>
              )}
            </div>

            {/* Bottom Unified Actions */}
            <div className="pt-4 border-t border-slate-200/80 flex items-center justify-between bg-slate-50/50 p-4 sm:p-5 -mx-4 -mb-4 sm:-mx-6 sm:-mb-6 rounded-b-2xl">
              <button
                type="button"
                onClick={() => setSelectedStaff(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer inline-flex items-center gap-1.5 border border-slate-200/80 bg-white shadow-2xs"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Directory</span>
              </button>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => handleDeleteStaff(selectedStaff.id, selectedStaff.full_name)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-white hover:bg-rose-50 text-rose-600 hover:text-rose-700 text-xs font-semibold rounded-xl border border-rose-200 hover:border-rose-300 shadow-2xs transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remove Staff</span>
                </button>
                <button
                  type="button"
                  onClick={() => startEditingStaff(selectedStaff, true)}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 bg-brand-700 hover:bg-brand-800 active:scale-[0.99] text-white text-xs font-semibold rounded-xl shadow-xs hover:shadow-sm transition-all cursor-pointer"
                >
                  <Edit2 className="w-3.5 h-3.5" />
                  <span>Edit Profile</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* =========================================================================
            DEFAULT: UNIFIED STAFF DIRECTORY & SUMMARY
           ========================================================================= */
        <StaffDirectory
          staffList={staffList}
          filteredStaff={filteredStaff}
          filterCounts={filterCounts}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          quickFilter={quickFilter}
          onQuickFilterChange={setQuickFilter}
          onSelectStaff={(staff) => {
            setAutoOpenCodeCardForStaffId(null);
            setSelectedStaff(staff);
          }}
          onEditStaff={(staff) => startEditingStaff(staff, false)}
          onToggleDutyStatus={handleToggleDutyStatus}
          togglingStaffId={togglingStaffId}
          canManageDuty={isOwner}
          selectedDate={selectedDate}
          onSelectDate={setSelectedDate}
          daySchedules={daySchedules}
          onOpenAddStaff={() => {
            setErrorMsg(null);
            setSuccessMsg(null);
            setStaffFormTouched({});
            setAddUsernameManual(false);
            setIsAddStaffOpen(true);
          }}
        />
      )}

      {/* =========================================================================
          ADD STAFF MODAL (STITCH #staff-modal)
         ========================================================================= */}
      {isAddStaffOpen && (
        <StaffMemberForm
          form={staffForm}
          setForm={setStaffForm}
          touched={staffFormTouched}
          setTouched={setStaffFormTouched}
          emailWarning={addEmailWarning}
          onUsernameManualChange={setAddUsernameManual}
          clinicName={doctor.tenant?.clinic_name}
          clinicSlug={doctor.tenant?.slug}
          roleOptions={ROLE_OPTIONS}
          specialityOptions={SPECIALITY_OPTIONS}
          errorMsg={errorMsg}
          onDismissError={() => setErrorMsg(null)}
          onBack={closeAddStaffForm}
          onSubmit={handleCreateStaff}
          submitting={submitting}
        />
      )}

      {/* =========================================================================
          EDIT STAFF MODAL (STITCH #staff-modal)
         ========================================================================= */}
      {editingStaff && (
        <EditStaffModal
          staff={editingStaff}
          setStaff={setEditingStaff}
          customRole={editCustomRole}
          setCustomRole={setEditCustomRole}
          emailWarning={editEmailWarning}
          clinicName={doctor.tenant?.clinic_name}
          clinicSlug={doctor.tenant?.slug}
          roleOptions={ROLE_OPTIONS}
          specialityOptions={SPECIALITY_OPTIONS}
          errorMsg={errorMsg}
          onDismissError={() => setErrorMsg(null)}
          onCancel={cancelEditingStaff}
          onDelete={handleDeleteStaff}
          onSubmit={handleUpdateStaff}
          submitting={submitting}
        />
      )}

      {/* =========================================================================
          LOGIN ENABLED CONFIRMATION MODAL
         ========================================================================= */}
      {credentialsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-brand-100 text-brand-700 flex items-center justify-center">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Login enabled</h3>
                  <p className="text-xs text-slate-500">Portal access granted for {credentialsModal.staff.full_name}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCredentialsModal(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 space-y-2.5">
              <div className="flex justify-between gap-2 text-xs">
                <span className="text-slate-500 font-medium shrink-0">Portal URL:</span>
                <span className="font-semibold text-slate-800 text-right break-all">
                  {doctor.tenant?.slug
                    ? `${buildClinicSubdomainUrl(doctor.tenant.slug, "/login")} (Staff tab)`
                    : "/login (Staff tab)"}
                </span>
              </div>
              <div className="flex justify-between gap-2 text-xs">
                <span className="text-slate-500 font-medium shrink-0">Password Setup:</span>
                <span className="font-mono font-semibold text-brand-700 text-right break-all">
                  {doctor.tenant?.slug
                    ? buildClinicSubdomainUrl(doctor.tenant.slug, "/staff/reset-password")
                    : "/staff/reset-password"}
                </span>
              </div>
              <div className="flex justify-between items-center text-xs">
                <span className="text-slate-500 font-medium">Staff User ID:</span>
                <div className="flex items-center gap-1.5">
                  <span className="font-bold text-slate-900 font-mono bg-white px-2 py-0.5 rounded border border-slate-200">
                    {credentialsModal.staff.username || credentialsModal.staff.email}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const uid = credentialsModal.staff.username || credentialsModal.staff.email || "";
                      copyToClipboard(uid, "modal-id");
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-800 bg-white hover:bg-brand-50 px-2 py-0.5 rounded border border-brand-300 shadow-2xs transition-colors cursor-pointer"
                  >
                    {copiedStaffId === "modal-id" ? (
                      <>
                        <Check className="w-3 h-3 text-brand-600" />
                        <span className="text-brand-700 font-bold">Copied!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3 text-brand-700" />
                        <span>Copy ID</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>

            <div className="p-3 bg-brand-50/60 rounded-xl border border-brand-100 flex items-start gap-2 text-xs text-slate-700">
              <ShieldCheck className="w-4 h-4 text-brand-600 shrink-0 mt-0.5" />
              <p className="text-[11px] leading-relaxed">
                Share the User ID and a one-time setup code so <strong>{credentialsModal.staff.full_name}</strong> can choose their own password.
              </p>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-100 gap-2">
              {isOwner ? (
                <button
                  type="button"
                  onClick={() => {
                    const target = credentialsModal.staff;
                    setCredentialsModal(null);
                    setSelectedStaff(target);
                    setAutoOpenCodeCardForStaffId(target.id);
                  }}
                  className="h-10 inline-flex items-center gap-1.5 px-4 bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold rounded-xl transition-colors cursor-pointer"
                >
                  <Key className="w-3.5 h-3.5" />
                  <span>Show setup code</span>
                </button>
              ) : (
                <div />
              )}

              <button
                type="button"
                onClick={() => setCredentialsModal(null)}
                className="h-10 px-5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
