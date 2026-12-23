"use client";

import React, { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";

export interface MobileSummaryItem {
  id: string;
  label: string;
  value: React.ReactNode;
  subtitle?: string;
  subtitleClass?: string;
  icon: React.ReactNode;
  iconBgClass?: string;
  activeClass?: string;
  isActive?: boolean;
  onClick?: () => void;
}

export interface MobileSummaryCardProps {
  title: string;
  items: MobileSummaryItem[];
  defaultExpanded?: boolean;
  columnsClassName?: string;
  className?: string;
}

/** Reusable collapsible KPI summary card across mobile, tablet, and desktop. */
export function MobileSummaryCard({
  title,
  items,
  defaultExpanded = true,
  columnsClassName = "grid-cols-2",
  className = "",
}: MobileSummaryCardProps) {
  const [isExpanded, setIsExpanded] = useState(defaultExpanded);

  return (
    <section
      className={`bg-hospital-card rounded-2xl border border-hospital-border shadow-2xs overflow-hidden ${className}`}
    >
      <button
        type="button"
        onClick={() => setIsExpanded((prev) => !prev)}
        aria-expanded={isExpanded}
        className="w-full px-4 py-3 flex items-center justify-between text-left cursor-pointer"
      >
        <span className="text-[11px] font-bold uppercase tracking-wider text-hospital-textSubtle">
          {title}
        </span>
        {isExpanded ? (
          <ChevronUp className="w-4 h-4 text-hospital-textSubtle" aria-hidden="true" />
        ) : (
          <ChevronDown className="w-4 h-4 text-hospital-textSubtle" aria-hidden="true" />
        )}
      </button>

      {isExpanded && (
        <div className={`px-3.5 pb-3.5 grid gap-2.5 ${columnsClassName}`}>
          {items.map((item) => {
            const tileClasses = `rounded-xl border p-3 text-left transition-all ${
              item.onClick ? "cursor-pointer" : ""
            } ${
              item.isActive
                ? item.activeClass || "border-brand-200 bg-brand-50/50 ring-1 ring-brand-200"
                : "border-hospital-border/80 bg-hospital-surface/30 hover:bg-hospital-surface/60"
            }`;

            const content = (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-hospital-textSubtle truncate">
                    {item.label}
                  </span>
                  <span
                    className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${
                      item.iconBgClass || "bg-hospital-surface text-hospital-textMuted"
                    }`}
                  >
                    {item.icon}
                  </span>
                </div>
                <div className="flex items-baseline gap-1.5 mt-2">
                  <span className="text-xl font-bold text-hospital-textMain tracking-tight tabular-nums leading-none">
                    {item.value}
                  </span>
                  {item.subtitle && (
                    <span
                      className={`text-[11px] truncate ${
                        item.subtitleClass || "text-hospital-textSubtle"
                      }`}
                    >
                      {item.subtitle}
                    </span>
                  )}
                </div>
              </>
            );

            if (item.onClick) {
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={item.onClick}
                  className={tileClasses}
                >
                  {content}
                </button>
              );
            }

            return (
              <div key={item.id} className={tileClasses}>
                {content}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export const SummaryCard = MobileSummaryCard;
export type SummaryCardProps = MobileSummaryCardProps;
export type SummaryItem = MobileSummaryItem;
