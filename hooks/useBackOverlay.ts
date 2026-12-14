"use client";

import { useEffect, useId, useRef } from "react";
import { popOverlay, pushOverlay } from "@/lib/historyStack";

/**
 * Registers an open overlay/sub-view with the centralized LIFO Back-button stack.
 * Safe under React Strict Mode and keeps the latest `onClose` callback via ref.
 */
export function useBackOverlay(
  isOpen: boolean,
  onClose: () => void,
  enabled = true
): void {
  const overlayId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen || !enabled) return;

    pushOverlay(overlayId, () => {
      onCloseRef.current();
    });

    return () => {
      popOverlay(overlayId);
    };
  }, [isOpen, enabled, overlayId]);
}
