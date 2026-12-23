"use client";

import React, { useId, useRef, useState, useEffect } from "react";
import { Camera, RotateCcw } from "lucide-react";

export const ALLOWED_IMAGE_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;

export const DEFAULT_MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_BYTES = DEFAULT_MAX_IMAGE_BYTES;

/**
 * Shared validation helper for raster image uploads (PNG, JPG, WebP) and file size limits.
 * Returns a user-facing error message if invalid, or null when valid.
 */
export function validateImageUploadFile(
  file: File,
  maxSizeBytes: number = DEFAULT_MAX_IMAGE_BYTES
): string | null {
  const mime = typeof file?.type === "string" ? file.type.trim().toLowerCase() : "";
  if (
    !ALLOWED_IMAGE_MIME_TYPES.includes(
      mime as (typeof ALLOWED_IMAGE_MIME_TYPES)[number]
    )
  ) {
    return "Please select a valid image file (PNG, JPG, or WebP).";
  }

  if (typeof file?.size !== "number" || file.size <= 0) {
    return "Selected image file is empty. Please choose a valid image.";
  }

  if (file.size > maxSizeBytes) {
    const maxMb = Math.round((maxSizeBytes / (1024 * 1024)) * 10) / 10;
    return `Image file size should be less than ${maxMb}MB.`;
  }

  return null;
}

export interface ImageUploaderProps {
  label: string;
  displaySrc: string;
  fallbackSrc: string;
  alt: string;
  uploadLabel?: string;
  resetLabel?: string;
  showReset?: boolean;
  helperText: string;
  disabled?: boolean;
  maxSizeBytes?: number;
  imageFit?: "cover" | "contain";
  onFileSelect: (file: File) => void;
  onReset: () => void;
  onError: (msg: string) => void;
}

/**
 * Accessible, reusable raster image uploader with strict MIME validation,
 * input value reset on every change (including validation failures), and
 * broken-image fallback handling.
 */
export default function ImageUploader({
  label,
  displaySrc,
  fallbackSrc,
  alt,
  uploadLabel = "Choose Photo",
  resetLabel = "Reset",
  showReset = false,
  helperText,
  disabled = false,
  maxSizeBytes = DEFAULT_MAX_BYTES,
  imageFit = "cover",
  onFileSelect,
  onReset,
  onError,
}: ImageUploaderProps) {
  const inputId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [displaySrc]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset input value unconditionally so re-selecting the same path always fires onChange
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
    if (!file) return;

    const validationError = validateImageUploadFile(file, maxSizeBytes);
    if (validationError) {
      onError(validationError);
      return;
    }

    onFileSelect(file);
  };

  return (
    <div className="p-4 sm:p-5 rounded-xl bg-hospital-surface border border-hospital-border">
      <input
        id={inputId}
        ref={fileInputRef}
        type="file"
        accept={ALLOWED_IMAGE_MIME_TYPES.join(", ")}
        disabled={disabled}
        aria-disabled={disabled}
        className="hidden"
        onChange={handleFileChange}
      />

      <label
        htmlFor={inputId}
        className="block text-xs font-semibold text-hospital-textMain uppercase tracking-wider mb-3"
      >
        {label}
      </label>

      <div className="flex flex-col sm:flex-row items-center gap-4">
        <div
          className={`relative w-16 h-16 sm:w-20 sm:h-20 rounded-2xl overflow-hidden border-2 border-brand-200 shadow-xs shrink-0 flex items-center justify-center ${
            imageFit === "contain" ? "bg-hospital-card p-1" : "bg-brand-50"
          }`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imgFailed ? fallbackSrc : displaySrc}
            alt={alt}
            onError={() => setImgFailed(true)}
            className={`w-full h-full ${
              imageFit === "contain" ? "object-contain" : "object-cover"
            }`}
          />
        </div>

        <div className="flex-1 space-y-1.5 text-center sm:text-left">
          <div className="flex flex-wrap items-center gap-2 justify-center sm:justify-start">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={disabled}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-hospital-card hover:bg-hospital-surface text-hospital-textMain text-xs font-semibold rounded-lg border border-hospital-border shadow-2xs cursor-pointer transition-colors disabled:opacity-50"
            >
              <Camera className="w-3.5 h-3.5 text-brand-600" />
              <span>{uploadLabel}</span>
            </button>

            {showReset && (
              <button
                type="button"
                onClick={onReset}
                disabled={disabled}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-hospital-textSubtle hover:text-hospital-textMain font-medium transition-colors disabled:opacity-50"
              >
                <RotateCcw className="w-3 h-3" />
                <span>{resetLabel}</span>
              </button>
            )}
          </div>
          <p className="text-[11px] text-hospital-textSubtle">{helperText}</p>
        </div>
      </div>
    </div>
  );
}
