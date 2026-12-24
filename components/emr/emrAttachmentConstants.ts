import type { EmrAttachmentCategory } from "@/lib/api";

export const EMR_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const EMR_ATTACHMENT_MAX_COUNT = 10;
export const EMR_ATTACHMENT_ACCEPT =
  ".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp";

export const EMR_ATTACHMENT_CATEGORIES: ReadonlyArray<{
  value: EmrAttachmentCategory;
  label: string;
}> = [
  { value: "LAB_REPORT", label: "Lab Report" },
  { value: "SCAN_IMAGING", label: "Scan / Imaging" },
  { value: "OLD_PRESCRIPTION", label: "Old Prescription" },
  { value: "DISCHARGE_SUMMARY", label: "Discharge Summary" },
  { value: "OTHER", label: "Other" },
];

export const EMR_ATTACHMENT_CATEGORY_LABELS: Record<EmrAttachmentCategory, string> = {
  LAB_REPORT: "Lab Report",
  SCAN_IMAGING: "Scan / Imaging",
  OLD_PRESCRIPTION: "Old Prescription",
  DISCHARGE_SUMMARY: "Discharge Summary",
  OTHER: "Other",
};

const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

const ALLOWED_EXTENSIONS = new Set([".pdf", ".jpg", ".jpeg", ".png", ".webp"]);

export interface ClientAttachmentFileLike {
  name?: string;
  size: number;
  type?: string;
}

/** Return a human-readable label for an EMR attachment category code. */
export function getEmrAttachmentCategoryLabel(
  category: EmrAttachmentCategory | string
): string {
  return (
    EMR_ATTACHMENT_CATEGORY_LABELS[category as EmrAttachmentCategory] ?? "Other"
  );
}

/** Validate an EMR attachment file on the client before upload; returns null if valid. */
export function validateEmrAttachmentClientFile(
  file: ClientAttachmentFileLike | null | undefined
): string | null {
  if (!file) {
    return "Please select a file to upload.";
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return "Selected file is empty (0 bytes).";
  }
  if (file.size > EMR_ATTACHMENT_MAX_BYTES) {
    return "File exceeds the 10 MB maximum size limit.";
  }

  const name = (file.name || "").trim().toLowerCase();
  const dotIdx = name.lastIndexOf(".");
  const ext = dotIdx >= 0 ? name.slice(dotIdx) : "";
  const mime = (file.type || "").trim().toLowerCase();

  if (mime && !ALLOWED_MIME_TYPES.has(mime)) {
    return "Unsupported file type. Only PDF, JPG, PNG, and WEBP files are allowed.";
  }
  if (ext && !ALLOWED_EXTENSIONS.has(ext)) {
    return "Unsupported file extension. Only PDF, JPG, PNG, and WEBP files are allowed.";
  }
  if (!mime && !ext) {
    return "Unable to determine file type. Only PDF, JPG, PNG, and WEBP files are allowed.";
  }
  return null;
}

/** Format byte counts as B, KB, or MB for attachment metadata displays. */
export function formatAttachmentFileSize(bytes?: number | null): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) {
    return "—";
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Determine whether an attachment should render inside a PDF iframe viewer. */
export function isPdfAttachment(
  mimeType?: string | null,
  filename?: string | null
): boolean {
  const mime = (mimeType || "").trim().toLowerCase();
  if (mime === "application/pdf") return true;
  return (filename || "").trim().toLowerCase().endsWith(".pdf");
}
