"use client";

import React from "react";
import { X } from "lucide-react";
import { useOverlayBehavior } from "@/hooks/useOverlayBehavior";

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  icon?: React.ReactNode;
  maxWidth?: "sm" | "md" | "lg" | "xl";
  children: React.ReactNode;
}

const MAX_WIDTH_CLASSES: Record<NonNullable<ModalProps["maxWidth"]>, string> = {
  sm: "max-w-sm",
  md: "max-w-md",
  lg: "max-w-lg",
  xl: "max-w-xl",
};

export default function Modal({
  isOpen,
  onClose,
  title,
  icon,
  maxWidth = "md",
  children,
}: ModalProps) {
  useOverlayBehavior({ isOpen, onClose });

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/40 backdrop-blur-xs p-0 sm:p-4 md:p-6 overflow-hidden"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      role="dialog"
      aria-modal="true"
    >
      <div
        className={`bg-hospital-card rounded-t-2xl sm:rounded-3xl border border-hospital-border shadow-2xl w-full ${MAX_WIDTH_CLASSES[maxWidth]} max-h-[92vh] sm:max-h-[88vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200`}
      >
        {/* Sticky Modal Header */}
        {(title || icon) && (
          <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-hospital-border/70 shrink-0 bg-hospital-card">
            <div className="flex items-center gap-2 min-w-0 pr-2">
              {icon && <span className="shrink-0">{icon}</span>}
              {typeof title === "string" ? (
                <h3 className="text-base font-bold text-hospital-textMain truncate">{title}</h3>
              ) : (
                <div className="min-w-0">{title}</div>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-hospital-textSubtle hover:text-hospital-textMain hover:bg-hospital-surface rounded-xl transition-colors shrink-0 cursor-pointer"
              aria-label="Close dialog"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Scrollable Modal Body */}
        <div className="p-5 sm:p-6 overflow-y-auto custom-scrollbar flex-1 pb-safe">
          {children}
        </div>
      </div>
    </div>
  );
}
