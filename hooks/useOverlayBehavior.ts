"use client";

import { useEffect, useRef } from "react";
import { useBackOverlay } from "@/hooks/useBackOverlay";

export interface UseOverlayBehaviorOptions {
  isOpen: boolean;
  onClose: () => void;
  closeOnBack?: boolean;
  closeOnEscape?: boolean;
  lockBodyScroll?: boolean;
}

/**
 * Shared behavior hook for overlay primitives (Modal, AdaptiveModal, CalendarDrawer,
 * MobileBottomSheet): coordinates Back-button unwinding, Escape key closing, and
 * body scroll locking in one place.
 */
export function useOverlayBehavior({
  isOpen,
  onClose,
  closeOnBack = true,
  closeOnEscape = true,
  lockBodyScroll = true,
}: UseOverlayBehaviorOptions): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useBackOverlay(isOpen, onClose, closeOnBack);

  useEffect(() => {
    if (!isOpen || !closeOnEscape) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onCloseRef.current();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, closeOnEscape]);

  useEffect(() => {
    if (!isOpen || !lockBodyScroll) return;

    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = originalOverflow;
    };
  }, [isOpen, lockBodyScroll]);
}
