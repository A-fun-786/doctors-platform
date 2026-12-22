"use client";

import React from "react";
import { cn } from "@/lib/utils";

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title?: string;
  description: string;
  action?: React.ReactNode;
  variant?: "card" | "dashed" | "inline";
  className?: string;
}

/**
 * Reusable empty / zero-results state block across tables, lists, and subviews.
 */
export function EmptyState({
  icon,
  title,
  description,
  action,
  variant = "card",
  className,
}: EmptyStateProps) {
  const containerCls =
    variant === "dashed"
      ? "bg-hospital-surface border border-dashed border-hospital-border rounded-xl p-6 text-center"
      : variant === "inline"
        ? "p-8 text-center"
        : "bg-hospital-card border border-hospital-border rounded-2xl shadow-xs p-8 text-center";

  return (
    <div className={cn(containerCls, className)}>
      {icon && (
        <div className="mx-auto w-11 h-11 rounded-2xl bg-brand-50 text-brand-700 border border-brand-100 flex items-center justify-center mb-3">
          {icon}
        </div>
      )}
      {title && (
        <h3 className="text-sm sm:text-base font-bold text-hospital-textMain">
          {title}
        </h3>
      )}
      <p
        className={cn(
          "text-xs text-hospital-textSubtle max-w-md mx-auto",
          title && "mt-1"
        )}
      >
        {description}
      </p>
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

export default EmptyState;
