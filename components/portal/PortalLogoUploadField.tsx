"use client";

import React, { useEffect, useRef, useState } from "react";
import { ImagePlus, Upload, X } from "lucide-react";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  validateImageUploadFile,
} from "@/components/ui/ImageUploader";

export interface PortalLogoUploadFieldProps {
  displayLogoUrl: string | null;
  hasPendingLogo: boolean;
  disabled: boolean;
  onSelectFile: (file: File) => void;
  onRemovePending: () => void;
  onError: (message: string | null) => void;
}

export default function PortalLogoUploadField({
  displayLogoUrl,
  hasPendingLogo,
  disabled,
  onSelectFile,
  onRemovePending,
  onError,
}: PortalLogoUploadFieldProps) {
  const [logoImgError, setLogoImgError] = useState(false);
  const logoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setLogoImgError(false);
  }, [displayLogoUrl]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    onError(null);
    const validationError = validateImageUploadFile(file);
    if (validationError) {
      onError(validationError);
      return;
    }

    onSelectFile(file);
  };

  return (
    <div>
      <span className="block text-xs font-semibold text-hospital-textMain mb-1.5">
        Clinic Logo
      </span>
      <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/50 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-xl bg-brand-50 border border-brand-100 text-brand-600 flex items-center justify-center shrink-0 overflow-hidden">
            {displayLogoUrl && !logoImgError ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={displayLogoUrl}
                alt="Clinic logo preview"
                onError={() => setLogoImgError(true)}
                className="w-full h-full object-contain bg-white p-0.5"
              />
            ) : (
              <ImagePlus className="w-5 h-5" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-hospital-textMain">
              Upload your clinic logo
            </p>
            <p className="text-[11px] text-hospital-textMuted">
              PNG, JPG, JPEG, or WebP (max 2 MB)
            </p>
          </div>
        </div>

        <input
          ref={logoInputRef}
          type="file"
          accept={ALLOWED_IMAGE_MIME_TYPES.join(",")}
          onChange={handleFileChange}
          className="hidden"
          aria-label="Upload clinic logo file"
        />

        <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
          {hasPendingLogo && (
            <button
              type="button"
              onClick={() => {
                onRemovePending();
                onError(null);
              }}
              disabled={disabled}
              className="px-2.5 h-9 rounded-xl bg-white border border-hospital-border hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 text-xs font-semibold text-hospital-textMuted inline-flex items-center justify-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
              aria-label="Remove selected clinic logo"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Remove</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => logoInputRef.current?.click()}
            disabled={disabled}
            className="flex-1 sm:flex-initial px-3.5 h-9 rounded-xl bg-white border border-hospital-border hover:bg-slate-50 text-xs font-semibold text-hospital-textMain inline-flex items-center justify-center gap-1.5 shadow-2xs transition-colors cursor-pointer disabled:opacity-50"
          >
            <Upload className="w-3.5 h-3.5 text-brand-600" />
            <span>{displayLogoUrl ? "Change Logo" : "Upload Logo"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

