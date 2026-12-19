"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowLeft, Loader2, ShieldCheck } from "lucide-react";
import {
  buildApexDomainUrl,
  getOptionalCurrentDoctor,
  redeemAuthHandoff,
} from "@/lib/api";
import { BRAND_CONFIG } from "@/config/brand.config";

export interface HandoffRedeemViewProps {
  mode: "tenant" | "owner_portal";
  clinicName?: string | null;
  clinicLogoUrl?: string | null;
}

export function extractHashCode(hash: string): string | null {
  if (!hash || !hash.startsWith("#")) return null;
  const params = new URLSearchParams(hash.slice(1));
  const code = (params.get("code") || "").trim();
  return code || null;
}

export default function HandoffRedeemView({
  mode,
  clinicName,
  clinicLogoUrl,
}: HandoffRedeemViewProps) {
  const router = useRouter();
  const [status, setStatus] = useState<"loading" | "error">("loading");
  const handoffPromiseRef = useRef<Promise<string | null> | null>(null);

  const destinationPath = mode === "tenant" ? "/dashboard" : "/portal";
  const displayName =
    mode === "tenant" ? clinicName?.trim() || "your clinic" : BRAND_CONFIG.name;
  const portalHref = buildApexDomainUrl("/portal");

  useEffect(() => {
    let cancelled = false;

    if (!handoffPromiseRef.current) {
      const code = extractHashCode(window.location.hash);
      // Immediately scrub the one-time code from URL fragment / browser history
      window.history.replaceState(
        null,
        "",
        window.location.pathname + window.location.search
      );

      handoffPromiseRef.current = (async () => {
        if (code) {
          try {
            await redeemAuthHandoff(code);
            return destinationPath;
          } catch {
            // Fall through to single /auth/me check in case session already exists on this host
          }
        }

        const existing = await getOptionalCurrentDoctor();
        if (
          existing &&
          ((mode === "tenant" && existing.scope === "tenant") ||
            (mode === "owner_portal" && existing.scope === "owner_portal"))
        ) {
          return destinationPath;
        }

        return null;
      })();
    }

    void handoffPromiseRef.current.then((target) => {
      if (cancelled) return;
      if (target) {
        router.replace(target);
      } else {
        setStatus("error");
      }
    });

    return () => {
      cancelled = true;
    };
  }, [destinationPath, mode, router]);

  if (status === "loading") {
    return (
      <div className="min-h-screen flex items-center justify-center bg-hospital-surface px-4">
        <div className="max-w-sm w-full bg-white rounded-2xl border border-slate-200 shadow-sm p-8 text-center space-y-4">
          {clinicLogoUrl && (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={clinicLogoUrl}
              alt={displayName}
              className="w-12 h-12 rounded-xl object-cover mx-auto border border-slate-200"
            />
          )}
          <Loader2 className="w-7 h-7 animate-spin text-brand-600 mx-auto" />
          <div className="space-y-1">
            <h1 className="text-base font-semibold text-slate-900">
              Signing you into {displayName}…
            </h1>
            <p className="text-xs text-slate-500">
              Verifying your secure session link.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-hospital-surface px-4">
      <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 shadow-sm p-7 space-y-5 text-center">
        <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center mx-auto text-amber-600">
          <AlertCircle className="w-6 h-6" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-lg font-bold text-slate-900">
            Your sign-in link expired or is no longer valid.
          </h1>
          <p className="text-xs text-slate-500 leading-relaxed">
            For your security, workspace sign-in links can only be used once and expire quickly.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
          {mode === "tenant" ? (
            <>
              <a
                href={portalHref}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 h-10 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Return to Portal</span>
              </a>
              <Link
                href="/login?tab=owner"
                className="w-full sm:w-auto inline-flex items-center justify-center px-4 h-10 rounded-xl bg-brand-600 hover:bg-brand-700 text-xs font-semibold text-white"
              >
                Log in here
              </Link>
            </>
          ) : (
            <Link
              href="/login"
              className="w-full sm:w-auto inline-flex items-center justify-center px-4 h-10 rounded-xl bg-brand-600 hover:bg-brand-700 text-xs font-semibold text-white"
            >
              Log in to {BRAND_CONFIG.name}
            </Link>
          )}
        </div>

        <div className="pt-2 border-t border-slate-100 flex items-center justify-center gap-1.5 text-[11px] text-slate-400">
          <ShieldCheck className="w-3.5 h-3.5 text-brand-600" />
          <span>{BRAND_CONFIG.poweredBy}</span>
        </div>
      </div>
    </div>
  );
}
