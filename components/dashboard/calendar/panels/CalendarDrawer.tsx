"use client";

import React, { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";
import { useOverlayBehavior } from "@/hooks/useOverlayBehavior";

interface CalendarDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  categoryBadge?: React.ReactNode;
  children: React.ReactNode;
}

export default function CalendarDrawer({
  isOpen,
  onClose,
  title,
  subtitle,
  categoryBadge,
  children,
}: CalendarDrawerProps) {
  const drawerRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useOverlayBehavior({ isOpen, onClose, lockBodyScroll: false });

  // Trap body scroll on mobile only to prevent background jumping
  useEffect(() => {
    if (isOpen && window.innerWidth < 768) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-labelledby={title ? titleId : undefined}
    >
      {/* Subtle backdrop: keeps calendar visible behind panel on desktop while providing focus */}
      <div
        className="fixed inset-0 bg-hospital-textMain/40 backdrop-blur-[2px] transition-opacity animate-in fade-in duration-200"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Mobile Portrait: 3/4 Bottom Sheet; Tablet & Desktop (sm+): Slide-in Right Drawer */}
      <div className="fixed inset-0 sm:inset-y-0 sm:right-0 sm:left-auto max-w-full flex items-end sm:items-stretch sm:pl-10 pointer-events-none w-full justify-center sm:justify-end">
        <div
          ref={drawerRef}
          className="w-full h-[82vh] sm:h-full sm:w-auto sm:max-w-md md:max-w-lg lg:w-[480px] pointer-events-auto bg-hospital-card border-t sm:border-t-0 sm:border-l border-hospital-border rounded-t-2xl sm:rounded-none shadow-2xl flex flex-col overflow-hidden animate-in slide-in-from-bottom sm:slide-in-from-right duration-300 ease-out"
        >
          {/* Mobile Drag Handle Pill */}
          <div className="sm:hidden pt-2 pb-1 flex justify-center shrink-0" aria-hidden="true">
            <span className="w-10 h-1 rounded-full bg-hospital-borderDark" />
          </div>

          {/* Sticky Panel Header */}
          <div className="sticky top-0 z-10 bg-hospital-card/95 backdrop-blur-md px-4 sm:px-6 py-3 sm:py-4 border-b border-hospital-border flex items-start justify-between gap-3 shrink-0">
            <div className="min-w-0 space-y-1">
              {categoryBadge && <div className="flex items-center">{categoryBadge}</div>}
              {typeof title === "string" ? (
                <h2
                  id={titleId}
                  className="font-display text-base sm:text-lg font-bold text-hospital-textMain tracking-tight truncate"
                >
                  {title}
                </h2>
              ) : (
                <div id={titleId}>{title}</div>
              )}
              {subtitle && (
                <div className="text-xs text-hospital-textMuted font-medium tabular-nums">
                  {subtitle}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-11 h-11 inline-flex items-center justify-center text-hospital-textMuted hover:text-hospital-textMain hover:bg-hospital-surface border border-hospital-border rounded-xl transition-colors shrink-0 cursor-pointer"
              aria-label="Close panel"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>

          {/* Scrollable Drawer Content */}
          <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 sm:py-5 focus:outline-none custom-scrollbar pb-safe">
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
