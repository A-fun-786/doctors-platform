"use client";

import React from "react";
import {
  CalendarDays,
  Users,
  Archive,
  TrendingUp,
  Loader2,
  ClipboardList,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import MobileCarousel from "@/components/landing/MobileCarousel";
import type { DashboardTabId } from "../DashboardShell";
import type { OverviewKpiSummary } from "./overviewTypes";

interface OverviewKpiGridProps {
  loading: boolean;
  summary: OverviewKpiSummary;
  canManageStaff: boolean;
  canViewInventory: boolean;
  onNavigateTab: (tab: DashboardTabId) => void;
}

interface KpiCardDescriptor {
  id: string;
  label: string;
  value: string;
  sublabel: string;
  sublabelTone: "brand" | "muted";
  Icon: React.ComponentType<{ className?: string }>;
  iconTone: "brand" | "warning";
  targetTab?: DashboardTabId;
}

const ICON_TONE_CLASSES: Record<KpiCardDescriptor["iconTone"], string> = {
  brand: "bg-brand-50 text-brand-600 border-brand-100",
  warning: "bg-amber-50 text-amber-600 border-amber-100",
};

export default function OverviewKpiGrid({
  loading,
  summary,
  canManageStaff,
  canViewInventory,
  onNavigateTab,
}: OverviewKpiGridProps) {
  const cards: KpiCardDescriptor[] = [
    {
      id: "appointments-today",
      label: "Appointments Today",
      value: String(summary.todayTotal),
      sublabel: `${summary.todayBooked} confirmed • ${summary.todayCompleted} done • ${summary.todayRemaining} left`,
      sublabelTone: "brand",
      Icon: CalendarDays,
      iconTone: "brand",
      targetTab: "appointment",
    },
  ];

  if (canManageStaff) {
    cards.push({
      id: "staff-duty",
      label: "Staff On Duty",
      value:
        summary.totalStaffCount > 0
          ? `${summary.activeStaffCount} / ${summary.totalStaffCount}`
          : "0",
      sublabel: `${summary.activeDoctorCount} ${
        summary.activeDoctorCount === 1 ? "doctor" : "doctors"
      } active • ${summary.onLeaveStaffCount} on leave`,
      sublabelTone: "muted",
      Icon: Users,
      iconTone: "brand",
      targetTab: "staff",
    });
  } else {
    cards.push({
      id: "upcoming-booked",
      label: "Upcoming Booked",
      value: String(summary.upcomingBooked),
      sublabel: "Confirmed consultations",
      sublabelTone: "muted",
      Icon: ClipboardList,
      iconTone: "brand",
      targetTab: "appointment",
    });
  }

  if (canViewInventory) {
    const hasAlerts =
      summary.inventoryLowCount > 0 || summary.inventoryOutCount > 0;
    cards.push({
      id: "inventory-stock",
      label: "Inventory Stock",
      value:
        summary.inventoryTotalUnits !== null
          ? String(summary.inventoryTotalUnits)
          : "0",
      sublabel: `${summary.inventoryLowCount} low stock • ${summary.inventoryOutCount} out of stock`,
      sublabelTone: "muted",
      Icon: Archive,
      iconTone: hasAlerts ? "warning" : "brand",
      targetTab: "inventory",
    });
  }

  cards.push({
    id: "completion-rate",
    label: "Completion Rate",
    value:
      summary.completionRatePct !== null
        ? `${summary.completionRatePct}%`
        : "—",
    sublabel: summary.nextAppointmentLabel
      ? `Next visit ${summary.nextAppointmentLabel}`
      : `${summary.totalCompleted} total completed`,
    sublabelTone: "brand",
    Icon: TrendingUp,
    iconTone: "brand",
    targetTab: "appointment",
  });

  const gridColsClass =
    cards.length === 4
      ? "sm:grid-cols-2 lg:grid-cols-4"
      : cards.length === 3
        ? "sm:grid-cols-3"
        : "sm:grid-cols-2";

  const renderCardBody = (card: KpiCardDescriptor) => {
    const { Icon } = card;
    return (
      <>
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs font-medium text-hospital-textMain truncate">
            {card.label}
          </p>
          <span
            className={`w-7 h-7 rounded-lg border inline-flex items-center justify-center shrink-0 ${ICON_TONE_CLASSES[card.iconTone]}`}
          >
            <Icon className="w-3.5 h-3.5" aria-hidden="true" />
          </span>
        </div>
        <div className="space-y-1.5">
          {loading ? (
            <Loader2
              className="w-5 h-5 animate-spin text-hospital-textSubtle"
              aria-label="Loading metric"
            />
          ) : (
            <p className="text-2xl font-display font-bold text-hospital-textMain tabular-nums leading-none">
              {card.value}
            </p>
          )}
          <p
            className={`text-[11px] font-medium truncate ${
              card.sublabelTone === "brand"
                ? "text-brand-700"
                : "text-hospital-textMuted"
            }`}
          >
            {card.sublabel}
          </p>
        </div>
      </>
    );
  };

  const renderCard = (card: KpiCardDescriptor, sizeClass: string) => (
    <Card
      key={card.id}
      className={`${sizeClass} rounded-xl border-hospital-border bg-hospital-card p-4 shadow-2xs transition-colors hover:border-brand-300`}
    >
      {card.targetTab ? (
        <button
          type="button"
          onClick={() => onNavigateTab(card.targetTab!)}
          className="w-full h-full text-left flex flex-col justify-between gap-4 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-lg"
        >
          {renderCardBody(card)}
        </button>
      ) : (
        <div className="h-full flex flex-col justify-between gap-4">
          {renderCardBody(card)}
        </div>
      )}
    </Card>
  );

  return (
    <section aria-label="Today's Snapshot">
      {/* Mobile Portrait Horizontal Snap Carousel (< sm) */}
      <div className="sm:hidden">
        <MobileCarousel
          itemCount={cards.length}
          ariaLabel="Today's snapshot metrics"
          dotsAriaLabel="Snapshot slides"
          itemLabelPrefix="Metric"
          snapAlign="start"
          trackClassName="flex overflow-x-auto snap-x snap-mandatory gap-3 no-scrollbar -mx-3 px-3 pb-1"
        >
          {cards.map((card) =>
            renderCard(card, "w-[72%] min-w-[216px] max-w-[260px] shrink-0 snap-start")
          )}
        </MobileCarousel>
      </div>

      {/* Mobile Landscape, Tablet & Desktop Grid (>= sm) */}
      <div className={`hidden sm:grid gap-4 items-stretch ${gridColsClass}`}>
        {cards.map((card) => renderCard(card, "h-full"))}
      </div>
    </section>
  );
}
