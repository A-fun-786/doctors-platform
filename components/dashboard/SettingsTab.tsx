"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { LogOut } from "lucide-react";
import {
  ClinicSettingsResponse,
  ClinicSettingsUpdateRequest,
  DoctorMeResponse,
  DoctorProfileResponse,
  buildClinicSubdomainUrl,
  getClinicSettings,
  updateClinicSettings,
  uploadClinicLogo,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import { useBufferedImageUpload } from "@/hooks/useBufferedImageUpload";
import StatusBanner from "@/components/ui/StatusBanner";
import ClinicViewCard from "./settings/ClinicViewCard";
import ClinicEditForm from "./settings/ClinicEditForm";
import WorkingHoursSection from "./settings/WorkingHoursSection";
import ClinicSubdomainSection from "./settings/ClinicSubdomainSection";
import EmrPreferencesSection from "./settings/EmrPreferencesSection";

export type SettingsSectionId =
  | "clinic"
  | "emr-preferences"
  | "working-hours"
  | "subdomain";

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
  {
    id: "emr-preferences",
    label: "EMR & Print Preferences",
    description: "Clinic timezone, vitals temperature unit, and Rx print layout.",
  },
  {
    id: "working-hours",
    label: "Working Hours",
    description: "Clinic shift timings and weekly closed days.",
  },
  {
    id: "subdomain",
    label: "Clinic Address",
    description: "Clinic subdomain workspace and 90-day rename redirect.",
  },
];

