"use client";

import { useEffect, type RefObject } from "react";

export interface UseDismissableOptions {
  /** Whether the popover / dropdown is currently open. */
  isOpen: boolean;
  /** Callback invoked when clicking outside or pressing Escape. */
  onClose: () => void;
  /** Ref to the container element that bounds "inside" interactions. */
  containerRef: RefObject<HTMLElement | null>;
}

/**
 * Closes popovers, dropdowns, and comboboxes on outside pointer press or Escape key.
 */
export function useDismissable({
  isOpen,
  onClose,
  containerRef,
}: UseDismissableOptions): void {
  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (containerRef.current && target && !containerRef.current.contains(target)) {
        onClose();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, onClose, containerRef]);
}

export default useDismissable;
