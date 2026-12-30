"use client";

import React from "react";
import { CheckCircle2, AlertCircle, X } from "lucide-react";

export interface StatusBannerProps {
  variant: "success" | "error";
  message: string;
  onDismiss: () => void;
}

/**
 * Accessible status/alert banner with live region announcements and dismiss button.
 */
export default function StatusBanner({
  variant,
  message,
  onDismiss,
}: StatusBannerProps) {
  const isSuccess = variant === "success";

  return (
    <div
      role={isSuccess ? "status" : "alert"}
      aria-live={isSuccess ? "polite" : "assertive"}
      className={`p-4 rounded-xl border text-xs sm:text-sm font-semibold flex items-center justify-between gap-3 shadow-2xs ${
        isSuccess
          ? "bg-brand-50 border-brand-200 text-brand-800"
          : "bg-rose-50 border-rose-200 text-rose-700"
      }`}
    >
      <div className="flex items-start gap-2 min-w-0 flex-1">
        {isSuccess ? (
          <CheckCircle2 className="w-4 h-4 text-brand-600 shrink-0 mt-0.5" />
        ) : (
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
        )}
        <span className="min-w-0 break-words">{message}</span>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className={`shrink-0 cursor-pointer ${
          isSuccess
            ? "text-brand-700 hover:text-brand-900"
            : "text-rose-700 hover:text-rose-900"
        }`}
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}
