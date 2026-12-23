"use client";

import React, { useState } from "react";
import { ChevronDown, ChevronUp, Key, Package } from "lucide-react";
import { StaffMember } from "@/lib/api";
import { formatEmploymentTypeLabel } from "@/lib/staffUtils";
import {
  StaffActionButtons,
  StaffAvatar,
  StaffDutyPill,
  StaffRoleBadge,
} from "./StaffDirectoryPrimitives";

interface StaffDirectoryViewsProps {
  filteredStaff: StaffMember[];
  onSelectStaff: (staff: StaffMember) => void;
  onEditStaff: (staff: StaffMember) => void;
  onToggleDutyStatus: (staff: StaffMember) => void;
  togglingStaffId?: string | null;
  canManageDuty?: boolean;
}

function getSecondarySubtitle(staff: StaffMember) {
  return staff.speciality || staff.role || "";
}

function getMonoIdentifier(staff: StaffMember) {
  return staff.username || staff.email || staff.phone || "";
}

/** Multi-viewport Staff Directory layouts (Desktop table, Tablet portrait cards, Mobile landscape 2-col, Mobile portrait accordion). */
export default function StaffDirectoryViews({
  filteredStaff,
  onSelectStaff,
  onEditStaff,
  onToggleDutyStatus,
  togglingStaffId = null,
  canManageDuty = true,
}: StaffDirectoryViewsProps) {
  const [expandedStaffId, setExpandedStaffId] = useState<string | null>(null);

  const handleCardKeyDown = (e: React.KeyboardEvent, staff: StaffMember) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onSelectStaff(staff);
    }
  };

  return (
    <>
      {/* Desktop & Tablet Landscape Table (>= lg) */}
      <div className="staff-desktop-table hidden lg:block overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-hospital-border bg-hospital-surface/60">
              <th
                scope="col"
                className="px-4 py-2.5 text-[11px] font-semibold text-hospital-textMuted uppercase tracking-wider"
              >
                Staff Member
              </th>
              <th
                scope="col"
                className="px-3 py-2.5 text-[11px] font-semibold text-hospital-textMuted uppercase tracking-wider"
              >
                Role &amp; Shift
              </th>
              <th
                scope="col"
                className="px-3 py-2.5 text-[11px] font-semibold text-hospital-textMuted uppercase tracking-wider"
              >
                Duty Status
              </th>
              <th
                scope="col"
                className="px-4 py-2.5 text-right text-[11px] font-semibold text-hospital-textMuted uppercase tracking-wider"
              >
                Actions
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-hospital-border">
            {filteredStaff.map((staff) => {
              const monoId = getMonoIdentifier(staff);
              const subtitle = getSecondarySubtitle(staff);

              return (
                <tr
                  key={staff.id}
                  tabIndex={0}
                  onClick={() => onSelectStaff(staff)}
                  onKeyDown={(e) => handleCardKeyDown(e, staff)}
                  className="hover:bg-hospital-surface/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500 transition-colors cursor-pointer group"
                >
                  <td className="px-4 py-3.5">
                    <div className="flex items-center gap-3 min-w-0">
                      <StaffAvatar fullName={staff.full_name} role={staff.role} />
                      <div className="flex flex-col min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-sm font-semibold text-hospital-textMain group-hover:text-brand-700 transition-colors truncate">
                            {staff.full_name}
                          </span>
                          {staff.can_login && (
                            <Key
                              className="w-3 h-3 text-brand-600 shrink-0"
                              aria-label="Portal login enabled"
                            />
                          )}
                          {staff.can_manage_inventory && (
                            <Package
                              className="w-3 h-3 text-brand-600 shrink-0"
                              aria-label="Inventory access enabled"
                            />
                          )}
                        </div>
                        {subtitle && (
                          <span className="text-xs text-hospital-textMuted truncate">
                            {subtitle}
                          </span>
                        )}
                        {monoId && (
                          <span className="font-mono text-[11px] text-hospital-textSubtle truncate">
                            {monoId}
                          </span>
                        )}
                      </div>
                    </div>
                  </td>

                  <td className="px-3 py-3.5">
                    <div className="flex flex-col items-start gap-1">
                      <StaffRoleBadge role={staff.role} />
                      <span className="text-xs text-hospital-textMuted">
                        {formatEmploymentTypeLabel(staff.employment_type)}
                      </span>
                    </div>
                  </td>

                  <td className="px-3 py-3.5">
                    <StaffDutyPill
                      staff={staff}
                      togglingStaffId={togglingStaffId}
                      canManageDuty={canManageDuty}
                      onToggleDutyStatus={onToggleDutyStatus}
                    />
                  </td>

                  <td className="px-4 py-3.5 text-right">
                    <StaffActionButtons staff={staff} onEditStaff={onEditStaff} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Tablet Portrait Horizontal Cards (md .. < lg) */}
      <div className="staff-tablet-portrait-cards hidden md:grid lg:hidden grid-cols-1 gap-2.5 p-4">
        {filteredStaff.map((staff) => {
          const monoId = getMonoIdentifier(staff);
          const subtitle = [
            staff.speciality || staff.role,
            formatEmploymentTypeLabel(staff.employment_type),
          ]
            .filter(Boolean)
            .join(" • ");

          return (
            <div
              key={staff.id}
              role="button"
              tabIndex={0}
              onClick={() => onSelectStaff(staff)}
              onKeyDown={(e) => handleCardKeyDown(e, staff)}
              className="rounded-xl bg-hospital-surface/60 hover:bg-hospital-surface border border-hospital-border p-3.5 flex items-center justify-between gap-3 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <StaffAvatar
                  fullName={staff.full_name}
                  role={staff.role}
                  sizeClass="w-11 h-11 text-sm"
                />
                <div className="flex flex-col min-w-0 gap-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-hospital-textMain truncate">
                      {staff.full_name}
                    </span>
                    <StaffRoleBadge role={staff.role} />
                    {staff.can_login && (
                      <Key
                        className="w-3 h-3 text-brand-600 shrink-0"
                        aria-label="Portal login enabled"
                      />
                    )}
                  </div>
                  <span className="text-xs text-hospital-textMuted truncate">
                    {subtitle}
                  </span>
                  {monoId && (
                    <span className="font-mono text-[11px] text-hospital-textSubtle truncate">
                      {monoId}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <StaffDutyPill
                  staff={staff}
                  togglingStaffId={togglingStaffId}
                  canManageDuty={canManageDuty}
                  onToggleDutyStatus={onToggleDutyStatus}
                />
                <StaffActionButtons
                  staff={staff}
                  onEditStaff={onEditStaff}
                  editPaddingClass="px-3 py-1.5"
                />
              </div>
            </div>
          );
        })}
      </div>

      {/* Mobile Landscape 2-Column Cards (sm .. < md, and short mobile landscape viewports) */}
      <div className="staff-mobile-landscape-cards hidden sm:grid md:hidden grid-cols-2 gap-2.5 p-3">
        {filteredStaff.map((staff) => {
          const subtitle = getSecondarySubtitle(staff);

          return (
            <div
              key={staff.id}
              role="button"
              tabIndex={0}
              onClick={() => onSelectStaff(staff)}
              onKeyDown={(e) => handleCardKeyDown(e, staff)}
              className="rounded-xl bg-hospital-surface/60 hover:bg-hospital-surface border border-hospital-border p-3 flex flex-col justify-between gap-2.5 transition-colors cursor-pointer"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <StaffAvatar
                    fullName={staff.full_name}
                    role={staff.role}
                    sizeClass="w-9 h-9 text-xs"
                  />
                  <div className="flex flex-col min-w-0">
                    <div className="flex items-center gap-1 min-w-0">
                      <span className="text-sm font-semibold text-hospital-textMain truncate">
                        {staff.full_name}
                      </span>
                      {staff.can_login && (
                        <Key
                          className="w-3 h-3 text-brand-600 shrink-0"
                          aria-label="Portal login enabled"
                        />
                      )}
                    </div>
                    {subtitle && (
                      <span className="text-xs text-hospital-textMuted truncate">
                        {subtitle}
                      </span>
                    )}
                  </div>
                </div>
                <StaffDutyPill
                  staff={staff}
                  compactMobile
                  togglingStaffId={togglingStaffId}
                  canManageDuty={canManageDuty}
                  onToggleDutyStatus={onToggleDutyStatus}
                />
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-hospital-border">
                <div className="flex items-center gap-2 min-w-0">
                  <StaffRoleBadge role={staff.role} />
                </div>
                <StaffActionButtons
                  staff={staff}
                  onEditStaff={onEditStaff}
                  editPaddingClass="px-2.5 py-1"
                />
              </div>
            </div>
          );
        })}
      </div>

      {/* Mobile Portrait Expandable Accordion Rows (< sm) */}
      <div className="staff-mobile-portrait-accordion flex flex-col gap-2 p-3 sm:hidden">
        {filteredStaff.map((staff) => {
          const isExpanded = expandedStaffId === staff.id;
          const monoId = getMonoIdentifier(staff);

          return (
            <div
              key={staff.id}
              className="rounded-xl bg-hospital-surface/60 border border-hospital-border overflow-hidden transition-colors"
            >
              <div
                role="button"
                tabIndex={0}
                aria-expanded={isExpanded}
                onClick={() =>
                  setExpandedStaffId((prev) =>
                    prev === staff.id ? null : staff.id
                  )
                }
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setExpandedStaffId((prev) =>
                      prev === staff.id ? null : staff.id
                    );
                  }
                }}
                className="p-3 flex items-center justify-between gap-2 cursor-pointer hover:bg-hospital-surface transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <StaffAvatar
                    fullName={staff.full_name}
                    role={staff.role}
                    sizeClass="w-9 h-9 text-xs"
                  />
                  <div className="flex flex-col items-start gap-0.5 min-w-0">
                    <span className="text-sm font-semibold text-hospital-textMain truncate max-w-full">
                      {staff.full_name}
                    </span>
                    <StaffRoleBadge role={staff.role} />
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <StaffDutyPill
                    staff={staff}
                    compactMobile
                    togglingStaffId={togglingStaffId}
                    canManageDuty={canManageDuty}
                    onToggleDutyStatus={onToggleDutyStatus}
                  />
                  {isExpanded ? (
                    <ChevronUp
                      className="w-4 h-4 text-hospital-textSubtle"
                      aria-hidden="true"
                    />
                  ) : (
                    <ChevronDown
                      className="w-4 h-4 text-hospital-textSubtle"
                      aria-hidden="true"
                    />
                  )}
                </div>
              </div>

              {isExpanded && (
                <div className="px-3 pb-3 pt-2.5 border-t border-hospital-border bg-hospital-card/60 flex flex-col gap-2">
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="min-w-0">
                      <span className="block text-[10px] font-semibold uppercase tracking-wider text-hospital-textSubtle">
                        Specialty
                      </span>
                      <span className="block text-xs text-hospital-textMain truncate">
                        {staff.speciality || staff.role || "—"}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <span className="block text-[10px] font-semibold uppercase tracking-wider text-hospital-textSubtle">
                        Shift
                      </span>
                      <span className="block text-xs text-hospital-textMain truncate">
                        {formatEmploymentTypeLabel(staff.employment_type)}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-hospital-border/70">
                    <div className="min-w-0">
                      {monoId && (
                        <span className="block font-mono text-[11px] text-hospital-textMuted truncate">
                          {monoId}
                        </span>
                      )}
                      <span
                        className={`block text-[11px] font-semibold ${
                          staff.can_manage_inventory
                            ? "text-brand-700"
                            : "text-hospital-textSubtle"
                        }`}
                      >
                        Inventory:{" "}
                        {staff.can_manage_inventory ? "Enabled" : "Disabled"}
                      </span>
                    </div>
                    <StaffActionButtons
                      staff={staff}
                      onSelectStaff={onSelectStaff}
                      onEditStaff={onEditStaff}
                      showProfile
                      editPaddingClass="h-9 px-2.5"
                    />
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
