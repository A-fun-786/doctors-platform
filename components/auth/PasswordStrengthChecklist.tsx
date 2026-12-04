"use client";

import React from "react";
import { Check } from "lucide-react";
import {
  evaluatePasswordStrength,
  type PasswordStrengthState,
} from "@/lib/staffReset";

export { evaluatePasswordStrength, type PasswordStrengthState };

export function PasswordStrengthMeter({ password }: { password: string }) {
  if (!password.length) return null;
  const { passedCount } = evaluatePasswordStrength(password);

  return (
    <div className="flex gap-1 mt-1.5 h-1">
      <div
        className={`flex-1 rounded-full transition-all ${
          passedCount >= 1
            ? passedCount >= 5
              ? "bg-emerald-500"
              : passedCount >= 3
              ? "bg-amber-400"
              : "bg-rose-400"
            : "bg-slate-200"
        }`}
      />
      <div
        className={`flex-1 rounded-full transition-all ${
          passedCount >= 3 ? (passedCount >= 5 ? "bg-emerald-500" : "bg-amber-400") : "bg-slate-200"
        }`}
      />
      <div
        className={`flex-1 rounded-full transition-all ${
          passedCount >= 5 ? "bg-emerald-500" : "bg-slate-200"
        }`}
      />
    </div>
  );
}

export function PasswordStrengthChecklist({ password }: { password: string }) {
  const { hasMinLength, hasUpper, hasLower, hasNumber, hasSpecial } = evaluatePasswordStrength(password);

  return (
    <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1 text-[11px] text-slate-500">
      <div className={`flex items-center gap-1.5 ${hasMinLength ? "text-emerald-700 font-semibold" : ""}`}>
        <Check className={`w-3 h-3 ${hasMinLength ? "text-emerald-600" : "text-slate-300"}`} />
        <span>At least 8 characters</span>
      </div>
      <div className={`flex items-center gap-1.5 ${hasUpper && hasLower ? "text-emerald-700 font-semibold" : ""}`}>
        <Check className={`w-3 h-3 ${hasUpper && hasLower ? "text-emerald-600" : "text-slate-300"}`} />
        <span>Uppercase (A-Z) &amp; lowercase (a-z)</span>
      </div>
      <div className={`flex items-center gap-1.5 ${hasNumber && hasSpecial ? "text-emerald-700 font-semibold" : ""}`}>
        <Check className={`w-3 h-3 ${hasNumber && hasSpecial ? "text-emerald-600" : "text-slate-300"}`} />
        <span>Number (0-9) &amp; special character (!@#$)</span>
      </div>
    </div>
  );
}
