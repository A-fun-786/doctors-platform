"use client";

import React, { useState, useEffect, useRef } from "react";
import {
  DoctorMeResponse,
  DoctorProfileResponse,
  ServicesConfig,
  updateDoctorProfile,
  uploadDoctorAvatar,
  uploadMyAvatar,
  removeMyAvatar,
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
  onAvatarUpdated?: (avatarUrl: string | null) => void;
}

export default function ProfileTab({
  doctor,
  initialProfile,
  onProfileUpdated,
  onAvatarUpdated,
}: ProfileTabProps) {
  const isStaff = doctor.user_type === "staff";
  const defaultAvatarForRole = isStaff ? "" : DEFAULT_DOCTOR_AVATAR;

  // Mode state: false = Clean View Mode (displays saved data), true = Edit Mode Form
  const [isEditing, setIsEditing] = useState(false);

  // Profile fields state
  const [fullName, setFullName] = useState(
    initialProfile?.full_name || doctor.full_name || ""
  );
  const [clinicName, setClinicName] = useState(initialProfile?.clinic_name || "");
  const [location, setLocation] = useState(initialProfile?.location || "");
  const [speciality, setSpeciality] = useState(
    initialProfile?.speciality ?? doctor.speciality ?? ""
  );
  const [qualification, setQualification] = useState(
    initialProfile?.qualification ?? doctor.qualification ?? ""
  );
  const [registrationNumber, setRegistrationNumber] = useState(
    initialProfile?.registration_number ?? doctor.registration_number ?? ""
  );
  const [bio, setBio] = useState(initialProfile?.bio || "");
  const [phone, setPhone] = useState(initialProfile?.phone || doctor.phone || "");
  const [avatarUrl, setAvatarUrl] = useState<string>(
    (isStaff ? doctor.avatar_url : initialProfile?.avatar_url || doctor.avatar_url) ||
      defaultAvatarForRole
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
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const successTimerRef = useRef<number | null>(null);

  // Sync local state with props when not actively editing
  useEffect(() => {
    if (isEditing) return;
    setFullName(initialProfile?.full_name || doctor.full_name || "");
    setClinicName(initialProfile?.clinic_name || "");
    setLocation(initialProfile?.location || "");
    setSpeciality(initialProfile?.speciality ?? doctor.speciality ?? "");
    setQualification(initialProfile?.qualification ?? doctor.qualification ?? "");
    setRegistrationNumber(
      initialProfile?.registration_number ?? doctor.registration_number ?? ""
    );
    setBio(initialProfile?.bio || "");
    setPhone(initialProfile?.phone || doctor.phone || "");
    setAvatarUrl(
      (isStaff ? doctor.avatar_url : initialProfile?.avatar_url || doctor.avatar_url) ||
        defaultAvatarForRole
    );
    if (initialProfile?.services) {
      setServices(initialProfile.services);
    }
  }, [isEditing, isStaff, defaultAvatarForRole, initialProfile, doctor]);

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
    setAvatarUrl(defaultAvatarForRole);
  };

  const handleStaffAvatarUpload = async (file: File) => {
    const allowedTypes = ["image/png", "image/jpeg", "image/webp"];
    if (!allowedTypes.includes(file.type)) {
      setSaveError("Please select a PNG, JPG, or WebP image.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setSaveError("Profile image must be 2 MB or smaller.");
      return;
    }

    try {
      setAvatarUploading(true);
      setSaveError(null);
      setSaveSuccess(null);
      const res = await uploadMyAvatar(file);
      setAvatarUrl(res.avatar_url);
      onAvatarUpdated?.(res.avatar_url);
      setSaveSuccess("Profile photo updated successfully!");
      if (successTimerRef.current !== null) {
        window.clearTimeout(successTimerRef.current);
      }
      successTimerRef.current = window.setTimeout(() => setSaveSuccess(null), 4000);
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : "Failed to upload profile photo.");
    } finally {
      setAvatarUploading(false);
    }
  };

  const handleStaffAvatarRemove = async () => {
    try {
      setAvatarUploading(true);
      setSaveError(null);
      setSaveSuccess(null);
      await removeMyAvatar();
      setAvatarUrl("");
      onAvatarUpdated?.(null);
      setSaveSuccess("Profile photo removed.");
      if (successTimerRef.current !== null) {
        window.clearTimeout(successTimerRef.current);
      }
      successTimerRef.current = window.setTimeout(() => setSaveSuccess(null), 4000);
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : "Failed to remove profile photo.");
    } finally {
      setAvatarUploading(false);
    }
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
    setSpeciality(initialProfile?.speciality ?? doctor.speciality ?? "");
    setQualification(initialProfile?.qualification ?? doctor.qualification ?? "");
    setRegistrationNumber(
      initialProfile?.registration_number ?? doctor.registration_number ?? ""
    );
    setBio(initialProfile?.bio || "");
    setPhone(initialProfile?.phone || doctor.phone || "");
    setAvatarUrl(
      (isStaff ? doctor.avatar_url : initialProfile?.avatar_url || doctor.avatar_url) ||
        defaultAvatarForRole
    );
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
        qualification: qualification.trim(),
        registration_number: registrationNumber.trim(),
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
          qualification={qualification}
          registrationNumber={registrationNumber}
          bio={bio}
          phone={phone}
          avatarUrl={avatarUrl}
          services={services}
          onEditClick={() => {
            if (!isStaff) setIsEditing(true);
          }}
          onStaffAvatarUpload={isStaff ? handleStaffAvatarUpload : undefined}
          onStaffAvatarRemove={isStaff ? handleStaffAvatarRemove : undefined}
          avatarUploading={avatarUploading}
        />
      ) : (
        <ProfileEditForm
          fullName={fullName}
          clinicName={clinicName}
          location={location}
          speciality={speciality}
          qualification={qualification}
          registrationNumber={registrationNumber}
          bio={bio}
          phone={phone}
          displayAvatar={currentDisplayAvatar}
          services={services}
          saving={saving}
          onFullNameChange={setFullName}
          onClinicNameChange={setClinicName}
          onLocationChange={setLocation}
          onSpecialityChange={setSpeciality}
          onQualificationChange={setQualification}
          onRegistrationNumberChange={setRegistrationNumber}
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
