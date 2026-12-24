"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Download, Loader2, Printer, SlidersHorizontal, X } from "lucide-react";
import {
  ApiError,
  fetchEncounterPrescriptionPdf,
  type PdfBlobResult,
  type RxLetterheadMode,
  type RxPaperSize,
  type RxPdfOptions,
} from "@/lib/api";
import { logger } from "@/lib/logger";

export type PrintControlAction = "download" | "print";

export interface PrescriptionPrintControlsProps {
  encounterId: string;
  defaultPaperSize?: RxPaperSize;
  defaultLetterheadMode?: RxLetterheadMode;
  defaultIncludeVitals?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  compact?: boolean;
  showOptionsToggle?: boolean;
  onSuccess?: (action: PrintControlAction, result: PdfBlobResult) => void;
  onError?: (error: Error) => void;
  fetchPdf?: (encounterId: string, options?: RxPdfOptions) => Promise<PdfBlobResult>;
  className?: string;
}

const PAPER_OPTIONS: readonly { value: RxPaperSize; label: string }[] = [
  { value: "A4", label: "A4" },
  { value: "A5", label: "A5" },
];

const LETTERHEAD_OPTIONS: readonly { value: RxLetterheadMode; label: string }[] = [
  { value: "digital", label: "Digital Header" },
  { value: "preprinted", label: "Pre-printed Letterhead" },
];

