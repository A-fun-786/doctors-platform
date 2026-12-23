"use client";

import React from "react";
import { Edit2, Eye } from "lucide-react";
import { StaffMember, isDoctorRole } from "@/lib/api";
import { getStaffInitials } from "@/lib/staffUtils";
import Badge from "@/components/ui/Badge";

export function StaffAvatar({
  fullName,
  role,
  sizeClass = "w-10 h-10 text-xs",
}: {
  fullName: string;
  role: string;
  sizeClass?: string;
}) {
  const isDoc = isDoctorRole(role);
  return (
    <div
      className={`${sizeClass} rounded-full border border-hospital-border inline-flex items-center justify-center shrink-0 font-display font-bold ${
        isDoc
          ? "bg-brand-100 text-brand-800"
          : "bg-hospital-surface text-hospital-textMuted"
      }`}
    >
      {getStaffInitials(fullName)}
    </div>
  );
}

export function StaffRoleBadge({ role }: { role: string }) {
  const isDoc = isDoctorRole(role);
  const normalized = (role || "").trim().toLowerCase();
  if (isDoc) {
    return (
      <Badge variant="default" className="rounded-full px-2.5 py-0.5 font-semibold">
        {role}
      </Badge>
    );
  }
  if (normalized === "nurse") {
    return (
      <Badge variant="success" className="rounded-full px-2.5 py-0.5 font-semibold">
        {role}
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="rounded-full px-2.5 py-0.5 font-semibold">
      {role}
    </Badge>
  );
}

export function StaffDutyPill({
  staff,
  compactMobile = false,
  togglingStaffId = null,
  canManageDuty = true,
  onToggleDutyStatus,
}: {
  staff: StaffMember;
  compactMobile?: boolean;
  togglingStaffId?: string | null;
  canManageDuty?: boolean;
  onToggleDutyStatus: (staff: StaffMember) => void;
}) {
  const isOnDuty = staff.status === "active";
  const isInactive = staff.status === "inactive";
  const isToggling = togglingStaffId === staff.id;

  const pillLabel = isInactive
    ? "Inactive"
    : isOnDuty
      ? "On Duty"
      : compactMobile
        ? "Off"
        : "Off Duty";

  const pillStyle = isInactive
    ? "bg-hospital-surface text-hospital-textMuted border-hospital-border"
    : isOnDuty
      ? "bg-brand-50 text-brand-700 border-brand-200 hover:bg-brand-100/70"
      : "bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100/70";

  const dotStyle = isInactive
    ? "bg-hospital-textSubtle"
    : isOnDuty
      ? "bg-brand-500"
      : "bg-rose-600";

  return (
    <button
      type="button"
      disabled={!canManageDuty || isToggling || isInactive}
      onClick={(e) => {
        e.stopPropagation();
        if (!isInactive) {
          onToggleDutyStatus(staff);
        }
      }}
      title={isInactive ? "Use Edit to reactivate an inactive staff member" : undefined}
      aria-label={
        isInactive
          ? `Duty status for ${staff.full_name} is Inactive (edit profile to reactivate)`
          : `Toggle duty status for ${staff.full_name} (currently ${
              isOnDuty ? "On Duty" : "Off Duty"
            })`
      }
      className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${pillStyle} ${
        canManageDuty && !isToggling && !isInactive ? "cursor-pointer" : "opacity-75 cursor-default"
      }`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${dotStyle}`} aria-hidden="true" />
      <span>{isToggling ? "Saving..." : pillLabel}</span>
    </button>
  );
}

export function StaffActionButtons({
  staff,
  onSelectStaff,
  onEditStaff,
  showProfile = false,
  editPaddingClass = "px-2.5 py-1.5",
}: {
  staff: StaffMember;
  onSelectStaff?: (staff: StaffMember) => void;
  onEditStaff: (staff: StaffMember) => void;
  showProfile?: boolean;
  editPaddingClass?: string;
}) {
  return (
    <div className="inline-flex items-center justify-end gap-1.5 shrink-0">
      {showProfile && onSelectStaff && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSelectStaff(staff);
          }}
          aria-label={`View profile for ${staff.full_name}`}
          className="h-9 px-2.5 rounded-lg inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:bg-brand-50 border border-brand-200 bg-hospital-card cursor-pointer"
        >
          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{staff.can_login ? "Profile / Code" : "Profile"}</span>
        </button>
      )}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onEditStaff(staff);
        }}
        aria-label={`Edit ${staff.full_name}`}
        className={`${editPaddingClass} rounded-lg inline-flex items-center gap-1 text-xs font-semibold text-hospital-textMain hover:bg-brand-50 hover:text-brand-700 border border-hospital-border bg-hospital-card transition-colors cursor-pointer`}
      >
        {showProfile && <Edit2 className="w-3.5 h-3.5" aria-hidden="true" />}
        <span>Edit</span>
      </button>
    </div>
  );
}
