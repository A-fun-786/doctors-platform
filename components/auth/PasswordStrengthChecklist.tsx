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
  const { hasMinLength, hasUpper, hasLower, hasNumber, hasSpecial } = evaluatePasswordStrength(password);

  const rules = [
    { key: "length", label: "At least 8 characters", met: hasMinLength },
    { key: "case", label: "Uppercase & lowercase letters", met: hasUpper && hasLower },
    { key: "number", label: "At least one number", met: hasNumber },
    { key: "special", label: "At least one special character", met: hasSpecial },
  ];

  const metCount = rules.filter((r) => r.met).length;

  return (
    <div
      className="grid grid-cols-4 gap-1.5 mt-1.5 h-1.5"
      role="status"
      aria-label={`Password strength: ${metCount} of 4 requirements met`}
    >
      {rules.map((rule) => (
        <div
          key={rule.key}
          title={rule.label}
          className={`rounded-full transition-colors duration-200 ${
            rule.met ? "bg-green-500" : "bg-rose-500"
          }`}
        />
      ))}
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