function downloadPdfBlob(result: PdfBlobResult, registerCleanup: (fn: () => void) => () => void): void {
  if (typeof document === "undefined" || typeof URL === "undefined") return;
  const objectUrl = URL.createObjectURL(result.blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = result.filename || "prescription.pdf";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  let timerId: ReturnType<typeof setTimeout> | null = null;
  const release = registerCleanup(() => {
    if (timerId !== null) clearTimeout(timerId);
    anchor.parentNode?.removeChild(anchor);
    URL.revokeObjectURL(objectUrl);
  });
  try {
    anchor.click();
  } finally {
    timerId = setTimeout(release, 150);
  }
}

function printPdfBlob(result: PdfBlobResult, registerCleanup: (fn: () => void) => () => void): void {
  if (typeof document === "undefined" || typeof URL === "undefined") return;
  const objectUrl = URL.createObjectURL(result.blob);
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
  let fallbackOpened = false;
  let cleanupTimer: ReturnType<typeof setTimeout> | null = null;
  const release = registerCleanup(() => {
    if (cleanupTimer !== null) clearTimeout(cleanupTimer);
    iframe.parentNode?.removeChild(iframe);
    URL.revokeObjectURL(objectUrl);
  });
  const openFallbackTab = () => {
    if (fallbackOpened) return;
    fallbackOpened = true;
    if (typeof window !== "undefined") window.open(objectUrl, "_blank", "noopener,noreferrer");
    cleanupTimer = setTimeout(release, 1000);
  };
  iframe.onload = () => {
    try {
      const win = iframe.contentWindow;
      if (win && typeof win.print === "function") {
        win.focus();
        win.print();
        cleanupTimer = setTimeout(release, 1000);
        return;
      }
      openFallbackTab();
    } catch {
      openFallbackTab();
    }
  };
  iframe.onerror = openFallbackTab;
  iframe.src = objectUrl;
  document.body.appendChild(iframe);
}

/**
 * Reusable prop-driven controls for downloading or printing encounter Rx PDFs
 * with per-print layout overrides (paper size, letterhead mode, and vitals).
 */
export default function PrescriptionPrintControls({
  encounterId,
  defaultPaperSize = "A4",
  defaultLetterheadMode = "digital",
  defaultIncludeVitals = true,
  disabled = false,
  disabledReason,
  compact = false,
  showOptionsToggle = true,
  onSuccess,
  onError,
  fetchPdf = fetchEncounterPrescriptionPdf,
  className = "",
}: PrescriptionPrintControlsProps) {
  const [paperSize, setPaperSize] = useState<RxPaperSize>(defaultPaperSize);
  const [letterheadMode, setLetterheadMode] = useState<RxLetterheadMode>(defaultLetterheadMode);
  const [includeVitals, setIncludeVitals] = useState<boolean>(defaultIncludeVitals);
  const [optionsOpen, setOptionsOpen] = useState<boolean>(!compact);
  const [activeAction, setActiveAction] = useState<PrintControlAction | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const cleanupCallbacksRef = useRef<Set<() => void>>(new Set());

  useEffect(() => setPaperSize(defaultPaperSize), [defaultPaperSize]);
  useEffect(() => setLetterheadMode(defaultLetterheadMode), [defaultLetterheadMode]);
  useEffect(() => setIncludeVitals(defaultIncludeVitals), [defaultIncludeVitals]);

  useEffect(() => {
    const cleanups = cleanupCallbacksRef.current;
    return () => {
      for (const cleanup of Array.from(cleanups)) cleanup();
      cleanups.clear();
    };
  }, []);

  const registerCleanup = useCallback((fn: () => void) => {
    cleanupCallbacksRef.current.add(fn);
    return () => {
      fn();
      cleanupCallbacksRef.current.delete(fn);
    };
  }, []);

  const handleAction = async (action: PrintControlAction) => {
    if (disabled || activeAction !== null || !encounterId) return;
    setErrorMessage(null);
    setActiveAction(action);

    try {
      const result = await fetchPdf(encounterId, {
        paper: paperSize,
        letterhead: letterheadMode,
        includeVitals,
      });
      if (action === "download") downloadPdfBlob(result, registerCleanup);
      else printPdfBlob(result, registerCleanup);

      logger.info("PrescriptionPrintControls", "Generated encounter Rx PDF", {
        encounterId,
        action,
        paper: paperSize,
        letterhead: letterheadMode,
        includeVitals,
      });
      onSuccess?.(action, result);
    } catch (err: unknown) {
      const normalized =
        err instanceof Error ? err : new Error("Unable to generate prescription PDF.");
      const status = err instanceof ApiError ? err.status : undefined;
      setErrorMessage(normalized.message);
      logger.warn("PrescriptionPrintControls", "Encounter Rx PDF request failed", {
        encounterId,
        action,
        status,
      });
      onError?.(normalized);
    } finally {
      setActiveAction(null);
    }
  };

  const isLoading = activeAction !== null;
  const isDisabled = disabled || isLoading;
  const actionTitle = disabled && disabledReason ? disabledReason : undefined;
  const buttonPadding = compact ? "px-2.5 py-1.5 text-xs" : "px-3.5 py-2 text-xs sm:text-sm";
  const baseFocus = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed";

  return (
    <div
      className={`flex flex-col gap-2 ${className}`.trim()}
      data-testid="prescription-print-controls"
      data-compact={compact ? "true" : "false"}
      data-default-paper={defaultPaperSize}
      data-default-letterhead={defaultLetterheadMode}
    >
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button" onClick={() => void handleAction("print")} disabled={isDisabled}
          aria-busy={activeAction === "print"} aria-label="Print Rx" title={actionTitle}
          className={`inline-flex items-center gap-1.5 rounded-xl bg-brand-600 font-semibold text-white hover:bg-brand-700 ${baseFocus} ${buttonPadding}`}
        >
          {activeAction === "print" ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Printer className="w-3.5 h-3.5" aria-hidden="true" />}
          <span>Print Rx</span>
        </button>

        <button
          type="button" onClick={() => void handleAction("download")} disabled={isDisabled}
          aria-busy={activeAction === "download"} aria-label="Download PDF" title={actionTitle}
          className={`inline-flex items-center gap-1.5 rounded-xl border border-hospital-borderDark bg-hospital-card font-semibold text-hospital-textMain hover:bg-hospital-surface ${baseFocus} ${buttonPadding}`}
        >
          {activeAction === "download" ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Download className="w-3.5 h-3.5" aria-hidden="true" />}
          <span>Download PDF</span>
        </button>

        {showOptionsToggle && (
          <button
            type="button" onClick={() => setOptionsOpen((prev) => !prev)} disabled={isDisabled}
            aria-expanded={optionsOpen} aria-label="Print layout options" title={actionTitle ?? "Print layout options"}
            className={`inline-flex items-center gap-1.5 rounded-xl border border-hospital-border bg-hospital-surface font-medium text-hospital-textMuted hover:text-hospital-textMain hover:border-hospital-borderDark ${baseFocus} ${buttonPadding}`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
            {!compact && <span>Options</span>}
          </button>
        )}
      </div>

      {optionsOpen && (
        <div
          className="rounded-xl border border-hospital-border bg-hospital-surface/70 px-3 py-2.5 flex flex-wrap items-center gap-3 text-xs"
          role="group" aria-label="Prescription print options"
        >
          <label className="inline-flex items-center gap-1.5 text-hospital-textMuted font-medium">
            <span>Paper</span>
            <select
              aria-label="Paper size" value={paperSize} disabled={isDisabled}
              onChange={(e) => setPaperSize(e.target.value as RxPaperSize)}
              className="rounded-lg border border-hospital-border bg-hospital-card px-2 py-1 text-xs font-semibold text-hospital-textMain focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:opacity-60"
            >
              {PAPER_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
            </select>
          </label>
          <label className="inline-flex items-center gap-1.5 text-hospital-textMuted font-medium">
            <span>Header</span>
            <select
              aria-label="Letterhead mode" value={letterheadMode} disabled={isDisabled}
              onChange={(e) => setLetterheadMode(e.target.value as RxLetterheadMode)}
              className="rounded-lg border border-hospital-border bg-hospital-card px-2 py-1 text-xs font-semibold text-hospital-textMain focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:opacity-60"
            >
              {LETTERHEAD_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
            </select>
          </label>
          <label className="inline-flex items-center gap-1.5 text-hospital-textMain font-medium cursor-pointer select-none">
            <input
              type="checkbox" checked={includeVitals} disabled={isDisabled}
              onChange={(e) => setIncludeVitals(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-hospital-borderDark text-brand-600 focus:ring-brand-500 disabled:opacity-60"
            />
            <span>Include Vitals</span>
          </label>
        </div>
      )}

      {disabled && disabledReason && (
        <p role="note" className="text-xs text-hospital-textSubtle">{disabledReason}</p>
      )}

      {errorMessage && (
        <div role="alert" aria-live="assertive" className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
          <span className="inline-flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 shrink-0 text-rose-600" aria-hidden="true" />
            <span>{errorMessage}</span>
          </span>
          <button type="button" onClick={() => setErrorMessage(null)} aria-label="Dismiss error" className="text-rose-700 hover:text-rose-900 cursor-pointer">
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
