import type { LucideIcon } from "lucide-react";
import { Calendar, FileText, Package, Video } from "lucide-react";
import {
  buildClinicSubdomainUrl,
  type OwnerPortalResponse,
  type OwnerServicesFlags,
} from "@/lib/api";

export type PortalTab = "setup" | "overview" | "billing";

export type ServiceModuleKey = keyof OwnerServicesFlags;

export interface ServiceModuleConfig {
  key: ServiceModuleKey;
  label: string;
  desc: string;
  icon: LucideIcon;
}

export const SERVICE_MODULES: readonly ServiceModuleConfig[] = [
  {
    key: "service_appointment",
    label: "Appointment Scheduling",
    desc: "Clinic visit booking, calendar slots, and daily queue management",
    icon: Calendar,
  },
  {
    key: "service_video_consultation",
    label: "Video Consultation",
    desc: "Remote follow-up visits and tele-consult workflows",
    icon: Video,
  },
  {
    key: "service_medicine_inventory",
    label: "Medicine Inventory",
    desc: "In-clinic pharmacy dispensing and stock tracking",
    icon: Package,
  },
  {
    key: "service_lab_reports",
    label: "Lab Reports",
    desc: "Diagnostic order tracking and clinical summaries",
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
  enabledModulesCount: number;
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

  const total30dBreakdown =
    portal.kpis.booked_30d +
    portal.kpis.completed_30d +
    portal.kpis.cancelled_30d;
  const bookedPct =
    total30dBreakdown > 0
      ? Math.round((portal.kpis.booked_30d / total30dBreakdown) * 100)
      : 0;
  const completedPct =
    total30dBreakdown > 0
      ? Math.round((portal.kpis.completed_30d / total30dBreakdown) * 100)
      : 0;
  const cancelledPct =
    total30dBreakdown > 0
      ? Math.max(0, 100 - bookedPct - completedPct)
      : 0;
  const clampedUtilisation = Math.max(
    0,
    Math.min(100, portal.kpis.staff_utilisation_30d)
  );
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
    enabledModulesCount,
  };
}
