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
          ? "bg-emerald-50 border-emerald-200 text-emerald-800"
          : "bg-red-50 border-red-200 text-red-700"
      }`}
    >
      <div className="flex items-center gap-2">
        {isSuccess ? (
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
        ) : (
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
        )}
        <span>{message}</span>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className={`cursor-pointer ${
          isSuccess
            ? "text-emerald-700 hover:text-emerald-900"
            : "text-red-700 hover:text-red-900"
        }`}
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}
