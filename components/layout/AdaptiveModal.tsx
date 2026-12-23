"use client";

import React from "react";
import { X } from "lucide-react";
import { useOverlayBehavior } from "@/hooks/useOverlayBehavior";

export interface AdaptiveModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  children: React.ReactNode;
  /** Sizing on desktop: 'sm' (400px), 'md' (560px), 'lg' (720px), 'xl' (900px) */
  size?: "sm" | "md" | "lg" | "xl";
  className?: string;
}

/**
 * Adaptive Modal Primitive.
 * Renders as a centered dialog on laptops/desktops, and transforms into a thumb-friendly
 * Bottom Sheet on mobile devices with safe-area support.
 */
export function AdaptiveModal({
  isOpen,
  onClose,
  title,
  description,
  children,
  size = "md",
  className = "",
}: AdaptiveModalProps) {
  useOverlayBehavior({ isOpen, onClose });

  if (!isOpen) return null;

  const sizeClasses = {
    sm: "md:max-w-md",
    md: "md:max-w-lg",
    lg: "md:max-w-2xl",
    xl: "md:max-w-4xl",
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end md:justify-center md:items-center">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs transition-opacity animate-fade-in"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Modal / Bottom Sheet Content */}
      <div
        role="dialog"
        aria-modal="true"
        className={`relative z-10 w-full bg-hospital-card shadow-2xl 
          /* Mobile styles: Bottom Sheet */
          rounded-t-3xl max-h-[90vh] flex flex-col pb-safe
          /* Desktop styles: Centered Dialog */
          md:rounded-2xl md:max-h-[85vh] md:pb-0 md:border md:border-hospital-border ${sizeClasses[size]} ${className}`}
      >
        {/* Mobile Swipe / Pull Handle Indicator */}
        <div className="flex md:hidden justify-center pt-3 pb-1">
          <div className="w-12 h-1.5 rounded-full bg-hospital-borderDark" />
        </div>

        {/* Header */}
        {(title || description) && (
          <div className="flex items-start justify-between px-5 pt-4 pb-3 border-b border-hospital-border/70">
            <div>
              {title && <h2 className="text-lg font-bold text-hospital-textMain">{title}</h2>}
              {description && (
                <p className="text-xs text-hospital-textSubtle mt-0.5">{description}</p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-full text-hospital-textSubtle hover:text-hospital-textMain hover:bg-hospital-surface transition-colors"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        )}

        {/* Body content */}
        <div className="p-5 overflow-y-auto custom-scrollbar flex-1">
          {children}
        </div>
      </div>
    </div>
  );
}

export default AdaptiveModal;
