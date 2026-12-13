"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  UserCheck,
  Users,
} from "lucide-react";
import {
  ApiError,
  buildApexDomainUrl,
  getClientTenantBaseDomain,
  loginWithEmail,
} from "@/lib/api";
import { useRedirectIfAuthenticated } from "@/hooks/useRedirectIfAuthenticated";
import { logger } from "@/lib/logger";

export interface SubdomainLoginFormProps {
  clinicSlug: string;
  clinicName?: string | null;
  clinicLogoUrl?: string | null;
}

type LoginTab = "staff" | "owner";

function deriveClinicMonogram(label: string): string {
  const parts = label
    .trim()
    .split(/[\s-]+/)
    .filter(Boolean);
  if (parts.length === 0) return "CL";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export default function SubdomainLoginForm({
  clinicSlug,
  clinicName,
  clinicLogoUrl,
}: SubdomainLoginFormProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { redirecting } = useRedirectIfAuthenticated(true);

  const initialTab: LoginTab =
    searchParams.get("tab") === "owner" ? "owner" : "staff";
  const resetSuccess = searchParams.get("reset") === "1";

  const [activeTab, setActiveTab] = useState<LoginTab>(initialTab);
  const [staffUserId, setStaffUserId] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [addressChangedNotice, setAddressChangedNotice] = useState<{
    message: string;
    newUsername?: string;
  } | null>(null);

  const baseDomain = getClientTenantBaseDomain();
  const expectedDomainSuffix = `@${clinicSlug.toLowerCase()}.${baseDomain}`;
  const displayName = clinicName?.trim() || clinicSlug;
  const monogram = deriveClinicMonogram(displayName);
  const googleHandoffHref = buildApexDomainUrl(
    `/login?google_target=${encodeURIComponent(clinicSlug)}`
  );
  const ownerForgotPasswordHref = buildApexDomainUrl("/auth/forgot-password");

  const handleTabSwitch = (tab: LoginTab) => {
    setActiveTab(tab);
    setError(null);
    setAddressChangedNotice(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setAddressChangedNotice(null);

    if (activeTab === "staff") {
      const cleanId = staffUserId.trim();
      if (!cleanId || !password) {
        setError("Enter your Staff User ID and password.");
        return;
      }

      if (cleanId.startsWith("@")) {
        setError(
          `Staff User ID must start with your name before ${expectedDomainSuffix}.`
        );
        return;
      }

      const lowerId = cleanId.toLowerCase();
      if (lowerId.includes("@") && !lowerId.endsWith(expectedDomainSuffix)) {
        // Let backend inspect renamed clinic usernames for CLINIC_ADDRESS_CHANGED if same base domain,
        // otherwise catch obvious wrong format cleanly on client.
        const atIdx = lowerId.indexOf("@");
        const domainPart = lowerId.slice(atIdx + 1);
        const endsWithBase = domainPart.endsWith(`.${baseDomain}`);
        if (!endsWithBase) {
          setError(
            `This login page is for ${displayName} (${expectedDomainSuffix}). Check your clinic User ID.`
          );
          return;
        }
      }

      setLoading(true);
      try {
        logger.action("Auth", "Subdomain staff login attempt", {
          clinicSlug,
          tab: "staff",
        });
        const res = await loginWithEmail(cleanId, password, "staff", "staff");
        router.replace(res.redirect_url || "/dashboard");
      } catch (err: unknown) {
        if (
          err instanceof ApiError &&
          err.detail &&
          typeof err.detail === "object" &&
          (err.detail as { code?: string }).code === "CLINIC_ADDRESS_CHANGED"
        ) {
          const detailObj = err.detail as {
            message?: string;
            new_username?: string;
          };
          setAddressChangedNotice({
            message:
              detailObj.message ||
              "Your clinic address changed. Please use your updated User ID.",
            newUsername: detailObj.new_username,
          });
        } else {
          setError(
            err instanceof Error ? err.message : "Invalid Staff User ID or password."
          );
        }
      } finally {
        setLoading(false);
      }
      return;
    }

    // Clinic Owner tab
    const cleanEmail = ownerEmail.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes("@") || !password) {
      setError("Enter your clinic owner email and password.");
      return;
    }

    setLoading(true);
    try {
      logger.action("Auth", "Subdomain owner login attempt", {
        clinicSlug,
        tab: "owner",
      });
      const res = await loginWithEmail(cleanEmail, password, "admin", "owner");
      router.replace(res.redirect_url || "/dashboard");
    } catch (err: unknown) {
      if (
        err instanceof ApiError &&
        err.detail &&
        typeof err.detail === "object" &&
        (err.detail as { code?: string }).code === "CLINIC_SUSPENDED_OWNER"
      ) {
        const redirectUrl = (err.detail as { redirect_url?: string }).redirect_url;
        window.location.assign(redirectUrl || buildApexDomainUrl("/insights"));
        return;
      }
      setError(
        err instanceof Error ? err.message : "Invalid email or password."
      );
    } finally {
      setLoading(false);
    }
  };

  if (redirecting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
        <div className="flex flex-col items-center gap-3 text-slate-600">
          <Loader2 className="w-7 h-7 animate-spin text-emerald-600" />
          <p className="text-sm font-medium">Opening workspace…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen relative flex items-center justify-center bg-slate-50 px-4 py-10 overflow-hidden">
      <div className="absolute inset-0 bg-[radial-gradient(#e2e8f0_1px,transparent_1px)] [background-size:20px_20px] opacity-70 pointer-events-none" />
      <div className="max-w-[430px] w-full relative z-10 space-y-4">
        <div className="bg-white rounded-2xl border border-slate-200/90 shadow-[0_15px_35px_-10px_rgba(15,23,42,0.08)] p-6 sm:p-7 space-y-5 relative overflow-hidden">
          <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-emerald-500 via-teal-500 to-cyan-600" />

          {/* Clinic Branding Header */}
          <div className="text-center space-y-2 pt-1">
            <div className="flex justify-center">
              {clinicLogoUrl ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={clinicLogoUrl}
                  alt={displayName}
                  className="w-14 h-14 rounded-2xl object-cover border border-slate-200 shadow-xs"
                />
              ) : (
                <div
                  aria-hidden="true"
                  className="w-14 h-14 rounded-2xl bg-gradient-to-br from-emerald-600 to-teal-700 text-white font-bold text-lg flex items-center justify-center shadow-sm"
                >
                  {monogram}
                </div>
              )}
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-900 tracking-tight">
                {displayName}
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                {clinicSlug}.{baseDomain}
              </p>
            </div>
          </div>

          {/* Role Tabs */}
          <div
            role="tablist"
            aria-label="Workspace sign-in role"
            className="grid grid-cols-2 p-1 rounded-xl bg-slate-100 border border-slate-200/70"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "staff"}
              onClick={() => handleTabSwitch("staff")}
              className={`h-9 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                activeTab === "staff"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Staff</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "owner"}
              onClick={() => handleTabSwitch("owner")}
              className={`h-9 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                activeTab === "owner"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <UserCheck className="w-3.5 h-3.5" />
              <span>Clinic Owner</span>
            </button>
          </div>

          {resetSuccess && (
            <div
              role="status"
              className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-start gap-2"
            >
              <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-emerald-600" />
              <p className="font-medium leading-snug">
                Password updated successfully. Sign in with your User ID and new password.
              </p>
            </div>
          )}

          {addressChangedNotice && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-xs space-y-2"
            >
              <div className="flex items-start gap-2">
                <Info className="w-4 h-4 mt-0.5 shrink-0 text-amber-600" />
                <p className="font-medium leading-snug">
                  {addressChangedNotice.message}
                </p>
              </div>
              {addressChangedNotice.newUsername && (
                <div className="pl-6 flex items-center justify-between gap-2 flex-wrap">
                  <code className="px-2 py-1 rounded bg-white border border-amber-200 font-mono text-[11px] text-amber-950">
                    {addressChangedNotice.newUsername}
                  </code>
                  <button
                    type="button"
                    onClick={() => {
                      setStaffUserId(addressChangedNotice.newUsername || "");
                      setAddressChangedNotice(null);
                    }}
                    className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 underline cursor-pointer"
                  >
                    Use new User ID
                  </button>
                </div>
              )}
            </div>
          )}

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
            {activeTab === "staff" ? (
              <div>
                <label
                  htmlFor="subdomain-staff-userid"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Staff User ID
                </label>
                <div className="relative flex items-center group">
                  <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-emerald-600 pointer-events-none">
                    <Building2 className="w-4 h-4" />
                  </div>
                  <input
                    id="subdomain-staff-userid"
                    type="text"
                    autoComplete="username"
                    required
                    disabled={loading}
                    value={staffUserId}
                    onChange={(e) => {
                      setStaffUserId(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder={`name${expectedDomainSuffix}`}
                    className="w-full h-11 pl-11 pr-3.5 bg-slate-50 hover:bg-white focus:bg-white border border-slate-200 hover:border-slate-300 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-4 focus:ring-emerald-500/10 focus:border-emerald-600 transition-all"
                  />
                </div>
              </div>
            ) : (
              <div>
                <label
                  htmlFor="subdomain-owner-email"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Clinic Owner Email
                </label>
                <div className="relative flex items-center group">
                  <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-emerald-600 pointer-events-none">
                    <Mail className="w-4 h-4" />
                  </div>
                  <input
                    id="subdomain-owner-email"
                    type="email"
                    autoComplete="email"
                    required
                    disabled={loading}
                    value={ownerEmail}
                    onChange={(e) => {
                      setOwnerEmail(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="doctor@example.com"
                    className="w-full h-11 pl-11 pr-3.5 bg-slate-50 hover:bg-white focus:bg-white border border-slate-200 hover:border-slate-300 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-4 focus:ring-emerald-500/10 focus:border-emerald-600 transition-all"
                  />
                </div>
              </div>
            )}

            <div>
              <div className="flex items-center justify-between mb-1">
                <label
                  htmlFor="subdomain-login-password"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Password
                </label>
                {activeTab === "staff" ? (
                  <Link
                    href="/staff/reset-password"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:text-emerald-800"
                  >
                    <KeyRound className="w-3 h-3" />
                    <span>Set up or reset password</span>
                  </Link>
                ) : (
                  <a
                    href={ownerForgotPasswordHref}
                    className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-800"
                  >
                    Forgot password?
                  </a>
                )}
              </div>
              <div className="relative flex items-center group">
                <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-emerald-600 pointer-events-none">
                  <Lock className="w-4 h-4" />
                </div>
                <input
                  id="subdomain-login-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  disabled={loading}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="Enter your password"
                  className="w-full h-11 pl-11 pr-10 bg-slate-50 hover:bg-white focus:bg-white border border-slate-200 hover:border-slate-300 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-4 focus:ring-emerald-500/10 focus:border-emerald-600 transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1 rounded cursor-pointer"
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full h-11 flex items-center justify-center gap-2 px-4 bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white font-semibold text-sm rounded-xl shadow-sm transition-all disabled:opacity-50 cursor-pointer"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {activeTab === "staff"
                  ? "Sign in as Staff"
                  : "Sign in as Clinic Owner"}
              </span>
            </button>
          </form>

          {activeTab === "owner" && (
            <div className="space-y-3 pt-1">
              <div className="relative flex items-center">
                <div className="flex-grow border-t border-slate-200" />
                <span className="shrink mx-3 text-[11px] font-medium text-slate-400 uppercase tracking-wider">
                  Or
                </span>
                <div className="flex-grow border-t border-slate-200" />
              </div>
              <a
                href={googleHandoffHref}
                className="w-full h-11 flex items-center justify-center gap-2 px-4 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 shadow-2xs transition-all"
              >
                <span>Continue with Google</span>
                <ArrowRight className="w-4 h-4 text-slate-400" />
              </a>
            </div>
          )}

          <div className="pt-2 border-t border-slate-100 flex items-center justify-center gap-1.5 text-[11px] text-slate-400">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            <span>Powered by GoSmartClinic</span>
          </div>
        </div>
      </div>
    </div>
  );
}
