"use client";

import React, { useEffect, useRef, useState } from "react";
import { Eye, FileImage, FileText, Loader2, Paperclip, RefreshCw, Trash2, Upload } from "lucide-react";
import {
  deleteEmrAttachment,
  fetchEmrAttachmentBlob,
  uploadEmrAttachment,
  type EmrAttachmentCategory,
  type EmrAttachmentDeleteResponse,
  type EmrAttachmentItem,
} from "@/lib/api";
import Badge from "@/components/ui/Badge";
import Card from "@/components/ui/Card";
import StatusBanner from "@/components/ui/StatusBanner";
import EmrAttachmentLightbox from "./EmrAttachmentLightbox";
import {
  EMR_ATTACHMENT_ACCEPT,
  EMR_ATTACHMENT_CATEGORIES,
  EMR_ATTACHMENT_MAX_COUNT,
  formatAttachmentFileSize,
  getEmrAttachmentCategoryLabel,
  isPdfAttachment,
  validateEmrAttachmentClientFile,
} from "./emrAttachmentConstants";

export interface EmrAttachmentsPanelProps {
  encounterId: string;
  encounterStatus: string;
  attachments: EmrAttachmentItem[];
  canUpload: boolean;
  isAdmin?: boolean;
  maxAttachments?: number;
  isLoading?: boolean;
  onUploaded?: (item: EmrAttachmentItem) => void;
  onDeleted?: (deleted: EmrAttachmentDeleteResponse) => void;
  onRefresh?: () => void;
  uploadFn?: typeof uploadEmrAttachment;
  deleteFn?: typeof deleteEmrAttachment;
  fetchBlobFn?: typeof fetchEmrAttachmentBlob;
}

