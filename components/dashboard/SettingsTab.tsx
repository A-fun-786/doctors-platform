"use client";

import React, { useState, useEffect, useRef } from "react";
import { Building2 } from "lucide-react";
import {
  ClinicSettingsResponse,
  ClinicSettingsUpdateRequest,
  DoctorMeResponse,
  DoctorProfileResponse,
  getClinicSettings,
  updateClinicSettings,
  uploadClinicLogo,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import { useBufferedImageUpload } from "@/hooks/useBufferedImageUpload";
import StatusBanner from "@/components/ui/StatusBanner";
import ClinicViewCard from "./settings/ClinicViewCard";
import ClinicEditForm from "./settings/ClinicEditForm";

export type SettingsSectionId = "clinic";

export interface SettingsSectionDefinition {
  id: SettingsSectionId;
  label: string;
  description: string;
}

export const SETTINGS_SECTIONS: SettingsSectionDefinition[] = [
  {
    id: "clinic",
    label: "Clinic Profile",
    description: "Clinic identity, contact details, and public overview.",
  },
];

interface SettingsTabProps {
  doctor: DoctorMeResponse;
  profile: DoctorProfileResponse | null;
  onClinicSettingsUpdated?: (updated: ClinicSettingsResponse) => void;
}

/**
 * Extensible clinic-centric Settings tab rendered from the dashboard sidebar.
 * Fetches shared clinic settings for both clinic owners and staff members,
 * and commits owner updates atomically without mutating doctor personal fields.
 */
export default function SettingsTab({
  doctor,
  profile,
  onClinicSettingsUpdated,
}: SettingsTabProps) {
  const isStaff = doctor.user_type === "staff";
  const [activeSection, setActiveSection] = useState<SettingsSectionId>("clinic");
  const [isEditing, setIsEditing] = useState(false);

  const [clinicSettings, setClinicSettings] =
    useState<ClinicSettingsResponse | null>(null);

  const initialClinicName =
    (
      clinicSettings?.clinic_name ??
      doctor.tenant?.clinic_name ??
      profile?.clinic_name
    )?.trim() || "";
  const initialLocation =
    (
      clinicSettings?.location ??
      doctor.tenant?.location ??
      profile?.location
    )?.trim() || "";
  const initialPhone =
    (
      clinicSettings?.clinic_phone ??
      doctor.tenant?.clinic_phone ??
      (!isStaff ? profile?.phone ?? doctor.phone : null)
    )?.trim() || "";
  const initialEmail =
    (
      clinicSettings?.clinic_email ??
      doctor.tenant?.clinic_email ??
      (!isStaff ? profile?.email ?? doctor.email : null)
    )?.trim() || "";
  const initialBio =
    (clinicSettings?.clinic_bio ?? doctor.tenant?.clinic_bio)?.trim() || "";
  const initialLogoUrl =
    (
      clinicSettings?.clinic_logo_url ?? doctor.tenant?.clinic_logo_url
    )?.trim() || null;

  const [clinicName, setClinicName] = useState(initialClinicName);
  const [location, setLocation] = useState(initialLocation);
  const [phone, setPhone] = useState(initialPhone);
  const [email, setEmail] = useState(initialEmail);
  const [bio, setBio] = useState(initialBio);
  const [clinicLogoUrl, setClinicLogoUrl] = useState<string | null>(
    initialLogoUrl
  );

  const {
    pendingFile: pendingLogoFile,
    previewUrl: previewLogoUrl,
    selectFile: selectLogoFile,
    clearPending: clearPendingLogo,
  } = useBufferedImageUpload();

  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const successTimerRef = useRef<number | null>(null);

  // Fetch canonical clinic settings for both clinic owners and staff
  useEffect(() => {
    let active = true;
    getClinicSettings()
      .then((data) => {
        if (active) setClinicSettings(data);
      })
      .catch((err: unknown) => {
        logger.warn("SettingsTab", "Failed to load clinic settings", {
          error: err instanceof Error ? err.message : String(err),
        });
        if (active) {
          setSaveError("Could not refresh clinic settings. Showing cached values.");
        }
      });
    return () => {
      active = false;
    };
  }, []);

  // Keep cached clinicSettings aligned if clinic_name or location is updated from ProfileTab
  useEffect(() => {
    if (isEditing) return;
    setClinicSettings((prev) => {
      if (!prev) return prev;
      const nextName = doctor.tenant?.clinic_name ?? prev.clinic_name;
      const nextLocation = doctor.tenant?.location ?? prev.location;
      if (nextName === prev.clinic_name && nextLocation === prev.location) {
        return prev;
      }
      return { ...prev, clinic_name: nextName, location: nextLocation };
    });
  }, [isEditing, doctor.tenant?.clinic_name, doctor.tenant?.location]);

  // Sync local form state with props when not actively editing
  useEffect(() => {
    if (isEditing) return;
    setClinicName(initialClinicName);
    setLocation(initialLocation);
    setPhone(initialPhone);
    setEmail(initialEmail);
    setBio(initialBio);
    setClinicLogoUrl(initialLogoUrl);
  }, [
    isEditing,
    initialClinicName,
    initialLocation,
    initialPhone,
    initialEmail,
    initialBio,
    initialLogoUrl,
  ]);

  // Clear pending success timer on unmount
  useEffect(() => {
    return () => {
      if (successTimerRef.current !== null) {
        window.clearTimeout(successTimerRef.current);
      }
    };
  }, []);

  const handleSelectLogoFile = (file: File) => {
    selectLogoFile(file);
    setSaveError(null);
  };

  const handleResetLogo = () => {
    clearPendingLogo();
    setClinicLogoUrl(null);
  };

  const handleCancelEdit = () => {
    clearPendingLogo();
    setClinicName(initialClinicName);
    setLocation(initialLocation);
    setPhone(initialPhone);
    setEmail(initialEmail);
    setBio(initialBio);
    setClinicLogoUrl(initialLogoUrl);
    setSaveError(null);
    setIsEditing(false);
  };

  const handleSaveClinic = async (e: React.FormEvent) => {
    e.preventDefault();

    const trimmedName = clinicName.trim();
    if (!trimmedName) {
      setSaveError("Clinic / Hospital Name cannot be empty.");
      return;
    }

    try {
      setSaving(true);
      setSaveError(null);
      setSaveSuccess(null);

      let finalLogoUrl = clinicLogoUrl;
      if (pendingLogoFile) {
        const uploadRes = await uploadClinicLogo(pendingLogoFile);
        finalLogoUrl = uploadRes.clinic_logo_url;
        // Commit uploaded URL locally and clear pending file so retries do not re-upload
        setClinicLogoUrl(finalLogoUrl);
        clearPendingLogo();
      }

      // Send only dirty fields so concurrent edits to other fields are preserved
      const payload: ClinicSettingsUpdateRequest = {};
      if (trimmedName !== initialClinicName) {
        payload.clinic_name = trimmedName;
      }
      if (location.trim() !== initialLocation) {
        payload.location = location.trim();
      }
      if (phone.trim() !== initialPhone) {
        payload.clinic_phone = phone.trim();
      }
      if (email.trim() !== initialEmail) {
        payload.clinic_email = email.trim();
      }
      if (bio.trim() !== initialBio) {
        payload.clinic_bio = bio.trim();
      }
      if ((finalLogoUrl || "") !== (initialLogoUrl || "")) {
        payload.clinic_logo_url = finalLogoUrl || "";
      }

      if (Object.keys(payload).length === 0) {
        if (!clinicSettings) {
          const refreshed = await getClinicSettings();
          setClinicSettings(refreshed);
          onClinicSettingsUpdated?.(refreshed);
        }
        setIsEditing(false);
        return;
      }

      const updated = await updateClinicSettings(payload);
      setClinicSettings(updated);
      setClinicLogoUrl(updated.clinic_logo_url?.trim() || null);
      onClinicSettingsUpdated?.(updated);

      setSaveSuccess("Clinic settings updated successfully!");
      setIsEditing(false);
      if (successTimerRef.current !== null) {
        window.clearTimeout(successTimerRef.current);
      }
      successTimerRef.current = window.setTimeout(
        () => setSaveSuccess(null),
        4000
      );
    } catch (err: unknown) {
      setSaveError(
        err instanceof Error
          ? err.message
          : "Failed to update clinic settings."
      );
    } finally {
      setSaving(false);
    }
  };

  const displayLogoUrl = previewLogoUrl || clinicLogoUrl;

  return (
    <div className="space-y-6">
      {/* Settings Header & Section Registry Navigation */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
            Settings
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Manage clinic-wide configuration and account preferences.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {SETTINGS_SECTIONS.map((section) => {
            const isActive = activeSection === section.id;
            return (
              <button
                key={section.id}
                type="button"
                onClick={() => setActiveSection(section.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                  isActive
                    ? "bg-brand-50 text-brand-700 border border-brand-200"
                    : "bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200"
                }`}
              >
                <Building2 className="w-3.5 h-3.5" />
                <span>{section.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {saveSuccess && (
        <StatusBanner
          variant="success"
          message={saveSuccess}
          onDismiss={() => setSaveSuccess(null)}
        />
      )}

      {saveError && (
        <StatusBanner
          variant="error"
          message={saveError}
          onDismiss={() => setSaveError(null)}
        />
      )}

      {activeSection === "clinic" &&
        (isEditing && !isStaff ? (
          <ClinicEditForm
            clinicName={clinicName}
            location={location}
            phone={phone}
            email={email}
            bio={bio}
            displayLogoUrl={displayLogoUrl}
            saving={saving}
            onClinicNameChange={setClinicName}
            onLocationChange={setLocation}
            onPhoneChange={setPhone}
            onEmailChange={setEmail}
            onBioChange={setBio}
            onSelectLogoFile={handleSelectLogoFile}
            onResetLogo={handleResetLogo}
            onCancel={handleCancelEdit}
            onSubmit={handleSaveClinic}
            onLogoError={setSaveError}
          />
        ) : (
          <ClinicViewCard
            isStaff={isStaff}
            clinicName={clinicName}
            location={location}
            phone={phone}
            email={email}
            bio={bio}
            clinicLogoUrl={clinicLogoUrl}
            onEditClick={() => setIsEditing(true)}
          />
        ))}
    </div>
  );
}
