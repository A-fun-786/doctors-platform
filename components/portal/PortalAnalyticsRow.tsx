"use client";

import React from "react";
import { TrendingUp } from "lucide-react";
import MobileCarousel from "@/components/landing/MobileCarousel";
import { Card } from "@/components/ui/Card";
import type { OwnerPortalResponse } from "@/lib/api";
import {
  buildPortalVolumeSeries,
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
  const volumeSeries = buildPortalVolumeSeries(portal.kpis, period);
  const {
    total30dBreakdown,
    completedPct,
    bookedPct,
    cancelledPct,
    enabledModulesCount,
    clampedUtilisation,
  } = metrics;

  const visitMixSegments: DonutSegment[] = [
    {
      label: "Completed",
      count: portal.kpis.completed_30d,
      valueLabel: `${portal.kpis.completed_30d} (${completedPct}%)`,
      strokeClass: "stroke-brand-600",
      dotClass: "bg-brand-600",
    },
    {
      label: "Booked",
      count: portal.kpis.booked_30d,
      valueLabel: `${portal.kpis.booked_30d} (${bookedPct}%)`,
      strokeClass: "stroke-brand-400",
      dotClass: "bg-brand-400",
    },
    {
      label: "Cancelled",
      count: portal.kpis.cancelled_30d,
      valueLabel: `${portal.kpis.cancelled_30d} (${cancelledPct}%)`,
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
      label: "Slot Utilisation",
      count: inactiveModules > 0 ? 0 : 0,
      valueLabel: `${clampedUtilisation.toFixed(0)}%`,
      strokeClass: "stroke-brand-400",
      dotClass: "bg-brand-400",
    },
    {
      label: "Active Staff",
      count: inactiveModules,
      valueLabel: `${portal.kpis.active_staff_count} (${portal.kpis.active_doctors_count} docs)`,
      strokeClass: "stroke-slate-200",
      dotClass: "bg-brand-200",
    },
  ];

  const areaCard = (
    <Card className={CARD_CLASS}>
      <div className="flex items-start justify-between gap-3">
        <CardHeading
          title={volumeSeries.title}
          subtitle={volumeSeries.subtitle}
        />
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-brand-50 text-brand-700 border border-brand-200 text-[11px] font-semibold tabular-nums shrink-0">
          <TrendingUp className="w-3 h-3" aria-hidden="true" />
          <span>{volumeSeries.badgeLabel}</span>
        </span>
      </div>

      <div className="flex-1 w-full flex items-end">
        <svg
          viewBox="0 0 420 150"
          className="w-full h-40 overflow-visible"
          role="img"
          aria-label={`Area line chart showing ${volumeSeries.title}`}
        >
          <defs>
            <linearGradient
              id="portalOverviewAreaBrand"
              x1="0"
              y1="0"
              x2="0"
              y2="1"
            >
              <stop
                offset="0%"
                stopColor="var(--brand-600)"
                stopOpacity="0.22"
              />
              <stop
                offset="100%"
                stopColor="var(--brand-600)"
                stopOpacity="0.02"
              />
            </linearGradient>
          </defs>
          {[22, 56, 90].map((y) => (
            <line
              key={y}
              x1="20"
              y1={y}
              x2="402"
              y2={y}
              stroke="var(--hospital-border)"
              strokeOpacity="0.6"
            />
          ))}
          <line
            x1="20"
            y1="122"
            x2="402"
            y2="122"
            stroke="var(--hospital-border)"
          />

          {volumeSeries.areaPath && (
            <path d={volumeSeries.areaPath} fill="url(#portalOverviewAreaBrand)" />
          )}
          {volumeSeries.linePath && (
            <path
              d={volumeSeries.linePath}
              fill="none"
              stroke="var(--brand-600)"
              strokeWidth="2.25"
              strokeLinecap="round"
            />
          )}

          {volumeSeries.coords.map(({ x, y, point }) => (
            <g key={point.id}>
              <circle
                cx={x}
                cy={y}
                r={point.isHighlight ? 3.75 : 3.25}
                fill={
                  point.isHighlight ? "var(--brand-600)" : "var(--hospital-card)"
                }
                stroke="var(--brand-600)"
                strokeWidth="2"
              >
                <title>{`${point.label}: ${point.count}`}</title>
              </circle>
              <text
                x={x}
                y="144"
                textAnchor="middle"
                fontSize="10.5"
                fontWeight={point.isHighlight ? "700" : "500"}
                fill={
                  point.isHighlight
                    ? "var(--brand-700)"
                    : "var(--hospital-text-subtle)"
                }
              >
                {point.label}
              </text>
            </g>
          ))}
        </svg>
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
      ariaLabel={`30-day visit mix: ${portal.kpis.completed_30d} completed, ${portal.kpis.booked_30d} booked, ${portal.kpis.cancelled_30d} cancelled`}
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
