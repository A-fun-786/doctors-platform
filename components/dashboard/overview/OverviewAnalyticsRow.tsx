"use client";

import React from "react";
import { TrendingUp } from "lucide-react";
import type { InventorySummaryResponse } from "@/lib/api";
import { Card } from "@/components/ui/Card";
import MobileCarousel from "@/components/ui/MobileCarousel";
import {
  buildAreaChartGeometry,
  formatNumericStock,
  type DailyVolumePoint,
  type StatusBreakdownMetrics,
} from "./overviewTypes";

interface OverviewAnalyticsRowProps {
  weeklyPoints: DailyVolumePoint[];
  trendLabel: string | null;
  /** Today's appointment mix (confirmed / completed / cancelled). */
  todayBreakdown: StatusBreakdownMetrics;
  inventorySummary: InventorySummaryResponse | null;
  canViewInventory: boolean;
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

function buildDonutArcs(segments: DonutSegment[], total: number) {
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

const pct = (count: number, total: number) =>
  total > 0 ? `${Math.round((count / total) * 100)}%` : "0%";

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
  segments: DonutSegment[];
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
        <svg viewBox="0 0 120 120" className="w-28 h-28" role="img" aria-label={ariaLabel}>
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
          <li key={seg.label} className="flex items-center justify-between text-[11px]">
            <span className="flex items-center gap-2 text-hospital-textMuted">
              <span className={`w-2 h-2 rounded-full ${seg.dotClass}`} aria-hidden="true" />
              <span>{seg.label}</span>
            </span>
            <span
              className={`font-semibold tabular-nums ${seg.textClass || "text-hospital-textMain"}`}
            >
              {seg.valueLabel}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export default function OverviewAnalyticsRow({
  weeklyPoints,
  trendLabel,
  todayBreakdown,
  inventorySummary,
  canViewInventory,
}: OverviewAnalyticsRowProps) {
  const { coords, linePath, areaPath } = buildAreaChartGeometry(weeklyPoints);

  const mixTotal = todayBreakdown.total;
  const mixSegments: DonutSegment[] = [
    {
      label: "Confirmed",
      count: todayBreakdown.booked,
      valueLabel: pct(todayBreakdown.booked, mixTotal),
      strokeClass: "stroke-brand-600",
      dotClass: "bg-brand-600",
    },
    {
      label: "Completed",
      count: todayBreakdown.completed,
      valueLabel: pct(todayBreakdown.completed, mixTotal),
      strokeClass: "stroke-brand-400",
      dotClass: "bg-brand-400",
    },
    {
      label: "Cancelled",
      count: todayBreakdown.cancelled,
      valueLabel: pct(todayBreakdown.cancelled, mixTotal),
      strokeClass: "stroke-brand-200",
      dotClass: "bg-brand-200",
    },
  ];

  const invInStock = inventorySummary?.in_stock_count ?? 0;
  const invLowStock = inventorySummary?.low_stock_count ?? 0;
  const invOutStock = inventorySummary?.out_of_stock_count ?? 0;
  const invCatalogueCount = invInStock + invLowStock + invOutStock;
  const invUnitsTotal = formatNumericStock(inventorySummary?.total_available_stock);
  const itemsLabel = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;

  const inventorySegments: DonutSegment[] = [
    {
      label: "In Stock",
      count: invInStock,
      valueLabel: itemsLabel(invInStock),
      strokeClass: "stroke-brand-600",
      dotClass: "bg-brand-600",
    },
    {
      label: "Low Stock",
      count: invLowStock,
      valueLabel: itemsLabel(invLowStock),
      strokeClass: "stroke-amber-500",
      dotClass: "bg-amber-500",
    },
    {
      label: "Out of Stock",
      count: invOutStock,
      valueLabel: itemsLabel(invOutStock),
      strokeClass: "stroke-rose-600",
      dotClass: "bg-rose-600",
      textClass: "text-rose-700",
    },
  ];

  const renderAreaCard = (gradientId: string) => (
    <Card className={CARD_CLASS}>
      <div className="flex items-start justify-between gap-3">
        <CardHeading
          title="Weekly Appointment Volume"
          subtitle="Patient visits across the last 7 days"
        />
        {trendLabel && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-brand-50 text-brand-700 border border-brand-200 text-[11px] font-semibold tabular-nums shrink-0">
            <TrendingUp className="w-3 h-3" aria-hidden="true" />
            <span>{trendLabel}</span>
          </span>
        )}
      </div>

      <div className="flex-1 w-full flex items-end">
        <svg
          viewBox="0 0 420 150"
          className="w-full h-40 overflow-visible"
          role="img"
          aria-label="Area line chart showing weekly appointment volume across the last 7 days"
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--brand-600)" stopOpacity="0.22" />
              <stop offset="100%" stopColor="var(--brand-600)" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          {[22, 56, 90].map((y) => (
            <line key={y} x1="20" y1={y} x2="402" y2={y} stroke="var(--hospital-border)" strokeOpacity="0.6" />
          ))}
          <line x1="20" y1="122" x2="402" y2="122" stroke="var(--hospital-border)" />

          {areaPath && <path d={areaPath} fill={`url(#${gradientId})`} />}
          {linePath && (
            <path
              d={linePath}
              fill="none"
              stroke="var(--brand-600)"
              strokeWidth="2.25"
              strokeLinecap="round"
            />
          )}

          {coords.map(({ x, y, point }) => (
            <g key={point.dateStr}>
              <circle
                cx={x}
                cy={y}
                r={point.isToday ? 3.75 : 3.25}
                fill={point.isToday ? "var(--brand-600)" : "var(--hospital-card)"}
                stroke="var(--brand-600)"
                strokeWidth="2"
              >
                <title>{`${point.dayLabel} (${point.dateStr}): ${point.count}`}</title>
              </circle>
              <text
                x={x}
                y="144"
                textAnchor="middle"
                fontSize="10.5"
                fontWeight={point.isToday ? "700" : "500"}
                fill={point.isToday ? "var(--brand-700)" : "var(--hospital-text-subtle)"}
              >
                {point.dayLabel}
              </text>
            </g>
          ))}
        </svg>
      </div>
    </Card>
  );

