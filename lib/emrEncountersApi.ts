/**
 * Typed frontend API client and role-aware label resolvers for EMR Track D
 * (Encounters, Vitals, Walk-ins, Prescriptions, and Walk-in Patient Lookup).
 */

import {
  apiFetch,
  canUploadEmrAttachments,
  canWriteEmrClinical,
  DoctorMeResponse,
  isEmrTriageRole,
  isLabTechRole,
} from "./api";
import type { VitalsAbnormalFlags } from "./emrVitalsUtils";

export type EncounterVisitType = "APPOINTMENT" | "WALK_IN";
export type EncounterStatus = "DRAFT" | "LOCKED" | "AMENDED" | "VOIDED";
export type TemperatureUnit = "C" | "F";
export type MealTiming = "Before Food" | "After Food" | "Anytime";
export type MedicineSource = "inventory" | "catalogue";

export interface EncounterCreatePayload {
  visit_type: EncounterVisitType;
  appointment_id?: string | null;
  patient_id?: string | null;
  attending_staff_id?: string | null;
  visit_date?: string | null;
}

export interface VitalsUpsertPayload {
  bp_systolic?: number | null;
  bp_diastolic?: number | null;
  pulse_bpm?: number | null;
  temperature_c?: number | null;
  temperature?: number | null;
  temperature_unit?: TemperatureUnit | null;
  spo2_pct?: number | null;
  weight_kg?: number | null;
  height_cm?: number | null;
  respiratory_rate?: number | null;
}

export interface VitalsResponse {
  id: string;
  encounter_id: string;
  patient_id: string;
  bp_systolic: number | null;
  bp_diastolic: number | null;
  pulse_bpm: number | null;
  temperature_c: number | string | null;
  temperature_f: number | string | null;
  spo2_pct: number | null;
  weight_kg: number | string | null;
  height_cm: number | string | null;
  bmi: number | string | null;
  respiratory_rate: number | null;
  abnormal_flags: VitalsAbnormalFlags;
  recorded_by_id: string | null;
  recorded_by_role: string | null;
  recorded_at: string;
  updated_at: string;
}

export interface EncounterNotesUpdatePayload {
  version: number;
  chief_complaint?: string | null;
  clinical_findings?: string | null;
  diagnosis?: string | null;
  advice?: string | null;
  follow_up_date?: string | null;
}

export interface PrescriptionItemInput {
  inventory_item_id?: string | null;
  medicine_name: string;
  dosage?: string | null;
  frequency?: string | null;
  meal_timing?: MealTiming | null;
  duration?: string | null;
  notes?: string | null;
  sort_order?: number | null;
}

export interface PrescriptionUpsertPayload {
  general_instructions?: string | null;
  items: PrescriptionItemInput[];
}

export interface EncounterAmendPayload {
  version: number;
  amendment_reason: string;
  chief_complaint?: string | null;
  clinical_findings?: string | null;
  diagnosis?: string | null;
  advice?: string | null;
  follow_up_date?: string | null;
  vitals?: VitalsUpsertPayload | null;
  prescription?: PrescriptionUpsertPayload | null;
}

export interface EncounterVoidPayload {
  void_reason: string;
}

export interface EncounterPatientContext {
  id: string;
  patient_code: string;
  full_name: string;
  phone: string | null;
  gender: string | null;
  date_of_birth: string | null;
  age_years: number | null;
  blood_group: string | null;
  allergies_status: string | null;
  allergies: string[];
  chronic_conditions: string[];
  medical_history_notes: string | null;
}

export interface EncounterAttachmentSummary {
  id: string;
  category: string;
  title: string | null;
  original_filename: string | null;
  mime_type: string | null;
  file_size_bytes: number | null;
  uploaded_by_id: string | null;
  uploaded_by_role: string | null;
  created_at: string;
  can_download: boolean;
  can_delete: boolean;
}

export interface EncounterPrescriptionItem {
  id: string;
  inventory_item_id: string | null;
  medicine_name: string;
  dosage: string | null;
  frequency: string | null;
  meal_timing: string | null;
  duration: string | null;
  notes: string | null;
  sort_order: number;
}

export interface EncounterPrescription {
  id: string;
  encounter_id: string;
  patient_id: string;
  prescribed_by_id: string | null;
  prescribed_by_name: string | null;
  prescribed_by_qualification: string | null;
  prescribed_by_registration_no: string | null;
  general_instructions: string | null;
  items: EncounterPrescriptionItem[];
  created_at: string;
  updated_at: string;
}

export interface EncounterAmendment {
  id: string;
  action: string;
  actor_id: string;
  reason: string;
  before_snapshot: Record<string, unknown> | null;
  after_snapshot: Record<string, unknown> | null;
  created_at: string;
}

export interface EncounterActorPermissions {
  role: string;
  can_edit_vitals: boolean;
  can_edit_clinical: boolean;
  can_upload_attachments: boolean;
  can_lock: boolean;
  can_amend: boolean;
  can_void: boolean;
  can_print_rx: boolean;
  can_view_past_visits: boolean;
}

