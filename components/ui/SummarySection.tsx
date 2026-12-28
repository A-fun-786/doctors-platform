"use client";

import React, { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "@/lib/utils";
import MobileCarousel from "@/components/ui/MobileCarousel";

export interface SummarySectionItem {
  id: string;
  label: string;
  value: string | number;
  subtitle: string;
  isActive?: boolean;
  /** Sets aria-pressed on clickable toggle cards. */
  pressable?: boolean;
  onClick?: () => void;
  icon: React.ReactNode;
  iconBoxClass?: string;
  labelClass?: string;
  valueClass?: string;
  subtitleClass?: string;
  cardClass?: string;
}

export interface SummarySectionProps {
  title: string;
  ariaLabel?: string;
  metricsAriaLabel?: string;
  items: readonly SummarySectionItem[];
  defaultExpanded?: boolean;
  /** Optional class applied to carousel wrapper (e.g. for mobile-landscape media rules). */
  carouselWrapperClassName?: string;
  /** Optional class applied to desktop/tablet grid wrapper. */
  gridWrapperClassName?: string;
  /** Responsive desktop/tablet grid columns (defaults to 2x2 tablet portrait, 4-col lg+). */
  gridColumnsClassName?: string;
  className?: string;
}

/**
 * Reusable collapsible Stitch KPI Summary accordion with:
 * - Brand vertical accent bar header
 * - Horizontal snap-scroll MobileCarousel + dots on mobile (< md)
 * - Responsive multi-column grid on tablet & desktop (>= md)
 */
export function SummarySection({
  title,
  ariaLabel,
  metricsAriaLabel,
  items,
  defaultExpanded = true,
  carouselWrapperClassName = "md:hidden",
  gridWrapperClassName = "hidden md:grid",
  gridColumnsClassName = "md:grid-cols-2 lg:grid-cols-4",
  className,
}: SummarySectionProps) {
  const [isExpanded, setIsExpanded] = useState(defaultExpanded);

  const renderCard = (item: SummarySectionItem, compactMobile = false) => {
    const inner = (
      <>
        <div
          className={cn(
            "flex justify-between gap-2 w-full",
            compactMobile ? "items-start" : "items-center"
          )}
        >
          <span
            className={cn(
              "text-[11px] font-semibold uppercase",
              compactMobile
                ? "leading-tight line-clamp-2 tracking-normal"
                : "tracking-wide truncate",
              item.labelClass ?? "text-hospital-textSubtle"
            )}
          >
            {item.label}
          </span>
          <span
            className={cn(
              compactMobile ? "w-6 h-6" : "w-7 h-7 lg:w-8 lg:h-8",
              "rounded-lg inline-flex items-center justify-center shrink-0",
              item.iconBoxClass ?? "bg-brand-50 text-brand-700"
            )}
            aria-hidden="true"
          >
            {item.icon}
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-2 w-full">
          <span
            className={cn(
              "font-display font-bold tabular-nums leading-none",
              compactMobile ? "text-xl" : "text-2xl",
              item.valueClass ?? "text-hospital-textMain"
            )}
          >
            {item.value}
          </span>
          <span
            className={cn(
              "text-[11px] font-medium shrink-0",
              item.subtitleClass ?? "text-hospital-textSubtle"
            )}
          >
            {item.subtitle}
          </span>
        </div>
      </>
    );

    const baseCls = cn(
      compactMobile
        ? "snap-start shrink-0 w-[calc(50%-5px)] min-w-[148px] p-2.5 gap-2"
        : "h-full p-3.5 gap-2.5",
      "text-left border rounded-xl flex flex-col justify-between transition-colors",
      item.cardClass ?? "bg-white border-hospital-border"
    );

    if (item.onClick) {
      return (
        <button
          key={item.id}
          type="button"
          aria-pressed={item.pressable ? Boolean(item.isActive) : undefined}
          onClick={item.onClick}
          className={cn(
            baseCls,
            "cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          )}
        >
          {inner}
        </button>
      );
    }

    return (
      <article key={item.id} className={baseCls}>
        {inner}
      </article>
    );
  };

  return (
    <section
      aria-label={ariaLabel ?? title}
      className={cn(
        "bg-hospital-card border border-hospital-border rounded-2xl shadow-2xs overflow-hidden",
        className
      )}
    >
      <button
        type="button"
        onClick={() => setIsExpanded((prev) => !prev)}
        aria-expanded={isExpanded}
        className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-hospital-surface/60 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2">
          <span className="w-1 h-4 rounded-full bg-brand-700" aria-hidden="true" />
          <span className="text-[11px] font-bold uppercase tracking-wider text-hospital-textMain">
            {title}
          </span>
        </div>
        {isExpanded ? (
          <ChevronUp className="w-4 h-4 text-hospital-textSubtle" aria-hidden="true" />
        ) : (
          <ChevronDown className="w-4 h-4 text-hospital-textSubtle" aria-hidden="true" />
        )}
      </button>

      {isExpanded && (
        <div className="px-3 pb-3 pt-2 md:px-4 md:pb-4 border-t border-hospital-border/60">
          <div className={carouselWrapperClassName}>
            <MobileCarousel
              itemCount={items.length}
              ariaLabel={metricsAriaLabel ?? `${title} metrics`}
              dotsAriaLabel="Summary card indicators"
              itemLabelPrefix="Show summary card"
              snapAlign="start"
              trackClassName="flex items-stretch gap-2.5 overflow-x-auto snap-x snap-mandatory no-scrollbar pb-1"
            >
              {items.map((item) => renderCard(item, true))}
            </MobileCarousel>
          </div>

          <div className={cn("gap-2.5 items-stretch", gridWrapperClassName, gridColumnsClassName)}>
            {items.map((item) => renderCard(item, false))}
          </div>
        </div>
      )}
    </section>
  );
}

export default SummarySection;