  const mixCard = (
    <DonutCard
      title="Consultation Mix"
      subtitle="By visit status"
      segments={mixSegments}
      total={mixTotal}
      centerValue={mixTotal}
      centerLabel="Today"
      ariaLabel={`Today's consultation mix: ${todayBreakdown.booked} confirmed, ${todayBreakdown.completed} completed, ${todayBreakdown.cancelled} cancelled`}
    />
  );

  const inventoryCard = canViewInventory ? (
    <DonutCard
      title="Inventory Health"
      subtitle={`Catalogue status (${itemsLabel(invCatalogueCount)})`}
      segments={inventorySegments}
      total={invCatalogueCount}
      centerValue={invUnitsTotal}
      centerLabel="Units"
      ariaLabel={`Inventory health: ${invInStock} in stock, ${invLowStock} low stock, ${invOutStock} out of stock`}
    />
  ) : null;

  const mobileSlides = [
    <div key="weekly-volume" className="w-[88%] min-w-[272px] shrink-0 snap-start">
      {renderAreaCard("overviewAreaBrandMobile")}
    </div>,
    <div key="consultation-mix" className="w-[82%] min-w-[250px] shrink-0 snap-start">
      {mixCard}
    </div>,
    ...(inventoryCard
      ? [
          <div key="inventory-health" className="w-[82%] min-w-[250px] shrink-0 snap-start">
            {inventoryCard}
          </div>,
        ]
      : []),
  ];

  return (
    <section aria-label="Clinic Analytics">
      {/* Mobile Horizontal Analytics Carousel */}
      <div className="md:hidden">
        <MobileCarousel
          itemCount={mobileSlides.length}
          ariaLabel="Clinic analytics charts"
          dotsAriaLabel="Analytics slide indicators"
          itemLabelPrefix="Chart"
          snapAlign="start"
          trackClassName="flex items-stretch overflow-x-auto snap-x snap-mandatory gap-3 no-scrollbar -mx-3 px-3 pb-1"
        >
          {mobileSlides}
        </MobileCarousel>
      </div>

      {/* Tablet & Desktop 12-Column Analytics Grid */}
      <div className="hidden md:grid md:grid-cols-2 lg:grid-cols-12 items-stretch gap-4">
        <div
          className={
            canViewInventory ? "md:col-span-2 lg:col-span-6" : "md:col-span-2 lg:col-span-8"
          }
        >
          {renderAreaCard("overviewAreaBrandDesktop")}
        </div>
        <div className={canViewInventory ? "lg:col-span-3" : "lg:col-span-4"}>{mixCard}</div>
        {inventoryCard && <div className="lg:col-span-3">{inventoryCard}</div>}
      </div>
    </section>
  );
}