export interface EncounterVitalsSeedHint {
  weight_kg: number | string | null;
  height_cm: number | string | null;
}

export interface EncounterDetailResponse {
  id: string;
  tenant_id: string;
  doctor_id: string;
  patient_id: string;
  appointment_id: string | null;
  attending_staff_id: string | null;
  attending_doctor_name: string | null;
  visit_type: EncounterVisitType | string;
  visit_date: string;
  status: EncounterStatus | string;
  version: number;
  clinic_today: string;
  vitals_temp_unit: TemperatureUnit | string;
  chief_complaint: string | null;
  clinical_findings: string | null;
  diagnosis: string | null;
  advice: string | null;
  follow_up_date: string | null;
  locked_at: string | null;
  locked_by_id: string | null;
  last_amended_at: string | null;
  last_amended_by_id: string | null;
  amendment_reason: string | null;
  voided_at: string | null;
  voided_by_id: string | null;
  void_reason: string | null;
  created_at: string;
  updated_at: string;
  patient: EncounterPatientContext;
  vitals: VitalsResponse | null;
  vitals_seed_hint: EncounterVitalsSeedHint | null;
  prescription: EncounterPrescription | null;
  attachments: EncounterAttachmentSummary[];
  amendments: EncounterAmendment[];
  can_print_rx: boolean;
  actor_permissions: EncounterActorPermissions;
}

export interface WalkInListItem {
  id: string;
  patient_id: string;
  patient_code: string;
  patient_name: string;
  patient_phone: string | null;
  attending_staff_id: string | null;
  attending_doctor_name: string | null;
  visit_date: string;
  status: EncounterStatus | string;
  has_vitals: boolean;
  has_prescription: boolean;
  created_at: string;
  updated_at: string;
}

export interface WalkInListResponse {
  date: string;
  items: WalkInListItem[];
  total: number;
}

export interface LastPrescriptionResponse {
  has_previous: boolean;
  source_encounter_id: string | null;
  visit_date: string | null;
  general_instructions: string | null;
  items: EncounterPrescriptionItem[];
}

export interface MedicineAutocompleteItem {
  source: MedicineSource;
  inventory_item_id: string | null;
  catalogue_item_id: string | null;
  name: string;
  generic_name: string | null;
  brand: string | null;
  strength: string | null;
  formulation: string | null;
  composition: string | null;
  category: string;
  unit: string;
}

export interface MedicineAutocompleteResponse {
  q: string;
  items: MedicineAutocompleteItem[];
  total: number;
}

export interface WalkInPatientSummary {
  id: string;
  patient_code: string;
  full_name: string;
  phone: string;
  gender?: string | null;
  age_years?: number | null;
  blood_group?: string | null;
}

export interface WalkInPatientCreatePayload {
  full_name: string;
  phone: string;
  gender?: string | null;
  age_years?: number | null;
  blood_group?: string | null;
}

export interface EmrVisitActionInput {
  actor?: Pick<DoctorMeResponse, "user_type" | "scope" | "role"> | null;
  encounterStatus?: string | null;
  appointmentStatus?: string | null;
  isToday?: boolean;
}

/**
 * Resolve the role-aware EMR action label for Calendar appointments and walk-in rows.
 * Returns null when the actor has no EMR permissions or the action is disallowed.
 */
export function resolveEmrVisitActionLabel({
  actor,
  encounterStatus,
  appointmentStatus,
  isToday = true,
}: EmrVisitActionInput): string | null {
  if (!actor || !canUploadEmrAttachments(actor)) {
    return null;
  }

  const normalizedEnc = encounterStatus?.toUpperCase() || null;
  const normalizedAppt = appointmentStatus?.toUpperCase() || null;

  if (normalizedAppt === "CANCELLED" && (!normalizedEnc || normalizedEnc === "VOIDED")) {
    return null;
  }

  if (canWriteEmrClinical(actor)) {
    return normalizedEnc && normalizedEnc !== "VOIDED" ? "Open Visit" : "Start Visit";
  }

  if (actor.user_type === "staff" && isEmrTriageRole(actor.role)) {
    if (normalizedEnc === "VOIDED") return null;
    if (normalizedEnc === "LOCKED" || normalizedEnc === "AMENDED") {
      return isToday ? "Open Visit (Print Rx)" : null;
    }
    return isToday ? "Add Vitals / Reports" : null;
  }

  if (actor.user_type === "staff" && isLabTechRole(actor.role)) {
    if (
      normalizedEnc === "LOCKED" ||
      normalizedEnc === "AMENDED" ||
      normalizedEnc === "VOIDED"
    ) {
      return null;
    }
    return isToday ? "Upload Lab Report" : null;
  }

  return null;
}

export async function listWalkIns(
  date?: string,
  options?: { includeVoided?: boolean; signal?: AbortSignal }
): Promise<WalkInListResponse> {
  const qs = new URLSearchParams();
  if (date) qs.set("date", date);
  if (options?.includeVoided) qs.set("include_voided", "true");
  const query = qs.toString();
  return apiFetch<WalkInListResponse>(
    `/api/v1/emr/walk-ins${query ? `?${query}` : ""}`,
    {
      method: "GET",
      requireAuth: true,
      signal: options?.signal,
    }
  );
}

