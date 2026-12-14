/**
 * Centralized LIFO browser history coordinator for mobile Back button & swipe navigation.
 *
 * Ensures stacked overlays (modals, drawers, sheets, sub-views) unwind one layer per
 * browser Back press, preserves Next.js internal `history.state`, and notifies tab/step
 * subscribers only when no overlay consumed the `popstate` event.
 */

export const OVERLAY_STATE_KEY = "__dpOverlayId";

interface OverlayEntry {
  id: string;
  onClose: () => void;
}

type TabPopstateListener = (event: PopStateEvent) => void;

const overlayStack: OverlayEntry[] = [];
const tabListeners = new Set<TabPopstateListener>();
let pendingProgrammaticBack = 0;
let listenerAttached = false;

function handleGlobalPopstate(event: PopStateEvent): void {
  if (pendingProgrammaticBack > 0) {
    pendingProgrammaticBack -= 1;
    return;
  }

  if (overlayStack.length > 0) {
    const top = overlayStack.pop();
    if (top) {
      top.onClose();
    }
    return;
  }

  tabListeners.forEach((listener) => {
    listener(event);
  });
}

function ensureListener(): void {
  if (typeof window === "undefined" || listenerAttached) return;
  window.addEventListener("popstate", handleGlobalPopstate);
  listenerAttached = true;
}

/**
 * Push an overlay onto the LIFO stack and record a synthetic history entry
 * while preserving Next.js's existing `history.state`.
 */
export function pushOverlay(id: string, onClose: () => void): void {
  if (typeof window === "undefined") return;
  ensureListener();

  const existingIdx = overlayStack.findIndex((entry) => entry.id === id);
  if (existingIdx !== -1) {
    overlayStack[existingIdx] = { id, onClose };
    return;
  }

  overlayStack.push({ id, onClose });
  const prevState =
    window.history.state && typeof window.history.state === "object"
      ? window.history.state
      : {};
  window.history.pushState({ ...prevState, [OVERLAY_STATE_KEY]: id }, "");
}

/**
 * Remove an overlay from the stack when closed via UI (X / Cancel / Escape / unmount).
 * Only calls `history.back()` if the current top history entry belongs to `id`,
 * preventing state-swap races and overshoots into `/login`.
 */
export function popOverlay(id: string): void {
  if (typeof window === "undefined") return;

  const idx = overlayStack.findIndex((entry) => entry.id === id);
  if (idx === -1) return;

  overlayStack.splice(idx, 1);

  const currentState = window.history.state as Record<string, unknown> | null;
  if (currentState && currentState[OVERLAY_STATE_KEY] === id) {
    pendingProgrammaticBack += 1;
    window.history.back();
  }
}

/**
 * Clear all active overlays before programmatic route exits (e.g., logout)
 * so unmounting overlays do not trigger `history.back()`.
 */
export function resetOverlayStack(): void {
  overlayStack.length = 0;
  pendingProgrammaticBack = 0;
}

/**
 * Subscribe to `popstate` events not consumed by an overlay (used by tab/step sync).
 */
export function subscribeTabPopstate(listener: TabPopstateListener): () => void {
  ensureListener();
  tabListeners.add(listener);
  return () => {
    tabListeners.delete(listener);
  };
}

/** Test-only helper to inspect stack size and reset module state. */
export function _getOverlayStackSize(): number {
  return overlayStack.length;
}
