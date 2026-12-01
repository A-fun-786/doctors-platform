"use client";

import React, { useState, useEffect } from "react";
import { CheckCircle2, AlertCircle, X } from "lucide-react";
import {
  DoctorMeResponse,
  DoctorProfileResponse,
  updateDoctorProfile,
  uploadAppIcon,
} from "@/lib/api";
import { DashboardTabId } from "./DashboardShell";
import ClinicViewCard from "./settings/ClinicViewCard";
import ClinicEditForm from "./settings/ClinicEditForm";

interface SettingsTabProps {
  doctor: DoctorMeResponse;
  profile: DoctorProfileResponse | null;
  onNavigateTab: (tab: DashboardTabId) => void;
  onProfileUpdated?: (updated: DoctorProfileResponse) => void;
}

/**
 * Clinic-centric Settings tab rendered from the dashboard sidebar.
 * Mirrors the Profile UI structure for the clinic rather than the individual doctor,
 * showing the default clinic icon unless a custom clinic logo is uploaded.
 */
export default function SettingsTab({
  doctor,
  profile,
  onProfileUpdated,
}: SettingsTabProps) {
  const isStaff = doctor.user_type === "staff";
  const canEditClinic = !isStaff && profile !== null;
  const [isEditing, setIsEditing] = useState(false);

  const initialClinicName = (profile?.clinic_name ?? doctor.tenant?.clinic_name)?.trim() || "";
  const initialLocation = (profile?.location ?? doctor.tenant?.location)?.trim() || "";
  const initialPhone = (profile?.phone ?? (!isStaff ? doctor.phone : null))?.trim() || "";
  const initialEmail = (profile?.email ?? (!isStaff ? doctor.email : null))?.trim() || "";
  const initialBio = profile?.bio?.trim() || "";
  const initialIconUrl = profile?.app_icon_url?.trim() || null;

  const [clinicName, setClinicName] = useState(initialClinicName);
  const [location, setLocation] = useState(initialLocation);
  const [phone, setPhone] = useState(initialPhone);
  const [bio, setBio] = useState(initialBio);
  const [appIconUrl, setAppIconUrl] = useState<string | null>(initialIconUrl);

  // Buffered icon file to avoid orphaned uploads if editing is cancelled
  const [pendingIconFile, setPendingIconFile] = useState<File | null>(null);
  const [previewIconUrl, setPreviewIconUrl] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Sync local state with props when not actively editing
  useEffect(() => {
    if (isEditing) return;
    setClinicName(initialClinicName);
    setLocation(initialLocation);
    setPhone(initialPhone);
    setBio(initialBio);
    setAppIconUrl(initialIconUrl);
  }, [
    isEditing,
    initialClinicName,
    initialLocation,
    initialPhone,
    initialBio,
    initialIconUrl,
  ]);

  // Revoke preview object URL on unmount or when preview changes
  useEffect(() => {
    return () => {
      if (previewIconUrl) {
        URL.revokeObjectURL(previewIconUrl);
      }
    };
  }, [previewIconUrl]);

  const handleSelectIconFile = (file: File) => {
    if (previewIconUrl) {
      URL.revokeObjectURL(previewIconUrl);
    }
    setPendingIconFile(file);
    setPreviewIconUrl(URL.createObjectURL(file));
    setSaveError(null);
  };

  const handleResetIcon = () => {
    if (previewIconUrl) {
      URL.revokeObjectURL(previewIconUrl);
    }
    setPendingIconFile(null);
    setPreviewIconUrl(null);
    setAppIconUrl(null);
  };

  const handleCancelEdit = () => {
    if (previewIconUrl) {
      URL.revokeObjectURL(previewIconUrl);
    }
    setPendingIconFile(null);
    setPreviewIconUrl(null);
    setClinicName(initialClinicName);
    setLocation(initialLocation);
    setPhone(initialPhone);
    setBio(initialBio);
    setAppIconUrl(initialIconUrl);
    setSaveError(null);
    setIsEditing(false);
  };

  const handleSaveClinic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditClinic) {
      setSaveError("Clinic profile is still loading. Please wait and try again.");
      return;
    }
    const trimmedClinicName = clinicName.trim();
    if (!trimmedClinicName) {
      setSaveError("Clinic name is required.");
      return;
    }
    try {
      setSaving(true);
      setSaveError(null);
      setSaveSuccess(null);

      let finalIconUrl = appIconUrl;

      if (pendingIconFile) {
        const uploadRes = await uploadAppIcon(pendingIconFile);
        finalIconUrl = uploadRes.app_icon_url;
        setAppIconUrl(finalIconUrl);
        setPendingIconFile(null);
        if (previewIconUrl) {
          URL.revokeObjectURL(previewIconUrl);
          setPreviewIconUrl(null);
        }
      }

      const updated = await updateDoctorProfile({
        clinic_name: trimmedClinicName,
        location: location.trim(),
        phone: phone.trim(),
        bio: bio.trim(),
        app_icon_url: finalIconUrl || "",
      });

      onProfileUpdated?.(updated);
      setSaveSuccess("Clinic settings updated successfully!");
      setIsEditing(false);
      window.setTimeout(() => setSaveSuccess(null), 4000);
    } catch (err: unknown) {
      setSaveError(
        err instanceof Error ? err.message : "Failed to update clinic settings."
      );
    } finally {
      setSaving(false);
    }
  };

  const displayIconUrl = previewIconUrl || appIconUrl;

  return (
    <div className="space-y-6">
      {saveSuccess && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs sm:text-sm font-semibold text-emerald-800 flex items-center justify-between gap-3 shadow-2xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{saveSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setSaveSuccess(null)}
            className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {saveError && (
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-xs sm:text-sm font-semibold text-red-700 flex items-center justify-between gap-3 shadow-2xs">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{saveError}</span>
          </div>
          <button
            type="button"
            onClick={() => setSaveError(null)}
            className="text-red-700 hover:text-red-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {isEditing && canEditClinic ? (
        <ClinicEditForm
          clinicName={clinicName}
          location={location}
          phone={phone}
          bio={bio}
          displayIconUrl={displayIconUrl}
          saving={saving}
          onClinicNameChange={setClinicName}
          onLocationChange={setLocation}
          onPhoneChange={setPhone}
          onBioChange={setBio}
          onSelectIconFile={handleSelectIconFile}
          onResetIcon={handleResetIcon}
          onCancel={handleCancelEdit}
          onSubmit={handleSaveClinic}
          onIconError={setSaveError}
        />
      ) : (
        <ClinicViewCard
          isStaff={isStaff}
          canEdit={canEditClinic}
          clinicName={clinicName}
          location={location}
          phone={phone}
          email={initialEmail}
          bio={bio}
          appIconUrl={appIconUrl}
          onEditClick={() => {
            if (canEditClinic) setIsEditing(true);
          }}
        />
      )}
    </div>
  );
}
