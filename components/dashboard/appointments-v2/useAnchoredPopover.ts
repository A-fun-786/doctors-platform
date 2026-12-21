"use client";

import { RefObject, useEffect, useLayoutEffect, useState } from "react";

export interface PopoverCoords {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight?: number;
}

interface UseAnchoredPopoverOptions {
  anchorEl: HTMLElement | null;
  containerRef: RefObject<HTMLElement | null>;
  isOpen: boolean;
  onClose: () => void;
  minWidth?: number;
  fixedWidth?: number;
  estimatedHeight?: number;
  maxHeight?: number;
  centerOnMobile?: boolean;
}

/**
 * Shared hook for anchored popovers (Doctor, Date, Time pickers).
 * Computes viewport-clamped coordinates synchronously in useLayoutEffect (zero flicker)
 * and registers outside-click, Escape, and window-resize dismiss handlers.
 */
export function useAnchoredPopover({
  anchorEl,
  containerRef,
  isOpen,
  onClose,
  minWidth = 240,
  fixedWidth,
  estimatedHeight = 220,
  maxHeight,
  centerOnMobile = false,
}: UseAnchoredPopoverOptions): PopoverCoords | null {
  const [coords, setCoords] = useState<PopoverCoords | null>(null);

  useLayoutEffect(() => {
    if (!isOpen || !anchorEl) {
      setCoords(null);
      return;
    }

    const rect = anchorEl.getBoundingClientRect();
    const isMobile = window.innerWidth < 700;
    const rawWidth = fixedWidth ?? Math.max(rect.width, minWidth);
    const width = Math.min(rawWidth, window.innerWidth - 16);

    const left =
      centerOnMobile && isMobile
        ? Math.max(8, Math.round((window.innerWidth - width) / 2))
        : Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));

    const below = window.innerHeight - rect.bottom - 14;
    const above = rect.top - 14;

    if (centerOnMobile && isMobile && below < estimatedHeight && above < estimatedHeight) {
      setCoords({
        left,
        width,
        top: Math.max(12, Math.round((window.innerHeight - estimatedHeight) / 2)),
        ...(maxHeight ? { maxHeight: Math.min(maxHeight, window.innerHeight - 24) } : {}),
      });
      return;
    }

    const openUp = below < estimatedHeight && above > below;
    const computedMaxHeight = maxHeight
      ? Math.max(160, Math.min(maxHeight, openUp ? above : below))
      : undefined;

    setCoords({
      left,
      width,
      ...(computedMaxHeight !== undefined ? { maxHeight: computedMaxHeight } : {}),
      ...(openUp
        ? { bottom: window.innerHeight - rect.top + 6 }
        : { top: rect.bottom + 6 }),
    });
  }, [isOpen, anchorEl, minWidth, fixedWidth, estimatedHeight, maxHeight, centerOnMobile]);

  useEffect(() => {
    if (!isOpen || !anchorEl) return;

    const handleDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (containerRef.current?.contains(target) || anchorEl.contains(target)) {
        return;
      }
      onClose();
    };

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        anchorEl.focus();
      }
    };

    document.addEventListener("mousedown", handleDown, true);
    document.addEventListener("keydown", handleKey, true);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("mousedown", handleDown, true);
      document.removeEventListener("keydown", handleKey, true);
      window.removeEventListener("resize", onClose);
    };
  }, [isOpen, anchorEl, containerRef, onClose]);

  return coords;
}
