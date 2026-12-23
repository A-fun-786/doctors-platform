import type { LucideIcon } from "lucide-react";
import { Calendar, ClipboardList, FileText, Package } from "lucide-react";
import {
  buildClinicSubdomainUrl,
  type OwnerPortalKpis,
  type OwnerPortalResponse,
  type OwnerServicesFlags,
} from "@/lib/api";
import type { SegmentedTabOption } from "@/components/ui/SegmentedTabs";

export type PortalTab = "setup" | "overview" | "billing";

export type PortalPeriod = "day" | "week" | "month";

export type ServiceModuleKey = keyof OwnerServicesFlags;

export interface ServiceModuleConfig {
  key: ServiceModuleKey;
  label: string;
  desc: string;
  detail: string;
  benefit: string;
  icon: LucideIcon;
}

export const PORTAL_PERIOD_OPTIONS: readonly SegmentedTabOption<PortalPeriod>[] = [
  { id: "day", label: "Day" },
  { id: "week", label: "Week" },
  { id: "month", label: "Month" },
] as const;

export const SERVICE_MODULES: readonly ServiceModuleConfig[] = [
  {
    key: "service_appointment",
    label: "Appointment Scheduling",
    desc: "Clinic visit booking, calendar slots, and daily queue management",
    detail:
      "Includes patient self-booking, walk-in queue check-in, and practitioner slot capacity controls.",
    benefit: "Cuts front-desk wait times & reduces no-shows",
    icon: Calendar,
  },
  {
    key: "service_video_consultation",
    label: "EMR Service",
    desc: "Electronic medical records, clinical notes, and digital prescriptions",
    detail:
      "Captures structured patient vitals, diagnoses, visit notes, and longitudinal clinical history.",
    benefit: "Structured digital case sheets, prescriptions & visit history",
    icon: ClipboardList,
  },
  {
    key: "service_medicine_inventory",
    label: "Medicine Inventory",
    desc: "In-clinic pharmacy dispensing and stock tracking",
    detail:
      "Tracks medicine batches, expiry dates, low-stock alerts, and direct clinic dispatch.",
    benefit: "Prevents stockouts & speeds up pharmacy dispensing",
    icon: Package,
  },
  {
    key: "service_lab_reports",
    label: "Lab Reports",
    desc: "Diagnostic order tracking and clinical summaries",
    detail:
      "Organizes diagnostic test orders, report uploads, and clinical turnaround reviews.",
    benefit: "Faster diagnostic turnaround & clinical result review",
    icon: FileText,
  },
] as const;

export interface PortalComputedMetrics {
  workspaceDomain: string | null;
  staffLoginUrl: string | null;
  total30dBreakdown: number;
  bookedPct: number;
  completedPct: number;
  cancelledPct: number;
  clampedUtilisation: number;
  clampedCompletion: number;
  doctorSharePct: number;
  enabledModulesCount: number;
}

export function getOwnerInitials(name?: string | null): string {
  const cleaned = (name || "")
    .trim()
    .replace(/^dr\.?\s+/i, "")
    .trim();
  if (!cleaned) return "CA";
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function computePortalMetrics(
  portal: OwnerPortalResponse,
  baseDomain: string
): PortalComputedMetrics {
  const workspaceDomain = portal.clinic.slug
    ? `${portal.clinic.slug}.${baseDomain}`
    : null;
  const staffLoginUrl =
    portal.status !== "pending" && portal.clinic.slug
      ? buildClinicSubdomainUrl(portal.clinic.slug, "/login")
      : null;

  const booked30d = portal.kpis.booked_30d ?? 0;
  const completed30d = portal.kpis.completed_30d ?? 0;
  const cancelled30d = portal.kpis.cancelled_30d ?? 0;
  const total30dBreakdown = booked30d + completed30d + cancelled30d;
  const bookedPct =
    total30dBreakdown > 0
      ? Math.round((booked30d / total30dBreakdown) * 100)
      : 0;
  const completedPct =
    total30dBreakdown > 0
      ? Math.round((completed30d / total30dBreakdown) * 100)
      : 0;
  const cancelledPct =
    total30dBreakdown > 0
      ? Math.max(0, 100 - bookedPct - completedPct)
      : 0;
  const clampedUtilisation = Math.max(
    0,
    Math.min(100, portal.kpis.staff_utilisation_30d ?? 0)
  );
  const clampedCompletion = Math.max(
    0,
    Math.min(100, portal.kpis.completion_rate_30d ?? 0)
  );
  const activeStaff = portal.kpis.active_staff_count ?? 0;
  const activeDoctors = portal.kpis.active_doctors_count ?? 0;
  const doctorSharePct =
    activeStaff > 0
      ? Math.min(100, Math.round((activeDoctors / activeStaff) * 100))
      : 0;
  const enabledModulesCount = SERVICE_MODULES.filter(
    (m) => portal.services[m.key]
  ).length;

  return {
    workspaceDomain,
    staffLoginUrl,
    total30dBreakdown,
    bookedPct,
    completedPct,
    cancelledPct,
    clampedUtilisation,
    clampedCompletion,
    doctorSharePct,
    enabledModulesCount,
  };
}

export function getPortalPeriodVisits(
  kpis: OwnerPortalKpis,
  period: PortalPeriod
): number {
  if (period === "day") return Math.max(0, kpis.appointments_today ?? 0);
  if (period === "month") return Math.max(0, kpis.appointments_30d ?? 0);
  return Math.max(0, kpis.appointments_7d ?? 0);
}
