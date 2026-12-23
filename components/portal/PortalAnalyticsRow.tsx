"use client";

import React from "react";
import { TrendingUp } from "lucide-react";
import MobileCarousel from "@/components/ui/MobileCarousel";
import { Card } from "@/components/ui/Card";
import type { OwnerPortalResponse } from "@/lib/api";
import {
  getPortalPeriodVisits,
  SERVICE_MODULES,
  type PortalComputedMetrics,
  type PortalPeriod,
} from "./portalConfig";

export interface PortalAnalyticsRowProps {
  portal: OwnerPortalResponse;
  metrics: PortalComputedMetrics;
  period: PortalPeriod;
}

const DONUT_RADIUS = 42;
const DONUT_STROKE = 12;
const DONUT_CIRCUMFERENCE = 2 * Math.PI * DONUT_RADIUS;

interface DonutSegment {
  label: string;
  count: number;
  valueLabel: string;
  strokeClass: string;
  dotClass: string;
  textClass?: string;
}

function buildDonutArcs(segments: readonly DonutSegment[], total: number) {
  if (total <= 0) return [];
  let accumulatedLength = 0;
  return segments
    .filter((seg) => seg.count > 0)
    .map((seg) => {
      const length = (seg.count / total) * DONUT_CIRCUMFERENCE;
      const offset = -accumulatedLength;
      accumulatedLength += length;
      return {
        ...seg,
        dashArray: `${length.toFixed(1)} ${DONUT_CIRCUMFERENCE.toFixed(1)}`,
        dashOffset: offset.toFixed(1),
      };
    });
}

const CARD_CLASS =
  "h-full rounded-xl border-hospital-border bg-hospital-card p-4 shadow-2xs flex flex-col gap-3";

function CardHeading({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="min-w-0">
      <h3 className="text-sm font-semibold text-hospital-textMain">{title}</h3>
      <p className="text-[11px] text-hospital-textMuted mt-0.5">{subtitle}</p>
    </div>
  );
}

interface DonutCardProps {
  title: string;
  subtitle: string;
  segments: readonly DonutSegment[];
  total: number;
  centerValue: string | number;
  centerLabel: string;
  ariaLabel: string;
}

