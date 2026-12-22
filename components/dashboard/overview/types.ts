import {
  AppointmentEntry,
  DoctorWorkingHoursResponse,
  InventoryItem,
  InventorySummaryResponse,
  InventoryTransaction,
  Practitioner,
  StaffMember,
} from "@/lib/api";
import { DashboardTabId } from "../DashboardShell";

export type OverviewRole =
  | "Admin"
  | "Doctor"
  | "Nurse"
  | "Receptionist"
  | "Pharmacist"
  | "Other";

export type OverviewQueueStage =
  | "Booked"
  | "Checked in"
  | "With doctor"
  | "Done"
  | "Cancelled";

export interface OverviewPermissions {
  role: OverviewRole;
  isOwner: boolean;
  canViewAppointments: boolean;
  canBookAppointments: boolean;
  canCompleteAppointments: boolean;
  canViewInventory: boolean;
  canDispatchInventory: boolean;
  canManageStaff: boolean;
  canManageSettings: boolean;
  accessibleModules: string[];
}

export interface OverviewData {
  todayStr: string;
  todayTotalCount: number;
  appointments: AppointmentEntry[];
  practitioners: Practitioner[];
  staffMembers: StaffMember[];
  workingHours: DoctorWorkingHoursResponse | null;
  inventorySummary: InventorySummaryResponse | null;
  inventoryAlerts: InventoryItem[];
  inventoryTransactions: InventoryTransaction[];
}

export interface RoleOverviewProps {
  data: OverviewData;
  permissions: OverviewPermissions;
  stageOverrides: Record<string, "Checked in" | "With doctor">;
  vitalsDoneIds: Record<string, boolean>;
  actionLoadingId: string | null;
  onSetStage: (appointmentId: string, stage: "Checked in" | "With doctor") => void;
  onMarkVitalsDone: (appointmentId: string) => void;
  onCompleteAppointment: (appointmentId: string) => Promise<void>;
  onNavigateTab: (tab: DashboardTabId) => void;
  onOpenNewSale?: (item?: InventoryItem) => void;
  onOpenBookModal?: () => void;
}