/** Prop-driven EMR clinical attachments panel for uploading, listing, previewing, and deleting private files. */
export default function EmrAttachmentsPanel({
  encounterId,
  encounterStatus,
  attachments,
  canUpload,
  isAdmin = false,
  maxAttachments = EMR_ATTACHMENT_MAX_COUNT,
  isLoading = false,
  onUploaded,
  onDeleted,
  onRefresh,
  uploadFn = uploadEmrAttachment,
  deleteFn = deleteEmrAttachment,
  fetchBlobFn = fetchEmrAttachmentBlob,
}: EmrAttachmentsPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const prevEncounterIdRef = useRef<string>(encounterId);
  const [category, setCategory] = useState<EmrAttachmentCategory>("LAB_REPORT");
  const [title, setTitle] = useState<string>("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [banner, setBanner] = useState<{ variant: "success" | "error"; message: string } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState<string>("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [previewItem, setPreviewItem] = useState<EmrAttachmentItem | null>(null);

  useEffect(() => {
    if (prevEncounterIdRef.current === encounterId) return;
    prevEncounterIdRef.current = encounterId;
    setCategory("LAB_REPORT");
    setSelectedFile(null);
    setTitle("");
    setIsUploading(false);
    setBanner(null);
    setConfirmDeleteId(null);
    setDeleteReason("");
    setDeletingId(null);
    setPreviewItem(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, [encounterId]);

  const isDraft = encounterStatus === "DRAFT";
  const limitReached = attachments.length >= maxAttachments;
  const uploadDisabled = limitReached || isUploading;

  const handleFilePicked = (file: File | null) => {
    setBanner(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    const validationError = validateEmrAttachmentClientFile(file);
    if (validationError) {
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setBanner({ variant: "error", message: validationError });
      return;
    }
    setSelectedFile(file);
  };

  const handleUpload = async () => {
    if (uploadDisabled || !selectedFile) return;
    const validationError = validateEmrAttachmentClientFile(selectedFile);
    if (validationError) {
      setBanner({ variant: "error", message: validationError });
      return;
    }
    const targetEncounterId = encounterId;
    setIsUploading(true);
    setBanner(null);
    try {
      const created = await uploadFn(targetEncounterId, { file: selectedFile, category, title: title.trim() || undefined });
      if (prevEncounterIdRef.current === targetEncounterId) {
        setSelectedFile(null);
        setTitle("");
        if (fileInputRef.current) fileInputRef.current.value = "";
        setBanner({ variant: "success", message: "Attachment uploaded securely." });
      }
      onUploaded?.(created);
    } catch (err: unknown) {
      if (prevEncounterIdRef.current === targetEncounterId) setBanner({ variant: "error", message: err instanceof Error && err.message ? err.message : "Failed to upload attachment." });
    } finally {
      if (prevEncounterIdRef.current === targetEncounterId) setIsUploading(false);
    }
  };

  const handleConfirmDelete = async (item: EmrAttachmentItem) => {
    if (!isDraft && !deleteReason.trim()) {
      setBanner({ variant: "error", message: "A deletion reason is required for locked encounters." });
      return;
    }
    const targetEncounterId = encounterId;
    setDeletingId(item.id);
    setBanner(null);
    try {
      const deleted = await deleteFn(item.id, !isDraft ? deleteReason.trim() : undefined);
      if (prevEncounterIdRef.current === targetEncounterId) {
        setConfirmDeleteId(null);
        setDeleteReason("");
        setBanner({ variant: "success", message: "Attachment removed." });
      }
      onDeleted?.(deleted);
    } catch (err: unknown) {
      if (prevEncounterIdRef.current === targetEncounterId) setBanner({ variant: "error", message: err instanceof Error && err.message ? err.message : "Failed to remove attachment." });
    } finally {
      if (prevEncounterIdRef.current === targetEncounterId) setDeletingId(null);
    }
  };

  return (
    <Card className="p-4 sm:p-5 bg-hospital-card border-hospital-border space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-brand-50 text-brand-700 border border-brand-100 flex items-center justify-center shrink-0">
            <Paperclip className="w-4 h-4" aria-hidden="true" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-hospital-textMain">Clinical Attachments</h3>
            <p className="text-xs text-hospital-textSubtle">
              Private lab reports, scans, and prescriptions (PDF, JPG, PNG, WEBP up to 10 MB)
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={limitReached ? "warning" : "outline"}>{attachments.length} / {maxAttachments}</Badge>
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={isLoading}
              aria-label="Refresh attachments"
              className="inline-flex items-center gap-1 rounded-xl border border-hospital-border bg-hospital-surface px-2.5 py-1.5 text-xs font-semibold text-hospital-textMain hover:bg-brand-50 hover:border-brand-300 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} aria-hidden="true" />
              Refresh
            </button>
          )}
        </div>
      </div>

      {banner && <StatusBanner variant={banner.variant} message={banner.message} onDismiss={() => setBanner(null)} />}

      {!isDraft && (
        <div className="rounded-xl border border-hospital-border bg-hospital-surface px-3.5 py-2.5 text-xs text-hospital-textMuted">
          Encounter is locked ({encounterStatus}). New uploads are disabled.
          {isAdmin ? " Admins may still remove attachments with a reason." : ""}
        </div>
      )}

      {canUpload && isDraft && (
        <div className="rounded-2xl border border-hospital-border bg-hospital-surface p-3.5 sm:p-4 space-y-3">
          {limitReached && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
              Attachment limit reached ({attachments.length} / {maxAttachments}). Remove an existing file to upload another.
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-hospital-textMain">Category</span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as EmrAttachmentCategory)}
                disabled={uploadDisabled}
                className="w-full h-10 rounded-xl border border-hospital-border bg-hospital-card px-3 text-xs sm:text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:opacity-50"
              >
                {EMR_ATTACHMENT_CATEGORIES.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-hospital-textMain">Title (Optional)</span>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                disabled={uploadDisabled}
                maxLength={200}
                placeholder="e.g., CBC Lab Report"
                className="w-full h-10 rounded-xl border border-hospital-border bg-hospital-card px-3 text-xs sm:text-sm text-hospital-textMain placeholder:text-hospital-textSubtle focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:opacity-50"
              />
            </label>
          </div>
          <div
            onDragOver={(e) => { if (!uploadDisabled) e.preventDefault(); }}
            onDrop={(e) => { e.preventDefault(); if (!uploadDisabled) handleFilePicked(e.dataTransfer.files?.[0] ?? null); }}
            className={`rounded-xl border-2 border-dashed p-3.5 text-center transition-colors ${
              uploadDisabled ? "border-hospital-border bg-hospital-card/60 opacity-60 cursor-not-allowed" : "border-brand-200 bg-hospital-card hover:border-brand-400"
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept={EMR_ATTACHMENT_ACCEPT}
              disabled={uploadDisabled}
              onChange={(e) => handleFilePicked(e.target.files?.[0] ?? null)}
              aria-label="Choose attachment file"
              className="sr-only"
              id={`emr-attachment-file-${encounterId}`}
            />
            <label htmlFor={`emr-attachment-file-${encounterId}`} className={`flex flex-col items-center gap-1 ${uploadDisabled ? "cursor-not-allowed" : "cursor-pointer"}`}>
              <Upload className="w-4 h-4 text-brand-700" aria-hidden="true" />
              <span className="text-xs font-semibold text-hospital-textMain">
                {selectedFile ? `${selectedFile.name} (${formatAttachmentFileSize(selectedFile.size)})` : "Drop a PDF, JPG, PNG, or WEBP file here, or click to browse"}
              </span>
              <span className="text-[11px] text-hospital-textSubtle">Maximum 10 MB per file · Up to {maxAttachments} files per encounter</span>
            </label>
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleUpload}
              disabled={uploadDisabled || !selectedFile}
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              {isUploading ? <><Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> Uploading...</> : <><Upload className="w-3.5 h-3.5" aria-hidden="true" /> Upload Attachment</>}
            </button>
          </div>
        </div>
      )}

      {isLoading && attachments.length === 0 ? (
        <div className="flex items-center justify-center gap-2 py-8 text-xs text-hospital-textMuted">
          <Loader2 className="w-4 h-4 animate-spin text-brand-600" aria-hidden="true" /> Loading attachments...
        </div>
      ) : attachments.length === 0 ? (
        <p className="py-6 text-center text-xs text-hospital-textSubtle">No attachments uploaded for this encounter yet.</p>
      ) : (
        <ul className="divide-y divide-hospital-border rounded-xl border border-hospital-border bg-hospital-card">
          {attachments.map((item) => {
            const displayName = item.title?.trim() || item.original_filename || "Untitled Attachment";
            const isPdf = isPdfAttachment(item.mime_type, item.original_filename);
            const isConfirming = confirmDeleteId === item.id;
            const isDeletingThis = deletingId === item.id;
            return (
              <li key={item.id} className="p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-brand-50 text-brand-700 border border-brand-100 flex items-center justify-center shrink-0 mt-0.5">
                      {isPdf ? <FileText className="w-4 h-4" aria-hidden="true" /> : <FileImage className="w-4 h-4" aria-hidden="true" />}
                    </div>
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs sm:text-sm font-semibold text-hospital-textMain truncate">{displayName}</span>
                        <Badge variant="default">{getEmrAttachmentCategoryLabel(item.category)}</Badge>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-hospital-textSubtle">
                        {item.title && item.original_filename && <span className="truncate">{item.original_filename}</span>}
                        <span>{formatAttachmentFileSize(item.file_size_bytes)}</span>
                        {item.uploaded_by_role && <span>· {item.uploaded_by_role}</span>}
                        {item.created_at && <span>· {new Date(item.created_at).toLocaleDateString()}</span>}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {item.can_download && (
                      <button type="button" onClick={() => setPreviewItem(item)} className="inline-flex items-center gap-1 rounded-lg border border-hospital-border bg-hospital-surface px-2.5 py-1.5 text-xs font-semibold text-hospital-textMain hover:bg-brand-50 hover:border-brand-300 transition-colors cursor-pointer">
                        <Eye className="w-3.5 h-3.5" aria-hidden="true" /> Preview</button>
                    )}
                    {item.can_delete && (
                      <button type="button" onClick={() => { setConfirmDeleteId(item.id); setDeleteReason(""); setBanner(null); }} className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 transition-colors cursor-pointer">
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" /> Remove</button>
                    )}
                  </div>
                </div>
                {isConfirming && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3 space-y-2.5">
                    {!isDraft && (
                      <label className="block space-y-1">
                        <span className="text-xs font-semibold text-rose-900">Deletion reason (required for locked encounters)</span>
                        <input type="text" value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} maxLength={500} placeholder="Enter reason for removing this clinical attachment" className="w-full h-10 rounded-xl border border-rose-300 bg-hospital-card px-3 text-xs text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-rose-500" />
                      </label>
                    )}
                    <div className="flex items-center justify-end gap-2">
                      <button type="button" onClick={() => { setConfirmDeleteId(null); setDeleteReason(""); }} disabled={isDeletingThis} className="rounded-lg border border-hospital-border bg-hospital-card px-3 py-1.5 text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface cursor-pointer">Cancel</button>
                      <button type="button" onClick={() => handleConfirmDelete(item)} disabled={isDeletingThis || (!isDraft && !deleteReason.trim())} className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer">
                        {isDeletingThis ? "Removing..." : "Confirm Remove"}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <EmrAttachmentLightbox isOpen={Boolean(previewItem)} attachment={previewItem} onClose={() => setPreviewItem(null)} fetchBlob={fetchBlobFn} />
    </Card>
  );
}