function DonutCard({
  title,
  subtitle,
  segments,
  total,
  centerValue,
  centerLabel,
  ariaLabel,
}: DonutCardProps) {
  const arcs = buildDonutArcs(segments, total);
  return (
    <Card className={CARD_CLASS}>
      <CardHeading title={title} subtitle={subtitle} />

      <div className="flex-1 flex items-center justify-center py-1">
        <svg
          viewBox="0 0 120 120"
          className="w-28 h-28"
          role="img"
          aria-label={ariaLabel}
        >
          <circle
            cx="60"
            cy="60"
            r={DONUT_RADIUS}
            fill="none"
            className="stroke-slate-100"
            strokeWidth={DONUT_STROKE}
          />
          {arcs.map((arc) => (
            <circle
              key={arc.label}
              cx="60"
              cy="60"
              r={DONUT_RADIUS}
              fill="none"
              className={arc.strokeClass}
              strokeWidth={DONUT_STROKE}
              strokeDasharray={arc.dashArray}
              strokeDashoffset={arc.dashOffset}
              transform="rotate(-90 60 60)"
            />
          ))}
          <text
            x="60"
            y="60"
            textAnchor="middle"
            fontSize="17"
            fontWeight="600"
            fill="var(--hospital-text-main)"
          >
            {centerValue}
          </text>
          <text
            x="60"
            y="74"
            textAnchor="middle"
            fontSize="9"
            fill="var(--hospital-text-subtle)"
          >
            {centerLabel}
          </text>
        </svg>
      </div>

      <ul className="space-y-1.5">
        {segments.map((seg) => (
          <li
            key={seg.label}
            className="flex items-center justify-between text-[11px]"
          >
            <span className="flex items-center gap-2 text-hospital-textMuted">
              <span
                className={`w-2 h-2 rounded-full ${seg.dotClass}`}
                aria-hidden="true"
              />
              <span>{seg.label}</span>
            </span>
            <span
              className={`font-semibold tabular-nums ${
                seg.textClass || "text-hospital-textMain"
              }`}
            >
              {seg.valueLabel}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export default function PortalAnalyticsRow({
  portal,
  metrics,
  period,
}: PortalAnalyticsRowProps) {
  const {
    total30dBreakdown,
    completedPct,
    bookedPct,
    cancelledPct,
    enabledModulesCount,
    clampedUtilisation,
  } = metrics;

  const todayCount = Math.max(0, portal.kpis.appointments_today ?? 0);
  const weekCount = Math.max(0, portal.kpis.appointments_7d ?? 0);
  const monthCount = Math.max(0, portal.kpis.appointments_30d ?? 0);
  const selectedVisits = getPortalPeriodVisits(portal.kpis, period);
  const periodTitle =
    period === "day"
      ? "Today Visit Volume"
      : period === "month"
        ? "Monthly Visit Volume"
        : "Weekly Visit Volume";
  const periodBadge =
    period === "day"
      ? `${selectedVisits} today`
      : period === "month"
        ? `${selectedVisits} (30d)`
        : `${selectedVisits} (7d)`;
  const maxVolumeCount = Math.max(todayCount, weekCount, monthCount, 1);
  const volumeWindows = [
    {
      id: "day" as const,
      label: "Today",
      sublabel: "Scheduled consultations today",
      count: todayCount,
      pct: Math.round((todayCount / maxVolumeCount) * 100),
    },
    {
      id: "week" as const,
      label: "Last 7 Days",
      sublabel: "Rolling 7-day visit total",
      count: weekCount,
      pct: Math.round((weekCount / maxVolumeCount) * 100),
    },
    {
      id: "month" as const,
      label: "Last 30 Days",
      sublabel: "Rolling 30-day visit total",
      count: monthCount,
      pct: Math.round((monthCount / maxVolumeCount) * 100),
    },
  ];

  const visitMixSegments: DonutSegment[] = [
    {
      label: "Completed",
      count: portal.kpis.completed_30d ?? 0,
      valueLabel: `${portal.kpis.completed_30d ?? 0} (${completedPct}%)`,
      strokeClass: "stroke-brand-600",
      dotClass: "bg-brand-600",
    },
    {
      label: "Booked",
      count: portal.kpis.booked_30d ?? 0,
      valueLabel: `${portal.kpis.booked_30d ?? 0} (${bookedPct}%)`,
      strokeClass: "stroke-brand-400",
      dotClass: "bg-brand-400",
    },
    {
      label: "Cancelled",
      count: portal.kpis.cancelled_30d ?? 0,
      valueLabel: `${portal.kpis.cancelled_30d ?? 0} (${cancelledPct}%)`,
      strokeClass: "stroke-rose-600",
      dotClass: "bg-rose-600",
      textClass: "text-rose-700",
    },
  ];

  const totalModules = SERVICE_MODULES.length;
  const inactiveModules = Math.max(0, totalModules - enabledModulesCount);
  const workspaceHealthSegments: DonutSegment[] = [
    {
      label: "Active Modules",
      count: enabledModulesCount,
      valueLabel: `${enabledModulesCount} / ${totalModules}`,
      strokeClass: "stroke-brand-600",
      dotClass: "bg-brand-600",
    },
    {
      label: "Inactive Modules",
      count: inactiveModules,
      valueLabel: `${inactiveModules} / ${totalModules}`,
      strokeClass: "stroke-slate-200",
      dotClass: "bg-slate-300",
    },
    {
      label: "Active Staff",
      count: 0,
      valueLabel: `${portal.kpis.active_staff_count ?? 0} (${portal.kpis.active_doctors_count ?? 0} docs)`,
      strokeClass: "stroke-brand-400",
      dotClass: "bg-brand-400",
    },
  ];

  const areaCard = (
    <Card className={CARD_CLASS}>
      <div className="flex items-start justify-between gap-3">
        <CardHeading
          title={periodTitle}
          subtitle="Verified appointment totals across reporting windows"
        />
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-brand-50 text-brand-700 border border-brand-200 text-[11px] font-semibold tabular-nums shrink-0">
          <TrendingUp className="w-3 h-3" aria-hidden="true" />
          <span>{periodBadge}</span>
        </span>
      </div>

      <div
        className="flex-1 flex flex-col justify-center space-y-3 py-1"
        role="region"
        aria-label={`${periodTitle} breakdown`}
      >
        {volumeWindows.map((win) => {
          const isSelected = win.id === period;
          return (
            <div
              key={win.id}
              className={`rounded-lg border px-3 py-2 transition-colors ${
                isSelected
                  ? "border-brand-300 bg-brand-50/50"
                  : "border-hospital-border bg-hospital-surface/40"
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <span
                    className={`font-semibold ${
                      isSelected ? "text-brand-800" : "text-hospital-textMain"
                    }`}
                  >
                    {win.label}
                  </span>
                  <span className="hidden sm:inline text-[11px] text-hospital-textMuted ml-2">
                    {win.sublabel}
                  </span>
                </div>
                <span
                  className={`font-mono font-semibold tabular-nums shrink-0 ${
                    isSelected ? "text-brand-700" : "text-hospital-textMain"
                  }`}
                >
                  {win.count} {win.count === 1 ? "visit" : "visits"}
                </span>
              </div>
              <div className="mt-1.5 w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    isSelected ? "bg-brand-600" : "bg-brand-400"
                  }`}
                  style={{ width: `${win.pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );

  const visitMixCard = (
    <DonutCard
      title="30-Day Visit Mix"
      subtitle="By consultation outcome"
      segments={visitMixSegments}
      total={total30dBreakdown}
      centerValue={total30dBreakdown}
      centerLabel="30 Days"
      ariaLabel={`30-day visit mix: ${portal.kpis.completed_30d ?? 0} completed, ${portal.kpis.booked_30d ?? 0} booked, ${portal.kpis.cancelled_30d ?? 0} cancelled`}
    />
  );

  const workspaceHealthCard = (
    <DonutCard
      title="Workspace Health"
      subtitle="Modules & slot capacity"
      segments={workspaceHealthSegments}
      total={totalModules}
      centerValue={`${enabledModulesCount}/${totalModules}`}
      centerLabel="Modules"
      ariaLabel={`Workspace health: ${enabledModulesCount} of ${totalModules} modules active, ${clampedUtilisation.toFixed(0)}% slot utilisation`}
    />
  );

  const mobileSlides = [
    <div
      key="portal-volume"
      className="w-[88%] min-w-[272px] shrink-0 snap-start"
    >
      {areaCard}
    </div>,
    <div
      key="portal-visit-mix"
      className="w-[82%] min-w-[250px] shrink-0 snap-start"
    >
      {visitMixCard}
    </div>,
    <div
      key="portal-workspace-health"
      className="w-[82%] min-w-[250px] shrink-0 snap-start"
    >
      {workspaceHealthCard}
    </div>,
  ];

  return (
    <section aria-label="Portal Analytics">
      {/* Mobile Horizontal Analytics Carousel (< md) */}
      <div className="md:hidden">
        <MobileCarousel
          itemCount={mobileSlides.length}
          ariaLabel="Portal analytics charts"
          dotsAriaLabel="Portal analytics slide indicators"
          itemLabelPrefix="Chart"
          snapAlign="start"
          trackClassName="flex items-stretch overflow-x-auto snap-x snap-mandatory gap-3 no-scrollbar -mx-3 px-3 pb-1"
        >
          {mobileSlides}
        </MobileCarousel>
      </div>

      {/* Tablet & Desktop 12-Column Analytics Grid (>= md) */}
      <div className="hidden md:grid md:grid-cols-2 lg:grid-cols-12 items-stretch gap-4">
        <div className="md:col-span-2 lg:col-span-6">{areaCard}</div>
        <div className="lg:col-span-3">{visitMixCard}</div>
        <div className="lg:col-span-3">{workspaceHealthCard}</div>
      </div>
    </section>
  );
}
