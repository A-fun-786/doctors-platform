"use client";

import React, { useEffect, useState } from "react";
import {
  Building2,
  Calendar,
  Globe,
  KeyRound,
  MapPin,
  Phone,
} from "lucide-react";
import Badge from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";

const UNLOCK_FEATURES = [
  {
    id: "dashboard",
    title: "Clinical Dashboard & Calendar",
    description: "Manage doctor schedules, appointments, and daily visits.",
    icon: Calendar,
    iconBgClass: "bg-brand-50 text-brand-700",
  },
  {
    id: "staff-portal",
    title: "Dedicated Staff Sign-In Portal",
    description:
      "Issue clinic-scoped User IDs for receptionists and staff doctors.",
    icon: KeyRound,
    iconBgClass: "bg-brand-50 text-brand-700",
  },
  {
    id: "public-site",
    title: "Public Clinic Website (Coming Soon)",
    description:
      "Public patient-facing clinic websites are not enabled yet—your internal workspace is ready immediately.",
    icon: Globe,
    iconBgClass: "bg-slate-100 text-slate-500",
  },
] as const;

export interface PortalSetupPreviewCardProps {
  clinicName: string;
  location: string;
  clinicPhone: string;
  normalizedSlug: string;
  baseDomain: string;
  logoUrl?: string | null;
  profileReady: boolean;
  subdomainReady: boolean;
}

export default function PortalSetupPreviewCard({
  clinicName,
  location,
  clinicPhone,
  normalizedSlug,
  baseDomain,
  logoUrl,
  profileReady,
  subdomainReady,
}: PortalSetupPreviewCardProps) {
  const [logoImgError, setLogoImgError] = useState(false);

  useEffect(() => {
    setLogoImgError(false);
  }, [logoUrl]);

  const setupSteps = [
    { step: 1, label: "Clinic Profile & Contact", ready: profileReady },
    { step: 2, label: "Reserve Workspace Subdomain", ready: subdomainReady },
    { step: 3, label: "Activate Clinic Workspace", ready: false },
  ];

  return (
    <Card className="min-w-0 rounded-2xl border-hospital-border bg-hospital-card p-5 shadow-2xs space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-brand-700">
            Live Clinic Preview
          </p>
          <h2 className="text-base font-bold text-hospital-textMain">
            Workspace Identity
          </h2>
        </div>
        <Badge
          variant="warning"
          className="rounded-full px-2.5 py-1 gap-1.5 font-semibold shrink-0"
        >
          <span
            className="w-1.5 h-1.5 rounded-full bg-amber-500"
            aria-hidden="true"
          />
          <span>Setup Pending</span>
        </Badge>
      </div>

      <div className="rounded-xl border border-hospital-border bg-slate-50/40 p-3.5 space-y-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-xl bg-brand-600 text-white flex items-center justify-center shrink-0 overflow-hidden shadow-2xs">
            {logoUrl && !logoImgError ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={logoUrl}
                alt={clinicName.trim() || "Clinic logo"}
                onError={() => setLogoImgError(true)}
                className="w-full h-full object-contain bg-white p-0.5"
              />
            ) : (
              <Building2 className="w-5 h-5" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-hospital-textMain truncate">
              {clinicName.trim() || "Your Clinic Name"}
            </p>
            <p className="text-xs font-mono text-brand-700 truncate">
              {normalizedSlug}.{baseDomain}
            </p>
          </div>
        </div>

        <div className="border-t border-hospital-border/70 pt-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 text-xs text-hospital-textMuted">
          <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
            <MapPin
              className="w-3.5 h-3.5 shrink-0 text-hospital-textSubtle"
              aria-hidden="true"
            />
            <span className="truncate">
              {location.trim() || "City / Location"}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5 shrink-0">
            <Phone
              className="w-3.5 h-3.5 shrink-0 text-hospital-textSubtle"
              aria-hidden="true"
            />
            <span>{clinicPhone.trim() || "Contact Number"}</span>
          </span>
        </div>
      </div>

      <div className="space-y-2.5">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-hospital-textMuted">
          Remaining Setup Steps
        </p>
        <div className="space-y-2">
          {setupSteps.map((item) => (
            <div
              key={item.step}
              className="rounded-xl border border-hospital-border bg-white px-3 py-2.5 flex items-center justify-between gap-2"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-6 h-6 rounded-full bg-brand-50 text-brand-700 text-xs font-bold inline-flex items-center justify-center shrink-0">
                  {item.step}
                </span>
                <span className="text-xs font-semibold text-hospital-textMain truncate">
                  {item.label}
                </span>
              </div>
              <Badge
                variant={item.ready ? "default" : "warning"}
                className="rounded-md font-semibold shrink-0"
              >
                {item.ready ? "Ready" : "Pending"}
              </Badge>
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-3">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-hospital-textMuted">
          What You Unlock Next
        </p>
        <ul className="space-y-3 text-xs">
          {UNLOCK_FEATURES.map((feature) => {
            const Icon = feature.icon;
            return (
              <li key={feature.id} className="flex items-start gap-2.5">
                <span
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${feature.iconBgClass}`}
                >
                  <Icon className="w-4 h-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="font-semibold text-hospital-textMain">
                    {feature.title}
                  </p>
                  <p className="text-hospital-textMuted">
                    {feature.description}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </Card>
  );
}
