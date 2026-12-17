import type React from "react";
import { Building2, Clock, IndianRupee, LayoutGrid, Bell } from "lucide-react";

export type ClinicModuleSectionId =
  | "clinic"
  | "schedules"
  | "fees"
  | "modules"
  | "notifications";

export interface ClinicModuleSectionMeta {
  id: ClinicModuleSectionId;
  label: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
}

export const CLINIC_MODULE_SECTIONS: ClinicModuleSectionMeta[] = [
  {
    id: "clinic",
    label: "Clinic details",
    subtitle: "Profile, hours, holidays, busy hours",
    icon: Building2,
  },
  {
    id: "schedules",
    label: "Schedules",
    subtitle: "Sessions, breaks and leave",
    icon: Clock,
  },
  {
    id: "fees",
    label: "Fees & billing",
    subtitle: "Fees, payments and invoices",
    icon: IndianRupee,
  },
  {
    id: "modules",
    label: "Modules",
    subtitle: "Turn features on or off",
    icon: LayoutGrid,
  },
  {
    id: "notifications",
    label: "Notifications",
    subtitle: "Messages and templates",
    icon: Bell,
  },
];

export interface WorkingHoursRow {
  id: string;
  label: string;
  summary: string;
}

export interface HolidayRow {
  id: string;
  title: string;
  subtitle: string;
}

export interface BusyHoursRow {
  id: string;
  title: string;
  subtitle: string;
}

export interface WeeklySessionRow {
  id: string;
  days: string;
  timings: string;
}

export interface BreakRow {
  id: string;
  title: string;
  timings: string;
}

export interface LeaveRow {
  id: string;
  dates: string;
  note: string;
}

export interface DoctorFeeRow {
  id: string;
  name: string;
  newFee: string;
  followUpFee: string;
}

export interface ServicePriceRow {
  id: string;
  name: string;
  price: string;
}

export interface PaymentMethodRow {
  id: string;
  name: string;
  subtitle: string;
  enabled: boolean;
}

export interface ModuleToggleRow {
  id: string;
  name: string;
  subtitle: string;
  enabled: boolean;
}

export interface NotificationTriggerRow {
  id: string;
  title: string;
  channels: string;
  enabled: boolean;
}
