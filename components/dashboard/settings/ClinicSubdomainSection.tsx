"use client";

import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  RefreshCw,
} from "lucide-react";
import {
  buildClinicSubdomainUrl,
  checkTenantSlugAvailability,
  getClientTenantBaseDomain,
  renameTenantSlug,
  type SlugAvailabilityResponse,
  type SlugRenameResponse,
} from "@/lib/api";
import { normalizeSlugValue, sanitizeSlugInput } from "@/lib/slugUtils";

export interface ClinicSubdomainSectionProps {
  currentSlug: string;
  isStaff: boolean;
  onSuccess?: (msg: string) => void;
  onError?: (msg: string) => void;
}

export default function ClinicSubdomainSection({
  currentSlug,
  isStaff,
  onSuccess,
  onError,
}: ClinicSubdomainSectionProps) {
  const baseDomain = getClientTenantBaseDomain();
  const [activeSlug, setActiveSlug] = useState(currentSlug);
  const [candidateSlug, setCandidateSlug] = useState(currentSlug);
  const [checking, setChecking] = useState(false);
  const [availability, setAvailability] = useState<SlugAvailabilityResponse | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameResult, setRenameResult] = useState<SlugRenameResponse | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);

  useEffect(() => {
    if (currentSlug && currentSlug !== activeSlug && !renameResult) {
      setActiveSlug(currentSlug);
      setCandidateSlug(currentSlug);
    }
  }, [currentSlug, activeSlug, renameResult]);

  const trimmedCandidate = normalizeSlugValue(candidateSlug);
  const isDifferent = Boolean(trimmedCandidate && trimmedCandidate !== activeSlug);

  useEffect(() => {
    if (isStaff || !isDifferent || trimmedCandidate.length < 3) {
      setAvailability(null);
      return;
    }

    let cancelled = false;
    setChecking(true);
    const timer = setTimeout(async () => {
      try {
        const res = await checkTenantSlugAvailability(trimmedCandidate);
        if (!cancelled) {
          setAvailability(res);
        }
      } catch {
        if (!cancelled) {
          setAvailability(null);
        }
      } finally {
        if (!cancelled) {
          setChecking(false);
        }
      }
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isStaff, isDifferent, trimmedCandidate]);

  if (isStaff) {
    return null;
  }

  const currentUrl = buildClinicSubdomainUrl(activeSlug, "/");

  const copyValue = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      // Clipboard unsupported
    }
  };

  const handleConfirmRename = async () => {
    if (!trimmedCandidate || !availability?.available) return;
    setRenaming(true);
    onError?.("");
    try {
      const res = await renameTenantSlug(trimmedCandidate);
      setRenameResult(res);
      setActiveSlug(res.new_slug);
      setCandidateSlug(res.new_slug);
      setConfirmOpen(false);
      setAvailability(null);
      onSuccess?.(
        `Clinic address updated to ${res.new_slug}.${baseDomain}. Redirect active for 90 days.`
      );
    } catch (err: unknown) {
      onError?.(
        err instanceof Error ? err.message : "Failed to update clinic address."
      );
    } finally {
      setRenaming(false);
    }
  };

  const subdomainHost = activeSlug ? `${activeSlug}.${baseDomain}` : baseDomain;

  return (
    <section
      id="acc-card-subdomain"
      aria-labelledby="acc-btn-subdomain"
      data-testid="clinic-subdomain-section"
      className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden"
    >
      <button
        id="acc-btn-subdomain"
        type="button"
        aria-expanded={isExpanded}
        aria-controls="acc-body-subdomain"
        onClick={() => setIsExpanded((prev) => !prev)}
        className="w-full p-4 sm:p-5 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 transition-colors cursor-pointer"
      >
        <span className="flex items-center gap-3 min-w-0">
          <span
            className="w-1 h-5 rounded-full bg-brand-700 shrink-0"
            aria-hidden="true"
          />
          <span className="flex flex-col min-w-0">
            <span className="text-base font-bold text-slate-900">
              Clinic Address &amp; Subdomain
            </span>
            <span className="font-mono text-xs text-slate-600 truncate">
              {subdomainHost}
            </span>
          </span>
        </span>

        <ChevronDown
          className={`w-5 h-5 text-slate-400 shrink-0 transition-transform duration-150 ${
            isExpanded ? "rotate-180" : ""
          }`}
          aria-hidden="true"
        />
      </button>

      <div
        id="acc-body-subdomain"
        hidden={!isExpanded}
        className={`${
          isExpanded ? "block" : "hidden"
        } border-t border-slate-200 p-4 sm:p-6 space-y-4`}
      >
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <p className="text-xs text-slate-600">
              Changing your clinic subdomain automatically updates all staff login IDs and keeps a 90-day redirect from the old address.
            </p>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <a
                href={currentUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 h-9 rounded-xl bg-brand-50 border border-brand-200 font-mono text-xs font-semibold text-brand-800 hover:bg-brand-100 transition-colors"
              >
                <Globe className="w-3.5 h-3.5 text-brand-700 shrink-0" />
                <span>{subdomainHost}</span>
                <ExternalLink className="w-3 h-3 text-brand-700 shrink-0" />
              </a>
              <button
                type="button"
                onClick={() => void copyValue(currentUrl, "current-url")}
                className="inline-flex items-center gap-1.5 px-3 h-9 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 shadow-2xs transition-colors cursor-pointer"
              >
                {copiedKey === "current-url" ? (
                  <Check className="w-3.5 h-3.5 text-brand-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-slate-500" />
                )}
                <span>{copiedKey === "current-url" ? "Copied" : "Copy URL"}</span>
              </button>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <div className="flex-1 min-w-0 flex items-center gap-2">
              <input
                type="text"
                aria-label="New clinic subdomain slug"
                value={candidateSlug}
                onChange={(e) => {
                  setCandidateSlug(sanitizeSlugInput(e.target.value));
                  setRenameResult(null);
                }}
                placeholder={activeSlug}
                className="w-full min-w-0 min-h-[44px] sm:min-h-0 sm:h-10 px-3.5 bg-white border border-slate-200 rounded-xl text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600"
              />
              <span className="text-xs font-mono text-slate-600 bg-slate-50 border border-slate-200 px-3 min-h-[44px] sm:min-h-0 sm:h-10 inline-flex items-center rounded-xl shrink-0">
                .{baseDomain}
              </span>
            </div>
            <button
              type="button"
              disabled={!isDifferent || checking || !availability?.available}
              onClick={() => setConfirmOpen(true)}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-0 sm:h-10 px-4 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shrink-0 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Change Address</span>
            </button>
          </div>

      {/* Live Availability Feedback */}
      {isDifferent && (
        <div className="text-xs min-h-[20px]">
          {checking && (
            <span className="inline-flex items-center gap-1.5 text-slate-500">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Checking availability…</span>
            </span>
          )}
          {!checking && availability && availability.available && (
            <span className="inline-flex items-center gap-1.5 text-brand-700 font-semibold">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>
                {availability.normalized_slug}.{baseDomain} is available
              </span>
            </span>
          )}
          {!checking && availability && !availability.available && (
            <div className="space-y-1.5">
              <p className="inline-flex items-center gap-1.5 text-rose-600 font-medium">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{availability.reason || "This subdomain is unavailable."}</span>
              </p>
              {availability.suggestions.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-slate-500">Suggestions:</span>
                  {availability.suggestions.map((sug) => (
                    <button
                      key={sug}
                      type="button"
                      onClick={() => setCandidateSlug(sug)}
                      className="px-2 py-0.5 rounded-md bg-brand-50 hover:bg-brand-100 border border-brand-200 text-brand-800 font-mono text-[11px] font-semibold cursor-pointer"
                    >
                      {sug}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Post-Rename Summary Card */}
      {renameResult && (
        <div
          data-testid="slug-rename-summary"
          className="p-4 rounded-xl bg-brand-50 border border-brand-200 space-y-3"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-brand-950">
                Clinic moved to {renameResult.new_slug}.{baseDomain}
              </p>
              <p className="text-[11px] text-brand-800 mt-0.5">
                {renameResult.staff_instructions}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void copyValue(renameResult.new_url, "new-url")}
                className="px-3 h-9 rounded-lg bg-white border border-brand-300 text-xs font-semibold text-brand-800 inline-flex items-center gap-1 cursor-pointer"
              >
                {copiedKey === "new-url" ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedKey === "new-url" ? "Copied URL" : "Copy New URL"}</span>
              </button>
              <a
                href={`${renameResult.new_url}/login`}
                className="px-3 h-9 rounded-lg bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold inline-flex items-center gap-1"
              >
                <span>Open New Address</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>

          {renameResult.staff_rewrites.length > 0 && (
            <div className="bg-white rounded-lg border border-brand-200 p-3 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-700">
                  Updated Staff User IDs ({renameResult.staff_rewrites.length})
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void copyValue(
                      renameResult.staff_rewrites
                        .map((s) => `${s.full_name}: ${s.new_username || ""}`)
                        .join("\n"),
                      "staff-ids"
                    )
                  }
                  className="text-[11px] font-semibold text-brand-700 hover:underline cursor-pointer"
                >
                  {copiedKey === "staff-ids" ? "Copied all IDs" : "Copy all IDs"}
                </button>
              </div>
              <ul className="space-y-1 text-[11px] font-mono text-slate-700">
                {renameResult.staff_rewrites.map((item) => (
                  <li key={item.staff_id} className="flex items-center justify-between gap-2">
                    <span className="font-sans font-medium text-slate-800">
                      {item.full_name}
                    </span>
                    <span className="text-brand-800 font-semibold">
                      {item.new_username}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* Confirmation Modal */}
      {confirmOpen && availability && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="rename-modal-title"
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center px-4"
        >
          <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 shadow-xl p-6 space-y-4">
            <div className="space-y-1">
              <h3 id="rename-modal-title" className="text-base font-bold text-slate-900">
                Confirm Clinic Address Change
              </h3>
              <p className="text-xs text-slate-600">
                {activeSlug}.{baseDomain} → {availability.normalized_slug}.{baseDomain}
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold">
                    This will change the User IDs of {availability.affected_staff_count} staff{" "}
                    {availability.affected_staff_count === 1 ? "member" : "members"}.
                  </p>
                  <p className="text-amber-900">
                    Active staff sessions and pending reset codes will be signed out so staff log in cleanly with their updated User IDs.
                  </p>
                </div>
              </div>
              {availability.has_android_build && (
                <p className="pl-6 font-medium text-amber-900 border-t border-amber-200/80 pt-2">
                  Android APK notice: Existing Android app builds will keep working during the 90-day redirect window; rebuild your APK for permanent use.
                </p>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={renaming}
                onClick={() => setConfirmOpen(false)}
                className="px-4 h-10 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={renaming}
                onClick={() => void handleConfirmRename()}
                className="px-4 h-10 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {renaming && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Confirm &amp; Update Address</span>
              </button>
            </div>
          </div>
        </div>
      )}
      </div>
    </section>
  );
}
