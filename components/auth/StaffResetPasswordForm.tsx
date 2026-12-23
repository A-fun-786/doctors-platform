"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useRedirectIfAuthenticated } from "@/hooks/useRedirectIfAuthenticated";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
  Users,
} from "lucide-react";
import BrandLogo from "@/components/brand/BrandLogo";
import {
  evaluatePasswordStrength,
  PasswordStrengthChecklist,
  PasswordStrengthMeter,
} from "@/components/auth/PasswordStrengthChecklist";
import { getClientTenantBaseDomain, resetStaffPasswordWithCode } from "@/lib/api";
import {
  applyOtpBackspace,
  applyOtpChange,
  applyOtpPaste,
  formatResetPasswordError,
  validateStaffResetInput,
} from "@/lib/staffReset";
import { logger } from "@/lib/logger";

export interface StaffResetPasswordFormProps {
  clinicSlug?: string;
  clinicName?: string | null;
  clinicLogoUrl?: string | null;
}

export default function StaffResetPasswordForm({
  clinicSlug,
  clinicName,
  clinicLogoUrl,
}: StaffResetPasswordFormProps = {}) {
  const router = useRouter();
  useRedirectIfAuthenticated(true);
  const searchParams = useSearchParams();
  const initialUserParam = searchParams.get("u") ?? "";

  const [username, setUsername] = useState(initialUserParam);
  const [codeDigits, setCodeDigits] = useState<string[]>(["", "", "", "", "", ""]);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const digitRefs = useRef<(HTMLInputElement | null)[]>([]);
  const hasHydratedQueryRef = useRef(false);

  useEffect(() => {
    if (!hasHydratedQueryRef.current && initialUserParam) {
      setUsername(initialUserParam);
      hasHydratedQueryRef.current = true;
    }
  }, [initialUserParam]);

  const cleanUsername = username.trim();
  const fullCode = codeDigits.join("");
  const { passedCount, isStrong } = evaluatePasswordStrength(newPassword);
  const passwordsMatch = newPassword.length > 0 && newPassword === confirmPassword;

  const focusDigit = (index: number) => {
    const clamped = Math.max(0, Math.min(5, index));
    digitRefs.current[clamped]?.focus();
  };

  const applyDigitsFrom = (startIndex: number, rawDigits: string) => {
    const result = applyOtpPaste(codeDigits, startIndex, rawDigits);
    setCodeDigits(result.digits);
    if (error) setError(null);
    focusDigit(result.nextFocus);
  };

  const handleDigitChange = (index: number, value: string) => {
    const result = applyOtpChange(codeDigits, index, value);
    setCodeDigits(result.digits);
    if (error) setError(null);
    if (result.nextFocus !== index) {
      focusDigit(result.nextFocus);
    }
  };

  const handleDigitKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace") {
      e.preventDefault();
      const result = applyOtpBackspace(codeDigits, index);
      setCodeDigits(result.digits);
      if (result.nextFocus !== index) {
        focusDigit(result.nextFocus);
      }
      if (error) setError(null);
    } else if (e.key === "ArrowLeft" && index > 0) {
      e.preventDefault();
      focusDigit(index - 1);
    } else if (e.key === "ArrowRight" && index < 5) {
      e.preventDefault();
      focusDigit(index + 1);
    }
  };

  const handleDigitPaste = (index: number, e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pastedText = e.clipboardData.getData("text");
    applyDigitsFrom(index, pastedText);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const validationError = validateStaffResetInput({
      username,
      code: fullCode,
      newPassword,
      confirmPassword,
      isStrong,
    });
    if (validationError) {
      setError(validationError);
      return;
    }

    if (clinicSlug) {
      const baseDomain = getClientTenantBaseDomain();
      const expectedSuffix = `@${clinicSlug.toLowerCase()}.${baseDomain}`;
      const lower = cleanUsername.toLowerCase();
      if (lower.includes("@") && !lower.endsWith(expectedSuffix)) {
        setError(
          `Use your ${clinicName || clinicSlug} User ID ending in ${expectedSuffix}.`
        );
        return;
      }
    }

    setSubmitting(true);
    try {
      logger.action("Auth", "Submitting staff password reset with code", {
        username: cleanUsername.toLowerCase(),
      });

      await resetStaffPasswordWithCode({
        username: cleanUsername,
        code: fullCode,
        new_password: newPassword,
      });

      logger.info("Auth", "Staff password reset with code succeeded", {
        username: cleanUsername.toLowerCase(),
      });

      router.replace("/login?reset=1");
    } catch (err: unknown) {
      const formatted = formatResetPasswordError(err);
      if (formatted.isRateLimited) {
        logger.warn("Auth", "Staff password reset rate limited", {
          username: cleanUsername.toLowerCase(),
          status: 429,
        });
      } else {
        logger.warn("Auth", "Staff password reset failed", {
          username: cleanUsername.toLowerCase(),
          error: formatted.message,
        });
      }
      setError(formatted.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen relative flex items-center justify-center bg-slate-50 px-4 py-8 overflow-hidden">
      <div className="absolute inset-0 bg-[radial-gradient(var(--hospital-border)_1px,transparent_1px)] [background-size:20px_20px] opacity-70 pointer-events-none" />
      <div className="absolute -top-24 -left-24 w-80 h-80 bg-brand-400/10 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute -bottom-24 -right-24 w-80 h-80 bg-brand-500/10 rounded-full blur-3xl pointer-events-none" />

      <div className="max-w-[420px] w-full relative z-10">
        <div className="bg-hospital-card rounded-2xl border border-hospital-border/90 shadow-[0_15px_35px_-10px_rgba(15,23,42,0.07)] p-6 sm:p-7 space-y-4 relative overflow-hidden">
          <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-brand-500 via-brand-600 to-brand-700" />

          <div className="text-center space-y-1.5 pt-1">
            <div className="flex justify-center pb-1">
              {clinicLogoUrl ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={clinicLogoUrl}
                  alt={clinicName || clinicSlug || "Clinic"}
                  className="h-12 w-12 rounded-xl object-cover border border-slate-200 shadow-xs"
                />
              ) : (
                <BrandLogo size="md" />
              )}
            </div>
            {clinicName && (
              <p className="text-xs font-semibold text-brand-700 uppercase tracking-wider">
                {clinicName}
              </p>
            )}
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">
              Set Up or Reset Staff Password
            </h1>
            <p className="text-xs text-slate-500 leading-relaxed max-w-xs mx-auto">
              Enter your clinic User ID, the 6-digit code from your clinic administrator, and your new password.
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-rose-600" />
              <p className="leading-snug font-medium">{error}</p>
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            {/* Step 1: Staff User ID */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-slate-700" htmlFor="staff-username">
                  1. Staff User ID
                </label>
                <span className="text-[10px] text-slate-400">Assigned by clinic</span>
              </div>
              <div className="relative flex items-center group">
                <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-hospital-textSubtle group-focus-within:text-brand-600 transition-colors pointer-events-none shrink-0">
                  <Users className="w-4 h-4" />
                </div>
                <input
                  id="staff-username"
                  type="text"
                  autoComplete="username"
                  required
                  disabled={submitting}
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder={
                    clinicSlug
                      ? `e.g. name@${clinicSlug}.${getClientTenantBaseDomain()}`
                      : `e.g. name@clinic.${getClientTenantBaseDomain()}`
                  }
                  className="w-full h-11 pl-11 pr-3.5 bg-hospital-surface hover:bg-hospital-card focus:bg-hospital-card border border-hospital-border hover:border-hospital-borderDark rounded-xl text-sm text-hospital-textMain placeholder:text-hospital-textSubtle focus:outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-all shadow-2xs font-medium"
                />
              </div>
            </div>

            {/* Step 2: 6-Digit Code */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                  <KeyRound className="w-3.5 h-3.5 text-brand-600" />
                  <span>2. 6-Digit Code</span>
                </span>
                <span className="text-[10px] text-slate-400">From clinic admin</span>
              </div>
              <div className="grid grid-cols-6 gap-2" role="group" aria-label="6-digit reset code">
                {codeDigits.map((digit, idx) => (
                  <input
                    key={idx}
                    ref={(el) => {
                      digitRefs.current[idx] = el;
                    }}
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    autoComplete={idx === 0 ? "one-time-code" : "off"}
                    aria-label={`Code digit ${idx + 1} of 6`}
                    data-testid={`reset-code-digit-${idx}`}
                    disabled={submitting}
                    value={digit}
                    onChange={(e) => handleDigitChange(idx, e.target.value)}
                    onKeyDown={(e) => handleDigitKeyDown(idx, e)}
                    onPaste={(e) => handleDigitPaste(idx, e)}
                    onFocus={(e) => e.currentTarget.select()}
                    className="w-full h-11 text-center font-mono text-base font-bold text-hospital-textMain bg-hospital-surface hover:bg-hospital-card focus:bg-hospital-card border border-hospital-border hover:border-hospital-borderDark rounded-xl focus:outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-all shadow-2xs"
                  />
                ))}
              </div>
            </div>

            {/* Step 3: New Password & Confirm */}
            <div className="space-y-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-slate-700" htmlFor="reset-new-password">
                    3. New Password
                  </label>
                  {newPassword.length > 0 && (
                    <span
                      className={`text-[10px] font-bold uppercase tracking-wider ${
                        isStrong
                          ? "text-brand-700"
                          : passedCount >= 3
                          ? "text-amber-700"
                          : "text-rose-600"
                      }`}
                    >
                      {isStrong ? "Strong" : passedCount >= 3 ? "Moderate" : "Weak"}
                    </span>
                  )}
                </div>
                <div className="relative flex items-center group">
                  <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-hospital-textSubtle group-focus-within:text-brand-600 transition-colors pointer-events-none shrink-0">
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    id="reset-new-password"
                    type={showNewPassword ? "text" : "password"}
                    autoComplete="new-password"
                    required
                    disabled={submitting}
                    value={newPassword}
                    onChange={(e) => {
                      setNewPassword(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="At least 8 characters"
                    className="w-full h-11 pl-11 pr-10 bg-hospital-surface hover:bg-hospital-card focus:bg-hospital-card border border-hospital-border hover:border-hospital-borderDark rounded-xl text-sm text-hospital-textMain placeholder:text-hospital-textSubtle focus:outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-all shadow-2xs font-medium"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword(!showNewPassword)}
                    aria-label={showNewPassword ? "Hide new password" : "Show new password"}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1 rounded-md transition-colors cursor-pointer"
                  >
                    {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <PasswordStrengthMeter password={newPassword} />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1" htmlFor="reset-confirm-password">
                  Confirm Password
                </label>
                <div className="relative flex items-center group">
                  <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-hospital-textSubtle group-focus-within:text-brand-600 transition-colors pointer-events-none shrink-0">
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    id="reset-confirm-password"
                    type={showConfirmPassword ? "text" : "password"}
                    autoComplete="new-password"
                    required
                    disabled={submitting}
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="Re-enter new password"
                    className="w-full h-11 pl-11 pr-10 bg-hospital-surface hover:bg-hospital-card focus:bg-hospital-card border border-hospital-border hover:border-hospital-borderDark rounded-xl text-sm text-hospital-textMain placeholder:text-hospital-textSubtle focus:outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-all shadow-2xs font-medium"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    aria-label={showConfirmPassword ? "Hide confirm password" : "Show confirm password"}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1 rounded-md transition-colors cursor-pointer"
                  >
                    {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {confirmPassword.length > 0 && !passwordsMatch && (
                  <p className="text-[11px] text-rose-600 mt-1 font-medium">
                    Passwords do not match
                  </p>
                )}
              </div>

              <PasswordStrengthChecklist password={newPassword} />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-11 flex items-center justify-center gap-2 px-4 bg-gradient-to-r from-brand-600 to-brand-700 hover:from-brand-700 hover:to-brand-800 text-white font-semibold text-sm rounded-xl shadow-sm hover:shadow active:scale-[0.99] transition-all disabled:opacity-50 cursor-pointer"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Set Password</span>
            </button>
          </form>

          <div className="bg-hospital-surface/80 rounded-xl p-2.5 border border-hospital-border/70 flex items-start gap-2 text-xs text-hospital-textMuted">
            <ShieldCheck className="w-3.5 h-3.5 text-brand-600 shrink-0 mt-0.5" />
            <p className="text-[11px] text-slate-500 leading-normal">
              Codes refresh every 5 minutes and work only once. Ask your clinic owner if your code expires.
            </p>
          </div>

          <div className="pt-0.5 text-center">
            <Link
              href="/login"
              className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-700 font-medium transition-colors"
            >
              <ArrowLeft className="w-3 h-3" />
              <span>Back to login</span>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
