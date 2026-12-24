import type { PdfBlobResult } from "@/lib/api";

export const PRINT_FALLBACK_CLEANUP_MS = 60_000;

export type RegisterCleanupFn = (fn: () => void) => () => void;

function createManagedBlobSession(
  blob: Blob,
  registerCleanup: RegisterCleanupFn,
  onRelease: () => void
) {
  const objectUrl = URL.createObjectURL(blob);
  let released = false;
  let timerId: ReturnType<typeof setTimeout> | null = null;
  const release = registerCleanup(() => {
    if (released) return;
    released = true;
    if (timerId !== null) clearTimeout(timerId);
    onRelease();
    URL.revokeObjectURL(objectUrl);
  });
  const scheduleRelease = (delayMs: number) => {
    if (released) return;
    if (timerId !== null) clearTimeout(timerId);
    timerId = setTimeout(release, delayMs);
  };
  return { objectUrl, release, scheduleRelease, isReleased: () => released };
}

/** Trigger an anchor-based download for a fetched PDF blob and revoke its URL afterward. */
export function downloadPdfBlob(result: PdfBlobResult, registerCleanup: RegisterCleanupFn): void {
  if (typeof document === "undefined" || typeof URL === "undefined") return;
  const anchor = document.createElement("a");
  const session = createManagedBlobSession(result.blob, registerCleanup, () => {
    anchor.parentNode?.removeChild(anchor);
  });
  anchor.href = session.objectUrl;
  anchor.download = result.filename || "prescription.pdf";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    session.scheduleRelease(150);
  }
}

/**
 * Print a fetched PDF blob via a hidden iframe (`afterprint` + long safety-net cleanup),
 * falling back to opening a new tab when inline iframe printing is blocked.
 */
export function printPdfBlob(result: PdfBlobResult, registerCleanup: RegisterCleanupFn): void {
  if (typeof document === "undefined" || typeof URL === "undefined") return;
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
  let fallbackOpened = false;
  let boundWin: Window | null = null;
  const onAfterPrint = () => session.release();
  const session = createManagedBlobSession(result.blob, registerCleanup, () => {
    if (boundWin && typeof boundWin.removeEventListener === "function") {
      boundWin.removeEventListener("afterprint", onAfterPrint);
    }
    iframe.parentNode?.removeChild(iframe);
  });
  const openFallbackTab = () => {
    if (fallbackOpened || session.isReleased()) return;
    fallbackOpened = true;
    iframe.parentNode?.removeChild(iframe);
    if (typeof window !== "undefined") window.open(session.objectUrl, "_blank", "noopener,noreferrer");
    session.scheduleRelease(PRINT_FALLBACK_CLEANUP_MS);
  };
  iframe.onload = () => {
    try {
      const win = iframe.contentWindow;
      if (win && typeof win.print === "function") {
        boundWin = win;
        if (typeof win.addEventListener === "function") {
          win.addEventListener("afterprint", onAfterPrint, { once: true });
        }
        win.focus();
        win.print();
        session.scheduleRelease(PRINT_FALLBACK_CLEANUP_MS);
        return;
      }
      openFallbackTab();
    } catch {
      openFallbackTab();
    }
  };
  iframe.onerror = openFallbackTab;
  iframe.src = session.objectUrl;
  document.body.appendChild(iframe);
}
