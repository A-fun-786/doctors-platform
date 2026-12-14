"use client";

import React from "react";
import {
  Activity,
  ArrowRight,
  BarChart3,
  Building2,
  Calendar,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Globe,
  KeyRound,
  Loader2,
  MapPin,
  Phone,
  ShieldCheck,
  TrendingUp,
  Users,
} from "lucide-react";
import Badge from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import type { OwnerPortalResponse } from "@/lib/api";
import {
  SERVICE_MODULES,
  type PortalComputedMetrics,
} from "./portalConfig";

export interface PortalOverviewTabProps {
  portal: OwnerPortalResponse;
  metrics: PortalComputedMetrics;
  copiedUrl: boolean;
  launchingDashboard: boolean;
  onCopyUrl: (urlText: string) => void;
  onOpenClinicDashboard: () => void;
  onNavigateSetup: () => void;
  onNavigateAccount: () => void;
}

export default function PortalOverviewTab({
  portal,
  metrics,
  copiedUrl,
  launchingDashboard,
  onCopyUrl,
  onOpenClinicDashboard,
  onNavigateSetup,
  onNavigateAccount,
}: PortalOverviewTabProps) {
  const {
    workspaceDomain,
    staffLoginUrl,
    total30dBreakdown,
    bookedPct,
    completedPct,
    cancelledPct,
    clampedUtilisation,
    enabledModulesCount,
  } = metrics;

  const kpiCards = [
    {
      label: "Appointments Today",
      value: portal.kpis.appointments_today,
      sublabel: "Active visits scheduled today",
      icon: Calendar,
    },
    {
      label: "Last 7 Days",
      value: portal.kpis.appointments_7d,
      sublabel: "Rolling weekly visit volume",
      icon: Activity,
    },
    {
      label: "Last 30 Days",
      value: portal.kpis.appointments_30d,
      sublabel: "Monthly active consultations",
      icon: BarChart3,
    },
    {
      label: "Completion Rate",
      value: `${portal.kpis.completion_rate_30d.toFixed(1)}%`,
      sublabel: "Completed vs booked (30d)",
      icon: TrendingUp,
    },
  ] as const;

  const outcomeTiles = [
    {
      label: "Booked",
      value: portal.kpis.booked_30d,
      containerClass: "bg-slate-50 border border-slate-100",
      labelClass: "text-hospital-textMuted",
      valueClass: "text-hospital-textMain",
    },
    {
      label: "Completed",
      value: portal.kpis.completed_30d,
      containerClass: "bg-brand-50 border border-brand-100",
      labelClass: "text-brand-700",
      valueClass: "text-brand-800",
    },
    {
      label: "Cancelled",
      value: portal.kpis.cancelled_30d,
      containerClass: "bg-rose-50 border border-rose-100",
      labelClass: "text-rose-700",
      valueClass: "text-rose-800",
    },
  ] as const;

  const teamTiles = [
    {
      label: "Active Staff",
      value: portal.kpis.active_staff_count,
      containerClass: "bg-slate-50 border border-slate-100",
      labelClass: "text-hospital-textMuted",
      valueClass: "text-hospital-textMain",
    },
    {
      label: "Staff Doctors",
      value: portal.kpis.active_doctors_count,
      containerClass: "bg-slate-50 border border-slate-100",
      labelClass: "text-hospital-textMuted",
      valueClass: "text-hospital-textMain",
    },
    {
      label: "Utilisation",
      value: `${portal.kpis.staff_utilisation_30d.toFixed(0)}%`,
      containerClass: "bg-brand-50 border border-brand-100",
      labelClass: "text-brand-700",
      valueClass: "text-brand-800",
    },
  ] as const;

  return (
    <div className="space-y-6">
      {portal.status === "pending" ? (
        <Card className="border-hospital-border bg-hospital-card p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-hospital-textMain">
              Finish Clinic Setup to Activate Your Workspace
            </h2>
            <p className="text-xs sm:text-sm text-hospital-textMuted">
              Claim your workspace subdomain in Clinic Setup to unlock your clinical dashboard and staff sign-in portal.
            </p>
          </div>
          <button
            type="button"
            onClick={onNavigateSetup}
            className="inline-flex items-center justify-center gap-1.5 px-5 h-10 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs sm:text-sm font-semibold shrink-0 transition-colors cursor-pointer"
          >
            <span>Complete Clinic Setup</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </Card>
      ) : (
        <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-brand-800 via-brand-700 to-brand-900 p-6 sm:p-8 text-white shadow-sm">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-12 -bottom-16 w-72 h-72 rounded-full bg-white/10 blur-2xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute right-24 -top-16 w-48 h-48 rounded-full bg-brand-400/20 blur-2xl"
          />

          <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="space-y-3 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/15 backdrop-blur-md border border-white/20 text-[11px] font-semibold text-white">
                  <ShieldCheck className="w-3.5 h-3.5 text-brand-200" />
                  <span>Private Workspace Active</span>
                </span>
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-brand-950/35 border border-white/15 text-[11px] font-medium text-brand-100">
                  <Clock className="w-3 h-3 text-brand-200" />
                  <span>Public Website: Coming Soon</span>
                </span>
              </div>

              <div className="flex items-start sm:items-center gap-3.5">
                <div className="w-12 h-12 rounded-2xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0 overflow-hidden">
                  {portal.clinic.clinic_logo_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={portal.clinic.clinic_logo_url}
                      alt={portal.clinic.clinic_name || "Clinic logo"}
                      className="w-full h-full object-contain bg-white p-1"
                    />
                  ) : (
                    <Building2 className="w-6 h-6 text-white" />
                  )}
                </div>
                <div className="min-w-0">
                  <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight truncate">
                    {portal.clinic.clinic_name || "Your Clinic Workspace"}
                  </h1>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-brand-100 mt-1">
                    {workspaceDomain && (
                      <span className="inline-flex items-center gap-1 font-mono text-white/95">
                        <Globe className="w-3.5 h-3.5 text-brand-200 shrink-0" />
                        <span>{workspaceDomain}</span>
                      </span>
                    )}
                    {portal.clinic.location && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 text-brand-200 shrink-0" />
                        <span>{portal.clinic.location}</span>
                      </span>
                    )}
                    {portal.clinic.clinic_phone && (
                      <span className="inline-flex items-center gap-1">
                        <Phone className="w-3.5 h-3.5 text-brand-200 shrink-0" />
                        <span>{portal.clinic.clinic_phone}</span>
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row lg:flex-col xl:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
              {staffLoginUrl && (
                <button
                  type="button"
                  onClick={() => onCopyUrl(staffLoginUrl)}
                  className="inline-flex items-center justify-center gap-1.5 px-4 h-10 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  {copiedUrl ? (
                    <Check className="w-3.5 h-3.5 text-brand-200" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-brand-100" />
                  )}
                  <span>
                    {copiedUrl ? "Staff Login Copied" : "Copy Staff Login URL"}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={onOpenClinicDashboard}
                disabled={portal.status !== "active" || launchingDashboard}
                className="inline-flex items-center justify-center gap-2 px-5 h-10 rounded-xl bg-white text-brand-900 hover:bg-brand-50 text-xs sm:text-sm font-bold shadow-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {launchingDashboard ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ExternalLink className="w-4 h-4" />
                )}
                <span>Open clinic dashboard</span>
              </button>
            </div>
          </div>
        </section>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {kpiCards.map((item) => {
          const Icon = item.icon;
          return (
            <Card
              key={item.label}
              className="border-hospital-border bg-hospital-card p-5 shadow-2xs hover:shadow-sm transition-shadow space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-hospital-textMuted">
                  {item.label}
                </span>
                <div className="w-9 h-9 rounded-xl bg-brand-50 border border-brand-100 flex items-center justify-center shrink-0">
                  <Icon className="w-4 h-4 text-brand-700" />
                </div>
              </div>
              <div>
                <p className="text-2xl sm:text-3xl font-extrabold text-hospital-textMain tabular-nums">
                  {item.value}
                </p>
                <p className="text-[11px] text-hospital-textSubtle mt-1">
                  {item.sublabel}
                </p>
              </div>
            </Card>
          );
        })}
      </div>

      {/* Booked vs Completed + Staff Utilisation */}
      <div className="grid md:grid-cols-2 gap-4">
        <Card className="border-hospital-border bg-hospital-card p-5 sm:p-6 shadow-2xs space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-hospital-textMain">
                30-Day Appointment Breakdown
              </h2>
              <p className="text-xs text-hospital-textSubtle mt-0.5">
                Visit outcomes across the past 30 days
              </p>
            </div>
            <span className="text-xs font-semibold text-hospital-textMuted tabular-nums bg-slate-100 px-2.5 py-1 rounded-lg">
              {total30dBreakdown} total
            </span>
          </div>

          <div className="space-y-1.5">
            <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
              {total30dBreakdown > 0 ? (
                <>
                  <div
                    style={{ width: `${completedPct}%` }}
                    className="bg-brand-600 h-full transition-all"
                    title={`Completed: ${portal.kpis.completed_30d}`}
                  />
                  <div
                    style={{ width: `${bookedPct}%` }}
                    className="bg-slate-400 h-full transition-all"
                    title={`Booked: ${portal.kpis.booked_30d}`}
                  />
                  <div
                    style={{ width: `${cancelledPct}%` }}
                    className="bg-rose-400 h-full transition-all"
                    title={`Cancelled: ${portal.kpis.cancelled_30d}`}
                  />
                </>
              ) : (
                <div className="w-full h-full bg-slate-200" />
              )}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 text-center">
            {outcomeTiles.map((tile) => (
              <div
                key={tile.label}
                className={`p-3.5 rounded-xl ${tile.containerClass}`}
              >
                <p className={`text-xs font-medium ${tile.labelClass}`}>
                  {tile.label}
                </p>
                <p className={`text-xl font-bold mt-1 tabular-nums ${tile.valueClass}`}>
                  {tile.value}
                </p>
              </div>
            ))}
          </div>
        </Card>

        <Card className="border-hospital-border bg-hospital-card p-5 sm:p-6 shadow-2xs space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-hospital-textMain">
                Team &amp; Practitioner Utilisation
              </h2>
              <p className="text-xs text-hospital-textSubtle mt-0.5">
                Active team roster and 30-day slot capacity usage
              </p>
            </div>
            <div className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
              <Users className="w-4 h-4 text-hospital-textMuted" />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="h-2.5 w-full rounded-full bg-brand-100 overflow-hidden">
              <div
                style={{ width: `${clampedUtilisation}%` }}
                className="h-full rounded-full bg-brand-600 transition-all"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 text-center">
            {teamTiles.map((tile) => (
              <div
                key={tile.label}
                className={`p-3.5 rounded-xl ${tile.containerClass}`}
              >
                <p className={`text-xs font-medium ${tile.labelClass}`}>
                  {tile.label}
                </p>
                <p className={`text-xl font-bold mt-1 tabular-nums ${tile.valueClass}`}>
                  {tile.value}
                </p>
              </div>
            ))}
          </div>
        </Card>
      </div>

      {/* Operational Summary Footer (Staff Access + Enabled Modules) */}
      {portal.status !== "pending" && (
        <div className="grid md:grid-cols-2 gap-4">
          <Card className="border-hospital-border bg-hospital-card p-5 shadow-2xs flex flex-col justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-brand-700 shrink-0" />
                <h3 className="text-sm font-bold text-hospital-textMain">
                  Staff Sign-In Portal
                </h3>
              </div>
              <p className="text-xs text-hospital-textMuted">
                Share this private login address with receptionists and staff doctors.
              </p>
            </div>
            {staffLoginUrl && (
              <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-hospital-border">
                <span className="text-xs font-mono text-hospital-textMain truncate">
                  {staffLoginUrl}
                </span>
                <button
                  type="button"
                  onClick={() => onCopyUrl(staffLoginUrl)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-hospital-border text-xs font-semibold text-hospital-textMain shrink-0 transition-colors cursor-pointer"
                >
                  {copiedUrl ? (
                    <Check className="w-3.5 h-3.5 text-brand-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-hospital-textSubtle" />
                  )}
                  <span>{copiedUrl ? "Copied" : "Copy"}</span>
                </button>
              </div>
            )}
          </Card>

          <Card className="border-hospital-border bg-hospital-card p-5 shadow-2xs flex flex-col justify-between gap-4">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-hospital-textMain">
                  Active Clinic Modules ({enabledModulesCount}/{SERVICE_MODULES.length})
                </h3>
                <p className="text-xs text-hospital-textMuted">
                  Internal capabilities enabled for your clinic dashboard.
                </p>
              </div>
              <button
                type="button"
                onClick={onNavigateAccount}
                className="text-xs font-semibold text-brand-700 hover:text-brand-800 inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <span>Configure</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {SERVICE_MODULES.map((mod) => {
                const active = portal.services[mod.key];
                return (
                  <Badge
                    key={mod.key}
                    variant={active ? "default" : "outline"}
                    className="rounded-full px-2.5 py-1 font-medium"
                  >
                    {mod.label}
                  </Badge>
                );
              })}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
