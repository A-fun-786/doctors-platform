"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Download,
  FileImage,
  FileText,
  Loader2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  fetchEmrAttachmentBlob,
  type EmrAttachmentItem,
} from "@/lib/api";
import Badge from "@/components/ui/Badge";
import Modal from "@/components/ui/Modal";
import StatusBanner from "@/components/ui/StatusBanner";
import {
  formatAttachmentFileSize,
  getEmrAttachmentCategoryLabel,
  isPdfAttachment,
} from "./emrAttachmentConstants";

export interface EmrAttachmentLightboxProps {
  isOpen: boolean;
  attachment: EmrAttachmentItem | null;
  onClose: () => void;
  fetchBlob?: typeof fetchEmrAttachmentBlob;
}

/**
 * Reusable modal lightbox for authenticated private EMR attachment preview (PDF iframe or zoomable image).
 */
export default function EmrAttachmentLightbox({
  isOpen,
  attachment,
  onClose,
  fetchBlob = fetchEmrAttachmentBlob,
}: EmrAttachmentLightboxProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [blobData, setBlobData] = useState<Blob | null>(null);
  const [resolvedMime, setResolvedMime] = useState<string>("");
  const [resolvedFilename, setResolvedFilename] = useState<string>("");
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [zoomed, setZoomed] = useState<boolean>(false);
  const activeUrlRef = useRef<string | null>(null);

  const revokeCurrentUrl = () => {
    if (activeUrlRef.current) {
      URL.revokeObjectURL(activeUrlRef.current);
      activeUrlRef.current = null;
    }
  };

  useEffect(() => {
    revokeCurrentUrl();
    setObjectUrl(null);
    setBlobData(null);
    setResolvedMime("");
    setResolvedFilename("");
    setError(null);
    setZoomed(false);

    if (!isOpen || !attachment) {
      setIsLoading(false);
      return;
    }

    const controller = new AbortController();
    let active = true;
    setIsLoading(true);

    void fetchBlob(attachment.id, {
      disposition: "inline",
      signal: controller.signal,
    })
      .then((result) => {
        if (!active || controller.signal.aborted) return;
        const nextUrl = URL.createObjectURL(result.blob);
        activeUrlRef.current = nextUrl;
        setObjectUrl(nextUrl);
        setBlobData(result.blob);
        setResolvedMime(result.contentType || attachment.mime_type || "");
        setResolvedFilename(
          result.filename || attachment.original_filename || "attachment"
        );
      })
      .catch((err: unknown) => {
        if (!active || controller.signal.aborted) return;
        const msg =
          err instanceof Error && err.message
            ? err.message
            : "Unable to load attachment preview.";
        setError(msg);
      })
      .finally(() => {
        if (active && !controller.signal.aborted) {
          setIsLoading(false);
        }
      });

    return () => {
      active = false;
      controller.abort();
      revokeCurrentUrl();
    };
  }, [isOpen, attachment, fetchBlob]);

  if (!isOpen || !attachment) {
    return null;
  }

  const displayTitle =
    attachment.title?.trim() || attachment.original_filename || "Attachment Preview";
  const effectiveMime = resolvedMime || attachment.mime_type || "";
  const effectiveFilename =
    resolvedFilename || attachment.original_filename || "attachment";
  const isPdf = isPdfAttachment(effectiveMime, effectiveFilename);
  const categoryLabel = getEmrAttachmentCategoryLabel(attachment.category);
  const formattedSize = formatAttachmentFileSize(attachment.file_size_bytes);

  const handleDownload = () => {
    if (!blobData || typeof document === "undefined") return;
    const downloadUrl = URL.createObjectURL(blobData);
    try {
      const link = document.createElement("a");
      link.href = downloadUrl;
      link.download = effectiveFilename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } finally {
      // Defer revocation so Safari/Firefox can initiate the download before the blob URL is invalidated.
      setTimeout(() => {
        URL.revokeObjectURL(downloadUrl);
      }, 60_000);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="xl"
      icon={
        isPdf ? (
          <FileText className="w-5 h-5 text-brand-700" aria-hidden="true" />
        ) : (
          <FileImage className="w-5 h-5 text-brand-700" aria-hidden="true" />
        )
      }
      title={
        <div className="min-w-0">
          <h3 className="text-base font-bold text-hospital-textMain truncate">
            {displayTitle}
          </h3>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-hospital-textSubtle">
            <Badge variant="default">{categoryLabel}</Badge>
            <span className="truncate">{effectiveFilename}</span>
            <span aria-hidden="true">·</span>
            <span>{formattedSize}</span>
            <span aria-hidden="true">·</span>
            <span>{isPdf ? "PDF Document" : "Image"}</span>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {error && (
          <StatusBanner
            variant="error"
            message={error}
            onDismiss={() => setError(null)}
          />
        )}

        {isLoading && (
          <div
            role="status"
            aria-live="polite"
            className="flex flex-col items-center justify-center gap-3 rounded-xl border border-hospital-border bg-hospital-surface py-16 text-hospital-textMuted"
          >
            <Loader2 className="w-6 h-6 animate-spin text-brand-600" aria-hidden="true" />
            <p className="text-sm font-medium">Loading private attachment...</p>
          </div>
        )}

        {!isLoading && !error && objectUrl && isPdf && (
          <iframe
            src={objectUrl}
            title={displayTitle}
            className="w-full h-[70vh] rounded-xl border border-hospital-border bg-hospital-surface"
          />
        )}

        {!isLoading && !error && objectUrl && !isPdf && (
          <div className="space-y-2">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setZoomed((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-hospital-border bg-hospital-surface px-3 py-1.5 text-xs font-semibold text-hospital-textMain hover:bg-brand-50 hover:border-brand-300 transition-colors cursor-pointer"
              >
                {zoomed ? (
                  <>
                    <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
                    Fit to Frame
                  </>
                ) : (
                  <>
                    <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
                    Zoom In
                  </>
                )}
              </button>
            </div>
            <div className="max-h-[70vh] overflow-auto rounded-xl border border-hospital-border bg-hospital-surface p-3 flex items-center justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={objectUrl}
                alt={displayTitle}
                className={
                  zoomed
                    ? "max-w-none w-[150%] rounded-lg object-contain"
                    : "max-h-[65vh] max-w-full rounded-lg object-contain"
                }
              />
            </div>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-hospital-border">
          <button
            type="button"
            onClick={handleDownload}
            disabled={!blobData || isLoading || !attachment.can_download}
            className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Download
          </button>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center rounded-xl border border-hospital-border bg-hospital-card px-4 py-2 text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface transition-colors cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </Modal>
  );
}
