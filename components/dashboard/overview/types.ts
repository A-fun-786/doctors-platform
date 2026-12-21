import {
  AppointmentEntry,
  DoctorWorkingHoursResponse,
  InventoryItem,
  InventorySummaryResponse,
  Practitioner,
  StaffMember,
} from "@/lib/api";
import { DashboardTabId } from "../DashboardShell";

export type OverviewRole =
  | "Admin"
  | "Doctor"
  | "Nurse"
  | "Receptionist"
  | "Pharmacist";

export type OverviewQueueStage =
  | "Booked"
  | "Checked in"
  | "With doctor"
  | "Done"
  | "Cancelled";

export interface OverviewData {
  todayStr: string;
  todayTotalCount: number;
  appointments: AppointmentEntry[];
  practitioners: Practitioner[];
  staffMembers: StaffMember[];
  workingHours: DoctorWorkingHoursResponse | null;
  inventorySummary: InventorySummaryResponse | null;
  inventoryAlerts: InventoryItem[];
  canManageStaff: boolean;
  canManageInventory: boolean;
}

export interface RoleOverviewProps {
  data: OverviewData;
  stageOverrides: Record<string, "Checked in" | "With doctor">;
  vitalsDoneIds: Record<string, boolean>;
  actionLoadingId: string | null;
  onSetStage: (appointmentId: string, stage: "Checked in" | "With doctor") => void;
  onMarkVitalsDone: (appointmentId: string) => void;
  onCompleteAppointment: (appointmentId: string) => Promise<void>;
  onNavigateTab: (tab: DashboardTabId) => void;
}
