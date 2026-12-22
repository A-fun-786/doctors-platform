"use client";

import React, { useState } from "react";
import { Eye, EyeOff } from "lucide-react";

export interface AuthInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> {
  id: string;
  label?: string;
  type?: "text" | "email" | "password";
  /** Trailing icon element for non-password inputs */
  icon?: React.ReactNode;
}

/**
 * Reusable form input matching the split-card auth design:
 * soft surface fill, trailing icon or password visibility toggle, and brand focus ring.
 */
export default function AuthInput({
  id,
  label,
  type = "text",
  icon,
  className = "",
  ...props
}: AuthInputProps) {
  const [showPassword, setShowPassword] = useState(false);
  const isPassword = type === "password";
  const resolvedType = isPassword ? (showPassword ? "text" : "password") : type;

  return (
    <div className="w-full">
      {label && (
        <label htmlFor={id} className="sr-only">
          {label}
        </label>
      )}
      <div className="relative flex items-center">
        <input
          id={id}
          type={resolvedType}
          className={`w-full h-10 rounded-xl border border-hospital-border bg-hospital-surface pl-4 pr-11 text-sm text-hospital-textMain placeholder:text-hospital-textSubtle focus:border-brand-600 focus:bg-hospital-card focus:outline-none focus:ring-1 focus:ring-brand-600 transition-colors disabled:opacity-50 ${className}`}
          {...props}
        />
        {isPassword ? (
          <button
            type="button"
            onClick={() => setShowPassword((prev) => !prev)}
            aria-label={showPassword ? "Hide password" : "Show password"}
            className="absolute right-2 inline-flex items-center justify-center w-8 h-8 rounded-lg text-hospital-textMuted hover:text-hospital-textMain transition-colors cursor-pointer focus:outline-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            {showPassword ? (
              <EyeOff className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Eye className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        ) : (
          icon && (
            <span
              className="absolute right-3.5 text-hospital-textMuted pointer-events-none inline-flex items-center"
              aria-hidden="true"
            >
              {icon}
            </span>
          )
        )}
      </div>
    </div>
  );
}
