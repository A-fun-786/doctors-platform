"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  Key,
  Copy,
  Check,
  RefreshCw,
  AlertCircle,
  ShieldCheck,
  EyeOff,
} from "lucide-react";
import {
  StaffMember,
  StaffResetCodeResponse,
  buildClinicSubdomainUrl,
  getStaffResetCode,
} from "@/lib/api";
import { logger } from "@/lib/logger";

interface StaffResetCodeCardProps {
  staff: StaffMember;
  clinicSlug?: string | null;
  defaultOpen?: boolean;
  compact?: boolean;
}

export function formatCountdown(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function formatCodeWithSpace(code: string): string {
  if (code.length !== 6) return code;
  return `${code.slice(0, 3)} ${code.slice(3)}`;
}

export default function StaffResetCodeCard({
  staff,
  clinicSlug,
  defaultOpen = false,
  compact = false,
}: StaffResetCodeCardProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [codeData, setCodeData] = useState<StaffResetCodeResponse | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const [copiedKey, setCopiedKey] = useState<"code" | "instructions" | null>(null);

  const activeStaffIdRef = useRef(staff.id);
  const isOpenRef = useRef(isOpen);
  const fetchingRef = useRef(false);
  const lastAutoRefetchedExpiryRef = useRef<number | null>(null);

  useEffect(() => {
    activeStaffIdRef.current = staff.id;
  }, [staff.id]);

  useEffect(() => {
    isOpenRef.current = isOpen;
  }, [isOpen]);

  const fetchCode = useCallback(async (targetStaffId: string) => {
    if (fetchingRef.current) return;
    fetchingRef.current = true;
    setLoading(true);
    setError(null);
    try {
      const res = await getStaffResetCode(targetStaffId);
      // Guard against stale responses if staff switched or card closed while awaiting
      if (activeStaffIdRef.current !== targetStaffId || !isOpenRef.current) {
        return;
      }
      setCodeData(res);
      const remaining = Math.max(0, Math.ceil(res.expires_at - Date.now() / 1000));
      setSecondsLeft(remaining);
    } catch (err: unknown) {
      if (activeStaffIdRef.current !== targetStaffId || !isOpenRef.current) {
        return;
      }
      logger.error("Failed to fetch staff reset code", {
        staffId: targetStaffId,
        error: err instanceof Error ? err.message : String(err),
      });
      setError(err instanceof Error ? err.message : "Failed to load setup code.");
      setCodeData(null);
    } finally {
      fetchingRef.current = false;
      if (activeStaffIdRef.current === targetStaffId) {
        setLoading(false);
      }
    }
  }, []);

  // Reset all ephemeral code state whenever staff changes or card closes
  useEffect(() => {
    setCodeData(null);
    setError(null);
    setSecondsLeft(0);
    setCopiedKey(null);
    lastAutoRefetchedExpiryRef.current = null;
    setIsOpen(defaultOpen);
    isOpenRef.current = defaultOpen;
    if (defaultOpen) {
      fetchCode(staff.id);
    }
    return () => {
      setCodeData(null);
      setSecondsLeft(0);
    };
  }, [staff.id, defaultOpen, fetchCode]);

  // Countdown timer & auto-refresh when hitting 0 while open
  useEffect(() => {
    if (!isOpen || !codeData) return;

    const tick = () => {
      const remaining = Math.max(0, Math.ceil(codeData.expires_at - Date.now() / 1000));
      setSecondsLeft(remaining);
      if (
        remaining <= 0 &&
        isOpenRef.current &&
        !fetchingRef.current &&
        lastAutoRefetchedExpiryRef.current !== codeData.expires_at
      ) {
        lastAutoRefetchedExpiryRef.current = codeData.expires_at;
        fetchCode(staff.id);
      }
    };

    tick();
    const intervalId = setInterval(tick, 1000);
    return () => clearInterval(intervalId);
  }, [isOpen, codeData, staff.id, fetchCode]);

  const handleOpen = () => {
    setIsOpen(true);
    isOpenRef.current = true;
    fetchCode(staff.id);
  };

  const handleClose = () => {
    setIsOpen(false);
    isOpenRef.current = false;
    setCodeData(null);
    setError(null);
    setSecondsLeft(0);
    setCopiedKey(null);
    lastAutoRefetchedExpiryRef.current = null;
  };

  const handleCopy = async (text: string, key: "code" | "instructions") => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2500);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  const stepSeconds = codeData?.step_seconds || 300;
  const progress = Math.max(0, Math.min(1, secondsLeft / stepSeconds));
  const radius = 18;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference * (1 - progress);
  const usernameDisplay = staff.username || "";
  const resetPageUrl = clinicSlug
    ? buildClinicSubdomainUrl(clinicSlug, "/staff/reset-password")
    : "/staff/reset-password";
  const shareText = codeData
    ? `Go to ${resetPageUrl}, enter User ID ${usernameDisplay} and code ${codeData.code}.`
    : "";

  return (
    <div
      data-testid="staff-reset-code-card"
      className="p-4 bg-white rounded-xl border border-slate-200/80 shadow-2xs space-y-3"
    >
      <div
        className={`flex flex-col gap-3 ${
          compact ? "" : "sm:flex-row sm:items-center sm:justify-between"
        }`}
      >
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-brand-50 text-brand-700 border border-brand-100 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-900">Password Status:</span>
              {staff.has_password ? (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                  Password set
                </span>
              ) : (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                  Not set up yet
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Staff choose and reset their own password using a 6-digit one-time code.
            </p>
          </div>
        </div>

        {!isOpen ? (
          <button
            type="button"
            onClick={handleOpen}
            className="h-10 px-4 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-white bg-brand-700 hover:bg-brand-800 rounded-xl shadow-2xs transition-colors cursor-pointer shrink-0"
          >
            <Key className="w-3.5 h-3.5" />
            <span>Show setup / reset code</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={handleClose}
            className="h-10 px-3.5 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl transition-colors cursor-pointer shrink-0"
          >
            <EyeOff className="w-3.5 h-3.5" />
            <span>Hide code</span>
          </button>
        )}
      </div>

      {isOpen && (
        <div className="pt-3 border-t border-slate-100 space-y-3 animate-in fade-in">
          {loading && !codeData ? (
            <div className="py-4 flex items-center justify-center gap-2 text-xs text-slate-500">
              <RefreshCw className="w-4 h-4 animate-spin text-brand-600" />
              <span>Fetching one-time code...</span>
            </div>
          ) : error ? (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-between gap-3 text-xs text-rose-800">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{error}</span>
              </div>
              <button
                type="button"
                onClick={() => fetchCode(staff.id)}
                className="h-10 px-3 text-xs font-semibold bg-white border border-rose-200 hover:bg-rose-100 rounded-xl cursor-pointer shrink-0"
              >
                Retry
              </button>
            </div>
          ) : codeData ? (
            <>
              <div
                className={`p-4 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-col gap-3 ${
                  compact ? "" : "sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                }`}
              >
                <div className="flex items-center gap-4">
                  {/* Countdown Ring */}
                  <div
                    className="relative w-12 h-12 flex items-center justify-center shrink-0"
                    title={`Expires in ${formatCountdown(secondsLeft)}`}
                  >
                    <svg className="w-12 h-12 -rotate-90" viewBox="0 0 44 44">
                      <circle
                        cx="22"
                        cy="22"
                        r={radius}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="3.5"
                        className="text-slate-200"
                      />
                      <circle
                        cx="22"
                        cy="22"
                        r={radius}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="3.5"
                        strokeLinecap="round"
                        strokeDasharray={circumference}
                        strokeDashoffset={strokeDashoffset}
                        className={secondsLeft <= 30 ? "text-amber-500 transition-all duration-500" : "text-brand-600 transition-all duration-500"}
                      />
                    </svg>
                    <span className="absolute text-[10px] font-mono font-bold text-slate-700">
                      {formatCountdown(secondsLeft)}
                    </span>
                  </div>

                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                      One-Time Setup / Reset Code
                    </span>
                    <div
                      data-testid="staff-reset-code-digits"
                      className="font-mono text-2xl sm:text-3xl font-bold tracking-widest text-slate-900 mt-0.5 select-all"
                    >
                      {formatCodeWithSpace(codeData.code)}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopy(codeData.code, "code")}
                    className="h-10 px-3.5 inline-flex items-center gap-1.5 bg-white hover:bg-emerald-50 text-emerald-800 text-xs font-semibold rounded-xl border border-emerald-300 shadow-2xs transition-colors cursor-pointer"
                  >
                    {copiedKey === "code" ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span className="font-bold text-emerald-700">Copied!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Copy code</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div
                className={`p-3 rounded-xl bg-brand-50/50 border border-brand-100 flex flex-col gap-2.5 text-[11px] text-slate-700 ${
                  compact ? "" : "sm:flex-row sm:items-center sm:justify-between"
                }`}
              >
                <p className="leading-relaxed min-w-0">
                  Go to <strong>Staff Login → Forgot / set up password</strong>, enter User ID{" "}
                  <code className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono font-bold text-slate-900 break-all">
                    {usernameDisplay}
                  </code>{" "}
                  and code{" "}
                  <code className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono font-bold text-slate-900">
                    {codeData.code}
                  </code>
                  .
                </p>
                <button
                  type="button"
                  onClick={() => handleCopy(shareText, "instructions")}
                  className={`h-10 px-3 inline-flex items-center justify-center gap-1.5 bg-white hover:bg-brand-50 text-brand-700 text-xs font-semibold rounded-xl border border-brand-200 transition-colors cursor-pointer shrink-0 ${
                    compact ? "w-full" : "self-start sm:self-auto"
                  }`}
                >
                  {copiedKey === "instructions" ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      <span className="text-emerald-700 font-bold">Copied!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy instructions</span>
                    </>
                  )}
                </button>
              </div>

              <p className="text-[11px] text-slate-500">
                Fetching a code doesn&apos;t change it. The staff member&apos;s code stays the same until it expires or is used.
              </p>
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}
