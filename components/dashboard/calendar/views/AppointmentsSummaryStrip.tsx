"use client";

import React, { useRef, useState } from "react";
import {
  CalendarCheck,
  CalendarPlus,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
} from "lucide-react";
import { AgendaStatusFilter } from "./CalendarHeader";

interface AppointmentsSummaryStripProps {
  total: number;
  completed: number;
  upcoming: number;
  openSlots: number;
  activeFilter: AgendaStatusFilter;
  isAgendaView: boolean;
  onSelectFilter: (filter: AgendaStatusFilter) => void;
}

interface MetricCardItem {
  id: string;
  label: string;
  value: number;
  sublabel: string;
  sublabelClass: string;
  iconBgClass: string;
  icon: React.ComponentType<{ className?: string }>;
  filterValue?: AgendaStatusFilter;
  activeRingClass?: string;
}

/**
 * Collapsible 4-metric Appointments Summary strip matching Stitch layouts
 * across Mobile Portrait (snap-scroll carousel + dots), Mobile Landscape /
 * Tablet Portrait (2-column grid), and Tablet Landscape / Desktop (4-column grid).
 */
export default function AppointmentsSummaryStrip({
  total,
  completed,
  upcoming,
  openSlots,
  activeFilter,
  isAgendaView,
  onSelectFilter,
}: AppointmentsSummaryStripProps) {
  const [isExpanded, setIsExpanded] = useState(true);
  const [activeDot, setActiveDot] = useState(0);
  const trackRef = useRef<HTMLDivElement>(null);

  const cards: MetricCardItem[] = [
    {
      id: "booked",
      label: "Booked",
      value: total,
      sublabel: "Total",
      sublabelClass: "text-brand-700",
      iconBgClass: "bg-brand-50 text-brand-700",
      icon: CalendarCheck,
      filterValue: "ALL",
      activeRingClass: "border-brand-500/60 ring-1 ring-brand-500/20",
    },
    {
      id: "completed",
      label: "Completed",
      value: completed,
      sublabel: "Done",
      sublabelClass: "text-brand-700",
      iconBgClass: "bg-brand-50 text-brand-700",
      icon: CheckCircle2,
      filterValue: "COMPLETED",
      activeRingClass: "border-brand-500/60 ring-1 ring-brand-500/20",
    },
    {
      id: "upcoming",
      label: "Upcoming",
      value: upcoming,
      sublabel: "Waiting",
      sublabelClass: "text-amber-800",
      iconBgClass: "bg-amber-50 text-amber-800",
      icon: Clock,
      filterValue: "BOOKED",
      activeRingClass: "border-amber-400 ring-1 ring-amber-400/20",
    },
    {
      id: "open-slots",
      label: "Open Slots",
      value: openSlots,
      sublabel: "Available",
      sublabelClass: "text-hospital-textMuted",
      iconBgClass: "bg-hospital-surface text-hospital-textMuted border border-hospital-border/70",
      icon: CalendarPlus,
    },
  ];

  const handleTrackScroll = () => {
    const track = trackRef.current;
    if (!track) return;
    const children = Array.from(track.children) as HTMLElement[];
    if (children.length === 0) return;
    const step =
      children.length > 1
        ? Math.max(1, children[1].offsetLeft - children[0].offsetLeft)
        : Math.max(1, children[0].offsetWidth + 10);
    const maxScroll = track.scrollWidth - track.clientWidth;
    let idx = Math.round(track.scrollLeft / step);
    if (maxScroll > 0 && track.scrollLeft >= maxScroll - 4) {
      idx = children.length - 1;
    }
    setActiveDot(Math.max(0, Math.min(children.length - 1, idx)));
  };

  const scrollToCard = (idx: number) => {
    const track = trackRef.current;
    if (!track) return;
    const target = track.children[idx] as HTMLElement | undefined;
    if (target) {
      track.scrollTo({
        left: target.offsetLeft - track.offsetLeft,
        behavior: "smooth",
      });
      setActiveDot(idx);
    }
  };

  const renderCard = (card: MetricCardItem, isMobileCarousel: boolean) => {
    const Icon = card.icon;
    const isActive = Boolean(
      card.filterValue && isAgendaView && activeFilter === card.filterValue
    );
    const baseCls = isMobileCarousel
      ? "snap-start shrink-0 w-[160px] bg-hospital-surface border rounded-xl p-2.5 flex flex-col justify-between gap-1.5"
      : "appt-summary-card h-full bg-hospital-surface border rounded-xl p-2.5 md:p-3 flex flex-col justify-between gap-1.5 md:gap-2";
    const stateCls = isActive && card.activeRingClass
      ? card.activeRingClass
      : "border-hospital-border hover:border-brand-300";

    const inner = (
      <>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] sm:text-[11px] font-bold text-hospital-textMuted uppercase tracking-wider truncate">
            {card.label}
          </span>
          <span
            className={`w-7 h-7 sm:w-8 sm:h-8 rounded-lg inline-flex items-center justify-center shrink-0 ${card.iconBgClass}`}
            aria-hidden="true"
          >
            <Icon className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <p className="font-display text-xl sm:text-2xl font-bold text-hospital-textMain tabular-nums leading-none">
            {card.value}
          </p>
          <span className={`text-[10px] sm:text-xs font-semibold ${card.sublabelClass}`}>
            {card.sublabel}
          </span>
        </div>
      </>
    );

    if (card.filterValue) {
      return (
        <button
          key={`${isMobileCarousel ? "m" : "d"}-${card.id}`}
          type="button"
          onClick={() => onSelectFilter(card.filterValue!)}
          aria-pressed={isActive}
          className={`text-left transition-all cursor-pointer ${baseCls} ${stateCls}`}
        >
          {inner}
        </button>
      );
    }

    return (
      <div
        key={`${isMobileCarousel ? "m" : "d"}-${card.id}`}
        className={`text-left transition-all ${baseCls} border-hospital-border`}
      >
        {inner}
      </div>
    );
  };

  return (
    <section
      aria-label="Appointments Summary"
      className="bg-hospital-card border border-hospital-border rounded-xl sm:rounded-2xl shadow-xs overflow-hidden"
    >
      <button
        type="button"
        aria-expanded={isExpanded}
        aria-controls="appt-summary-body"
        onClick={() => setIsExpanded((prev) => !prev)}
        className="w-full px-3.5 sm:px-4 py-2.5 sm:py-3 flex items-center justify-between gap-2 text-left hover:bg-hospital-surface/70 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2">
          <span className="w-1 h-4 rounded-full bg-brand-600" aria-hidden="true" />
          <span className="text-[11px] sm:text-xs font-bold text-hospital-textMain uppercase tracking-wider">
            Appointments Summary
          </span>
        </div>
        {isExpanded ? (
          <ChevronUp className="w-4 h-4 text-hospital-textMuted shrink-0" aria-hidden="true" />
        ) : (
          <ChevronDown className="w-4 h-4 text-hospital-textMuted shrink-0" aria-hidden="true" />
        )}
      </button>

      {isExpanded && (
        <div
          id="appt-summary-body"
          className="px-3.5 sm:px-4 pb-3.5 sm:pb-4 pt-2 border-t border-hospital-border/70"
        >
          {/* Mobile Portrait (< sm): Horizontal snap-scroll carousel + 4 dots */}
          <div className="sm:hidden flex flex-col gap-2">
            <div
              ref={trackRef}
              onScroll={handleTrackScroll}
              className="flex gap-2.5 overflow-x-auto snap-x snap-mandatory no-scrollbar pb-1"
            >
              {cards.map((card) => renderCard(card, true))}
            </div>
            <div
              role="group"
              aria-label="Summary card indicators"
              className="flex items-center justify-center gap-1.5 pt-0.5"
            >
              {cards.map((card, idx) => {
                const active = activeDot === idx;
                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => scrollToCard(idx)}
                    aria-label={`Show ${card.label} summary`}
                    aria-pressed={active}
                    className={`h-1.5 rounded-full transition-all cursor-pointer ${
                      active
                        ? "w-4 bg-brand-600"
                        : "w-1.5 bg-hospital-borderDark"
                    }`}
                  />
                );
              })}
            </div>
          </div>

          {/* Mobile Landscape (4-col compact via landscape media rule), Tablet Portrait (2-col), Tablet Landscape & Desktop (4-col) */}
          <div className="hidden sm:grid sm:grid-cols-2 lg:grid-cols-4 appt-summary-grid gap-2.5 lg:gap-3 items-stretch">
            {cards.map((card) => renderCard(card, false))}
          </div>
        </div>
      )}
    </section>
  );
}
