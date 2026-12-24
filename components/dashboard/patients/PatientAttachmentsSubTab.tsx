"use client";

import React from "react";
import { Eye, FileText, Paperclip } from "lucide-react";
import type { TimelineAttachment, TimelineEncounter } from "@/lib/api";
import Badge from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";

export interface PatientAttachmentsSubTabProps {
  encounters: TimelineEncounter[];
  onPreviewAttachment?: (attachment: TimelineAttachment) => void;
}

interface AttachmentEntry {
  attachment: TimelineAttachment;
  visitDate: string;
  encounterStatus: string;
}

function formatDate(dateStr: string | null | undefined): string {
  if (!dateStr) return "—";
  const parsed = new Date(dateStr.includes("T") ? dateStr : `${dateStr}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || Number.isNaN(bytes) || bytes < 0) {
    return "—";
  }
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb * 10) / 10} KB`;
  return `${Math.round((kb / 1024) * 10) / 10} MB`;
}

export default function PatientAttachmentsSubTab({
  encounters,
  onPreviewAttachment,
}: PatientAttachmentsSubTabProps) {
  const entries: AttachmentEntry[] = [];
  for (const enc of encounters) {
    for (const attachment of enc.attachments || []) {
      entries.push({
        attachment,
        visitDate: enc.visit_date,
        encounterStatus: enc.status,
      });
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-sm font-bold text-hospital-textMain">
          Lab Reports & Files ({entries.length})
        </h2>
        <p className="text-xs text-hospital-textSubtle">
          Uploaded diagnostic reports, scans, and external clinical documents.
        </p>
      </div>

      {entries.length === 0 ? (
        <Card className="p-8 text-center bg-hospital-card border-hospital-border">
          <div className="mx-auto w-11 h-11 rounded-2xl bg-slate-100 text-hospital-textMuted flex items-center justify-center mb-3">
            <Paperclip className="w-5 h-5" aria-hidden="true" />
          </div>
          <h3 className="text-sm font-bold text-hospital-textMain">No clinical files uploaded</h3>
          <p className="mt-1 text-xs text-hospital-textSubtle max-w-sm mx-auto">
            Lab reports and imaging files attached to visits will appear here.
          </p>
        </Card>
      ) : (
        <div className="space-y-2.5">
          {entries.map(({ attachment, visitDate, encounterStatus }) => {
            const displayName =
              attachment.title || attachment.original_filename || "Clinical Document";
            return (
              <Card
                key={attachment.id}
                className="p-4 bg-hospital-card border-hospital-border flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-brand-50 border border-brand-200 text-brand-700 flex items-center justify-center shrink-0">
                    <FileText className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-hospital-textMain truncate">
                        {displayName}
                      </p>
                      <Badge variant="default">{attachment.category}</Badge>
                      {encounterStatus === "VOIDED" && (
                        <Badge variant="danger">VOIDED VISIT</Badge>
                      )}
                    </div>
                    <p className="text-xs text-hospital-textSubtle truncate">
                      {attachment.original_filename && attachment.original_filename !== displayName
                        ? `${attachment.original_filename} · `
                        : ""}
                      Visit {formatDate(visitDate)} · {formatBytes(attachment.file_size_bytes)} ·{" "}
                      Uploaded by {attachment.uploaded_by_role || "Staff"} on{" "}
                      {formatDate(attachment.created_at)}
                    </p>
                  </div>
                </div>

                {onPreviewAttachment && (
                  <button
                    type="button"
                    onClick={() => onPreviewAttachment(attachment)}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl border border-brand-200 bg-brand-50 text-brand-800 hover:bg-brand-100 text-xs font-semibold shrink-0 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Preview</span>
                  </button>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
