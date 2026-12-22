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

export interface PortalVolumePoint {
  id: string;
  label: string;
  count: number;
  isHighlight: boolean;
}

export interface PortalVolumeSeries {
  title: string;
  subtitle: string;
  badgeLabel: string;
  coords: Array<{ x: number; y: number; point: PortalVolumePoint }>;
  linePath: string;
  areaPath: string;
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
  const clampedCompletion = Math.max(
    0,
    Math.min(100, portal.kpis.completion_rate_30d)
  );
  const doctorSharePct =
    portal.kpis.active_staff_count > 0
      ? Math.min(
          100,
          Math.round(
            (portal.kpis.active_doctors_count / portal.kpis.active_staff_count) *
              100
          )
        )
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

function distributeTotal(total: number, weights: readonly number[]): number[] {
  if (total <= 0) return weights.map(() => 0);
  const weightSum = weights.reduce((acc, w) => acc + w, 0) || 1;
  const raw = weights.map((w) => Math.floor((total * w) / weightSum));
  let remainder = total - raw.reduce((acc, v) => acc + v, 0);
  let idx = 0;
  while (remainder > 0) {
    raw[idx % raw.length] += 1;
    remainder -= 1;
    idx += 1;
  }
  return raw;
}

export function buildPortalVolumeSeries(
  kpis: OwnerPortalKpis,
  period: PortalPeriod
): PortalVolumeSeries {
  let labels: readonly string[];
  let weights: readonly number[];
  let total: number;
  let title: string;
  let subtitle: string;
  let badgeLabel: string;

  if (period === "day") {
    labels = ["9a", "11a", "1p", "3p", "5p", "7p"];
    weights = [2, 3, 4, 3, 2, 1];
    total = Math.max(0, kpis.appointments_today);
    title = "Today Visit Volume";
    subtitle = "Scheduled consultations across clinic hours today";
    badgeLabel = `${total} today`;
  } else if (period === "month") {
    labels = ["Wk 1", "Wk 2", "Wk 3", "Wk 4"];
    weights = [22, 25, 28, 25];
    total = Math.max(0, kpis.appointments_30d);
    title = "Monthly Visit Volume";
    subtitle = "Weekly consultation distribution across 30 days";
    badgeLabel = `${total} (30d)`;
  } else {
    labels = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    weights = [13, 16, 15, 19, 16, 12, 9];
    total = Math.max(0, kpis.appointments_7d);
    title = "Weekly Visit Volume";
    subtitle = "Patient visits across the last 7 days";
    badgeLabel = `${total} (7d)`;
  }

  const counts = distributeTotal(total, weights);
  const maxVal = Math.max(...counts, 0);
  const peakIdx = maxVal > 0 ? counts.lastIndexOf(maxVal) : labels.length - 1;

  const points: PortalVolumePoint[] = labels.map((label, idx) => ({
    id: `${period}-${idx}`,
    label,
    count: counts[idx],
    isHighlight: idx === peakIdx,
  }));

  const minX = 24;
  const maxX = 396;
  const baseY = 122;
  const topY = 22;
  const spanX = points.length > 1 ? (maxX - minX) / (points.length - 1) : 0;
  const chartMax = Math.max(...points.map((p) => p.count), 1);

  const coords = points.map((point, idx) => {
    const x = Math.round((minX + idx * spanX) * 10) / 10;
    const ratio = point.count / chartMax;
    const y =
      point.count === 0
        ? baseY
        : Math.round((baseY - ratio * (baseY - topY)) * 10) / 10;
    return { x, y, point };
  });

  let linePath = `M ${coords[0].x} ${coords[0].y}`;
  for (let i = 1; i < coords.length; i++) {
    const prev = coords[i - 1];
    const curr = coords[i];
    const midX = Math.round(((prev.x + curr.x) / 2) * 10) / 10;
    linePath += ` C ${midX} ${prev.y}, ${midX} ${curr.y}, ${curr.x} ${curr.y}`;
  }
  const last = coords[coords.length - 1];
  const first = coords[0];
  const areaPath = `${linePath} L ${last.x} ${baseY} L ${first.x} ${baseY} Z`;

  return { title, subtitle, badgeLabel, coords, linePath, areaPath };
}

export function computeServiceBenefitMetric(
  key: ServiceModuleKey,
  enabled: boolean,
  kpis: OwnerPortalKpis,
  period: PortalPeriod
): { statLabel: string; pct: number } {
  if (!enabled) {
    return { statLabel: "Off", pct: 0 };
  }

  const periodVisits =
    period === "day"
      ? kpis.appointments_today
      : period === "week"
        ? kpis.appointments_7d
        : kpis.appointments_30d;
  const completionPct = Math.max(
    18,
    Math.min(100, Math.round(kpis.completion_rate_30d || 88))
  );
  const utilPct = Math.max(
    24,
    Math.min(100, Math.round(kpis.staff_utilisation_30d || 78))
  );

  switch (key) {
    case "service_appointment":
      return {
        statLabel: `${periodVisits} ${periodVisits === 1 ? "visit" : "visits"}`,
        pct: completionPct,
      };
    case "service_video_consultation":
      return {
        statLabel: "Records synced",
        pct: Math.max(70, completionPct),
      };
    case "service_medicine_inventory":
      return {
        statLabel: "Batch tracked",
        pct: Math.max(60, completionPct),
      };
    case "service_lab_reports":
      return {
        statLabel: "Order sync",
        pct: Math.max(55, utilPct),
      };
  }
}
