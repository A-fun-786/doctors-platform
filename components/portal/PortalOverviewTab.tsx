"use client";

import React, { useState } from "react";
import {
  Activity,
  ArrowRight,
  BarChart3,
  Building2,
  Calendar,
  Check,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  MapPin,
  Phone,
  TrendingUp,
} from "lucide-react";
import Badge from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import SegmentedTabs from "@/components/ui/SegmentedTabs";
import SummarySection, {
  type SummarySectionItem,
} from "@/components/ui/SummarySection";
import type { OwnerPortalResponse } from "@/lib/api";
import PortalAnalyticsRow from "./PortalAnalyticsRow";
import {
  computeServiceBenefitMetric,
  PORTAL_PERIOD_OPTIONS,
  SERVICE_MODULES,
  type PortalComputedMetrics,
  type PortalPeriod,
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

const PILL_ACTION_CLASS =
  "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-brand-200 bg-brand-50 hover:bg-brand-100 text-brand-700 text-[11px] font-semibold transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:opacity-50 disabled:cursor-not-allowed";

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
  const [period, setPeriod] = useState<PortalPeriod>("week");

  const {
    workspaceDomain,
    staffLoginUrl,
    clampedUtilisation,
    clampedCompletion,
    doctorSharePct,
    enabledModulesCount,
  } = metrics;

  const summaryItems: SummarySectionItem[] = [
    {
      id: "appointments-today",
      label: "Appointments Today",
      value: portal.kpis.appointments_today,
      subtitle: "Active today",
      subtitleClass: "text-brand-700",
      icon: <Calendar className="w-4 h-4" />,
    },
    {
      id: "appointments-7d",
      label: "Last 7 Days",
      value: portal.kpis.appointments_7d,
      subtitle: "Weekly visits",
      subtitleClass: "text-brand-700",
      icon: <Activity className="w-4 h-4" />,
    },
    {
      id: "appointments-30d",
      label: "Last 30 Days",
      value: portal.kpis.appointments_30d,
      subtitle: `${portal.kpis.completed_30d} completed`,
      icon: <BarChart3 className="w-4 h-4" />,
    },
    {
      id: "completion-rate",
      label: "Completion Rate",
      value: `${portal.kpis.completion_rate_30d.toFixed(1)}%`,
      subtitle: `${enabledModulesCount}/${SERVICE_MODULES.length} modules`,
      subtitleClass: "text-brand-700",
      icon: <TrendingUp className="w-4 h-4" />,
    },
  ];

  const utilisationRows = [
    {
      id: "slot-utilisation",
      label: "Practitioner Slot Utilisation",
      meta: `${clampedUtilisation.toFixed(0)}% capacity`,
      pct: Math.round(clampedUtilisation),
      barClass: "bg-brand-600",
    },
    {
      id: "visit-completion",
      label: "30-Day Visit Completion",
      meta: `${portal.kpis.completed_30d} / ${portal.kpis.booked_30d + portal.kpis.completed_30d} (${clampedCompletion.toFixed(1)}%)`,
      pct: Math.round(clampedCompletion),
      barClass: "bg-brand-500",
    },
    {
      id: "doctor-coverage",
      label: "Active Doctor Roster",
      meta: `${portal.kpis.active_doctors_count} of ${portal.kpis.active_staff_count} staff (${doctorSharePct}%)`,
      pct: doctorSharePct,
      barClass: "bg-brand-500",
    },
  ] as const;

  const statusBadgeVariant =
    portal.status === "active"
      ? "default"
      : portal.status === "suspended"
        ? "warning"
        : "outline";
  const statusBadgeText =
    portal.status === "active"
      ? "Workspace Active"
      : portal.status === "suspended"
        ? "Suspended"
        : "Setup Pending";

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Compact Workspace Context & Timeframe Bar (replaces large hero banner) */}
      <Card className="rounded-xl border-hospital-border bg-hospital-card px-4 py-3 shadow-2xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-brand-50 border border-brand-100 text-brand-700 flex items-center justify-center shrink-0 overflow-hidden">
            {portal.clinic.clinic_logo_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={portal.clinic.clinic_logo_url}
                alt={portal.clinic.clinic_name || "Clinic logo"}
                className="w-full h-full object-contain bg-white p-0.5"
              />
            ) : (
              <Building2 className="w-4 h-4" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-sm sm:text-base font-bold text-hospital-textMain truncate">
                {portal.clinic.clinic_name || "Your Clinic Workspace"}
              </h1>
              <Badge
                variant={statusBadgeVariant}
                className="rounded-full font-semibold shrink-0"
              >
                {statusBadgeText}
              </Badge>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-hospital-textMuted mt-0.5">
              {workspaceDomain && (
                <span className="inline-flex items-center gap-1 font-mono text-hospital-textMain">
                  <Globe className="w-3 h-3 text-brand-600 shrink-0" />
                  <span>{workspaceDomain}</span>
                </span>
              )}
              {portal.clinic.location && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3 h-3 text-hospital-textSubtle shrink-0" />
                  <span>{portal.clinic.location}</span>
                </span>
              )}
              {portal.clinic.clinic_phone && (
                <span className="inline-flex items-center gap-1">
                  <Phone className="w-3 h-3 text-hospital-textSubtle shrink-0" />
                  <span>{portal.clinic.clinic_phone}</span>
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {portal.status === "pending" && (
            <button
              type="button"
              onClick={onNavigateSetup}
              className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold shadow-2xs transition-colors cursor-pointer"
            >
              <span>Complete Clinic Setup</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
          {staffLoginUrl && (
            <button
              type="button"
              onClick={() => onCopyUrl(staffLoginUrl)}
              className="inline-flex items-center gap-1.5 px-3 h-9 rounded-xl border border-hospital-border bg-hospital-surface hover:bg-brand-50 text-xs font-semibold text-hospital-textMain hover:text-brand-700 transition-colors cursor-pointer"
            >
              {copiedUrl ? (
                <Check className="w-3.5 h-3.5 text-brand-600" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-brand-600" />
              )}
              <span>{copiedUrl ? "Copied URL" : "Copy Staff URL"}</span>
            </button>
          )}
          <SegmentedTabs
            options={PORTAL_PERIOD_OPTIONS}
            value={period}
            onChange={setPeriod}
            ariaLabel="Portal timeframe filter"
            fullWidthOnMobile={false}
          />
        </div>
      </Card>

      {/* Collapsible 4-KPI Summary Section (matches Clinic Dashboard Overview KPI strip) */}
      <SummarySection
        title="Portal Summary"
        ariaLabel="Portal Summary"
        metricsAriaLabel="Portal summary metrics"
        items={summaryItems}
      />

      {/* Analytics Row: Area Line Chart + 2 Donut Charts */}
      <PortalAnalyticsRow portal={portal} metrics={metrics} period={period} />

      {/* 2-Column Operations & Service Benefits Row (matches OverviewOperationsRow) */}
      <section
        aria-label="Team Utilisation and Service Benefits"
        className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-stretch"
      >
        <Card className="rounded-xl border-hospital-border bg-hospital-card p-4 shadow-2xs flex flex-col gap-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-hospital-textMain">
                Team &amp; Practitioner Utilisation
              </h2>
              <p className="text-[11px] text-hospital-textMuted mt-0.5">
                {portal.kpis.active_staff_count} active staff •{" "}
                {portal.kpis.active_doctors_count}{" "}
                {portal.kpis.active_doctors_count === 1 ? "doctor" : "doctors"} •{" "}
                {clampedUtilisation.toFixed(0)}% 30-day slot capacity
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenClinicDashboard}
              disabled={portal.status !== "active" || launchingDashboard}
              className={PILL_ACTION_CLASS}
            >
              {launchingDashboard ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>Open Dashboard</span>
            </button>
          </div>

          <div className="space-y-3">
            {utilisationRows.map((row) => (
              <div key={row.id} className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-medium text-hospital-textMain truncate">
                    {row.label}
                  </span>
                  <span className="font-mono text-hospital-textMuted tabular-nums shrink-0">
                    {row.meta}
                  </span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${row.barClass} transition-all duration-300`}
                    style={{ width: `${row.pct}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="mt-auto pt-3 border-t border-hospital-border flex items-center justify-between gap-2 text-[11px]">
            <span className="font-mono text-hospital-textMuted truncate">
              {staffLoginUrl || "Activate setup to unlock staff login"}
            </span>
            {staffLoginUrl && (
              <button
                type="button"
                onClick={() => onCopyUrl(staffLoginUrl)}
                className="inline-flex items-center gap-1 font-semibold text-brand-700 hover:text-brand-800 shrink-0 cursor-pointer"
              >
                {copiedUrl ? (
                  <Check className="w-3.5 h-3.5 text-brand-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedUrl ? "Copied" : "Copy"}</span>
              </button>
            )}
          </div>
        </Card>

        <Card className="rounded-xl border-hospital-border bg-hospital-card p-4 shadow-2xs flex flex-col gap-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-hospital-textMain">
                Service Benefits ({enabledModulesCount}/{SERVICE_MODULES.length})
              </h2>
              <p className="text-[11px] text-hospital-textMuted mt-0.5">
                Operational efficiency across enabled clinic modules
              </p>
            </div>
            <button
              type="button"
              onClick={onNavigateAccount}
              className={PILL_ACTION_CLASS}
            >
              <span>Configure</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex-1 flex flex-col justify-center space-y-3">
            {SERVICE_MODULES.map((mod) => {
              const active = portal.services[mod.key];
              const metric = computeServiceBenefitMetric(
                mod.key,
                active,
                portal.kpis,
                period
              );
              return (
                <div key={mod.key} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span
                      className={`font-medium truncate ${
                        active
                          ? "text-hospital-textMain"
                          : "text-hospital-textMuted"
                      }`}
                    >
                      {mod.label}
                    </span>
                    <span
                      className={`font-mono tabular-nums shrink-0 ${
                        active
                          ? "text-brand-700 font-semibold"
                          : "text-hospital-textSubtle"
                      }`}
                    >
                      {metric.statLabel} ({metric.pct}%)
                    </span>
                  </div>
                  <p className="text-[10px] text-hospital-textSubtle truncate">
                    {mod.benefit}
                  </p>
                  <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        active ? "bg-brand-600" : "bg-slate-300"
                      }`}
                      style={{ width: `${metric.pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      </section>
    </div>
  );
}
