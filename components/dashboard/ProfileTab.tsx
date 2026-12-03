"use client";

import React, { useState, useEffect, useRef } from "react";
import {
  DoctorMeResponse,
  DoctorProfileResponse,
  ServicesConfig,
  updateDoctorProfile,
  uploadDoctorAvatar,
  DEFAULT_DOCTOR_AVATAR,
} from "@/lib/api";
import { useBufferedImageUpload } from "@/hooks/useBufferedImageUpload";
import StatusBanner from "@/components/ui/StatusBanner";
import ProfileViewCard from "./profile/ProfileViewCard";
import ProfileEditForm from "./profile/ProfileEditForm";

interface ProfileTabProps {
  doctor: DoctorMeResponse;
  initialProfile: DoctorProfileResponse | null;
  onProfileUpdated: (updated: DoctorProfileResponse) => void;
}

export default function ProfileTab({
  doctor,
  initialProfile,
  onProfileUpdated,
}: ProfileTabProps) {
  const isStaff = doctor.user_type === "staff";

  // Mode state: false = Clean View Mode (displays saved data), true = Edit Mode Form
  const [isEditing, setIsEditing] = useState(false);

  // Profile fields state
  const [fullName, setFullName] = useState(
    initialProfile?.full_name || doctor.full_name || ""
  );
  const [clinicName, setClinicName] = useState(initialProfile?.clinic_name || "");
  const [location, setLocation] = useState(initialProfile?.location || "");
  const [speciality, setSpeciality] = useState(initialProfile?.speciality || "");
  const [bio, setBio] = useState(initialProfile?.bio || "");
  const [phone, setPhone] = useState(initialProfile?.phone || doctor.phone || "");
  const [avatarUrl, setAvatarUrl] = useState<string>(
    initialProfile?.avatar_url || doctor.avatar_url || DEFAULT_DOCTOR_AVATAR
  );

  // Avatar lifecycle buffer state (avoids orphaned uploads if cancelled)
  const {
    pendingFile: pendingAvatarFile,
    previewUrl: previewAvatarUrl,
    selectFile: selectAvatarFile,
    clearPending: clearPendingAvatar,
  } = useBufferedImageUpload();

  const [services, setServices] = useState<ServicesConfig>(
    initialProfile?.services || {
      appointment: true,
      video_consultation: true,
      medicine_inventory: false,
      lab_reports: false,
    }
  );

  // Loading & Feedback states
  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const successTimerRef = useRef<number | null>(null);

  // Sync local state with props when not actively editing
  useEffect(() => {
    if (isEditing) return;
    setFullName(initialProfile?.full_name || doctor.full_name || "");
    setClinicName(initialProfile?.clinic_name || "");
    setLocation(initialProfile?.location || "");
    setSpeciality(initialProfile?.speciality || "");
    setBio(initialProfile?.bio || "");
    setPhone(initialProfile?.phone || doctor.phone || "");
    setAvatarUrl(initialProfile?.avatar_url || doctor.avatar_url || DEFAULT_DOCTOR_AVATAR);
    if (initialProfile?.services) {
      setServices(initialProfile.services);
    }
  }, [isEditing, initialProfile, doctor]);

  useEffect(() => {
    return () => {
      if (successTimerRef.current !== null) {
        window.clearTimeout(successTimerRef.current);
      }
    };
  }, []);

  // Buffer avatar file locally without immediate network upload
  const handleSelectAvatarFile = (file: File) => {
    selectAvatarFile(file);
    setSaveError(null);
  };

  const handleResetAvatar = () => {
    clearPendingAvatar();
    setAvatarUrl(DEFAULT_DOCTOR_AVATAR);
  };

  const toggleService = (key: keyof ServicesConfig) => {
    setServices((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  // Revert changes back to initial state
  const handleCancelEdit = () => {
    clearPendingAvatar();

    setFullName(initialProfile?.full_name || doctor.full_name || "");
    setClinicName(initialProfile?.clinic_name || "");
    setLocation(initialProfile?.location || "");
    setSpeciality(initialProfile?.speciality || "");
    setBio(initialProfile?.bio || "");
    setPhone(initialProfile?.phone || doctor.phone || "");
    setAvatarUrl(initialProfile?.avatar_url || doctor.avatar_url || DEFAULT_DOCTOR_AVATAR);
    setServices(
      initialProfile?.services || {
        appointment: true,
        video_consultation: true,
        medicine_inventory: false,
        lab_reports: false,
      }
    );
    setSaveError(null);
    setIsEditing(false);
  };

  // Save changes to backend
  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSaving(true);
      setSaveError(null);
      setSaveSuccess(null);

      let finalAvatarUrl = avatarUrl;

      // Only upload the buffered avatar file when the user actually commits the save
      if (pendingAvatarFile) {
        const uploadRes = await uploadDoctorAvatar(pendingAvatarFile);
        finalAvatarUrl = uploadRes.avatar_url;
        setAvatarUrl(finalAvatarUrl);
        clearPendingAvatar();
      }

      const updated = await updateDoctorProfile({
        full_name: fullName.trim(),
        avatar_url: finalAvatarUrl,
        clinic_name: clinicName.trim(),
        location: location.trim(),
        speciality: speciality.trim(),
        bio: bio.trim(),
        phone: phone.trim(),
        services,
      });

      onProfileUpdated(updated);
      setSaveSuccess("Profile updated successfully! Changes are live on your practice portal.");
      setIsEditing(false);
      if (successTimerRef.current !== null) {
        window.clearTimeout(successTimerRef.current);
      }
      successTimerRef.current = window.setTimeout(() => setSaveSuccess(null), 4000);
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : "Failed to update profile settings.");
    } finally {
      setSaving(false);
    }
  };

  const currentDisplayAvatar = previewAvatarUrl || avatarUrl;

  return (
    <div className="space-y-6">
      {/* Feedback Notifications */}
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

      {!isEditing || isStaff ? (
        <ProfileViewCard
          doctor={doctor}
          fullName={fullName}
          clinicName={clinicName}
          location={location}
          speciality={speciality}
          bio={bio}
          phone={phone}
          avatarUrl={avatarUrl}
          services={services}
          onEditClick={() => {
            if (!isStaff) setIsEditing(true);
          }}
        />
      ) : (
        <ProfileEditForm
          fullName={fullName}
          clinicName={clinicName}
          location={location}
          speciality={speciality}
          bio={bio}
          phone={phone}
          displayAvatar={currentDisplayAvatar}
          services={services}
          saving={saving}
          onFullNameChange={setFullName}
          onClinicNameChange={setClinicName}
          onLocationChange={setLocation}
          onSpecialityChange={setSpeciality}
          onBioChange={setBio}
          onPhoneChange={setPhone}
          onToggleService={toggleService}
          onSelectAvatarFile={handleSelectAvatarFile}
          onResetAvatar={handleResetAvatar}
          onCancel={handleCancelEdit}
          onSubmit={handleSaveProfile}
          onAvatarError={setSaveError}
        />
      )}
    </div>
  );
}
