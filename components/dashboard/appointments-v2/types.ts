import { CalendarEvent, DoctorMeResponse } from "@/lib/api";
import { DashboardTabId } from "../DashboardShell";

export interface NewAppointmentsTabProps {
  doctor: DoctorMeResponse;
  onNavigateTab?: (tab: DashboardTabId) => void;
}

export interface SlotRow {
  start: string; // HH:MM (24h)
  end: string;   // HH:MM (24h)
  label: string; // Display label e.g. "10:00"
  isBreak?: boolean;
}

export interface DrawerSelection {
  mode: "view" | "create";
  date: string;
  staffId: string;
  startTime: string;
  endTime: string;
  event?: CalendarEvent;
}

export type QueueStage = "Booked" | "Waiting" | "Consult" | "Completed" | "Cancelled";

export interface MatrixSummaryCounts {
  booked: number;
  waiting: number;
  consult: number;
  completed: number;
  free: number | null;
}

export interface MatrixColumn {
  id: string;
  name: string;
  role?: string | null;
}

export type ClosedDayReason = string;