interface SettingsTabProps {
  doctor: DoctorMeResponse;
  profile: DoctorProfileResponse | null;
  onClinicSettingsUpdated?: (updated: ClinicSettingsResponse) => void;
  onLogout?: () => void;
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
  onLogout,
}: SettingsTabProps) {
  const isStaff = doctor.user_type === "staff";
  const [isEditing, setIsEditing] = useState(false);
  const [isLoadingSettings, setIsLoadingSettings] = useState(true);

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
  const initialLogoUrl =
    (
      clinicSettings?.clinic_logo_url ?? doctor.tenant?.clinic_logo_url
    )?.trim() || null;

  const [clinicName, setClinicName] = useState(initialClinicName);
  const [location, setLocation] = useState(initialLocation);
  const [phone, setPhone] = useState(initialPhone);
  const [email, setEmail] = useState(initialEmail);
  const [clinicLogoUrl, setClinicLogoUrl] = useState<string | null>(
    initialLogoUrl
  );
  const [uploadedLogoStoragePath, setUploadedLogoStoragePath] = useState<
    string | null
  >(null);

  const editBaselineRef = useRef<{
    clinicName: string;
    location: string;
    phone: string;
    email: string;
    clinicLogoUrl: string | null;
  } | null>(null);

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

  const showSaveSuccess = useCallback((message: string) => {
    setSaveSuccess(message);
    if (successTimerRef.current !== null) {
      window.clearTimeout(successTimerRef.current);
    }
    successTimerRef.current = window.setTimeout(
      () => setSaveSuccess(null),
      4000
    );
  }, []);

  // Fetch canonical clinic settings for both clinic owners and staff
  useEffect(() => {
    let active = true;
    setIsLoadingSettings(true);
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
      })
      .finally(() => {
        if (active) setIsLoadingSettings(false);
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
    setClinicLogoUrl(initialLogoUrl);
  }, [
    isEditing,
    initialClinicName,
    initialLocation,
    initialPhone,
    initialEmail,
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
    setUploadedLogoStoragePath(null);
    setSaveError(null);
  };

  const handleResetLogo = () => {
    clearPendingLogo();
    setUploadedLogoStoragePath(null);
    setClinicLogoUrl(null);
  };

  const handleEnterEditMode = () => {
    if (isLoadingSettings || isStaff) return;
    editBaselineRef.current = {
      clinicName: initialClinicName,
      location: initialLocation,
      phone: initialPhone,
      email: initialEmail,
      clinicLogoUrl: initialLogoUrl,
    };
    setUploadedLogoStoragePath(null);
    setSaveError(null);
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    clearPendingLogo();
    setUploadedLogoStoragePath(null);
    const baseline = editBaselineRef.current;
    setClinicName(baseline ? baseline.clinicName : initialClinicName);
    setLocation(baseline ? baseline.location : initialLocation);
    setPhone(baseline ? baseline.phone : initialPhone);
    setEmail(baseline ? baseline.email : initialEmail);
    setClinicLogoUrl(baseline ? baseline.clinicLogoUrl : initialLogoUrl);
    editBaselineRef.current = null;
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

    const trimmedEmail = email.trim();
    if (
      trimmedEmail &&
      !/^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*\.[a-zA-Z]{2,}$/.test(
        trimmedEmail
      )
    ) {
      setSaveError("Please enter a valid clinic email address.");
      return;
    }

    if (!doctor.tenant) {
      setSaveError("Clinic workspace not found for this account.");
      return;
    }

    const baseline = editBaselineRef.current ?? {
      clinicName: initialClinicName,
      location: initialLocation,
      phone: initialPhone,
      email: initialEmail,
      clinicLogoUrl: initialLogoUrl,
    };

    try {
      setSaving(true);
      setSaveError(null);
      setSaveSuccess(null);

      let finalLogoUrl = clinicLogoUrl;
      let finalLogoPayloadValue = uploadedLogoStoragePath || clinicLogoUrl;
      if (pendingLogoFile) {
        const uploadRes = await uploadClinicLogo(pendingLogoFile);
        finalLogoUrl = uploadRes.clinic_logo_url;
        finalLogoPayloadValue =
          uploadRes.storage_path || uploadRes.clinic_logo_url;
        // Commit uploaded URL locally and clear pending file so retries do not re-upload
        setClinicLogoUrl(finalLogoUrl);
        setUploadedLogoStoragePath(finalLogoPayloadValue);
        clearPendingLogo();
      }

      // Send only dirty fields against the snapshot baseline so concurrent edits are preserved
      const payload: ClinicSettingsUpdateRequest = {};
      if (trimmedName !== baseline.clinicName) {
        payload.clinic_name = trimmedName;
      }
      if (location.trim() !== baseline.location) {
        payload.location = location.trim();
      }
      if (phone.trim() !== baseline.phone) {
        payload.clinic_phone = phone.trim();
      }
      if (trimmedEmail !== baseline.email) {
        payload.clinic_email = trimmedEmail;
      }
      if ((finalLogoUrl || "") !== (baseline.clinicLogoUrl || "")) {
        payload.clinic_logo_url = finalLogoPayloadValue || "";
      }

      if (Object.keys(payload).length === 0) {
        if (!clinicSettings) {
          const refreshed = await getClinicSettings();
          setClinicSettings(refreshed);
          onClinicSettingsUpdated?.(refreshed);
        }
        editBaselineRef.current = null;
        setIsEditing(false);
        return;
      }

      const updated = await updateClinicSettings(payload);
      setClinicSettings(updated);
      setClinicLogoUrl(updated.clinic_logo_url?.trim() || null);
      setUploadedLogoStoragePath(null);
      editBaselineRef.current = null;
      onClinicSettingsUpdated?.(updated);

      showSaveSuccess("Clinic settings updated successfully!");
      setIsEditing(false);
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
  const activeSlug =
    clinicSettings?.tenant_slug ||
    doctor.tenant?.slug ||
    profile?.tenant_slug ||
    "";
  const subdomainHost = activeSlug
    ? buildClinicSubdomainUrl(activeSlug)
        .replace(/^https?:\/\//, "")
        .replace(/\/+$/, "")
    : "";

  const handleToggleEditMode = () => {
    if (isEditing) {
      handleCancelEdit();
    } else {
      handleEnterEditMode();
    }
  };

  return (
    <div className="max-w-4xl flex flex-col gap-4">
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

      <ClinicViewCard
        isStaff={isStaff}
        loading={isLoadingSettings}
        clinicName={clinicName}
        email={email}
        clinicLogoUrl={clinicLogoUrl}
        subdomainHost={subdomainHost}
        isEditing={isEditing}
        profileControlsId="clinic-profile-drawer"
        onEditClick={handleToggleEditMode}
      />

      {isEditing && !isStaff && (
        <ClinicEditForm
          id="clinic-profile-drawer"
          clinicName={clinicName}
          location={location}
          phone={phone}
          email={email}
          displayLogoUrl={displayLogoUrl}
          saving={saving}
          onClinicNameChange={setClinicName}
          onLocationChange={setLocation}
          onPhoneChange={setPhone}
          onEmailChange={setEmail}
          onSelectLogoFile={handleSelectLogoFile}
          onResetLogo={handleResetLogo}
          onCancel={handleCancelEdit}
          onSubmit={handleSaveClinic}
          onLogoError={setSaveError}
        />
      )}

      <hr className="border-0 border-t border-slate-200/80" />

      <EmrPreferencesSection
        clinicSettings={clinicSettings}
        fallbackTenant={doctor.tenant}
        loading={isLoadingSettings}
        isStaff={isStaff}
        onSettingsUpdated={(updated) => {
          setClinicSettings(updated);
          onClinicSettingsUpdated?.(updated);
        }}
        onSuccess={showSaveSuccess}
        onError={setSaveError}
      />

      <hr className="border-0 border-t border-slate-200/80" />
      <WorkingHoursSection
        isStaff={isStaff}
        onSuccess={showSaveSuccess}
        onError={setSaveError}
      />

      {!isStaff && (
        <ClinicSubdomainSection
          currentSlug={activeSlug}
          isStaff={isStaff}
          onSuccess={showSaveSuccess}
          onError={(msg) => setSaveError(msg || null)}
        />
      )}

      {onLogout && (
        <button
          type="button"
          onClick={onLogout}
          className="md:hidden w-full min-h-[44px] px-4 py-2.5 rounded-2xl bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 shadow-2xs inline-flex items-center justify-center gap-2 text-sm font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
        >
          <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Sign Out</span>
        </button>
      )}
    </div>
  );
}
