"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Plus } from "lucide-react";
import {
  createStaffMember,
  deleteStaffMember,
  DoctorMeResponse,
  isDoctorRole,
  listStaff,
  StaffMember,
  StaffMemberCreatePayload,
  StaffMemberUpdatePayload,
  updateStaffMember,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import StatusBanner from "@/components/ui/StatusBanner";
import StaffToolbar, {
  StaffFilterOption,
  StaffRedesignFilter,
} from "./staff-redesign/StaffToolbar";
import StaffSummaryCard from "./staff-redesign/StaffSummaryCard";
import StaffDirectoryCard from "./staff-redesign/StaffDirectoryCard";
import StaffFormDrawer from "./staff-redesign/StaffFormDrawer";

interface StaffRedesignTabProps {
  doctor: DoctorMeResponse;
}

export default function StaffRedesignTab({ doctor }: StaffRedesignTabProps) {
  const [staffList, setStaffList] = useState<StaffMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState<StaffRedesignFilter>("all");
  const [selectedDate, setSelectedDate] = useState<Date>(() => new Date());
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<StaffMember | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const fetchRoster = useCallback(async () => {
    try {
      setLoading(true);
      const data = await listStaff();
      setStaffList(data);
    } catch (err) {
      logger.error("StaffRedesignTab", "Failed to load staff roster", err instanceof Error ? err : undefined);
      setBannerError(
        err instanceof Error ? err.message : "Failed to load staff directory."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchRoster();
  }, [fetchRoster]);

  const doctorCount = useMemo(
    () => staffList.filter((s) => isDoctorRole(s.role)).length,
    [staffList]
  );
  const onDutyCount = useMemo(
    () => staffList.filter((s) => s.status === "active").length,
    [staffList]
  );

  const filterOptions: StaffFilterOption[] = useMemo(
    () => [
      { id: "all", label: "All Members", count: staffList.length },
      { id: "Doctor", label: "Doctors", count: doctorCount },
      {
        id: "Nurse",
        label: "Nurses",
        count: staffList.filter((s) => s.role.toLowerCase() === "nurse").length,
      },
      {
        id: "Receptionist",
        label: "Receptionists",
        count: staffList.filter((s) => s.role.toLowerCase() === "receptionist").length,
      },
      {
        id: "Other",
        label: "Other",
        count: staffList.filter(
          (s) =>
            !isDoctorRole(s.role) &&
            !["nurse", "receptionist"].includes(s.role.toLowerCase())
        ).length,
      },
      { id: "duty", label: "On Duty", count: onDutyCount },
    ],
    [staffList, doctorCount, onDutyCount]
  );

  const filteredStaff = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return staffList.filter((s) => {
      let matchesFilter = true;
      if (activeFilter === "Doctor") matchesFilter = isDoctorRole(s.role);
      else if (activeFilter === "Nurse") matchesFilter = s.role.toLowerCase() === "nurse";
      else if (activeFilter === "Receptionist") {
        matchesFilter = s.role.toLowerCase() === "receptionist";
      } else if (activeFilter === "Other") {
        matchesFilter =
          !isDoctorRole(s.role) &&
          !["nurse", "receptionist"].includes(s.role.toLowerCase());
      } else if (activeFilter === "duty") {
        matchesFilter = s.status === "active";
      }

      if (!matchesFilter) return false;
      if (!q) return true;
      const haystack = [
        s.full_name,
        s.role,
        s.speciality || "",
        s.department || "",
        s.email || "",
        s.username || "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [staffList, activeFilter, searchQuery]);

  const handleToggleDuty = async (member: StaffMember) => {
    if (member.status === "terminated") return;
    const nextStatus = member.status === "active" ? "on_leave" : "active";
    try {
      setTogglingId(member.id);
      setBannerError(null);
      const updated = await updateStaffMember(member.id, { status: nextStatus });
      setStaffList((prev) => prev.map((s) => (s.id === member.id ? updated : s)));
    } catch (err) {
      logger.error("StaffRedesignTab", "Failed to toggle duty status", err instanceof Error ? err : undefined);
      setBannerError(
        err instanceof Error ? err.message : "Failed to update duty status."
      );
    } finally {
      setTogglingId(null);
    }
  };

  const handleSave = async (
    payload: StaffMemberCreatePayload | StaffMemberUpdatePayload,
    existingId?: string
  ) => {
    setSaving(true);
    try {
      if (existingId) {
        const updated = await updateStaffMember(
          existingId,
          payload as StaffMemberUpdatePayload
        );
        setStaffList((prev) => prev.map((s) => (s.id === existingId ? updated : s)));
        setBannerSuccess(`Updated ${updated.full_name}.`);
      } else {
        const created = await createStaffMember(
          payload as StaffMemberCreatePayload
        );
        setStaffList((prev) => [created, ...prev]);
        setBannerSuccess(`Added ${created.full_name}.`);
      }
      setDrawerOpen(false);
      setEditingMember(null);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (staffId: string) => {
    setDeleting(true);
    try {
      await deleteStaffMember(staffId);
      setStaffList((prev) => prev.filter((s) => s.id !== staffId));
      setDrawerOpen(false);
      setEditingMember(null);
      setBannerSuccess("Staff member removed.");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="w-full h-[calc(100dvh-5rem)] md:h-[calc(100dvh-6rem)] flex flex-col gap-1.5 sm:gap-2 overflow-hidden">
      {bannerSuccess && (
        <div className="shrink-0">
          <StatusBanner
            variant="success"
            message={bannerSuccess}
            onDismiss={() => setBannerSuccess(null)}
          />
        </div>
      )}
      {bannerError && (
        <div className="shrink-0">
          <StatusBanner
            variant="error"
            message={bannerError}
            onDismiss={() => setBannerError(null)}
          />
        </div>
      )}

      <div className="shrink-0">
        <StaffToolbar
          searchQuery={searchQuery}
          activeFilter={activeFilter}
          filterOptions={filterOptions}
          selectedDate={selectedDate}
          onSearchChange={setSearchQuery}
          onFilterChange={setActiveFilter}
          onDateChange={setSelectedDate}
          onAddClick={() => {
            setEditingMember(null);
            setDrawerOpen(true);
          }}
        />
      </div>

      <div className="shrink-0">
        <StaffSummaryCard
          totalMembers={staffList.length}
          doctorCount={doctorCount}
          onDutyCount={onDutyCount}
        />
      </div>

      <StaffDirectoryCard
        staffList={filteredStaff}
        loading={loading}
        togglingId={togglingId}
        onToggleDuty={(m) => void handleToggleDuty(m)}
        onEditClick={(m) => {
          setEditingMember(m);
          setDrawerOpen(true);
        }}
        onClearFilters={() => {
          setSearchQuery("");
          setActiveFilter("all");
        }}
      />

      {/* Mobile Floating Action Button (< md) */}
      <button
        type="button"
        onClick={() => {
          setEditingMember(null);
          setDrawerOpen(true);
        }}
        aria-label="Add staff"
        className="md:hidden fixed right-5 bottom-5 z-40 w-14 h-14 rounded-full bg-brand-600 hover:bg-brand-700 text-white shadow-lg flex items-center justify-center transition-colors"
      >
        <Plus className="w-7 h-7" />
      </button>

      <StaffFormDrawer
        open={drawerOpen}
        editingMember={editingMember}
        clinicName={doctor.tenant?.clinic_name}
        clinicSlug={doctor.tenant?.slug}
        saving={saving}
        deleting={deleting}
        onClose={() => {
          setDrawerOpen(false);
          setEditingMember(null);
        }}
        onSave={handleSave}
        onDelete={handleDelete}
      />
    </div>
  );
}