export async function createOrGetEncounter(
  payload: EncounterCreatePayload
): Promise<EncounterDetailResponse> {
  return apiFetch<EncounterDetailResponse>("/api/v1/emr/encounters", {
    method: "POST",
    requireAuth: true,
    body: JSON.stringify(payload),
  });
}

export async function getEncounter(
  encounterId: string,
  options?: { signal?: AbortSignal }
): Promise<EncounterDetailResponse> {
  return apiFetch<EncounterDetailResponse>(
    `/api/v1/emr/encounters/${encodeURIComponent(encounterId)}`,
    {
      method: "GET",
      requireAuth: true,
      signal: options?.signal,
    }
  );
}

export async function upsertEncounterVitals(
  encounterId: string,
  payload: VitalsUpsertPayload
): Promise<VitalsResponse> {
  return apiFetch<VitalsResponse>(
    `/api/v1/emr/encounters/${encodeURIComponent(encounterId)}/vitals`,
    {
      method: "PUT",
      requireAuth: true,
      body: JSON.stringify(payload),
    }
  );
}

export async function updateEncounterNotes(
  encounterId: string,
  payload: EncounterNotesUpdatePayload
): Promise<EncounterDetailResponse> {
  return apiFetch<EncounterDetailResponse>(
    `/api/v1/emr/encounters/${encodeURIComponent(encounterId)}/notes`,
    {
      method: "PATCH",
      requireAuth: true,
      body: JSON.stringify(payload),
    }
  );
}

export async function lockEncounter(
  encounterId: string
): Promise<EncounterDetailResponse> {
  return apiFetch<EncounterDetailResponse>(
    `/api/v1/emr/encounters/${encodeURIComponent(encounterId)}/lock`,
    {
      method: "POST",
      requireAuth: true,
    }
  );
}

export async function amendEncounter(
  encounterId: string,
  payload: EncounterAmendPayload
): Promise<EncounterDetailResponse> {
  return apiFetch<EncounterDetailResponse>(
    `/api/v1/emr/encounters/${encodeURIComponent(encounterId)}/amend`,
    {
      method: "POST",
      requireAuth: true,
      body: JSON.stringify(payload),
    }
  );
}

export async function voidEncounter(
  encounterId: string,
  payload: EncounterVoidPayload
): Promise<EncounterDetailResponse> {
  return apiFetch<EncounterDetailResponse>(
    `/api/v1/emr/encounters/${encodeURIComponent(encounterId)}/void`,
    {
      method: "POST",
      requireAuth: true,
      body: JSON.stringify(payload),
    }
  );
}

export async function upsertEncounterPrescription(
  encounterId: string,
  payload: PrescriptionUpsertPayload
): Promise<EncounterPrescription> {
  return apiFetch<EncounterPrescription>(
    `/api/v1/emr/encounters/${encodeURIComponent(encounterId)}/prescription`,
    {
      method: "PUT",
      requireAuth: true,
      body: JSON.stringify(payload),
    }
  );
}

export async function getLastPatientPrescription(
  patientId: string,
  options?: { signal?: AbortSignal }
): Promise<LastPrescriptionResponse> {
  return apiFetch<LastPrescriptionResponse>(
    `/api/v1/emr/patients/${encodeURIComponent(patientId)}/last-prescription`,
    {
      method: "GET",
      requireAuth: true,
      signal: options?.signal,
    }
  );
}

export async function autocompleteMedicines(
  q: string,
  options?: { limit?: number; signal?: AbortSignal }
): Promise<MedicineAutocompleteResponse> {
  const qs = new URLSearchParams({ q });
  if (options?.limit !== undefined) {
    qs.set("limit", String(options.limit));
  }
  return apiFetch<MedicineAutocompleteResponse>(
    `/api/v1/emr/medicines/autocomplete?${qs.toString()}`,
    {
      method: "GET",
      requireAuth: true,
      signal: options?.signal,
    }
  );
}

export async function lookupPatientsForWalkIn(
  params: { phone?: string; name?: string },
  options?: { signal?: AbortSignal }
): Promise<WalkInPatientSummary[]> {
  const qs = new URLSearchParams();
  if (params.phone?.trim()) qs.set("phone", params.phone.trim());
  if (params.name?.trim()) qs.set("name", params.name.trim());
  const query = qs.toString();
  if (!query) return [];

  const data = await apiFetch<
    WalkInPatientSummary[] | { items?: WalkInPatientSummary[] }
  >(`/api/v1/patients/lookup?${query}`, {
    method: "GET",
    requireAuth: true,
    signal: options?.signal,
  });

  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.items)) return data.items;
  return [];
}

export async function createPatientForWalkIn(
  payload: WalkInPatientCreatePayload
): Promise<WalkInPatientSummary> {
  return apiFetch<WalkInPatientSummary>("/api/v1/patients", {
    method: "POST",
    requireAuth: true,
    body: JSON.stringify(payload),
  });
}
