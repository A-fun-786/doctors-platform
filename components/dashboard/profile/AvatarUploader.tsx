"use client";

import React from "react";
import { DEFAULT_DOCTOR_AVATAR } from "@/lib/api";
import ImageUploader from "@/components/ui/ImageUploader";

interface AvatarUploaderProps {
  displayAvatar: string;
  isSaving: boolean;
  onFileSelect: (file: File) => void;
  onReset: () => void;
  onError: (msg: string) => void;
}

export default function AvatarUploader({
  displayAvatar,
  isSaving,
  onFileSelect,
  onReset,
  onError,
}: AvatarUploaderProps) {
  return (
    <ImageUploader
      label="Doctor Profile Photo"
      displaySrc={displayAvatar}
      fallbackSrc={DEFAULT_DOCTOR_AVATAR}
      alt="Doctor Profile Preview"
      uploadLabel="Choose Photo"
      resetLabel="Reset"
      showReset={displayAvatar !== DEFAULT_DOCTOR_AVATAR}
      helperText="Recommended: Square image (at least 400x400px), under 2MB (PNG, JPG, WebP). Image uploads when you save profile."
      disabled={isSaving}
      onFileSelect={onFileSelect}
      onReset={onReset}
      onError={onError}
    />
  );
}
