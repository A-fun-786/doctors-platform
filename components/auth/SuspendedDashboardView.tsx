"use client";

import React, { useEffect, useState } from "react";
import { AlertTriangle, ExternalLink, Loader2 } from "lucide-react";
import { buildApexDomainUrl, getOptionalCurrentDoctor } from "@/lib/api";
import { BRAND_CONFIG } from "@/config/brand.config";

export interface SuspendedDashboardViewProps {
  clinicName: string;
}

export default function SuspendedDashboardView({
  clinicName,
}: SuspendedDashboardViewProps) {
  const [checking, setChecking] = useState(true);
  const insightsHref = buildApexDomainUrl("/insights");

  useEffect(() => {
    let cancelled = false;
    const inspectSession = async () => {
      const me = await getOptionalCurrentDoctor();
      if (cancelled) return;
      if (me && me.user_type !== "staff") {
        window.location.assign(insightsHref);
        return;
      }
      setChecking(false);
    };
    void inspectSession();
    return () => {
      cancelled = true;
    };
  }, [insightsHref]);

  if (checking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-hospital-surface px-4">
        <div className="flex flex-col items-center gap-3 text-slate-600">
          <Loader2 className="w-7 h-7 animate-spin text-brand-600" />
          <p className="text-sm font-medium">Checking workspace status…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-hospital-surface px-4">
      <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 shadow-sm p-7 text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center mx-auto text-amber-600">
          <AlertTriangle className="w-6 h-6" />
        </div>
        <div className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            {clinicName}
          </p>
          <h1 className="text-xl font-bold text-slate-900">
            Service not available
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            This clinic&apos;s account is currently inactive. Please contact your clinic.
          </p>
        </div>
        <div className="pt-2 border-t border-slate-100">
          <a
            href={insightsHref}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-700 hover:text-brand-800"
          >
            <span>Clinic Owner? Manage account on {BRAND_CONFIG.name}</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>
    </div>
  );
}
