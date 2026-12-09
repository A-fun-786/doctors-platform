"use client";

import { useEffect, useRef } from "react";

let nextOverlaySeq = 0;
const activeOverlayStack: string[] = [];

function removeOverlayFromStack(overlayId: string): void {
  const idx = activeOverlayStack.indexOf(overlayId);
  if (idx !== -1) {
    activeOverlayStack.splice(idx, 1);
  }
}

/**
 * Integrates an overlay (modal, drawer, dropdown, or inline edit mode) with
 * mobile/browser Back navigation (`popstate`).
 *
 * When `isOpen` becomes true, pushes a lightweight history state marker and
 * tracks stack depth across concurrent overlays. Pressing Back pops the top
 * overlay marker and invokes `onClose` without closing underlying overlays.
 * Closing via UI or navigation strips the marker with `replaceState` instead of
 * calling `history.back()`, avoiding races with Next.js router navigation.
 */
export function useBackHandler(isOpen: boolean, onClose: () => void): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const pushedRef = useRef(false);
  const activeIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isOpen || typeof window === "undefined") return;

    const overlayId = `dp_overlay_${++nextOverlaySeq}`;
    const prevState =
      window.history.state && typeof window.history.state === "object"
        ? (window.history.state as Record<string, unknown>)
        : {};

    try {
      window.history.pushState(
        { ...prevState, dpOverlayId: overlayId },
        "",
        window.location.href
      );
      activeOverlayStack.push(overlayId);
      pushedRef.current = true;
      activeIdRef.current = overlayId;
    } catch {
      pushedRef.current = false;
      activeIdRef.current = null;
      return;
    }

    const handlePopState = (event: PopStateEvent) => {
      if (!pushedRef.current || activeIdRef.current !== overlayId) return;

      const myIndex = activeOverlayStack.indexOf(overlayId);
      if (myIndex === -1) return;

      const stateOverlayId =
        event.state && typeof event.state === "object"
          ? (event.state as { dpOverlayId?: string }).dpOverlayId
          : undefined;
      const targetIndex = stateOverlayId
        ? activeOverlayStack.indexOf(stateOverlayId)
        : -1;

      if (targetIndex < myIndex) {
        removeOverlayFromStack(overlayId);
        pushedRef.current = false;
        activeIdRef.current = null;
        onCloseRef.current();
      }
    };

    window.addEventListener("popstate", handlePopState);

    return () => {
      window.removeEventListener("popstate", handlePopState);
      removeOverlayFromStack(overlayId);

      if (pushedRef.current && activeIdRef.current === overlayId) {
        pushedRef.current = false;
        activeIdRef.current = null;
        const currentState =
          window.history.state && typeof window.history.state === "object"
            ? (window.history.state as Record<string, unknown>)
            : null;
        if (currentState?.dpOverlayId === overlayId) {
          const nextState: Record<string, unknown> = { ...currentState };
          const remainingTopId =
            activeOverlayStack.length > 0
              ? activeOverlayStack[activeOverlayStack.length - 1]
              : undefined;
          if (remainingTopId) {
            nextState.dpOverlayId = remainingTopId;
          } else {
            delete nextState.dpOverlayId;
          }
          try {
            window.history.replaceState(nextState, "", window.location.href);
          } catch {
            // Ignore history replace errors in restricted contexts
          }
        }
      }
    };
  }, [isOpen]);
}
